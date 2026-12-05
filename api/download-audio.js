// Anonymous delivery only. No Roblox cookies, keys or alternate routes.
import {gunzipSync} from 'node:zlib';

const LIMIT = 4 * 1024 * 1024;
const REDIRECT = new Set([301,302,303,307,308]);
class DownloadError extends Error {
  constructor(status,message){ super(message); this.status=status; }
}
function reject(status,message){ throw new DownloadError(status,message); }
async function discard(r){ try { await r.body?.cancel(); } catch {} }
function cdn(value,base){
  let u;
  try { u = base ? new URL(value,base) : new URL(value); }
  catch { reject(502,'Roblox returned an invalid download URL.'); }
  if(u.protocol!=='https:' || u.username || u.password || u.port ||
    !/^(?:[a-z0-9-]+\.)+rbxcdn\.com$/i.test(u.hostname)){
    reject(502,'Roblox returned an unrecognized download host.');
  }
  return u;
}
function upstreamError(status){
  if(status===401||status===403) reject(403,'Roblox requires authentication or does not grant public download access.');
  if(status===404) reject(404,'Audio not found or not available for public download.');
  if(status===429) reject(429,'Roblox rate limit reached. Try again later.');
  reject(502,'Roblox delivery returned HTTP '+status+'.');
}
async function bytes(r,max){
  if(Number(r.headers.get('content-length'))>max){
    await discard(r); reject(413,'File exceeds the 4 MB download limit.');
  }
  if(!r.body) reject(502,'Empty Roblox response.');
  const reader=r.body.getReader(),parts=[]; let n=0;
  try {
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      n+=value.byteLength;
      if(n>max){ await reader.cancel(); reject(413,'File exceeds the download limit.'); }
      parts.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  if(!n) reject(502,'Empty Roblox response.');
  return Buffer.concat(parts,n);
}
function allowedHostname(h){
  // Same production alias and project preview naming as the main app.
  return typeof h==='string' && (
    h==='rbxdl.vercel.app' ||
    /^rbxdl(?:-[a-z0-9-]+)?-thedulcanzzz-1924s-projects\.vercel\.app$/i.test(h)
  );
}
export default async function(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=(s,error)=>res.status(s).json({error});
  if(req.method!=='POST'){res.setHeader('Allow','POST');return fail(405,'POST required.');}
  let body=req.body;
  try{if(typeof body==='string')body=JSON.parse(body);}catch{return fail(400,'Invalid JSON.');}
  const {audioId,token}=body||{};
  if(typeof audioId!=='string'||!/^[1-9]\d{0,19}$/.test(audioId))return fail(400,'Invalid audio ID.');
  if(typeof token!=='string'||!token||token.length>2048)return fail(400,'Verification required.');
  const secret=process.env.TURNSTILE_SECRET_KEY;
  if(!secret)return fail(503,'Verification is not configured.');
  try{
    const vr=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',body:new URLSearchParams({secret,response:token}),redirect:'error',
      signal:AbortSignal.timeout(8000)
    });
    if(!vr.ok)reject(502,'Verification service unavailable.');
    const v=await vr.json();
    if(!v.success||v.action!=='asset_download'||!allowedHostname(v.hostname))reject(403,'Verification failed. Retry.');
    const signal=AbortSignal.timeout(20000);
    const opts={redirect:'manual',cache:'no-store',signal};
    const r=await fetch('https://assetdelivery.roblox.com/v2/assetId/'+audioId,{
      ...opts,headers:{Accept:'application/json'}
    });
    if(!r.ok){await discard(r);upstreamError(r.status);}
    let j;
    try{j=JSON.parse((await bytes(r,256*1024)).toString('utf8'));}
    catch(e){if(e instanceof DownloadError)throw e;reject(502,'Invalid Roblox delivery response.');}
    if(j?.errors?.length){
      const status=Number(j.errors[0]?.code);
      if([401,403,404,429].includes(status))upstreamError(status);
      reject(403,'Roblox did not grant anonymous download access.');
    }
    if(j.assetTypeId!=null&&Number(j.assetTypeId)!==3)reject(415,'The requested asset is not audio.');
    const location=j.locations?.[0]?.location;
    if(typeof location!=='string'||!location)reject(404,'No public download location returned.');
    let u=cdn(location),data;
    for(let hop=0;hop<=3;hop++){
      const file=await fetch(u,opts);
      if(REDIRECT.has(file.status)){
        const next=file.headers.get('location');await discard(file);
        if(!next||hop===3)reject(502,'Invalid CDN redirect.');
        u=cdn(next,u);continue;
      }
      if(!file.ok){await discard(file);upstreamError(file.status);}
      data=await bytes(file,LIMIT);break;
    }
    if(!data)reject(502,'No audio received.');
    if(data[0]===31&&data[1]===139){
      try{data=gunzipSync(data,{maxOutputLength:LIMIT});}
      catch{reject(415,'Invalid or oversized compressed audio.');}
    }
    // Ogg container plus Vorbis/Opus identification packet, not merely an extension.
    if(data.length<28||data.toString('ascii',0,4)!=='OggS'||data[4]!==0)
      reject(415,'The original is not OGG. Use the existing converter for supported formats.');
    const first=27+data[26];
    if(first>=data.length||!(
      data.toString('ascii',first,first+8)==='OpusHead'||
      (data[first]===1&&data.toString('ascii',first+1,first+7)==='vorbis')
    ))reject(415,'Unsupported OGG audio codec.');
    res.setHeader('Content-Type','audio/ogg');
    res.setHeader('Content-Disposition','attachment; filename="roblox_audio_'+audioId+'.ogg"');
    res.setHeader('Content-Length',String(data.length));
    return res.status(200).send(data);
  }catch(e){
    const status=e instanceof DownloadError?e.status:['TimeoutError','AbortError'].includes(e?.name)?504:502;
    return fail(status,e instanceof DownloadError?e.message:status===504?'Roblox request timed out.':'Audio service unavailable.');
  }
}
