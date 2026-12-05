import {readAnimationRBXM,animationStats} from './rbxm-animation.js?v=14';
export async function lookupEmote(id){const r=await fetch('/api/emote?id='+encodeURIComponent(id),{signal:AbortSignal.timeout(6500),cache:'no-store'});return r.ok?await r.json():null}
export async function inspectAnimation(blob,ext){
 const result={kind:null,linked:null,note:''};
 if(ext==='rbxm'){try{const clip=readAnimationRBXM(await blob.arrayBuffer()),s=animationStats(clip);return {...result,kind:'binary-curve',note:'CurveAnimation RBXM · '+s.duration.toFixed(2)+' s · '+s.joints+' joints · '+s.keys.toLocaleString()+' keys · approximate rig preview / GLB export.'}}catch(err){return {...result,kind:'binary',note:'Roblox binary asset · '+(err.message||'Unsupported animation structure')+'. Original file can still be saved.'}}}
 if(ext!=='rbxmx')return result;
 if(blob.size>20*1024*1024)return {...result,note:'XML file exceeds the preview limit.'};
 const text=await blob.text();if(/<!DOCTYPE|<!ENTITY/i.test(text))return {...result,note:'Unsupported XML declarations.'};
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.querySelector('parsererror'))return {...result,note:'Invalid Roblox XML.'};
 if(doc.querySelector('Item[class="KeyframeSequence"]'))return {...result,kind:'keyframe',note:'KeyframeSequence · approximate R6/R15 preview and GLB export.'};
 if(doc.querySelector('Item[class="CurveAnimation"]'))return {...result,kind:'curve',note:'CurveAnimation · experimental R6/R15 joint preview and sampled GLB export. Unsupported channels are not reproduced.'};
 const node=doc.querySelector('Item[class="Animation"] > Properties > [name="AnimationId"]');
 if(node){const raw=node.textContent.trim();const m=raw.match(/^rbxassetid:\/\/(\d{1,20})$/i)||raw.match(/^https?:\/\/(?:www\.)?roblox\.com\/asset\/?\?id=(\d{1,20})$/i);if(m&&!/^0+$/.test(m[1]))return {...result,kind:'reference',linked:m[1],note:'Animation reference only · no motion tracks in this file.'}}
 return {...result,note:'No supported animation tracks found in this Roblox XML.'}
}