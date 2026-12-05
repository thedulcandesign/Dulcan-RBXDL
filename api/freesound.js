const SEARCH='https://freesound.org/apiv2/search/';
function safeURL(value,hosts){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.includes(u.hostname)?u.href:null}catch{return null}}
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const fail=(s,error)=>res.status(s).json({error});
 if(req.method!=='GET'){res.setHeader('Allow','GET');return fail(405,'GET required');}
 const key=process.env.FREESOUND_API_KEY?.trim();if(!key)return fail(503,'Freesound is not configured.');
 const q=typeof req.query?.q==='string'?req.query.q.trim():'';
 if(q.length<2||q.length>100||/[\x00-\x1f\x7f]/.test(q))return fail(400,'Enter 2–100 characters.');
 const url=new URL(SEARCH);
 url.searchParams.set('query',q);
 url.searchParams.set('page_size','8');
 url.searchParams.set('fields','id,name,username,url,license,duration,previews');
 url.searchParams.set('filter','is_explicit:false');
 try{
  const r=await fetch(url,{headers:{Authorization:'Token '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok){await r.body?.cancel();return fail(r.status===429?429:r.status===401||r.status===403?503:502,r.status===429?'Freesound request limit reached. Try later.':r.status===401||r.status===403?'Freesound credentials are not accepted.':'Freesound search unavailable.');}
  const j=await r.json();if(!Array.isArray(j.results))return fail(502,'Invalid Freesound response.');
  const results=j.results.slice(0,8).filter(x=>Number.isSafeInteger(x.id)&&x.id>0).map(x=>({id:x.id,name:String(x.name||'Sound').slice(0,180),creator:String(x.username||'Unknown').slice(0,100),duration:Number.isFinite(x.duration)?x.duration:null,license:String(x.license||'Unknown').slice(0,200),url:safeURL(x.url,['freesound.org','www.freesound.org']),preview:safeURL(x.previews?.['preview-hq-mp3']||x.previews?.['preview-hq-ogg'],['cdn.freesound.org','freesound.org','www.freesound.org'])})).filter(x=>x.url);
  return res.status(200).json({source:'Freesound',results});
 }catch(e){return fail(e?.name==='TimeoutError'||e?.name==='AbortError'?504:502,'Freesound unavailable. Try again later.');}
}