import {incrementResourceCount} from '../lib/resource-counter.js';
// Prefer authenticated delivery when ROBLOX_API_KEY is set; otherwise public-only.
import {gunzipSync} from 'node:zlib';

const LIMIT = 4 * 1024 * 1024;
const REDIRECT = new Set([301, 302, 303, 307, 308]);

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
    !/^(?:[a-z0-9-]+\.)+rbxcdn\.com$/i.test(u.hostname)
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
        'Roblox denied access to this audio. The asset is private and the current credentials do not have permission.'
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

async function tryPublic(audioId, signal) {
  const opts = {redirect: 'manual', cache: 'no-store', signal};
  const r = await fetch('https://assetdelivery.roblox.com/v2/assetId/' + audioId, {
    ...opts,
    headers: {Accept: 'application/json'}
  });
  if (!r.ok) {
    await discard(r);
    upstreamError(r.status, 'Public');
  }
  let j;
  try {
    j = JSON.parse((await bytes(r, 256 * 1024)).toString('utf8'));
  } catch (e) {
    if (e instanceof DownloadError) throw e;
    reject(502, 'Invalid Roblox delivery response.');
  }
  if (j?.errors?.length) {
    const status = Number(j.errors[0]?.code);
    if ([401, 403, 404, 429].includes(status)) upstreamError(status, 'Public');
    reject(403, 'Public: Roblox did not grant anonymous download access.');
  }
  if (j.assetTypeId != null && Number(j.assetTypeId) !== 3)
    reject(415, 'The requested asset is not audio.');
  const location = j.locations?.[0]?.location;
  if (typeof location !== 'string' || !location)
    reject(404, 'Public: No download location returned.');
  return location;
}

async function tryAuthenticated(audioId, apiKey, signal) {
  const endpoint = new URL(
    'https://apis.roblox.com/asset-delivery-api/v1/assetId/' + audioId
  );
  endpoint.searchParams.set('expectedAssetType', 'Audio');
  const headers = {
    'x-api-key': apiKey,
    Accept: 'application/json',
    'Accept-Encoding': 'gzip',
    AssetType: 'Audio'
  };
  const r = await fetch(endpoint, {
    headers,
    redirect: 'manual',
    signal,
    cache: 'no-store'
  });
  if (REDIRECT.has(r.status)) {
    const loc = r.headers.get('location');
    await discard(r);
    if (!loc) reject(502, 'Authenticated API returned redirect without location.');
    return loc;
  }
  if (!r.ok) {
    await discard(r);
    upstreamError(r.status, 'API key');
  }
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
  const candidates = [
    j?.location,
    ...(Array.isArray(j?.locations) ? j.locations.map((x) => x?.location) : [])
  ].filter((x) => typeof x === 'string' && x.length);
  if (!candidates.length)
    reject(502, 'API key: no download location returned for this audio.');
  return candidates[0];
}

async function fetchCdn(location, signal) {
  let u = cdn(location);
  let data;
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
    data = await bytes(file, LIMIT);
    break;
  }
  if (!data) reject(502, 'No audio received.');
  if (data[0] === 31 && data[1] === 139) {
    try {
      data = gunzipSync(data, {maxOutputLength: LIMIT});
    } catch {
      reject(415, 'Invalid or oversized compressed audio.');
    }
  }
  return data;
}

function validateOgg(data) {
  // Accept common Roblox audio containers. Strict codec check was rejecting valid files.
  if (data.length < 4) reject(415, 'Empty or truncated audio file.');
  const head = data.toString('ascii', 0, 4);
  if (head === 'OggS') return; // Ogg/Vorbis or Opus
  if (head === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224)) return; // MP3
  if (head === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') return; // WAV
  reject(415, 'Unsupported audio format returned by Roblox.');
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

  const {audioId, token, preview} = body || {};
  const previewOnly = preview === true;
  if (typeof audioId !== 'string' || !/^[1-9]\d{0,19}$/.test(audioId))
    return fail(400, 'Invalid audio ID.');
  if (typeof token !== 'string' || !token || token.length > 2048)
    return fail(400, 'Verification required.');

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
    const apiKey = previewOnly ? undefined : process.env.ROBLOX_API_KEY?.trim();

    let location = null;
    let usedAuth = false;
    let lastError = null;

    // 1. Prefer authenticated path when key is present
    if (apiKey) {
      try {
        location = await tryAuthenticated(audioId, apiKey, signal);
        usedAuth = true;
      } catch (e) {
        lastError = e;
        // fall through to public
      }
    }

    // 2. Public / anonymous fallback
    if (!location) {
      try {
        location = await tryPublic(audioId, signal);
      } catch (e) {
        // Prefer the more specific auth error if we already tried the key
        if (lastError instanceof DownloadError) throw lastError;
        throw e;
      }
    }

    if (!location) {
      if (!apiKey) {
        reject(
          403,
          'This audio is private. Configure ROBLOX_API_KEY in Vercel (with legacy-asset:manage scope) or use an audio that is publicly available.'
        );
      }
      reject(
        403,
        'Roblox denied access. The audio is private and neither public delivery nor the server API key have permission.'
      );
    }

    const data = await fetchCdn(location, signal);
    validateOgg(data);
    await incrementResourceCount();

    const format = data.toString('ascii',0,4)==='OggS' ? ['audio/ogg','ogg'] : data.toString('ascii',0,4)==='RIFF' ? ['audio/wav','wav'] : ['audio/mpeg','mp3'];
    res.setHeader('Content-Type', previewOnly ? format[0] : 'audio/ogg');
    res.setHeader(
      'Content-Disposition',
      (previewOnly ? 'inline' : 'attachment') + '; filename="roblox_audio_' + audioId + '.' + (previewOnly ? format[1] : 'ogg') + '"'
    );
    res.setHeader('Content-Length', String(data.length));
    if (usedAuth) res.setHeader('X-RBXDL-Auth', '1');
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
