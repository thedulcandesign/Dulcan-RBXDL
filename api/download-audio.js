import {incrementResourceCount} from '../lib/resource-counter.js';
// Public delivery first; server credentials are used only for explicitly approved audio.
import {detectAudio,isApprovedAudioId} from '../lib/audio-core.js';
import {decodeAudioPayload} from '../lib/audio-compression.js';
import {classify, resolve} from '../lib/access-context.js';

const LIMIT = 4 * 1024 * 1024;
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const CLIENT_UA = 'Roblox/WinInet';
const MAX_PLACES = 4;

class DownloadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reject(status, message) {
  throw new DownloadError(status, message);
}

async function discard(r) {
  try {
    await r.body?.cancel();
  } catch {}
}

function cdn(value, base) {
  let u;
  try {
    u = base ? new URL(value, base) : new URL(value);
  } catch {
    reject(502, 'Roblox returned an invalid download URL.');
  }
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    !(u.hostname === 'contentdelivery.roblox.com' || /^(?:[a-z0-9-]+\.)+rbxcdn\.com$/i.test(u.hostname))
  ) {
    reject(502, 'Roblox returned an unrecognized download host.');
  }
  return u;
}

function upstreamError(status, context) {
  const prefix = context ? context + ': ' : '';
  if (status === 401 || status === 403)
    reject(
      403,
      prefix +
        'Roblox denied delivery for this access context. This audio is likely restricted to the experience where it is used: send its placeId in "places".'
    );
  if (status === 404) reject(404, prefix + 'Audio not found.');
  if (status === 429) reject(429, 'Roblox rate limit reached. Try again later.');
  reject(502, prefix + 'Roblox delivery returned HTTP ' + status + '.');
}

async function bytes(r, max) {
  if (Number(r.headers.get('content-length')) > max) {
    await discard(r);
    reject(413, 'File exceeds the 4 MB download limit.');
  }
  if (!r.body) reject(502, 'Empty Roblox response.');
  const reader = r.body.getReader();
  const parts = [];
  let n = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) {
        await reader.cancel();
        reject(413, 'File exceeds the download limit.');
      }
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (!n) reject(502, 'Empty Roblox response.');
  return Buffer.concat(parts, n);
}

function allowedHostname(h) {
  return (
    typeof h === 'string' &&
    (h === 'rbxdl.vercel.app' ||
      /^rbxdl(?:-[a-z0-9-]+)?-thedulcanzzz-1924s-projects\.vercel\.app$/i.test(h) ||
      (h.endsWith('.vercel.app') && h.includes('rbxdl')) ||
      h.endsWith('-thedulcanzzz-1924s-projects.vercel.app'))
  );
}

/* --- authenticated delivery --- */

async function tryAuthenticated(audioId, apiKey, place, signal) {
  const endpoint = new URL('https://apis.roblox.com/asset-delivery-api/v1/assetId/' + audioId);
  endpoint.searchParams.set('expectedAssetType', 'Audio');
  if (place) endpoint.searchParams.set('placeId', place);
  const headers = {
    'x-api-key': apiKey,
    Accept: 'application/json',
    'Accept-Encoding': 'gzip',
    AssetType: 'Audio',
    'User-Agent': CLIENT_UA
  };
  if (place) headers['Roblox-Place-Id'] = String(place);
  const r = await fetch(endpoint, {headers, redirect: 'manual', signal, cache: 'no-store'});
  if (REDIRECT.has(r.status)) {
    const loc = r.headers.get('location');
    await discard(r);
    if (!loc) reject(502, 'Authenticated API returned redirect without location.');
    return {location: loc};
  }
  if (!r.ok) { await discard(r); upstreamError(r.status, 'API key'); }
  let j;
  try {
    j = JSON.parse((await bytes(r, 256 * 1024)).toString('utf8'));
  } catch (e) {
    if (e instanceof DownloadError) throw e;
    reject(502, 'Invalid authenticated Roblox response.');
  }
  if (j?.errors?.length) {
    const status = Number(j.errors[0]?.code);
    if ([401, 403, 404, 429].includes(status)) upstreamError(status, 'API key');
    reject(403, 'API key: Roblox denied access to this audio.');
  }
  const candidates = [j?.location, ...(Array.isArray(j?.locations) ? j.locations.map((x) => x?.location) : [])].filter(
    (x) => typeof x === 'string' && x.length
  );
  if (!candidates.length) reject(502, 'API key: no download location returned for this audio.');
  return {location: candidates[0]};
}

async function fetchCdn(location, signal) {
  let u = cdn(location);
  let data, contentType = '';
  for (let hop = 0; hop <= 3; hop++) {
    const file = await fetch(u, {
      redirect: 'manual',
      cache: 'no-store',
      signal,
      headers: {'Accept-Encoding': 'gzip', Accept: '*/*'}
    });
    if (REDIRECT.has(file.status)) {
      const next = file.headers.get('location');
      await discard(file);
      if (!next || hop === 3) reject(502, 'Invalid CDN redirect.');
      u = cdn(next, u);
      continue;
    }
    if (!file.ok) {
      await discard(file);
      upstreamError(file.status, 'CDN');
    }
    contentType = file.headers.get('content-type') || '';
    data = await bytes(file, LIMIT);
    break;
  }
  if (!data) reject(502, 'No audio received.');
  try {
    data = decodeAudioPayload(data, LIMIT);
  } catch (e) {
    reject(e?.code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 415, 'Invalid or oversized compressed audio.');
  }
  return {data, contentType};
}

