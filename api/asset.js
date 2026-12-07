import {incrementResourceCount} from '../lib/resource-counter.js';
import {gunzipSync} from 'node:zlib';
import downloadAudio from './download-audio.js';
import {detectAudio,isApprovedAudioId,audioFilename} from '../lib/audio-core.js';
const MAX=4*1024*1024,REDIRECTS=new Set([301,302,303,307,308]);
class AssetError extends Error{constructor(status,message){super(message);this.status=status}}
function validateCDN(value,id){
 let u;
 try{if(typeof value!=='string'||value.length>8192)throw Error();u=new URL(value)}catch{throw new AssetError(502,'Invalid Roblox download URL.')}
 const host=u.hostname.toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.port||!(host==='contentdelivery.roblox.com'||/^(?:[a-z0-9-]+\.)+rbxcdn\.com$/i.test(host))){
  console.warn(JSON.stringify({event:'asset_host_rejected',id,host:host.slice(0,253),protocol:u.protocol}));
  throw new AssetError(502,'Unrecognized asset host.');
 }
 return u;
}
async function discard(r){try{await r.body?.cancel()}catch{}}
function statusError(status,source){if(status===401||status===403)return new AssetError(403,'Roblox: access denied ('+status+'). Download requires authorization.');if(status===404)return new AssetError(404,'Roblox: asset not found.');if(status===429)return new AssetError(429,'Roblox rate limit reached. Please try again later.');return new AssetError(502,source+' returned HTTP '+status+'.')}
async function readLimited(r,max=MAX){if(Number(r.headers.get('content-length'))>max){await discard(r);throw new AssetError(413,'File exceeds the download size limit (4 MB).')}if(!r.body)throw new AssetError(502,'Empty asset response.');let n=0,parts=[];const reader=r.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>max){await reader.cancel();throw new AssetError(413,'File exceeds the download size limit (4 MB).')}parts.push(Buffer.from(value))}}finally{reader.releaseLock()}if(!n)throw new AssetError(502,'Empty asset response.');return Buffer.concat(parts)}
async function resolveAsset(id,apiKey,expectedType,signal){
 const endpoint=new URL('https://apis.roblox.com/asset-delivery-api/v1/assetId/'+id);
 if(expectedType==='Audio')endpoint.searchParams.set('expectedAssetType','Audio');
 const headers={'x-api-key':apiKey,'Accept':'application/json','Accept-Encoding':'gzip'};
 if(expectedType==='Audio')headers.AssetType='Audio';
 const r=await fetch(endpoint,{headers,redirect:'manual',signal,cache:'no-store'});
 if(REDIRECTS.has(r.status)){const loc=r.headers.get('location');await discard(r);return validateCDN(loc,id)}
 if(!r.ok){await discard(r);throw statusError(r.status,'Roblox API')}
 const type=(r.headers.get('content-type')||'').toLowerCase();
 if(!type.includes('json')&&!type.includes('text/plain')){await discard(r);throw new AssetError(502,'Roblox did not provide a JSON asset location.')}
 let j;try{j=JSON.parse((await readLimited(r,256*1024)).toString('utf8'))}catch(e){if(e instanceof AssetError)throw e;throw new AssetError(502,'Invalid Roblox asset response.')}
 if(j?.errors?.length){const code=Number(j.errors[0]?.code);if([401,403,404,429].includes(code))throw statusError(code,'Roblox API');throw new AssetError(502,'Roblox returned an asset resolution error.')}
 const candidates=[j?.location,...(Array.isArray(j?.locations)?j.locations.map(x=>x?.location):[])].filter(x=>typeof x==='string'&&x.length);
 if(!candidates.length)throw new AssetError(502,'Roblox did not provide an asset location.');
 let last;
 for(const candidate of candidates.slice(0,10)){try{return validateCDN(candidate,id)}catch(e){last=e}}
 throw last;
}
async function downloadCDN(initial,id,signal){
 let u=initial;
 for(let hop=0;hop<=4;hop++){
  u=validateCDN(u.href,id);
  const r=await fetch(u,{headers:{'Accept-Encoding':'gzip','Accept':'*/*'},redirect:'manual',signal,cache:'no-store'});
  if(REDIRECTS.has(r.status)){const next=r.headers.get('location');await discard(r);if(!next||hop===4)throw new AssetError(502,'Invalid or excessive Roblox CDN redirects.');let target;try{target=new URL(next,u).href}catch{throw new AssetError(502,'Invalid Roblox CDN redirect.')}u=validateCDN(target,id);continue}
  if(!r.ok){await discard(r);throw statusError(r.status,'Roblox CDN')}
  const ct=(r.headers.get('content-type')||'').toLowerCase();
  if(ct.includes('text/html')||ct.includes('application/json')||ct.includes('application/problem+json')){await discard(r);throw new AssetError(502,'Roblox CDN returned an error instead of a file.')}
  let data=await readLimited(r);
  if(data[0]===31&&data[1]===139){try{data=gunzipSync(data,{maxOutputLength:MAX})}catch{throw new AssetError(502,'Roblox returned an invalid or oversized compressed asset.')}}
  if(!data.length||data.subarray(0,100).toString('utf8').trimStart().toLowerCase().startsWith('<!doctype html'))throw new AssetError(502,'Invalid asset file.');
  return {data,host:u.hostname,contentType:ct};
 }
 throw new AssetError(502,'Too many Roblox CDN redirects.');
}
function isAllowedHostname(hostname){
 if(!hostname||typeof hostname!=='string')return false;
 const h=hostname.toLowerCase();
 // Custom domains and common project aliases
 if(h==='rbxdl.vercel.app'||h==='rbxdl-thedulcanzzz-1924s-projects.vercel.app')return true;
 // Any Vercel deployment for this project (preview + production hashes)
 if(h.endsWith('-thedulcanzzz-1924s-projects.vercel.app'))return true;
 if(h.endsWith('.vercel.app')&&h.includes('rbxdl'))return true;
 return false;
}
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const fail=(s,error)=>res.status(s).json({error});
 if(req.method!=='POST'){res.setHeader('Allow','POST');return fail(405,'POST required')}
 const apiKey=process.env.ROBLOX_API_KEY?.trim(),secret=process.env.TURNSTILE_SECRET_KEY;
 if(!apiKey||!secret||!process.env.TURNSTILE_SITE_KEY)return fail(503,'Server authorization is not configured.');
 let body=req.body;try{if(typeof body==='string')body=JSON.parse(body)}catch{return fail(400,'Invalid JSON request')}
 const {id,token,expectedType}=body||{};
 if(typeof id!=='string'||!/^\d{1,20}$/.test(id)||/^0+$/.test(id))return fail(400,'Invalid asset ID.');
 if(typeof token!=='string'||!token||token.length>2048)return fail(400,'Missing or invalid Cloudflare token. Click Retry check.');
 if(expectedType&&expectedType!=='Audio')return fail(400,'Invalid asset type.');
 if(expectedType==='Audio'){
  // Use anonymous public delivery first; credentialed fallback remains explicitly authorized.
  req.body={audioId:id,token,ctx:body?.ctx,places:body?.places};
  return downloadAudio(req,res);
 }
 const start=Date.now();
 try{
  const vr=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret,response:token}),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!vr.ok)return fail(502,'Cloudflare unavailable.');
  const verify=await vr.json();
  if(!verify.success||verify.action!=='asset_download'||!isAllowedHostname(verify.hostname))return fail(403,'Cloudflare verification failed. Click Retry check.');
  const signal=AbortSignal.timeout(25000);
  const location=await resolveAsset(id,apiKey,expectedType,signal);
  const {data,host,contentType}=await downloadCDN(location,id,signal);
  const audio=detectAudio(data,contentType);
  if(expectedType==='Audio'&&!audio)throw new AssetError(415,'The returned file is not a supported audio format.');
  if(audio&&!isApprovedAudioId(id,process.env.RBXDL_APPROVED_AUDIO_IDS))throw new AssetError(403,'This audio is not approved for download.');
  console.info(JSON.stringify({event:'asset_download_ok',id,host,bytes:data.length,ms:Date.now()-start}));
  await incrementResourceCount();
  res.setHeader('Content-Type',audio?.mime||'application/octet-stream');if(audio)res.setHeader('Content-Disposition','attachment; filename="'+audioFilename('',id,audio.extension)+'"');res.setHeader('Content-Length',String(data.length));return res.status(200).send(data)
 }catch(e){const status=e instanceof AssetError?e.status:['TimeoutError','AbortError'].includes(e?.name)?504:502;console.warn(JSON.stringify({event:'asset_download_failed',id,status,ms:Date.now()-start}));return fail(status,e instanceof AssetError?e.message:status===504?'Roblox request timed out.':'Asset service unavailable.')}
}
