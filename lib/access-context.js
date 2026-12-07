// Dulcan RBXDL — public audio metadata and delivery.
// Experience-specific access is handled separately using approved server credentials.
const UA = 'Dulcan-RBXDL';
const MAX_JSON = 256 * 1024;

async function json(url, signal) {
  const r = await fetch(url, {
    headers: {Accept: 'application/json', 'User-Agent': UA},
    cache: 'no-store', redirect: 'error', signal
  });
  if (!r.ok) {
    try { await r.body?.cancel(); } catch {}
    return {status: r.status};
  }
  if (!r.body || Number(r.headers.get('content-length')) > MAX_JSON) {
    try { await r.body?.cancel(); } catch {}
    return {status: 502};
  }
  const reader = r.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON) {
        await reader.cancel();
        return {status: 502};
      }
      chunks.push(Buffer.from(value));
    }
    try { return {data: JSON.parse(Buffer.concat(chunks, size).toString('utf8'))}; }
    catch { return {status: 502}; }
  } finally {
    reader.releaseLock();
  }
}

export async function classify(id, signal) {
  const d = await json('https://economy.roblox.com/v2/assets/' + id + '/details', signal);
  if (!d.data) return {status: d.status || 502};
  const a = d.data;
  const typeId = Number(a.AssetTypeId);
  if (!Number.isFinite(typeId)) return {status: 502};
  if (typeId !== 3) return {notAudio: true, assetTypeId: typeId};
  const c = a.Creator || {};
  const isGroup = c.CreatorType === 'Group';
  const creatorId = Number(c.CreatorTargetId) || 0;
  let name = c.Name || null;
  if (!name && creatorId) {
    const n = await json((isGroup ? 'https://groups.roblox.com/v1/groups/' :
      'https://users.roblox.com/v1/users/') + creatorId, signal).catch(() => ({}));
    name = n.data?.name || n.data?.displayName || null;
  }
  const t = await json('https://apis.roblox.com/toolbox-service/v2/assets/' + id, signal).catch(() => ({}));
  const tb = t.data?.asset || t.data || {};
  return {id, name: typeof a.Name === 'string' ? a.Name : 'Audio ' + id,
    duration: typeof tb.durationSeconds === 'number' ? tb.durationSeconds : null,
    created: a.Created || null, creator: {type: isGroup ? 'Group' : 'User', id: creatorId, name}};
}

export async function resolve(id, signal, budgetMs = 6000) {
  // Public delivery only. Bound the actual network request, not just the loop.
  const budget = AbortSignal.timeout(budgetMs);
  const requestSignal = signal ? AbortSignal.any([signal, budget]) : budget;
  let r;
  try {
    r = await json('https://assetdelivery.roblox.com/v2/assetId/' + id, requestSignal);
  } catch (e) {
    if (signal?.aborted) throw e;
    if (budget.aborted) return {status: 408, trace: [{origin: 'public', status: 408}]};
    throw e;
  }
  const j = r.data;
  const status = r.status || Number(j?.errors?.[0]?.code) || 403;
  const location = j?.errors?.length ? null : (j?.locations?.[0]?.location || j?.location);
  if (j?.assetTypeId != null && Number(j.assetTypeId) !== 3)
    return {status: 415, trace: [{origin: 'public', status: 415}]};
  if (typeof location === 'string' && location) {
    return {location, origin: 'public', label: 'public delivery', trace: [{origin: 'public', status: 200}]};
  }
  return {status, trace: [{origin: 'public', status}]};
}
