import * as T from 'three';
import {OBJExporter} from 'three/addons/exporters/OBJExporter.js';

// Roblox packs tangent components around byte 127. Old meshes have zero-filled tangents.
export function unpackTangents(bytes, count) {
  if (!bytes || bytes.length !== count * 4) return null;
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const k=i*4, x=(bytes[k]-127)/127, y=(bytes[k+1]-127)/127, z=(bytes[k+2]-127)/127;
    const len=Math.hypot(x,y,z), sign=bytes[k+3];
    if (Math.abs(len-1)>.04 || (sign!==0 && sign!==254 && sign!==255)) return null;
    out.set([x/len,y/len,z/len,sign===0?-1:1],k);
  }
  return new T.BufferAttribute(out,4);
}

export function meshMaterial(g) {
  const color=g.getAttribute('color');
  let alpha=false;
  if(color?.itemSize===4)for(let i=0;i<color.count;i++)if(color.getW(i)<.999){alpha=true;break;}
  return new T.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0,
    vertexColors:!!color,transparent:alpha,side:T.DoubleSide});
}

// OBJ is static and does not have standardized PBR or vertex alpha support.
// Include separate texture files and MTL plus a note about these limitations.
export async function objPackage(mesh,name='mesh') {
  if(!mesh?.isMesh || mesh.isSkinnedMesh || Array.isArray(mesh.material))throw Error('OBJ package supports a single static mesh. Use GLB for rigged or multi-material models.');
  const {zipSync}=await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js');
  const base=String(name).replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,120)||'mesh';
  const enc=new TextEncoder(),files=Object.create(null);
  const material=mesh.material.clone();
  material.name='rbxdl_material';
  const copy=mesh.clone(false);copy.material=material;
  mesh.updateMatrixWorld(true);copy.matrix.copy(mesh.matrixWorld);copy.matrixAutoUpdate=false;copy.updateMatrixWorld(true);
  try{
    let obj=new OBJExporter().parse(copy);
    // Three.js OBJExporter omits vertex colors; add the common RGB vertex extension.
    const colors=copy.geometry.getAttribute('color');
    if(material.vertexColors&&colors){
      let i=0;obj=obj.replace(/^v ([^\r\n]+)/gm,(_,v)=>{
        const color=new T.Color(colors.getX(i),colors.getY(i),colors.getZ(i)).convertLinearToSRGB();i++;
        return 'v '+v+' '+[color.r,color.g,color.b].join(' ');
      });
    }
    files[base+'.obj']=enc.encode('mtllib '+base+'.mtl\n'+obj);
    const c=material.color?.clone().convertLinearToSRGB()||new T.Color(1,1,1);
    const lines=['newmtl rbxdl_material','Kd '+[c.r,c.g,c.b].join(' '),
      'd '+material.opacity,'illum 2','Pr '+(material.roughness??1),'Pm '+(material.metalness??0)];
    for(const [key,tag,label] of [['map','map_Kd','ColorMap'],['normalMap','norm','NormalMap'],['roughnessMap','map_Pr','RoughnessMap'],['metalnessMap','map_Pm','MetalnessMap']]){
      const texture=material[key];if(!texture)continue;
      const image=texture.image,w=image?.naturalWidth||image?.width,h=image?.naturalHeight||image?.height;
      if(!w||!h)throw Error('Texture '+label+' is unavailable.');
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('Texture canvas unavailable.');
      ctx.drawImage(image,0,0,w,h);
      const blob=await new Promise((ok,no)=>canvas.toBlob(b=>b?ok(b):no(Error('Texture export failed.')),'image/png'));
      const file=label+'.png';files[file]=new Uint8Array(await blob.arrayBuffer());lines.push(tag+' '+file);
    }
    files[base+'.mtl']=enc.encode(lines.join('\n')+'\n');
    files['README.txt']=enc.encode('Original mesh geometry; no automatic simplification. OBJ supports static geometry only. PBR MTL extensions and vertex colors depend on the importer; vertex alpha, tangents and skinning are not represented by standard OBJ. Use GLB for maximum fidelity. Textures are exported at their loaded dimensions.');
    return new Blob([zipSync(files,{level:1})],{type:'application/zip'});
  }finally{material.dispose()}
}

// Normal repair changes shading only. Never move vertices, remove faces, or weld UV seams.
export function normalVariant(source, mode) {
  if (mode === 'original') return source;
  if (mode !== 'smooth' && mode !== 'flat') throw Error('Invalid normal mode.');
  const count=source.index?.count??source.getAttribute('position').count;
  if (mode==='flat' && count>1500000) throw Error('Flat shading preview exceeds the safe memory limit.');
  const g=mode==='flat'&&source.index?source.toNonIndexed():source.clone();
  g.deleteAttribute('normal');
  g.deleteAttribute('tangent'); // old tangents no longer match repaired normals
  g.computeVertexNormals();
  g.computeBoundingBox();g.computeBoundingSphere();
  g.userData={...source.userData,normalMode:mode};
  return g;
}
