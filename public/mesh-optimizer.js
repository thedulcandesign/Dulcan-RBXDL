import * as T from 'three';
import {MeshoptSimplifier as S} from 'https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/meshopt_simplifier.module.js';

function raw(a,i,k){return a.isInterleavedBufferAttribute?a.data.array[i*a.data.stride+a.offset+k]:a.array[i*a.itemSize+k];}
function value(a,i,k){return a.getComponent(i,k);}
export function eligible(o){
 const g=o.geometry,p=g?.getAttribute('position');
 if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||!p||p.itemSize!==3||p.count>500000||g.morphAttributes&&Object.values(g.morphAttributes).some(x=>x.length)||g.hasAttribute('skinIndex')||g.hasAttribute('skinWeight'))return false;
 const n=g.index?.count??p.count;
 if(n<6||n%3||n>1500000||g.drawRange.start!==0||g.drawRange.count<n)return false;
 if(Object.values(g.attributes).some(a=>a.count!==p.count||a.isInstancedBufferAttribute||a.isGLBufferAttribute||a.isFloat16BufferAttribute||!(a.array||a.data?.array)))return false;
 if(Array.isArray(o.material)){
  let end=0;
  for(const a of g.groups){if(a.start!==end||a.count%3||a.count<3||!o.material[a.materialIndex])return false;end+=a.count;}
  if(end!==n)return false;
 }
 return true;
}
export async function simplifyGeometry(mesh,percent,preserveBorders=true){
 await S.ready;if(!S.supported)throw Error('WebAssembly is not available.');
 S.useExperimentalFeatures=true;
 const g=mesh.geometry,p=g.getAttribute('position'),attrs=Object.entries(g.attributes),n=g.index?.count??p.count;
 const map=new Map(),unique=[],remap=new Uint32Array(p.count);
 // Exact welding: do not combine vertices across UV, normal or color seams.
 for(let i=0;i<p.count;i++){
  const key=attrs.map(([,a])=>Array.from({length:a.itemSize},(_,k)=>raw(a,i,k)).join(',')).join('|');
  let j=map.get(key);if(j===undefined){j=unique.length;map.set(key,j);unique.push(i);}remap[i]=j;
 }
 const pos=new Float32Array(unique.length*3);
 const weighted=attrs.filter(([k,a])=>['normal','uv','uv1','color'].includes(k)&&a.itemSize<=4);
 const weights=weighted.flatMap(([k,a])=>Array(a.itemSize).fill(k==='normal'?.5:k.startsWith('uv')?1:.2));
 const stride=weights.length,at=new Float32Array(unique.length*stride);
 for(let j=0;j<unique.length;j++){
  const i=unique[j];for(let k=0;k<3;k++)pos[j*3+k]=value(p,i,k);
  let offset=0;for(const [,a] of weighted)for(let k=0;k<a.itemSize;k++)at[j*stride+offset++]=value(a,i,k);
 }
 if(!pos.every(Number.isFinite)||!at.every(Number.isFinite))throw Error('Invalid mesh coordinates.');
 const groups=Array.isArray(mesh.material)?g.groups:[{start:0,count:n,materialIndex:0}];
 const chunks=[],outGroups=[];let total=0,error=0;
 const flags=(preserveBorders||groups.length>1)?['LockBorder']:[];
 for(const group of groups){
  const idx=[];
  for(let k=group.start;k<group.start+group.count;k+=3){
   const a=remap[g.index?g.index.getX(k):k],b=remap[g.index?g.index.getX(k+1):k+1],c=remap[g.index?g.index.getX(k+2):k+2];
   if(a===undefined||b===undefined||c===undefined)throw Error('Invalid mesh index.');
   if(a===b||b===c||a===c)continue;
   idx.push(a,b,c);
  }
  if(!idx.length)throw Error('Mesh contains an empty material group.');
  const input=Uint32Array.from(idx),target=Math.max(3,Math.floor(input.length/3*(1-percent/100))*3);
  const limit=percent<=30?.01:percent<=65?.035:.08;
  let result=input,err=0;
  if(target<input.length){
   [result,err]=stride?S.simplifyWithAttributes(input,pos,3,at,stride,weights,null,target,limit,flags):S.simplify(input,pos,3,target,limit,flags);
   if(result.length<3){result=input;err=0;}
  }
  chunks.push(result);outGroups.push({start:total,count:result.length,materialIndex:group.materialIndex});total+=result.length;error=Math.max(error,err);
 }
 const indices=new Uint32Array(total);let offset=0;for(const c of chunks){indices.set(c,offset);offset+=c.length;}
 const used=new Map(),ordered=[];
 for(let i=0;i<indices.length;i++){const j=indices[i];let k=used.get(j);if(k===undefined){k=ordered.length;used.set(j,k);ordered.push(unique[j]);}indices[i]=k;}
 const out=new T.BufferGeometry();out.name=g.name;out.userData={...g.userData};
 for(const [key,a] of attrs){
  const src=a.isInterleavedBufferAttribute?a.data.array:a.array,arr=new src.constructor(ordered.length*a.itemSize);
  for(let j=0;j<ordered.length;j++)for(let k=0;k<a.itemSize;k++)arr[j*a.itemSize+k]=raw(a,ordered[j],k);
  const attr=new T.BufferAttribute(arr,a.itemSize,a.normalized);attr.name=a.name;out.setAttribute(key,attr);
 }
 out.setIndex(new T.BufferAttribute(ordered.length<=65536?Uint16Array.from(indices):indices,1));
 if(Array.isArray(mesh.material))for(const a of outGroups)out.addGroup(a.start,a.count,a.materialIndex);
 if(!out.hasAttribute('normal'))out.computeVertexNormals();
 out.computeBoundingBox();out.computeBoundingSphere();
 return {geometry:out,error};
}
