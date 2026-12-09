// Dulcan RBXDL — public audio metadata and delivery.
// Experience-specific access is handled separately using approved server credentials.
const UA = 'Dulcan-RBXDL';
const MAX_JSON = 256 * 1024;

async function json(url, signal, allowDeliveryRedirect = false) {
  const r = await fetch(url, {
    headers: {Accept: 'application/json', 'User-Agent': UA},
    cache: 'no-store', redirect: allowDeliveryRedirect ? 'manual' : 'error', signal
  });
  if (allowDeliveryRedirect && [301,302,303,307,308].includes(r.status)) {
    const redirect = r.headers.get('location');
    try { await r.body?.cancel(); } catch {}
    return redirect ? {redirect} : {status: 502};
  }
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

// Only URLs returned by Roblox public delivery, using its existing CDN trust boundary.
export function trustedDeliveryURL(value) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !(u.hostname === 'contentdelivery.roblox.com' || /^(?:[a-z0-9-]+\.)+rbxcdn\.com$/i.test(u.hostname))) return null;
    return u.href;
  } catch { return null; }
}

export async function resolve(id, signal, budgetMs = 7000) {
  const budget = AbortSignal.timeout(budgetMs);
  const requestSignal = signal ? AbortSignal.any([signal, budget]) : budget;
  let r;
  try {
    r = await json('https://assetdelivery.roblox.com/v2/assetId/' + id, requestSignal, true);
  } catch (e) {
    if (signal?.aborted) throw e;
    const status = budget.aborted ? 408 : 502;
    return {status, trace: [{origin: 'public', status}]};
  }
  const j = r.data;
  const errorCode = Number(j?.errors?.[0]?.code);
  let status = r.status || ([401,403,404,429].includes(errorCode) ? errorCode : errorCode >= 500 && errorCode <= 599 ? errorCode : 0);
  const type = assetType(j?.assetTypeId);
  if (!status && !j?.errors?.length) {
    const raw = [r.redirect, ...(Array.isArray(j?.locations) ? j.locations.slice(0,10).map(x=>x?.location) : []), j?.location];
    const locations = [...new Set(raw.map(trustedDeliveryURL).filter(Boolean))].slice(0,3);
    if (locations.length) {
      if (type !== null && type !== 3) return {status:415,trace:[{origin:'public',status:415}]};
      return {location:locations[0],locations,assetTypeId:type,origin:'public',label:'public delivery',trace:[{origin:'public',status:200}]};
    }
    status = 502;
  }
  status ||= j?.errors?.length ? 403 : 502;
  return {status,trace:[{origin:'public',status}]};
}


const ID = /^[1-9]\d{0,19}$/;
export function contextTokens(values) {
  const out = new Set();
  for (const raw of (Array.isArray(values) ? values : [values]).slice(0, 12)) {
    if (typeof raw !== 'string' && typeof raw !== 'number') continue;
    for (const part of String(raw).slice(0, 2048).split(',').slice(0, 6)) {
      const v = part.trim();
      if (ID.test(v)) { out.add('p:' + v); }
      else {
        const m = v.match(/^(p|place|u|user|g|group|universe|uni):?([1-9]\d{0,19})$/i);
        if (m) {
          const key = {p:'p',place:'p',u:'u',user:'u',g:'g',group:'g',universe:'uni',uni:'uni'}[m[1].toLowerCase()];
          out.add(key + ':' + m[2]);
        } else {
          try {
            const u = new URL(v);
            if (u.protocol === 'https:' && !u.username && !u.password &&
                (u.hostname === 'roblox.com' || u.hostname.endsWith('.roblox.com'))) {
              const game = u.pathname.match(/^\/(?:games|experiences)\/([1-9]\d{0,19})(?:\/|$)/i);
              if (game) out.add('p:' + game[1]);
            }
          } catch {}
        }
      }
      if (out.size >= 6) return [...out];
    }
  }
  return [...out];
}

// Expand only operator-configured contexts. No public user/group graph crawling.
// RBXDL_AUTHORIZED_CONTEXTS example: {"u:123":["456"],"g:789":["456"],"uni:321":["456"]}
// RBXDL_APPROVED_PLACE_IDS example: 456,987
export function expandContext(values, signal) {
  if (signal?.aborted) throw signal.reason;
  const approved = new Set(String(process.env.RBXDL_APPROVED_PLACE_IDS || '')
    .split(/[\s,]+/).filter(v => ID.test(v)));
  let configured = {};
  try {
    const parsed = JSON.parse(process.env.RBXDL_AUTHORIZED_CONTEXTS || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) configured = parsed;
  } catch {}
  const places = new Set();
  for (const token of contextTokens(values)) {
    const list = token.startsWith('p:') ? [token.slice(2)] :
      Object.hasOwn(configured, token) && Array.isArray(configured[token]) ? configured[token] : [];
    for (const place of list.slice(0, 6)) {
      const id = String(place);
      if (ID.test(id) && approved.has(id)) places.add(id);
      if (places.size >= 6) return [...places];
    }
  }
  return [...places];
}
