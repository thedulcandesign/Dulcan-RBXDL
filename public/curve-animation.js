import * as T from 'three';
function decodeValues(bytes,rotation=false){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),stride=rotation?25:14;
 if(d.byteLength<16||d.getUint32(0,true)!==(rotation?1:2))throw Error('Unsupported curve version.');
 const n=d.getUint32(4,true),end=8+n*stride;
 if(n>100000||end+8+n*4!==d.byteLength||d.getUint32(end,true)!==1||d.getUint32(end+4,true)!==n)throw Error('Invalid curve length or time header.');
 const keys=[];
 for(let i=0;i<n;i++){
  const p=8+i*stride,t=d.getInt32(end+8+i*4,true)/2400,mode=d.getUint8(p)-(rotation?12:0);
  const value=rotation?[0,1,2,3].map(k=>d.getFloat32(p+1+4*k,true)):d.getFloat32(p+2,true),left=d.getFloat32(p+(rotation?17:6),true),right=d.getFloat32(p+(rotation?21:10),true);
  if(t<0||t>300||(i&&t<=keys[i-1].t)||mode<0||mode>2||![].concat(value,left,right).every(Number.isFinite)||(rotation&&Math.hypot(...value)<1e-8))throw Error('Invalid curve key.');
  keys.push({t,mode,value,left,right});
 }
 return keys;
}
function hermite(a,b,m0,m1,u){return (2*u*u*u-3*u*u+1)*a+(u*u*u-2*u*u+u)*m0+(-2*u*u*u+3*u*u)*b+(u*u*u-u*u)*m1}
function sample(keys,t,rotation=false){
 if(!keys.length)return rotation?[0,0,0,1]:0;
 if(t<=keys[0].t)return keys[0].value;
 if(t>=keys[keys.length-1].t)return keys[keys.length-1].value;
 let lo=0,hi=keys.length-1;while(hi-lo>1){let m=(hi+lo)>>1;if(keys[m].t<=t)lo=m;else hi=m}
 const a=keys[lo],b=keys[hi],dt=b.t-a.t,u=(t-a.t)/dt;
 if(a.mode===0)return a.value;
 if(rotation)return {a:a.value,b:b.value,u:a.mode===2?hermite(0,1,a.right*dt,b.left*dt,u):u};
 return a.mode===2?hermite(a.value,b.value,a.right*dt,b.left*dt,u):a.value+(b.value-a.value)*u;
}
const prop=(n,name)=>Array.from(n.children).find(x=>x.tagName==='Properties')?.querySelector('[name="'+name+'"]');
const name=n=>prop(n,'Name')?.textContent||'';
const items=n=>Array.from(n.children).filter(x=>x.tagName==='Item');
const cls=n=>n.getAttribute('class');
function keysOf(n,doc,rotation=false){
 let p=prop(n,'ValuesAndTimes');if(!p)return [];
 let raw=p.textContent.replace(/\s/g,'');
 if(p.tagName==='SharedString'){const entry=Array.from(doc.querySelectorAll('SharedStrings > SharedString')).find(x=>x.getAttribute('md5')===raw);if(!entry)throw Error('Missing curve shared string.');raw=entry.textContent.replace(/\s/g,'')}
 if(!raw)return [];
 if(raw.length>6e6)throw Error('Curve data too large.');
 return decodeValues(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)),rotation);
}
function axes(n,doc){return ['X','Y','Z'].map(axis=>{let c=items(n).find(x=>cls(x)==='FloatCurve'&&name(x)===axis);return c?keysOf(c,doc):[]})}
function quaternion(keys,t){const value=sample(keys,t,true);if(Array.isArray(value))return new T.Quaternion(...value).normalize();return new T.Quaternion(...value.a).normalize().slerp(new T.Quaternion(...value.b).normalize(),value.u).normalize()}
function samplingTimes(channels){
 const keys=channels.flat();if(!keys.length)return [];
 const end=Math.max(...channels.map(c=>c.at(-1)?.t||0)),set=new Set([0,end]);
 for(let i=1;i<Math.ceil(end*60);i++)set.add(i/60);
 for(const c of channels)for(let i=0;i<c.length;i++){set.add(c[i].t);if(i&&c[i-1].mode===0)set.add(Math.max(c[i-1].t,c[i].t-.0001))}
 if(set.size>40000)throw Error('Too many animation samples.');
 return Array.from(set).sort((a,b)=>a-b).filter((t,i,arr)=>!i||Math.fround(t)>Math.fround(arr[i-1]));
}
export function parseCurveAnimation(doc,makeRig,requestedRig='Auto'){
 const clip=doc.querySelector('Item[class="CurveAnimation"]');if(!clip)throw Error('No CurveAnimation found.');
 const folders=Array.from(clip.querySelectorAll('Item[class="Folder"]'));if(folders.length>2000)throw Error('Too many animation channels.');
 const rig=requestedRig==='Auto'?(folders.some(x=>['UpperTorso','LowerTorso','LeftUpperArm','RightUpperArm','LeftUpperLeg','RightUpperLeg'].includes(name(x)))?'R15':folders.some(x=>['Torso','Left Arm','Right Arm','Left Leg','Right Leg'].includes(name(x)))?'R6':'R15'):requestedRig;
 const {root,nodes}=makeRig(rig),tracks=[],used=new Set();let matched=0,skipped=0;
 for(const folder of folders){
  const node=nodes.get(name(folder));if(!node)continue;
  const position=items(folder).find(x=>name(x)==='Position'&&cls(x)==='Vector3Curve');
  const rotation=items(folder).find(x=>name(x)==='Rotation'&&['EulerRotationCurve','RotationCurve'].includes(cls(x)));
  if(!position&&!rotation)continue;
  if(used.has(node))throw Error('Ambiguous joint names in this animation.');used.add(node);
  if(position){const channels=axes(position,doc),times=samplingTimes(channels);if(times.length){const values=times.flatMap(t=>channels.map((c,i)=>node.userData.base[i]+sample(c,t)));if(!values.every(Number.isFinite))throw Error('Invalid position samples.');tracks.push(new T.VectorKeyframeTrack(node.uuid+'.position',times,values));matched++}}
  if(rotation){
   const isQuat=cls(rotation)==='RotationCurve',channels=isQuat?[keysOf(rotation,doc,true)]:axes(rotation,doc),times=samplingTimes(channels);
   const orderRaw=prop(rotation,'RotationOrder')?.textContent?.trim()||'0',order=['XYZ','XZY','YZX','YXZ','ZXY','ZYX'][Number(orderRaw)]||(['XYZ','XZY','YZX','YXZ','ZXY','ZYX'].includes(orderRaw)?orderRaw:null);
   if(!isQuat&&!order)throw Error('Unsupported rotation order.');
   if(times.length){let prior=null,values=[];for(const t of times){const q=isQuat?quaternion(channels[0],t):new T.Quaternion().setFromEuler(new T.Euler(...channels.map(c=>sample(c,t)),order));if(prior&&prior.dot(q)<0)q.set(-q.x,-q.y,-q.z,-q.w);values.push(...q.toArray());prior=q}if(!values.every(Number.isFinite))throw Error('Invalid rotation samples.');tracks.push(new T.QuaternionKeyframeTrack(node.uuid+'.quaternion',times,values));matched++}
  }
 }
 skipped=folders.filter(f=>!nodes.has(name(f))&&items(f).some(c=>['Vector3Curve','RotationCurve','EulerRotationCurve','FloatCurve'].includes(cls(c)))).length;
 if(!tracks.length)throw Error('No compatible '+rig+' joint curves. Try the matching rig.');
 const anim=new T.AnimationClip(name(clip)||'CurveAnimation',-1,tracks);
 root.userData.previewNote='CurveAnimation · '+rig+' · '+matched+' transform tracks · approximate 60 fps sampling'+(skipped?' · '+skipped+' unmatched channels':'');
 return {obj:root,animations:[anim]};
}