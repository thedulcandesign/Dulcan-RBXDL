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

// Only a known positive numeric ID or explicit audio type is decisive.
// Zero, null and unknown strings are not evidence that a resource is non-audio.
export function assetType(value) {
  if (value && typeof value === 'object') return assetType(value.id ?? value.value ?? value.name);
  if (typeof value === 'string' && /^(?:enum\.assettype\.)?(?:audio|sound)$/i.test(value.trim())) return 3;
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export async function classify(id, signal) {
  const [d,t] = await Promise.all([
    json('https://economy.roblox.com/v2/assets/' + id + '/details', signal).catch(() => ({})),
    json('https://apis.roblox.com/toolbox-service/v2/assets/' + id, signal).catch(() => ({}))
  ]);
  if (signal?.aborted) throw signal.reason;
  const a = d.data || {};
  const tb = t.data?.asset || t.data || {};
  const economyType = assetType(a.AssetTypeId ?? a.assetTypeId ?? a.assetType);
  const toolboxType = assetType(tb.assetTypeId) ?? assetType(tb.assetType) ?? assetType(tb.type);
  const known = [economyType, toolboxType].filter(x => x !== null);
  if (known.length && known.every(x => x !== 3) && new Set(known).size === 1)
    return {notAudio: true, assetTypeId: known[0]};
  if (!d.data && !t.data) {
    return {status: [d.status,t.status].includes(429) ? 429 :
      d.status === 404 && t.status === 404 ? 404 : 502};
  }
  const c = a.Creator || tb.creator || t.data?.creator || {};
  const isGroup = /^group$/i.test(String(c.CreatorType ?? c.creatorType ?? c.type ?? ''));
  const creatorId = Number(c.CreatorTargetId ?? c.creatorTargetId ?? c.id) || 0;
  let name = c.Name || c.name || c.displayName || null;
  if (!name && creatorId && !signal?.aborted) {
    const n = await json((isGroup ? 'https://groups.roblox.com/v1/groups/' :
      'https://users.roblox.com/v1/users/') + creatorId, signal).catch(() => ({}));
    name = n.data?.name || n.data?.displayName || null;
  }
  const title = a.Name || tb.displayName || tb.name || tb.title;
  return {id, name: typeof title === 'string' ? title : 'Audio ' + id,
    duration: typeof tb.durationSeconds === 'number' ? tb.durationSeconds : null,
    created: a.Created || tb.created || null,
    assetTypeId: known.includes(3) ? 3 : null,
    creator: {type: isGroup ? 'Group' : 'User', id: creatorId, name}};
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
  const type = assetType(j?.assetTypeId);
  if (!r.status && !j?.errors?.length && typeof location === 'string' && location && type !== null && type !== 3)
    return {status: 415, trace: [{origin: 'public', status: 415}]};
  if (typeof location === 'string' && location) {
    return {location, origin: 'public', label: 'public delivery', trace: [{origin: 'public', status: 200}]};
  }
  return {status, trace: [{origin: 'public', status}]};
}
