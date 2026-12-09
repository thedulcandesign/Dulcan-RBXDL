export function lodRange(offsets,faceCount,lodType=0) {
 if(!Number.isSafeInteger(faceCount)||faceCount<=0)throw Error('Invalid triangle count');
 if(!offsets.length)return faceCount;
 if(offsets.length===2&&offsets[0]===0&&offsets[1]===0&&lodType===0)return faceCount;
 if(offsets.length<2||offsets[0]!==0||offsets[offsets.length-1]!==faceCount)throw Error('LOD table does not match the decoded triangle buffer');
 for(let i=1;i<offsets.length;i++)if(!Number.isInteger(offsets[i])||offsets[i]<offsets[i-1]||offsets[i]>faceCount)throw Error('Invalid LOD offsets');
 if(offsets[1]===0)throw Error('Empty highest-detail LOD');
 return offsets[1];
}

export function readLOD(view,chunk,faces){
 if(!chunk)return faces;
 if(chunk.version!==1||chunk.size<7)throw Error('Unsupported LODS chunk');
 const type=view.getUint16(chunk.begin,true),count=view.getUint32(chunk.begin+3,true);
 if(count>1024||7+count*4!==chunk.size)throw Error('Invalid LODS chunk length');
 const offsets=Array.from({length:count},(_,i)=>view.getUint32(chunk.begin+7+i*4,true));
 return lodRange(offsets,faces,type);
}

export function geometryReport(g){
 const p=g.getAttribute('position'),idx=g.index;
 if(!p||p.itemSize!==3||!p.count||p.count>2000000||!idx||!idx.count||idx.count%3||idx.count>12000000)throw Error('Invalid mesh geometry');
 for(const [key,size] of [['position',3],['normal',3],['uv',2],['color',4],['tangent',4]]){
  const a=g.getAttribute(key);if(!a)continue;
  if(a.count!==p.count||(key==='color'?![3,4].includes(a.itemSize):a.itemSize!==size)||!a.array.every(Number.isFinite))throw Error('Invalid '+key+' attribute');
 }
 let degenerate=0;const used=new Uint8Array(p.count);
 for(let i=0;i<idx.count;i+=3){
  const a=idx.getX(i),b=idx.getX(i+1),c=idx.getX(i+2);
  for(const v of [a,b,c]){if(!Number.isInteger(v)||v<0||v>=p.count)throw Error('Invalid triangle index');used[v]=1;}
  if(a===b||b===c||a===c)degenerate++;
 }
 let zeroNormals=0;const n=g.getAttribute('normal');
 if(n)for(let i=0;i<n.count;i++)if(used[i]&&Math.hypot(n.getX(i),n.getY(i),n.getZ(i))<1e-10)zeroNormals++;
 return {vertices:p.count,triangles:idx.count/3,usedVertices:used.reduce((a,b)=>a+b,0),degenerate,zeroNormals,attributes:Object.keys(g.attributes)};
}

export function checkGLB(buffer,expected){
 const v=new DataView(buffer);
 if(v.byteLength<20||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==v.byteLength)throw Error('Invalid GLB export');
 const len=v.getUint32(12,true);
 if(v.getUint32(16,true)!==0x4e4f534a||20+len>v.byteLength)throw Error('Invalid GLB JSON chunk');
 const j=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,len)));
 const prim=j.meshes?.flatMap(m=>m.primitives)||[];
 if(prim.length!==1)throw Error('Unexpected primitive count in static mesh export');
 const p=prim[0],a=j.accessors;
 if((p.mode??4)!==4||a?.[p.attributes.POSITION]?.count!==expected.vertices||(p.indices===undefined?a?.[p.attributes.POSITION]?.count:a?.[p.indices]?.count)!==expected.triangles*3)throw Error('GLB geometry count changed during export');
 for(const [key,semantic] of [['normal','NORMAL'],['uv','TEXCOORD_0'],['color','COLOR_0'],['tangent','TANGENT']])if(expected.attributes.includes(key)&&a?.[p.attributes[semantic]]?.count!==expected.vertices)throw Error('GLB lost '+key+' attribute');
 return true;
}
