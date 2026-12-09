import {inspectAnimation,lookupEmote} from './emote.js?v=14';
const $=id=>document.getElementById(id);const tags=(id,s)=>$(id).innerHTML=s.split('|').map(x=>'<span>'+x+'</span>').join('');tags('hero-tags','Models|Audio|Animations|Images|Decals|Mesh Parts|Accessories|Plugins|+ more');tags('types','Image|TShirt|Audio|Mesh|Model|Shirt|Pants|Decal|Head|Face|Gear|Badge|Animation|Hat|Torso|RightArm|LeftArm|Package|GamePass|Plugin|MeshPart|HairAccessory|FaceAccessory|NeckAccessory|ShoulderAccessory|FrontAccessory|BackAccessory|WaistAccessory|EarAccessory|EyeAccessory|EmoteAnimation|Video|TShirtAccessory|ShirtAccessory|PantsAccessory|JacketAccessory|SweaterAccessory|ShortsAccessory|DressSkirtAccessory|FontFamily|EyebrowAccessory|EyelashAccessory|DynamicHead');$('feature-grid').innerHTML=[['bolt','Instant download','Save local demo files in seconds.'],['shield','Secure by design','Verification-ready workflow.'],['cubes','All asset types','Designed for diverse creator resources.'],['star','100% Ad-Free with Key','Planned premium access.'],['globe','No install needed','Works in your browser.'],['code','Developer-friendly','Local mesh preview and OBJ export.']].map(([i,t,d])=>'<article class="tile"><i class="fa-solid fa-'+i+'"></i><h3>'+t+'</h3><p>'+d+'</p></article>').join('');$('steps').innerHTML=['Find your Asset ID','Paste it in','Save your file','Use it anywhere'].map((x,i)=>'<article class="tile"><div class="eyebrow">0'+(i+1)+'</div><h3>'+x+'</h3></article>').join('');$('menu').onclick=()=>$('links').classList.toggle('open');document.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>{$('info-text').textContent=b.dataset.info;$('info').showModal()});
let token='',widget=null,config={},busy=false,current=null,url=null,cloudBusy=false;const input=$('asset');
function normalizeID(value){const s=value.trim();const m=s.match(/^(?:rbxassetid:\/\/)?(\d{1,20})$/i);if(m)return m[1];try{const u=new URL(s);if(u.protocol==='https:'&&(u.hostname==='roblox.com'||u.hostname.endsWith('.roblox.com'))){const n=u.searchParams.get('id')||u.pathname.match(/\/(?:catalog|library|asset|store\/asset)\/(\d{1,20})(?:\/|$)/)?.[1];if(n&&/^\d{1,20}$/.test(n))return n}}catch{}return ''}

/* ---- contexto de place: la entrega de audio se autoriza por experiencia --- */
const PLACE_KEY='rbxdl:place:';
const validPlace=p=>/^[1-9]\d{0,19}$/.test(String(p||''));
function contextTokens(){
 const out=new Set();
 const push=(value,prefix='')=>{
  for(const raw of String(value||'').split(',').slice(0,6)){
   let s=raw.trim();if(!s)continue;
   if(prefix&&validPlace(s))s=prefix+':'+s;
   if(/^(?:(?:p|place|u|user|g|group|universe|uni):?[1-9]\d{0,19}|[1-9]\d{0,19})$/i.test(s)){out.add(s);continue}
   try{const u=new URL(s);if(u.protocol==='https:'&&(u.hostname==='roblox.com'||u.hostname.endsWith('.roblox.com'))&&/^\/(?:games|experiences)\/[1-9]\d{0,19}(?:\/|$)/i.test(u.pathname))out.add(s)}catch{}
  }
 };
 push($('audio-place')?.value);
 try{const qs=new URLSearchParams(location.search);
  for(const [k,p] of Object.entries({place:'p',placeId:'p',game:'p',gameId:'p',user:'u',userId:'u',group:'g',groupId:'g',universe:'uni',universeId:'uni',ctx:''}))for(const v of qs.getAll(k))push(v,p)
 }catch{}
 try{push(localStorage.getItem(PLACE_KEY+normalizeID(input.value)))}catch{}
 return [...out].slice(0,6);
}
function ensurePlaceField(){
 if($('audio-place'))return;const anchor=$('public-audio-download');if(!anchor)return;
 const wrap=document.createElement('div');wrap.id='audio-place-wrap';wrap.style.cssText='margin-top:8px;display:flex;gap:6px;align-items:center';
 const field=document.createElement('input');field.id='audio-place';field.setAttribute('aria-label','Authorized experience context');field.autocomplete='off';
 field.placeholder='p:ID, u:ID, g:ID, uni:ID, game URL';field.style.cssText='flex:1;min-width:0;padding:6px;border-radius:6px;border:1px solid #2e3140;background:#0e0f12;color:#e8e8e8;font:12px monospace';
 try{field.value=localStorage.getItem(PLACE_KEY+normalizeID(input.value))||''}catch{}
 wrap.append(field);anchor.insertAdjacentElement('afterend',wrap)
}
function recordarPlace(r){
 const p=r.headers.get('X-RBXDL-Place'),id=normalizeID(input.value);if(!validPlace(p)||!id)return;
 let prev=[];try{prev=String(localStorage.getItem(PLACE_KEY+id)||'').split(',').filter(Boolean)}catch{}
 const list=[p,...prev.filter(x=>x!==p&&x!=='p:'+p)].slice(0,6);
 try{localStorage.setItem(PLACE_KEY+id,list.join(','))}catch{}
 const f=$('audio-place');if(f)f.value=list.join(',');
}
// Reveal the optional place field only when an audio request needs it.