export default async function (req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (s, error) => res.status(s).json({error});

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(405, 'POST required.');
  }

  let body = req.body;
  try {
    if (typeof body === 'string') body = JSON.parse(body);
  } catch {
    return fail(400, 'Invalid JSON.');
  }

  const {audioId, token, preview, places} = body || {};
  const previewOnly = preview === true;
  if (typeof audioId !== 'string' || !/^[1-9]\d{0,19}$/.test(audioId)) return fail(400, 'Invalid audio ID.');
  if (typeof token !== 'string' || !token || token.length > 2048) return fail(400, 'Verification required.');

  const provided = (Array.isArray(places) ? places : [])
    .map((p) => String(p).replace(/\D/g, ''))
    .filter((p) => /^\d{6,20}$/.test(p))
    .slice(0, MAX_PLACES);

  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return fail(503, 'Verification is not configured.');

  try {
    const vr = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({secret, response: token}),
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    if (!vr.ok) reject(502, 'Verification service unavailable.');
    const v = await vr.json();
    if (!v.success || v.action !== 'asset_download' || !allowedHostname(v.hostname))
      reject(403, 'Verification failed. Retry.');

    const signal = AbortSignal.timeout(25000);
    const approved = isApprovedAudioId(audioId, process.env.RBXDL_APPROVED_AUDIO_IDS);
    const apiKey = approved ? process.env.ROBLOX_API_KEY?.trim() : undefined;

    const meta = await classify(audioId, signal);
    if (meta.notAudio) reject(415, 'The requested asset is not audio.');
    if (!meta.creator && meta.status) {
      if (meta.status === 429) upstreamError(429, 'Metadata');
      reject(meta.status === 404 ? 404 : 502, 'Asset details unavailable.');
    }
    const resolved = await resolve(audioId, signal);
    if (resolved.status === 429) upstreamError(429, 'Delivery');
    if (resolved.status === 415) reject(415, 'The requested asset is not audio.');
    let location = resolved.location || null;
    let usedPlace = null;
    let usedOrigin = resolved.label || null;
    let usedAuth = false;
    const trace = [...resolved.trace];

    if (!location && apiKey) {
      try {
        const auth = await tryAuthenticated(audioId, apiKey, provided[0], signal);
        location = auth.location;
        usedAuth = true;
        usedOrigin = 'api key';
        if (provided[0]) usedPlace = provided[0];
        trace.push({origin: 'api key', status: 200});
      } catch (e) {
        if (body?.mode !== 'detect' || !(e instanceof DownloadError) || ![403, 404].includes(e.status)) throw e;
        trace.push({origin: 'api key', status: e.status});
      }
    }

    if (body?.mode === 'detect') {
      return res.status(200).json({
        audioId, name: meta.name, duration: meta.duration, created: meta.created,
        creator: meta.creator, origin: usedOrigin, place: usedPlace,
        playable: !!location, trace
      });
    }

    if (!location) {
      if (resolved.status === 404) upstreamError(404, 'Delivery');
      if (resolved.status >= 500) upstreamError(resolved.status, 'Delivery');
      reject(403, 'Roblox denied public delivery. Check the audio permissions in Creator Dashboard and use an authorized experience.');
    }

    const {data, contentType} = await fetchCdn(location, signal);
    const format = detectAudio(data, contentType);
    if (!format) reject(415, 'Unsupported audio format returned by Roblox.');
    await incrementResourceCount();
    res.setHeader('Content-Type', format.mime);
    res.setHeader(
      'Content-Disposition',
      (previewOnly ? 'inline' : 'attachment') + '; filename="roblox_audio_' + audioId + '.' + format.extension + '"'
    );
    res.setHeader('Content-Length', String(data.length));
    if (usedAuth) res.setHeader('X-RBXDL-Auth', '1');
    if (usedPlace) res.setHeader('X-RBXDL-Place', usedPlace);
    if (usedOrigin) res.setHeader('X-RBXDL-Origin', encodeURIComponent(usedOrigin));
    res.setHeader('X-RBXDL-Name', encodeURIComponent(meta.name || ''));
    res.setHeader('X-RBXDL-Creator', encodeURIComponent(meta.creator?.name || ''));
    return res.status(200).send(data);
  } catch (e) {
    const status =
      e instanceof DownloadError
        ? e.status
        : ['TimeoutError', 'AbortError'].includes(e?.name)
          ? 504
          : 502;
    return fail(
      status,
      e instanceof DownloadError
        ? e.message
        : status === 504
          ? 'Roblox request timed out.'
          : 'Audio service unavailable.'
    );
  }
}
