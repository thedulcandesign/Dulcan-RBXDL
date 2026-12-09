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
    // Metadata and public delivery are independent; a missing listing is not a denial.
    const [meta,r] = await Promise.all([
      classify(id,signal).catch(()=>({status:502})),
      resolve(id,signal,7000)
    ]);
    if (r.status===429) return fail(429,'Roblox rate limit reached. Try again later.');
    if (r.status===415 || (meta.notAudio && r.assetTypeId!==3)) return fail(415,'The requested asset is not audio.');
    if (!meta.creator && !r.location) {
      const status = r.status===408 ? 504 : r.status===404 ? 404 : r.status===403 || r.status===401 ? 403 : 502;
      return fail(status,'Public delivery and asset details could not be confirmed (HTTP '+status+').');
    }
    return res.status(200).json({
      audioId:id,name:meta.name||'Audio '+id,duration:meta.duration??null,created:meta.created??null,
      creator:meta.creator||null,origin:r.label||null,place:null,contextCount:contexts.length,
      assetTypeId:r.assetTypeId??meta.assetTypeId??null,playable:!!r.location,deliveryStatus:r.location?200:r.status,trace:r.trace
    });
  } catch (e) {
    const timedOut = signal.aborted || ['TimeoutError', 'AbortError'].includes(e?.name);
    return fail(timedOut ? 504 : 502, timedOut ? 'Roblox request timed out.' : 'Audio detection unavailable.');
  }
}
