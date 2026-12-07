import {classify, resolve, contextTokens} from '../lib/access-context.js';

export default async function (req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (s, error) => res.status(s).json({error});

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return fail(405, 'GET required');
  }
  const id = String(req.query?.id || '');
  if (!/^[1-9]\d{0,19}$/.test(id)) return fail(400, 'Invalid audio ID.');

  const signal = AbortSignal.timeout(9000);
  try {
    // Validate optional context syntax without exposing private configuration or using credentials.
    const contexts = contextTokens(req.query?.ctx || '');
    const meta = await classify(id, signal);
    if (meta.notAudio) return fail(415, 'The requested asset is not audio.');
    if (!meta.creator) {
      const status = [404, 429].includes(meta.status) ? meta.status : 502;
      return fail(status, 'Asset details unavailable.');
    }

    // This unauthenticated endpoint checks only public delivery.
    const r = await resolve(id, signal, 7000);
    if (r.status === 429) return fail(429, 'Roblox rate limit reached. Try again later.');
    if (r.status === 415) return fail(415, 'The requested asset is not audio.');
    return res.status(200).json({
      audioId: id, name: meta.name, duration: meta.duration, created: meta.created,
      creator: meta.creator, origin: r.label || null, place: null, contextCount: contexts.length,
      playable: !!r.location, trace: r.trace
    });
  } catch (e) {
    const timedOut = signal.aborted || ['TimeoutError', 'AbortError'].includes(e?.name);
    return fail(timedOut ? 504 : 502, timedOut ? 'Roblox request timed out.' : 'Audio detection unavailable.');
  }
}