let verificationTimer=null,verificationGeneration=0,lastAssetID=normalizeID(input.value),verificationState='waiting',configReady=false,configLoading=false;
let autoTimer=null,autoGeneration=0,autoAttempted='',detectedAudio=null;
let sourceController=null;
async function detectAudioMetadata(id){
 const isAudio=info=>info&&(/^(audio|sound|3)$/i.test(String(info.type||''))||Number(info.assetTypeId)===3||/^(audio|sound)$/i.test(String(info.kind||'')));
 const meta=fetch('/api/metadata?id='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(r=>r.ok?r.json():null).catch(()=>null);
 const alternate=lookupEmote(id).catch(()=>null);
 const results=await Promise.all([meta,alternate]);
 return results.find(isAudio)||null;
}
async function detectSource(id){
 const panel=$('source-panel');if(!panel)return;
 sourceController?.abort();
 const controller=new AbortController();sourceController=controller;
 const generation=autoGeneration;
 const active=()=>generation===autoGeneration&&normalizeID(input.value)===id&&!controller.signal.aborted;
 panel.hidden=false;panel.textContent='Checking public audio source…';
 try{
  const qs=new URLSearchParams({id,ctx:contextTokens().join(',')});
  const r=await fetch('/api/audio-detect?'+qs,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
  const j=await r.json();if(!active())return;
  if(!r.ok)throw Error(j.error||'Source unavailable');
  const title=document.createElement('strong');title.textContent=j.name||('Audio '+id);title.style.display='block';
  const line=document.createElement('span');line.textContent=(j.creator?.type==='Group'?'Group: ':'Creator: ')+(j.creator?.name||'Unknown')+(j.duration?' · '+j.duration+'s':'')+(j.origin?' · '+j.origin:'');
  panel.replaceChildren(title,line);
  if(!j.playable){const note=document.createElement('em');note.style.display='block';note.textContent='Public delivery not confirmed. An explicitly authorized context may be used with approved server credentials.';panel.append(note);ensurePlaceField()}
 }catch(e){if(active())panel.textContent=e.message}
 finally{if(sourceController===controller)sourceController=null}
}
function scheduleAudioDetection(){
 clearTimeout(autoTimer);
 const generation=++autoGeneration,id=normalizeID(input.value);
 sourceController?.abort();sourceController=null;
 detectedAudio=null;autoAttempted='';
 const panel=$('source-panel');if(panel){panel.hidden=true;panel.textContent='';}
 if(!/^[1-9]\d{0,19}$/.test(id))return;
 autoTimer=setTimeout(async()=>{
  try{
   const info=await detectAudioMetadata(id);
   if(generation!==autoGeneration||normalizeID(input.value)!==id||!info)return;
   detectedAudio={id,kind:'Audio',assetTypeId:3,name:info.name||'Audio '+id};
   ensurePlaceField();detectSource(id);
   if(!busy&&!cloudBusy)$('expected-type').value='Audio';
   check();maybeAutoAudio();
  }catch{}
 },700);
}
function maybeAutoAudio(){
 const id=normalizeID(input.value);
 if(!detectedAudio||detectedAudio.id!==id||autoAttempted===id||busy||cloudBusy||!config.enabled||!token)return;
 autoAttempted=id;
 $('download-form').requestSubmit();
}
function check(){
 const idOk=!!normalizeID(input.value),keyOk=!!config.robloxConfigured||detectedAudio?.id===normalizeID(input.value)||$('expected-type').value==='Audio',locked=busy||cloudBusy;
 if($('cloud-convert'))$('cloud-convert').disabled=locked||!token||!config.cloudConvertConfigured||!current||current.blob.size>2*1024*1024;
 input.disabled=locked;
 const download=$('download');download.disabled=locked||!config.enabled||!idOk||!keyOk||!token;
 const publicAudio=$('public-audio-download');
 if(publicAudio)publicAudio.disabled=locked||!config.enabled||!idOk||!token;
 const listen=$('listen-audio');if(listen)listen.disabled=locked||!config.enabled||!idOk||!token;
 const label=busy?'Downloading…':idOk&&config.enabled&&keyOk&&!token?'Verifying…':'Download';
 if(download.dataset.label!==label){download.dataset.label=label;download.textContent=label;if(label==='Download'){const icon=document.createElement('i');icon.className='fa-solid fa-arrow-down';icon.setAttribute('aria-hidden','true');download.append(' ',icon);}}
 $('download-hint').textContent=!idOk?'Enter a valid asset ID or Roblox asset URL.':!keyOk?'Roblox server authorization is not configured.':!token?'Waiting for verification.':'Ready to download authorized asset '+normalizeID(input.value)+'.';
 $('verification-recovery').hidden=verificationState!=='error'||locked;
 const status=$('public-audio-status');
 if(status){status.textContent=locked?'Processing request…':!configReady?'Checking server configuration…':!config.enabled?'Turnstile is not configured for this deployment. Set its site key and secret in the Vercel environment.':verificationState==='error'?'Verification failed. Retry below; check that the current hostname is allowed by Turnstile.':!idOk?'Enter a valid Roblox asset ID.':!token?'Waiting for Cloudflare verification…':'Verification passed. Ready to request audio.';if(!configReady&&verificationState==='error')status.textContent='Could not load configuration. Use Retry verification.';}

}
function verificationStatus(state,message){verificationState=state;$('verify').textContent=message;check()}
function queueVerification(delay=450,allowBusy=false){
 clearTimeout(verificationTimer);const generation=++verificationGeneration;token='';
 verificationStatus('waiting','Verifying security…');
 if(!configReady||!config.enabled)return;
 verificationTimer=setTimeout(()=>{if(generation!==verificationGeneration)return;if(cloudBusy||(busy&&!allowBusy))return;
  if(!window.turnstile){verificationStatus('error','Verification unavailable. Retry or reload.');return}
  try{
   if(widget!==null){window.turnstile.remove(widget);widget=null;}
   $('turnstile').replaceChildren();
   const active=()=>generation===verificationGeneration;
   widget=window.turnstile.render('#turnstile',{sitekey:config.sitekey,theme:'dark',appearance:'interaction-only',execution:'render',retry:'auto','retry-interval':4000,'refresh-expired':'auto','refresh-timeout':'auto',action:'asset_download',
   callback:t=>{if(!active())return;token=t;verificationStatus('passed','Verification passed');maybeAutoAudio();},
   'expired-callback':()=>{if(!active())return;token='';verificationStatus('waiting','Renewing verification…');},
   'error-callback':()=>{if(!active())return;token='';verificationStatus('error','Verification retrying automatically.');},
   'timeout-callback':()=>{if(!active())return;token='';verificationStatus('error','Verification timed out.');},
   'unsupported-callback':()=>{if(!active())return;token='';verificationStatus('error','Browser verification unsupported.');}});
  }catch(e){if(generation===verificationGeneration)verificationStatus('error','Could not start verification. Retry.');}
 },delay);
}
async function start(){if(configLoading)return;configLoading=true;try{const r=await fetch('/api/config',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('Configuration unavailable');config=await r.json();configReady=true;$('roblox-status').textContent=config.robloxConfigured?'Server key configured':'Server key unavailable';$('service-mode').textContent=config.enabled?'Live authorized downloads':'Remote downloads unavailable';if(config.enabled)queueVerification(0);else verificationStatus('error','Remote verification is not configured.');}catch(e){configReady=false;verificationStatus('error','Remote verification unavailable. Retry.');}finally{configLoading=false;check();}}
window.addEventListener('load',()=>{start();scheduleAudioDetection();});
$('retry').onclick=()=>{if(configReady&&config.enabled)queueVerification(0);else start();};
input.addEventListener('input',()=>{const n=normalizeID(input.value);if(n&&input.value!==n)input.value=n;if(n!==lastAssetID){lastAssetID=n;$('audio-place-wrap')?.remove();clearAudioListen();$('asset-inspection').hidden=true;$('emote-info').hidden=true;$('expected-type').value='';$('error-text').textContent='';if(!$('error').hidden)state('');scheduleAudioDetection();queueVerification(450)}else check();});
function state(s){for(const x of ['loading','error','result'])$(x).hidden=x!==s}
function error(e){$('error-text').textContent=e.message||String(e);state('error')}

const countKey='rbxdl-remote-loads-v1';
let personalLoads=0,globalLoads=null;
try{const n=Number(localStorage.getItem(countKey));if(Number.isSafeInteger(n)&&n>=0)personalLoads=n;}catch{}
function paintCounts(){
 $('personal-count').textContent=personalLoads.toLocaleString();
 $('big-count').textContent=globalLoads===null?'—':globalLoads.toLocaleString();
 $('global-count').textContent=$('big-count').textContent;
}
async function refreshGlobalCount(){
 try{const r=await fetch('/api/resource-count',{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error();const j=await r.json();if(!Number.isSafeInteger(j.total)||j.total<0)throw Error();globalLoads=j.total;$('counter-status').textContent='Updated from all visitors.';}
 catch{$('counter-status').textContent=globalLoads===null?'Global counter not connected.':'Global total temporarily unavailable.';}
 paintCounts();
}
function registerPersonalLoad(){
 try{const n=Number(localStorage.getItem(countKey));if(Number.isSafeInteger(n)&&n>=0)personalLoads=Math.max(personalLoads,n);}catch{}
 personalLoads++;try{localStorage.setItem(countKey,String(personalLoads));}catch{}
 paintCounts();refreshGlobalCount();
}
paintCounts();refreshGlobalCount();
window.addEventListener('storage',e=>{if(e.key===countKey){const n=Number(e.newValue);if(Number.isSafeInteger(n)&&n>=0){personalLoads=n;paintCounts();}}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshGlobalCount();});

function save(blob,name){const u=URL.createObjectURL(blob),link=document.createElement('a');link.href=u;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(u),2000);}
async function identify(blob,name){const b=new Uint8Array(await blob.slice(0,64).arrayBuffer()),t=new TextDecoder().decode(b),lower=name.toLowerCase();if(/^version [1-7]\.\d\d/.test(t))return 'mesh';if(t.startsWith('glTF'))return 'glb';if(t.startsWith('Kaydara FBX')||lower.endsWith('.fbx'))return 'fbx';if(t.startsWith('OggS'))return 'ogg';if(t.startsWith('fLaC'))return 'flac';if(t.slice(4,8)==='ftyp'&&/^(audio\/mp4|audio\/x-m4a)$/i.test(blob.type))return 'm4a';if(b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3&&blob.type==='audio/webm')return 'webm';if(t.startsWith('RIFF')&&t.slice(8,12)==='WAVE')return 'wav';if(t.startsWith('ID3')||(b[0]===255&&(b[1]&224)===224))return 'mp3';if(b[0]===137&&t.slice(1,4)==='PNG')return 'png';if(b[0]===255&&b[1]===216)return 'jpg';if(t.startsWith('GIF8'))return 'gif';if(t.startsWith('RIFF')&&t.slice(8,12)==='WEBP')return 'webp';if(t.slice(4,8)==='ftyp')return 'mp4';if(t.startsWith('<roblox!'))return 'rbxm';if(t.trimStart().startsWith('<roblox')||lower.endsWith('.rbxmx'))return 'rbxmx';if(lower.endsWith('.obj'))return 'obj';return 'bin'}
function safeBase(name,fallback='asset'){const s=String(name||'').normalize('NFC').replace(/[^\S\r\n]+/g,' ').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,160).replace(/[. ]+$/g,'');return !s||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s)?fallback:s}
function isImage(ext){return ['png','jpg','gif','webp'].includes(ext)}
function fileBase(name){return safeBase(String(name||'').replace(/\.(mesh|obj|glb|fbx|rbxm|rbxmx|ogg|mp3|wav|png|jpe?g|gif|webp|mp4|bin)$/i,''))}
async function remoteName(id){try{const r=await fetch('/api/metadata?id='+encodeURIComponent(id),{signal:AbortSignal.timeout(4500),cache:'no-store'});if(r.ok){const j=await r.json();if(typeof j.name==='string'&&j.name.trim())return safeBase(j.name.replace(/\.mesh$/i,''),'asset-'+id)}}catch{}return 'asset-'+id}
let linkedAnimation=null;
function displayEmote(title,message,id=null,linked=null){$('emote-info').hidden=false;$('emote-title').textContent=title;$('emote-text').textContent=message;linkedAnimation=linked;$('emote-linked').hidden=!linked;$('emote-market').hidden=!id;if(id)$('emote-market').href='https://www.roblox.com/catalog/'+encodeURIComponent(id)}
$('emote-linked').onclick=()=>{if(!linkedAnimation||busy||cloudBusy)return;input.value=linkedAnimation;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus()};
async function show(blob,name,remote=false){let ext=await identify(blob,name);const animation=await inspectAnimation(blob,ext);$('animation-note').hidden=!animation.note;$('animation-note').textContent=animation.note||'';if(animation.linked)displayEmote('Animation reference','Linked animation ID: '+animation.linked+'. Select it to check download access.',null,animation.linked);current={blob,name:remote?safeBase(name):fileBase(name),ext};if(url)URL.revokeObjectURL(url);const mime={mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',flac:'audio/flac',m4a:'audio/mp4',webm:'audio/webm',png:'image/png',jpg:'image/jpeg',gif:'image/gif',webp:'image/webp',mp4:'video/mp4'}[ext];if(mime)blob=blob.slice(0,blob.size,mime);if(['wav','ogg','mp3','flac','m4a','webm'].includes(ext)){clearAudioListen();$('emote-info').hidden=true;$('error-text').textContent='';}url=URL.createObjectURL(blob);$('asset-name').textContent=current.name+'.'+ext;$('asset-meta').replaceChildren(...[ext.toUpperCase(),(blob.size/1024).toFixed(1)+' KB','Authorized / local'].map(t=>{let el=document.createElement('span');el.textContent=t;return el}));let mesh=['mesh','obj','glb','fbx'].includes(ext),anim=['keyframe','curve','binary-curve'].includes(animation.kind)||['glb','fbx'].includes(ext),audio=['wav','ogg','mp3','flac','m4a','webm'].includes(ext),image=isImage(ext);$('format-label').hidden=image;$('format').hidden=image;if(image){current.name=fileBase(current.name);$('asset-name').textContent=current.name+'.png';}$('mesh-open').hidden=!mesh;$('anim-open').hidden=!anim;$('audio-preview').hidden=!audio;$('image-preview').hidden=!image;$('audio').pause();$('audio').removeAttribute('src');if(audio)$('audio').src=url;if(image)$('image').src=url;const formats=image?['PNG']:['Original ('+ext.toUpperCase()+')',...(mesh?(ext==='mesh'?['GLB','OBJ-ZIP','OBJ']:['OBJ','GLB']):[]),...(anim&&!mesh?['GLB']:[]),...(audio&&ext!=='wav'?['WAV']:[]),...(audio&&ext!=='mp3'?['MP3']:[])];$('format').replaceChildren(...formats.map((f,i)=>new Option(f,image?(ext==='png'?'original':'PNG'):i===0?'original':f)));$('cloud-tools').hidden=!audio||!config.cloudConvertConfigured;$('cloud-result').hidden=true;$('cloud-status').textContent=audio&&blob.size>2*1024*1024?'Cloud conversion limit: 2 MB. Use local conversion.':'';check();state('result')}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function renewDownloadVerification(){
 queueVerification(0,true);
 const generation=verificationGeneration,deadline=Date.now()+20000;
 while(Date.now()<deadline){
  if(generation!==verificationGeneration)throw Error('Verification interrupted. Try again.');
  if(token&&verificationState==='passed')return;
  await sleep(150);
 }
 throw Error('Verification timed out. Please retry.');
}
async function requestAssetWithRetry(id,expectedType){
 for(let attempt=1;attempt<=3;attempt++){
  if(attempt>1){
   $('loading').querySelector('p').textContent='Requesting a fresh download URL ('+attempt+'/3)…';
   await sleep(350*(attempt-1));
   await renewDownloadVerification();
  }
  const r=await fetch(expectedType==='Audio'?'/api/audio':'/api/asset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(expectedType==='Audio'?{audioId:id,token,ctx:contextTokens()}:{id,token,expectedType,ctx:contextTokens()}),cache:'no-store',signal:AbortSignal.timeout(45000)});
  if(r.ok){if(expectedType==='Audio')recordarPlace(r);return await r.blob();}
  const j=await r.json().catch(()=>({error:'Service returned '+r.status}));
  const message=typeof j.error==='string'?j.error:'Service returned '+r.status;
  const unexpectedHost=/^unrecognized asset host\.?$/i.test(message.trim());
  // Only retry an unexpected delivery hostname; never retry an authorization denial.
  if(unexpectedHost&&r.status!==401&&r.status!==403&&r.status!==429&&attempt<3)continue;
  if(unexpectedHost&&attempt===3)throw Error('Roblox returned an unrecognized download host after 3 attempts. Please try again later.');
  throw Error(message);
 }
 throw Error('Unable to resolve a trusted download URL.');
}
$('download-form').onsubmit=async e=>{
 e.preventDefault();if(busy||cloudBusy||!config.enabled||!token)return;
 const id=normalizeID(input.value);if(!id)return;
 autoAttempted=id;clearAudioListen();$('error-text').textContent='';
  let expectedType=$('expected-type').value;
 $('emote-info').hidden=true;input.value=id;busy=true;check();state('loading');
 $('loading').querySelector('p').textContent='Verifying asset security level';
 try{
  $('loading').querySelector('p').textContent='Detecting asset type…';
  let info=detectedAudio?.id===id?detectedAudio:await lookupEmote(id).catch(()=>null);
  if(info?.assetTypeId===3)expectedType='Audio';
  if(!info){
   try{const r=await fetch('/api/metadata?id='+encodeURIComponent(id),{signal:AbortSignal.timeout(4500),cache:'no-store'});if(r.ok){const j=await r.json();if(/^(audio|sound|3)$/i.test(String(j.type||'')))info={kind:'Audio',assetTypeId:3,name:j.name||'Audio '+id};if(info?.assetTypeId===3)expectedType='Audio'}}catch{}
  }
  if(normalizeID(input.value)!==id)throw Error('Asset ID changed. Please try again.');
  if(expectedType!=='Audio'&&!config.robloxConfigured)throw Error('Roblox server authorization is not configured.');
  $('loading').querySelector('p').textContent=expectedType==='Audio'?'Audio detected · requesting original sound…':'Requesting original asset…';
  let downloaded;
  try{downloaded=await requestAssetWithRetry(id,expectedType)}catch(e){
   if(info?.kind==='Audio'||expectedType==='Audio'){if(/access denied|authorization|access context|placeId|denied delivery|restricted/i.test(e.message)){ensurePlaceField();e=new Error('Roblox denied access to this audio. Check its permissions in Creator Dashboard and enter your authorized experience ID if needed.');} }
   else if(info&&['Emote','Animation'].includes(info.kind))displayEmote(info.kind+' · '+info.name,'Roblox did not deliver the motion file. Marketplace metadata does not grant download access.',id);
   throw e
  }
  await show(downloaded,info?.name||await remoteName(id),true);registerPersonalLoad();
  if(info&&['Emote','Animation'].includes(info.kind)&&$('emote-info').hidden)displayEmote(info.kind+' · '+info.name,'Asset received. Use the available preview or save the original file.',id)
 }
 catch(e){error(e)}
 finally{busy=false;queueVerification(0)}
};
let listenUrl=null;
function clearAudioListen(){
 const a=$('listen-player');if(!a)return;
 a.pause();a.removeAttribute('src');a.load();if(listenUrl)URL.revokeObjectURL(listenUrl);listenUrl=null;
 $('listen-panel').hidden=true;a.hidden=true;$('listen-status').textContent='';$('listen-title').textContent='';
}
const listenButton=$('listen-audio');
if(listenButton){
 listenButton.onclick=async()=>{
  const id=normalizeID(input.value);
  if(busy||cloudBusy||!config.enabled||!token||!/^[1-9]\d{0,19}$/.test(id))return;
  autoAttempted=id;clearAudioListen();$('audio').pause();busy=true;check();state('');$('emote-info').hidden=true;
  const panel=$('listen-panel'),player=$('listen-player'),status=$('listen-status');
  panel.hidden=false;$('listen-title').textContent='Audio '+id;$('listen-store').href='https://create.roblox.com/store/asset/'+id;
  status.textContent='Looking for an available audio preview…';
  try{
   try{const m=await fetch('/api/metadata?id='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(4500)});if(m.ok){const j=await m.json();if(j.type&&!/^(audio|sound|3)$/i.test(String(j.type)))throw Object.assign(Error('This asset is not audio.'),{notAudio:true});if(j.name)$('listen-title').textContent=j.name}}catch(e){if(e.notAudio)throw e}
   const r=await fetch('/api/audio',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({audioId:id,token,preview:true,ctx:contextTokens()}),cache:'no-store',signal:AbortSignal.timeout(40000)});
   if(!r.ok){if(r.status===403)ensurePlaceField();if(r.status===401||r.status===403||r.status===404)throw Error('Roblox did not provide playable public audio. Add the placeId of the experience where it is used, or check the Creator Store preview.');const j=await r.json().catch(()=>({}));throw Error(j.error||'Audio preview unavailable.');}
   recordarPlace(r);
   const blob=await r.blob(),ext=await identify(blob,'audio');const mime={ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',m4a:'audio/mp4',webm:'audio/webm'}[ext];if(!mime)throw Error('Unsupported audio format.');
   listenUrl=URL.createObjectURL(blob.slice(0,blob.size,mime));player.src=listenUrl;player.hidden=false;status.textContent='Audio ready. Press play to listen.';registerPersonalLoad();
   try{await player.play();status.textContent='Audio preview ready.'}catch{}
  }catch(e){status.textContent=e.message||'Audio preview unavailable.'}
  finally{busy=false;queueVerification(0);}
 };
 $('listen-player').addEventListener('error',()=>{if(listenUrl)$('listen-status').textContent='Your browser could not play this audio. Check the Creator Store preview.'});
}
$('public-audio-download').onclick=async()=>{
 const id=normalizeID(input.value);
 if(busy||cloudBusy||!config.enabled||!token||!/^[1-9]\d{0,19}$/.test(id))return;
 autoAttempted=id;clearAudioListen();busy=true;check();state('loading');
 $('emote-info').hidden=true;
 $('loading').querySelector('p').textContent='Checking anonymous public audio delivery…';
 try{
  const r=await fetch('/api/audio',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({audioId:id,token,ctx:contextTokens()}),cache:'no-store',signal:AbortSignal.timeout(40000)
  });
  if(!r.ok){
   if(r.status===403)ensurePlaceField();
   const j=await r.json().catch(()=>({}));
   throw Error(typeof j.error==='string'?j.error:'Audio service returned HTTP '+r.status);
  }
  recordarPlace(r);
  const blob=await r.blob();
  const ext=await identify(blob,'audio');if(!['ogg','mp3','wav','flac','m4a','webm'].includes(ext))throw Error('Unsupported audio format.');
  await show(blob,'roblox_audio_'+id,true);registerPersonalLoad();
  save(blob,'roblox_audio_'+id+'.'+ext);
  $('convert-status').textContent=ext.toUpperCase()+' download started.';
 }catch(e){error(e)}
 finally{busy=false;queueVerification(0);}
};
$('local').onchange=async()=>{try{let f=$('local').files[0];if(!f)return;autoAttempted=normalizeID(input.value);if(f.size>20*1024*1024)throw Error('Local file limit: 20 MB');await show(f,f.name);$('local-status').textContent='Local file loaded';}catch(e){error(e)}};
$('bulk-link').onclick=()=>{const panel=$('local-workbench');panel.open=true;panel.scrollIntoView({behavior:'smooth',block:'nearest'});};$('open-local').onclick=()=>{const panel=$('local-workbench');panel.open=true;$('local').click();};
$('zip').onclick=async()=>{try{let f=[...$('bulk').files];if(!f.length||f.length>500||f.reduce((s,x)=>s+x.size,0)>100*1024*1024)throw Error('Select 1–500 files, up to 100 MB total');$('zip').disabled=true;$('local-status').textContent='Creating ZIP…';let {zipSync}=await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js'),data=Object.create(null);for(let i=0;i<f.length;i++)data[(i+1)+'-'+f[i].name.replace(/[^a-zA-Z0-9._-]/g,'_')]=new Uint8Array(await f[i].arrayBuffer());save(new Blob([zipSync(data,{level:0})],{type:'application/zip'}),'rbxdl-local.zip');$('local-status').textContent='ZIP saved';}catch(e){$('local-status').textContent=e.message}finally{$('zip').disabled=false}};
function wav(buf){let ch=buf.numberOfChannels,n=buf.length,ab=new ArrayBuffer(44+n*ch*2),d=new DataView(ab),s=(o,t)=>[...t].forEach((x,i)=>d.setUint8(o+i,x.charCodeAt(0)));s(0,'RIFF');d.setUint32(4,ab.byteLength-8,true);s(8,'WAVE');s(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,ch,true);d.setUint32(24,buf.sampleRate,true);d.setUint32(28,buf.sampleRate*ch*2,true);d.setUint16(32,ch*2,true);d.setUint16(34,16,true);s(36,'data');d.setUint32(40,n*ch*2,true);let arr=Array.from({length:ch},(_,i)=>buf.getChannelData(i));for(let i=0;i<n;i++)for(let j=0;j<ch;j++)d.setInt16(44+(i*ch+j)*2,Math.max(-1,Math.min(1,arr[j][i]))*32767,true);return new Blob([ab],{type:'audio/wav'})}
$('save').onclick=async()=>{if(!current)return;const src=current;let f=isImage(src.ext)?(src.ext==='png'?'original':'PNG'):$('format').value;$('save').disabled=true;$('convert-status').textContent='Converting…';try{let out=src.blob;if(f==='WAV'||f==='MP3'){let ctx=new AudioContext();try{let decoded=await ctx.decodeAudioData(await out.arrayBuffer());out=f==='WAV'?wav(decoded):await encodeMP3(decoded)}finally{await ctx.close()}}else if(f==='PNG'){let img=await createImageBitmap(out),cv=document.createElement('canvas');cv.width=img.width;cv.height=img.height;cv.getContext('2d').drawImage(img,0,0);img.close();out=await new Promise((r,j)=>cv.toBlob(b=>b?r(b):j(Error('PNG conversion failed')),'image/png'))}else if(f!=='original'){let v=await import('./viewer.js?v=meshquality24');out=await v.convert(src.blob,src.ext,f,src.name)}save(out,src.name+'.'+(isImage(src.ext)?'png':f==='original'?src.ext:f==='OBJ-ZIP'?'zip':f.toLowerCase()));$('convert-status').textContent='Saved'}catch(e){$('convert-status').textContent=e.message}finally{$('save').disabled=false}};
for(let d of document.querySelectorAll('dialog'))d.addEventListener('click',e=>{if(e.target===d){let r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}});$('close-view').onclick=()=>$('viewer').close();async function open(type,useCurrent=true){const src=useCurrent?current:null;$('viewer').showModal();try{let v=await import('./viewer.js?v=meshquality24');v.open(type,!src);if(src)await v.loadAsset(src.blob,src.ext,src.name,true)}catch(e){$('preview-status').textContent='';$('view-error').textContent=e.message||String(e)}}$('mesh-open').onclick=()=>open('mesh');$('anim-open').onclick=()=>open('animation');
if($('mesh-demo')) $('mesh-demo').onclick=()=>open('mesh',false);if($('anim-demo')) $('anim-demo').onclick=()=>open('animation',false);
async function encodeMP3(buf){if(buf.duration>600)throw Error('MP3 conversion limit: 10 minutes');if(buf.numberOfChannels>2)throw Error('MP3 requires mono or stereo audio');const supported=[8000,11025,12000,16000,22050,24000,32000,44100,48000];if(!supported.includes(buf.sampleRate)){let off=new OfflineAudioContext(buf.numberOfChannels,Math.ceil(buf.duration*44100),44100),src=off.createBufferSource();src.buffer=buf;src.connect(off.destination);src.start();buf=await off.startRendering()}const pcm=Array.from({length:buf.numberOfChannels},(_,i)=>buf.getChannelData(i).slice());return await new Promise((resolve,reject)=>{const worker=new Worker('/mp3-worker.js');const timer=setTimeout(()=>{worker.terminate();reject(Error('MP3 encoding timed out'))},120000);const done=()=>{clearTimeout(timer);worker.terminate()};worker.onmessage=e=>{done();if(e.data.error)reject(Error(e.data.error));else resolve(new Blob(e.data.parts,{type:'audio/mpeg'}))};worker.onerror=()=>{done();reject(Error('MP3 encoder could not load'))};worker.postMessage({pcm,rate:buf.sampleRate},pcm.map(x=>x.buffer))})}
$('inspect-asset').onclick=async()=>{const id=normalizeID(input.value),panel=$('asset-inspection');panel.hidden=false;if(!id){panel.textContent='Enter an asset ID first.';return}const btn=$('inspect-asset');btn.disabled=true;panel.textContent='Checking Creator Store metadata…';$('store-link').href='https://create.roblox.com/store/asset/'+id;try{const r=await fetch('/api/metadata?id='+encodeURIComponent(id),{cache:'no-store'}),j=await r.json();if(!r.ok)throw Error(j.error||'Metadata unavailable');panel.textContent=[j.name||'Asset '+id,j.type?'Type: '+j.type:'',j.creator?'Creator: '+j.creator:'',j.duration!=null?'Duration: '+j.duration+' s':'','Creator Store listing found. Download permission is verified separately.'].filter(Boolean).join('\n');if(j.type&&/^(audio|sound|3)$/i.test(j.type))$('expected-type').value='Audio'}catch(e){panel.textContent=e.message+'\nYou can check the asset listing in Creator Store.'}finally{btn.disabled=false}};
$('store-link').addEventListener('click',()=>{const id=normalizeID(input.value);$('store-link').href=id?'https://create.roblox.com/store/asset/'+id:'https://create.roblox.com/store/audio'});

$('cloud-convert').onclick=async()=>{if(cloudBusy||busy||!token||!current||!config.cloudConvertConfigured)return;const src=current,fmt=$('cloud-format').value;if(!['mp3','wav','ogg','flac','m4a'].includes(fmt)||!['mp3','wav','ogg'].includes(src.ext)||src.blob.size>2*1024*1024)return;if(!confirm(window.RBXDL_i18n?.t('Send this audio to CloudConvert? This may consume account credits.')||'Send this audio to CloudConvert? This may consume account credits.'))return;cloudBusy=true;check();$('cloud-result').hidden=true;$('cloud-status').textContent='Submitting conversion…';try{let bytes=new Uint8Array(await src.blob.arrayBuffer()),binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));let r=await fetch('/api/convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,file:btoa(binary),input:src.ext,output:fmt})}),j=await r.json();if(!r.ok)throw Error(j.error||'Conversion request failed');let ticket=j.ticket;for(let i=0;i<60;i++){if(j.status==='finished'){const link=$('cloud-result');link.href=j.url;link.hidden=false;$('cloud-status').textContent='Conversion ready. Link expires within 24 hours.';return}await new Promise(r=>setTimeout(r,2000));r=await fetch('/api/convert?ticket='+encodeURIComponent(ticket),{cache:'no-store'});j=await r.json();if(!r.ok)throw Error(j.error||'Conversion failed');$('cloud-status').textContent='CloudConvert: '+j.status}throw Error('Job still processing; check the CloudConvert dashboard.')}catch(e){$('cloud-status').textContent=e.message}finally{cloudBusy=false;queueVerification(0)}};
