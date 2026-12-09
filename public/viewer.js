import {readAnimationRBXM,animationXML} from './rbxm-animation.js?v=14';
import {parseCurveAnimation} from './curve-animation.js?v=13';
import {decodeChunkedMesh,meshHeader} from './mesh-decoder.js?v=9';
import {unpackTangents,meshMaterial,objPackage,normalVariant} from './mesh-quality.js?v=2';
import {lodRange,geometryReport,checkGLB} from './mesh-validation.js?v=1';
import * as T from 'three';import{GLTFLoader}from 'three/addons/loaders/GLTFLoader.js';import{FBXLoader}from 'three/addons/loaders/FBXLoader.js';import{OBJLoader}from 'three/addons/loaders/OBJLoader.js';import{GLTFExporter}from 'three/addons/exporters/GLTFExporter.js';import{OrbitControls}from 'three/addons/controls/OrbitControls.js';import{OBJExporter}from 'three/addons/exporters/OBJExporter.js';const $=id=>document.getElementById(id);let modelName='mesh';function exportName(name){return String(name||'mesh').replace(/\.(mesh|glb|obj|fbx|rbxm|rbxmx)$/i,'').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,160)||'mesh'}let scene,camera,renderer,controls,object,grid,kind,playing=false,time=0,last=0,parts=[],originalGeometry,mixer=null,clips=[],duration=4,modelRadius=1,activeView='Perspective',loadGeneration=0;const mat=()=>{const m=meshMaterial(originalGeometry);m.color.set($('color').value);m.vertexColors=!!originalGeometry?.getAttribute('color')&&$('original').checked;return m};export function sampleOBJ(){return new OBJExporter().parse(new T.Mesh(new T.IcosahedronGeometry(1,1)))}
function countOBJPolygons(text){
 const logical=text.replace(/\\\r?\n/g,' ');
 let count=0;
 for(const line of logical.split(/\r?\n/)){
  const fields=line.split('#',1)[0].trim().split(/\s+/);
  if(fields[0]==='f'&&fields.length>=4)count++;
 }
 return count;
}
function meshCounts(root,sourcePolygons=null){
 let vertices=0,triangles=0,meshes=0;
 root.traverse(o=>{
  if(!o.isMesh||!o.geometry)return;
  const g=o.geometry,p=g.getAttribute('position');
  if(!p)return;
  const copies=o.isInstancedMesh?o.count:1;
  vertices+=p.count*copies;
  triangles+=Math.floor((g.index?.count??p.count)/3)*copies;
  meshes+=copies;
 });
 return {vertices,triangles,meshes,polygons:sourcePolygons??triangles};
}
function hideMeshStats(){const panel=$('mesh-stats');if(panel)panel.hidden=true;}
function showMeshStats(root,sourcePolygons=null,source='mesh'){
 const panel=$('mesh-stats');if(!panel)return;
 const s=meshCounts(root,sourcePolygons);
 if(!s.meshes){panel.hidden=true;return;}
 for(const key of ['vertices','triangles','polygons','meshes']){
  $('mesh-stat-'+key).textContent=s[key].toLocaleString();
 }
 $('mesh-stats-note').textContent=source==='obj'?'Polygons counted from original OBJ faces; triangles from the loaded mesh.':source==='fbx'?'Polygons shown after triangulation; original FBX face count is not available.':'Loaded triangulated geometry; each triangle is one polygon.';
 panel.hidden=false;
}


let optimization=null,optimizationGeneration=0,pointView=null,normalSource=null,normalDerived=null,loadedBlob=null,loadedExt=null;
const optText=s=>{$('opt-status').textContent=s;};
function resetOptimization(){
 ++optimizationGeneration;
 if(pointView){scene?.remove(pointView);pointView.material.dispose();pointView=null;}
 if(optimization){for(const entry of optimization.entries){if(entry.optimized)entry.optimized.dispose();if(entry.node.geometry!==entry.original)entry.node.geometry=entry.original;entry.node.visible=entry.visible;}}
 optimization=null;
 const panel=$('mesh-optimizer');if(panel)panel.hidden=true;
}
function refreshOptimization(){
 const s=optimization;if(!s)return;
 const n=meshCounts(object,s.showOriginal?s.sourcePolygons:null);
 $('opt-before').textContent=s.before.triangles.toLocaleString();
 $('opt-after').textContent=n.triangles.toLocaleString();
 $('opt-reduction').textContent=(s.before.triangles?Math.max(0,100*(1-n.triangles/s.before.triangles)):0).toFixed(1)+'%';
 $('opt-target').textContent=Math.max(1,Math.floor(s.before.triangles*(1-Number($('opt-percent').value)/100))).toLocaleString();
 $('opt-amount').textContent=$('opt-percent').value+'%';
 $('opt-apply').disabled=s.busy;$('opt-auto').disabled=s.busy;
 $('opt-restore').disabled=s.busy||!s.hasResult;
 $('opt-compare').disabled=s.busy||!s.hasResult;
 $('opt-compare').textContent=s.showOriginal?'Show optimized':'Show original';
 $('opt-export-glb').disabled=s.busy||!s.hasResult;
 $('opt-export-obj').disabled=s.busy||!s.hasResult;
 showMeshStats(object,s.showOriginal?s.sourcePolygons:null,s.showOriginal?s.ext:'mesh');
}
function setupOptimization(ext='mesh',sourcePolygons=null){
 if(kind!=='mesh'||!object||clips.length)return;
 const entries=[];let unsupported=false;
 object.traverse(o=>{if(!o.isMesh)return;const g=o.geometry;if(o.isSkinnedMesh||o.isInstancedMesh||Object.values(g?.morphAttributes||{}).some(a=>a.length)||g?.hasAttribute('skinIndex')||g?.hasAttribute('skinWeight'))unsupported=true;entries.push({node:o,original:g,optimized:null,visible:o.visible});});
 if(!entries.length||unsupported)return;
 optimization={entries,ext,sourcePolygons,before:meshCounts(object,sourcePolygons),showOriginal:true,hasResult:false,busy:false};
 $('mesh-optimizer').hidden=false;optText('Choose a reduction. Original geometry remains untouched.');refreshOptimization();
}
function setDisplayMode(){
 if(kind!=='mesh'||!originalGeometry||!object?.isMesh)return;
 if(pointView){scene.remove(pointView);pointView.material.dispose();pointView=null;}
 object.visible=true;
 for(const m of [].concat(object.material))m.wireframe=$('mode').value==='Wireframe';
 if($('mode').value==='Points'){
  pointView=new T.Points(object.geometry,new T.PointsMaterial({size:modelRadius*.004,color:$('color').value,vertexColors:!!object.geometry.getAttribute('color')&&$('original').checked}));
  pointView.position.copy(object.position);pointView.quaternion.copy(object.quaternion);pointView.scale.copy(object.scale);
  scene.add(pointView);object.visible=false;
 }
}
function applyNormalMode(){
 if(!normalSource||!object?.isMesh)return;
 try{
  const mode=$('normal-mode').value,next=normalVariant(normalSource,mode);
  leavePointMode();resetOptimization();
  object.geometry=next;originalGeometry=next;
  if(normalDerived&&normalDerived!==next)normalDerived.dispose();normalDerived=next===normalSource?null:next;
  setupOptimization();showMeshStats(object);
  $('mesh-stats-note').textContent='Normal mode: '+mode+' · same triangle count; no vertex positions changed.';
  $('preview-status').textContent='Exports from this preview use the selected normal mode.';
 }catch(e){$('view-error').textContent=e.message||String(e);$('normal-mode').value=normalDerived?.userData.normalMode||'original'}
}
function leavePointMode(){if(pointView){$('mode').value='Solid';setDisplayMode();}}
function showOptimizationVersion(original){
 const s=optimization;if(!s)return;leavePointMode();
 for(const e of s.entries)e.node.geometry=original?e.original:(e.optimized||e.original);
 if(originalGeometry&&object.isMesh)originalGeometry=object.geometry;
 s.showOriginal=original;refreshOptimization();frame();
}
async function applyOptimization(){
 const s=optimization;if(!s||s.busy)return;leavePointMode();
 const job=++optimizationGeneration,percent=Number($('opt-percent').value),border=$('opt-borders').checked;
 const produced=[];s.busy=true;refreshOptimization();optText('Optimizing locally…');
 try{
  const lib=await import('./mesh-optimizer.js?v=1');
  if(job!==optimizationGeneration||!$('viewer').open)return;
  let skipped=0,maxError=0;
  for(const e of s.entries){
   const source=e.node.clone(false);source.geometry=e.original;
   if(!lib.eligible(source)){produced.push(null);skipped++;continue;}
   const result=await lib.simplifyGeometry(source,percent,border);
   produced.push(result.geometry);maxError=Math.max(maxError,result.error);
   if(job!==optimizationGeneration||!$('viewer').open)return;
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(job!==optimizationGeneration||!$('viewer').open)return;
  if(skipped===s.entries.length)throw Error('No compatible static triangle mesh to optimize.');
  for(let i=0;i<s.entries.length;i++){const e=s.entries[i];if(e.optimized)e.optimized.dispose();e.optimized=produced[i];}
  produced.length=0;s.hasResult=true;showOptimizationVersion(false);
  optText('Completed. Actual reduction shown above.'+(skipped?' '+skipped+' unsupported mesh(es) preserved.':'')+' Shape error estimate: '+(maxError*100).toFixed(2)+'%.');
 }catch(e){if(job===optimizationGeneration)optText(e.message||String(e));}
 finally{for(const g of produced)g?.dispose();if(job===optimizationGeneration&&optimization===s){s.busy=false;refreshOptimization();}}
}
function restoreOptimization(){
 const s=optimization;if(!s||s.busy)return;
 showOptimizationVersion(true);for(const e of s.entries){e.optimized?.dispose();e.optimized=null;}s.hasResult=false;
 optText('Original restored.');refreshOptimization();
}
async function exportOptimized(format){
 const s=optimization;if(!s?.hasResult||s.busy)return;leavePointMode();
 const wasOriginal=s.showOriginal;s.busy=true;showOptimizationVersion(false);
 try{const out=format==='glb'?await glb(object):new Blob([new OBJExporter().parse(object)],{type:'text/plain'});download(out,modelName+'-optimized.'+format);if(optimization===s)optText('Optimized '+format.toUpperCase()+' saved.');}
 catch(e){if(optimization===s)optText(e.message||String(e));}
 finally{if(optimization===s){s.busy=false;showOptimizationVersion(wasOriginal);}}
}
function bindOptimizer(){
 $('opt-percent').oninput=refreshOptimization;
 $('opt-apply').onclick=applyOptimization;
 $('opt-auto').onclick=()=>{if(!optimization||optimization.busy)return;$('opt-percent').value=50;$('opt-borders').checked=true;applyOptimization();};
 $('opt-restore').onclick=restoreOptimization;
 $('opt-compare').onclick=()=>{if(optimization?.hasResult&&!optimization.busy)showOptimizationVersion(!optimization.showOriginal);};
 $('opt-export-obj').onclick=()=>exportOptimized('obj');
 $('opt-export-glb').onclick=()=>exportOptimized('glb');
}

function clear(){loadedBlob=null;loadedExt=null;resetOptimization();if(normalDerived)normalDerived.dispose();normalDerived=null;normalSource=null;if(object){scene.remove(object);object.traverse(o=>{if(o.material){for(let m of [].concat(o.material))m.dispose()}})}object=null;parts=[];mixer=null;clips=[];duration=4}function demo(){modelName='mesh';clear();let g=new T.IcosahedronGeometry(1.4,1),p=g.attributes.position,c=[];for(let i=0;i<p.count;i++)c.push(.6+.3*Math.sin(i),.35,.65+.3*Math.cos(i));g.setAttribute('color',new T.Float32BufferAttribute(c,3));setMesh(g)}function setMesh(g){clear();normalSource=g;$('normal-mode').value='original';$('normal-mode').disabled=false;originalGeometry=g;object=new T.Mesh(g,mat());object.name=modelName;scene.add(object);let p=g.attributes.position;g.computeBoundingBox();$('details').textContent=p.count+' vertices · '+Math.floor((g.index?g.index.count:p.count)/3)+' triangles · '+g.boundingBox.getSize(new T.Vector3()).toArray().map(x=>x.toFixed(2)).join(' × ')+' studs';showMeshStats(object);setupOptimization();frame()}function rig(){hideMeshStats();modelName='animation';clear();object=new T.Group();const specs=[[0,1.65,0,.7,.85,.38],[0,2.35,0,.45,.45,.45],[-.55,1.55,0,.25,.8,.25],[.55,1.55,0,.25,.8,.25],[-.22,.55,0,.3,1,.3],[.22,.55,0,.3,1,.3]];for(let [x,y,z,w,h,d]of specs){let m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color:0x8299b5}));m.position.set(x,y,z);object.add(m);parts.push(m)}scene.add(object);frame()}function updateClip(){const d=camera.position.distanceTo(controls.target),r=Math.max(modelRadius,1e-6),near=Math.max(r*1e-5,d-r*3,1e-7),far=Math.max(near*100,d+r*6,r*20);if(camera.near!==near||camera.far!==far){camera.near=near;camera.far=far;camera.updateProjectionMatrix()}}
function frame(direction=activeView){
 if(!object)return;
 object.updateMatrixWorld(true);
 const b=new T.Box3().setFromObject(object);
 if(b.isEmpty())throw Error('No renderable geometry found.');
 const center=b.getCenter(new T.Vector3()),size=b.getSize(new T.Vector3());
 if(![...center.toArray(),...size.toArray()].every(Number.isFinite))throw Error('Invalid model bounds.');
 const sphere=b.getBoundingSphere(new T.Sphere());modelRadius=Math.max(sphere.radius,1e-6);
 resize();
 const halfV=T.MathUtils.degToRad(camera.fov*.5),halfH=Math.atan(Math.tan(halfV)*Math.max(.01,camera.aspect)),angle=Math.min(halfH,halfV);
 const d=modelRadius/Math.sin(angle)*1.15;
 activeView=typeof direction==='string'&&['Front','Top','Side','Perspective'].includes(direction)?direction:'Perspective';
 const axis=new T.Vector3(...({Front:[0,0,1],Top:[0,1,.0001],Side:[1,0,0],Perspective:[1,.7,1]}[activeView])).normalize();
 controls.target.copy(center);camera.position.copy(center).addScaledVector(axis,d);camera.up.set(0,1,0);
 controls.minDistance=Math.max(modelRadius*.005,1e-7);controls.maxDistance=Math.max(d*30,modelRadius*50);
 grid.position.set(center.x,b.min.y-modelRadius*.001,center.z);grid.scale.setScalar(Math.max(size.x,size.z,modelRadius*.5)*1.5/12);
 camera.lookAt(center);updateClip();controls.update();renderer.render(scene,camera);
}
function view(v){frame(v)}
function resize(){let w=$('viewport').clientWidth,h=$('viewport').clientHeight;if(w&&h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}}function init(){scene=new T.Scene();scene.background=new T.Color(0x09090d);camera=new T.PerspectiveCamera(45,1,.01,1000);renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();$('preview-status').textContent='WebGL context lost. Close and reopen the preview.'});$('viewport').append(renderer.domElement);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;scene.add(new T.HemisphereLight(0xffffff,0x444455,2));let light=new T.DirectionalLight(0xffffff,3);light.position.set(4,6,3);scene.add(light);grid=new T.GridHelper(12,24,0x555566,0x282833);scene.add(grid);new ResizeObserver(resize).observe($('viewport'));renderer.setAnimationLoop(t=>{let dt=Math.min((t-last)/1000,.05);last=t;if(!$('viewer').open)return;if(kind==='animation'){if(playing){time+=dt*Number($('speed').value);if(time>=duration){time=$('loop').checked?time%duration:duration;if(!$('loop').checked){playing=false;$('play').textContent='Play'}}}if(mixer){let act=mixer.clipAction(clips[0]);act.reset().play();mixer.setTime(time)}else if(parts.length){let a=Math.sin(time*Math.PI*2);parts[2].rotation.x=a*.5;parts[3].rotation.x=-a*.5;parts[4].rotation.x=-a*.6;parts[5].rotation.x=a*.6}$('scrub').value=time;$('time').textContent=time.toFixed(2)+' / '+duration.toFixed(2)}controls.autoRotate=$('rotate').checked;grid.visible=$('grid').checked;controls.update();updateClip();renderer.render(scene,camera)});$('frame').onclick=()=>frame();$('capture').onclick=()=>{let a=document.createElement('a');a.href=renderer.domElement.toDataURL();a.download='preview.png';a.click()};document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view));$('viewer').addEventListener('keydown',e=>{if(e.key.toLowerCase()==='f'&&!['INPUT','SELECT'].includes(e.target.tagName)){e.preventDefault();frame()}});$('demo').onclick=demo;$('mode').onchange=setDisplayMode;bindOptimizer();$('normal-mode').onchange=applyNormalMode;$('color').oninput=()=>object?.traverse(o=>{if(o.material?.color)o.material.color.set($('color').value)});$('original').onchange=()=>{if(object?.material){object.material.vertexColors=!!object.geometry?.getAttribute('color')&&$('original').checked;object.material.needsUpdate=true}};for(const [id,key] of [['texture','map'],['texture-normal','normalMap'],['texture-roughness','roughnessMap'],['texture-metalness','metalnessMap']]){
 $(id).onchange=async()=>{const f=$(id).files[0],target=object;if(!f||!target?.isMesh||Array.isArray(target.material))return;
 const u=URL.createObjectURL(f);try{const t=await new T.TextureLoader().loadAsync(u);if(object!==target){t.dispose();return}t.colorSpace=key==='map'?T.SRGBColorSpace:T.NoColorSpace;
 target.material[key]=t;if(key==='metalnessMap')target.material.metalness=1;if(key==='roughnessMap')target.material.roughness=1;target.material.needsUpdate=true;
 $('preview-status').textContent=key+' · '+t.image.width+' × '+t.image.height;
 }catch(e){$('view-error').textContent=e.message||String(e)}finally{URL.revokeObjectURL(u)}};
 }
 $('export-obj-zip').onclick=async()=>{try{if(object){leavePointMode();download(await exportPreview('OBJ-ZIP'),modelName+'.zip')}}catch(e){$('view-error').textContent=e.message||String(e)}};
 $('export').onclick=async()=>{try{if(object)download(await exportPreview('OBJ'),modelName+'.obj')}catch(e){$('view-error').textContent=e.message||String(e)}};$('play').onclick=()=>{if(time>=duration)time=0;playing=!playing;$('play').textContent=playing?'Pause':'Play'};$('reset').onclick=()=>{time=0;playing=false;$('play').textContent='Play'};$('scrub').oninput=()=>{time=Number($('scrub').value);playing=false;$('play').textContent='Play'};$('stage').onchange=()=>scene.background.set($('stage').value==='Classic'?0x606875:0x09090d);$('rig').onchange=()=>{if(mixer)return;rig()};$('mesh-file').onchange=()=>{let f=$('mesh-file').files[0];if(f)loadAsset(f,f.name.split('.').pop().toLowerCase()).catch(e=>$('view-error').textContent=e.message)};$('anim-file').onchange=()=>{let f=$('anim-file').files[0];if(f)loadAsset(f,f.name.split('.').pop().toLowerCase()).catch(e=>$('view-error').textContent=e.message)};$('export-glb').onclick=async()=>{try{leavePointMode();if(object)download(await exportPreview('GLB'),modelName+'.glb')}catch(e){$('view-error').textContent=e.message||String(e)}};$('export-anim').onclick=async()=>{if(object)download(await glb(object,clips),modelName+'.glb')};$('viewport').ondragover=e=>e.preventDefault();$('viewport').ondrop=e=>{e.preventDefault();if(e.dataTransfer.files[0])loadAsset(e.dataTransfer.files[0],e.dataTransfer.files[0]?.name.split('.').pop().toLowerCase()).catch(e=>$('view-error').textContent=e.message)}}
function meshGeometry(a){let u=new Uint8Array(a),nl=u.indexOf(10),version=new TextDecoder().decode(u.slice(0,nl)).trim();let d=new DataView(a),o=nl+1,hs=d.getUint16(o,true),vs=d.getUint8(o+2),fs=d.getUint8(o+3),nv,nf,lods=0,bones=0;if(version==='version 2.00'){nv=d.getUint32(o+4,true);nf=d.getUint32(o+8,true)}else if(/^version 3\.0[01]$/.test(version)){lods=d.getUint16(o+6,true);nv=d.getUint32(o+8,true);nf=d.getUint32(o+12,true)}else if(/^version (4\.0[01]|5\.00)$/.test(version)){vs=40;fs=12;nv=d.getUint32(o+4,true);nf=d.getUint32(o+8,true);lods=d.getUint16(o+12,true);bones=d.getUint16(o+14,true)}else throw Error('Supported mesh versions: 2.00–7.00 (static geometry for v4–v7)');if(hs<12||![36,40].includes(vs)||fs!==12||o+hs+nv*vs+(bones?nv*8:0)+nf*fs+lods*4>a.byteLength||!nv||!nf)throw Error('Invalid mesh header');o+=hs;let p=[],n=[],uv=[],c=[],idx=[],tangents=new Uint8Array(nv*4);for(let i=0;i<nv;i++){let b=o+i*vs;for(let k=0;k<3;k++)p.push(d.getFloat32(b+k*4,true));for(let k=0;k<3;k++)n.push(d.getFloat32(b+12+k*4,true));uv.push(d.getFloat32(b+24,true),d.getFloat32(b+28,true));for(let k=0;k<4;k++){c.push(vs>=40?d.getUint8(b+36+k)/255:1);tangents[i*4+k]=d.getUint8(b+32+k)}}o+=nv*vs+(bones?nv*8:0);const offsets=Array.from({length:lods},(_,i)=>d.getUint32(o+nf*fs+i*4,true));let mainFaces=lods?lodRange(offsets,nf,version.startsWith('version 3')?0:d.getUint16(nl+3,true)):nf;if(mainFaces===0||mainFaces>nf)throw Error('Invalid LOD range');for(let i=0;i<mainFaces;i++)for(let k=0;k<3;k++){let x=d.getUint32(o+i*fs+k*4,true);if(x>=nv)throw Error('Invalid index');idx.push(x)}if(!p.every(Number.isFinite)||!n.every(Number.isFinite)||!uv.every(Number.isFinite))throw Error('Invalid geometry');let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('normal',new T.Float32BufferAttribute(n,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setAttribute('color',new T.Float32BufferAttribute(c,4));const t=unpackTangents(tangents,nv);if(t)g.setAttribute('tangent',t);g.setIndex(idx);g.userData.robloxMeshVersion=version;g.userData.staticGeometryOnly=true;g.userData.hasSkinning=bones>0;g.userData.sourceTriangles=nf;g.userData.lod0Triangles=mainFaces;g.userData.diagnostics=geometryReport(g);return g}

const rigSpec={
R6:[['HumanoidRootPart',null,[0,2,0],null],['Torso','HumanoidRootPart',[0,0,0],[1.2,1.5,.6]],['Head','Torso',[0,1.1,0],[.7,.7,.7]],['Left Arm','Torso',[-.9,.4,0],[.5,1.4,.5]],['Right Arm','Torso',[.9,.4,0],[.5,1.4,.5]],['Left Leg','Torso',[-.33,-.85,0],[.55,1.4,.55]],['Right Leg','Torso',[.33,-.85,0],[.55,1.4,.55]]],
R15:[['HumanoidRootPart',null,[0,2.1,0],null],['LowerTorso','HumanoidRootPart',[0,0,0],[.85,.6,.5]],['UpperTorso','LowerTorso',[0,.55,0],[1,.75,.55]],['Head','UpperTorso',[0,.7,0],[.65,.65,.65]],['LeftUpperArm','UpperTorso',[-.67,.2,0],[.32,.62,.35]],['LeftLowerArm','LeftUpperArm',[0,-.55,0],[.29,.55,.3]],['LeftHand','LeftLowerArm',[0,-.4,0],[.3,.25,.3]],['RightUpperArm','UpperTorso',[.67,.2,0],[.32,.62,.35]],['RightLowerArm','RightUpperArm',[0,-.55,0],[.29,.55,.3]],['RightHand','RightLowerArm',[0,-.4,0],[.3,.25,.3]],['LeftUpperLeg','LowerTorso',[-.28,-.45,0],[.38,.7,.4]],['LeftLowerLeg','LeftUpperLeg',[0,-.65,0],[.35,.65,.35]],['LeftFoot','LeftLowerLeg',[0,-.43,-.08],[.38,.25,.55]],['RightUpperLeg','LowerTorso',[.28,-.45,0],[.38,.7,.4]],['RightLowerLeg','RightUpperLeg',[0,-.65,0],[.35,.65,.35]],['RightFoot','RightLowerLeg',[0,-.43,-.08],[.38,.25,.55]]]};
function makeRig(which){let root=new T.Group(),nodes=new Map();for(let [name,parent,pos,size] of rigSpec[which]){let node=new T.Group();node.name=name;node.position.set(...pos);node.userData.base=pos;nodes.set(name,node);(nodes.get(parent)||root).add(node);if(size){let mesh=new T.Mesh(new T.BoxGeometry(...size),new T.MeshStandardMaterial({color:0x8299b5,roughness:.65}));if(/Arm|Leg/.test(name))mesh.position.y=-size[1]*.35;node.add(mesh)}}return {root,nodes}}
function xmlAnimation(text){let doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror')||!doc.querySelector('Item[class="KeyframeSequence"]'))throw Error('Expected Roblox XML KeyframeSequence (.rbxmx), not binary .rbxm');let seq=doc.querySelector('Item[class="KeyframeSequence"]'),frames=[...seq.querySelectorAll('Item[class="Keyframe"]')];if(!frames.length||frames.length>10000)throw Error('Invalid keyframe count');const prop=(n,name)=>[...n.children].find(x=>x.tagName==='Properties')?.querySelector('[name="'+name+'"]');let names=new Set(frames.flatMap(f=>[...f.querySelectorAll('Item[class="Pose"]')].map(p=>prop(p,'Name')?.textContent)));let which=$('rig').value==='Auto'?(names.has('UpperTorso')?'R15':'R6'):$('rig').value;let {root,nodes}=makeRig(which),samples=new Map();for(let f of frames){let t=Number(prop(f,'Time')?.textContent);if(!Number.isFinite(t)||t<0)continue;for(let p of f.querySelectorAll('Item[class="Pose"]')){let node=nodes.get(prop(p,'Name')?.textContent),cf=prop(p,'CFrame');if(!node||!cf)continue;let get=k=>Number(cf.querySelector(k)?.textContent),xyz=['X','Y','Z'].map(get),r=['R00','R01','R02','R10','R11','R12','R20','R21','R22'].map(get);if(!xyz.concat(r).every(Number.isFinite))continue;let q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().set(r[0],r[1],r[2],0,r[3],r[4],r[5],0,r[6],r[7],r[8],0,0,0,0,1)).normalize();if(!samples.has(node))samples.set(node,new Map());samples.get(node).set(t,{p:xyz.map((x,i)=>x+node.userData.base[i]),q:q.toArray()})}}
let tracks=[];for(let [node,values] of samples){let sorted=[...values].sort((a,b)=>a[0]-b[0]);let times=sorted.map(x=>x[0]);tracks.push(new T.VectorKeyframeTrack(node.uuid+'.position',times,sorted.flatMap(x=>x[1].p)),new T.QuaternionKeyframeTrack(node.uuid+'.quaternion',times,sorted.flatMap(x=>x[1].q)))}if(!tracks.length)throw Error('No matching pose tracks for '+which);return {obj:root,animations:[new T.AnimationClip(prop(seq,'Name')?.textContent||'Roblox KeyframeSequence',-1,tracks)]}}
async function parse(blob,ext){if(!blob||blob.size>20*1024*1024)throw Error('Maximum 20 MB');let a=await blob.arrayBuffer();if(ext==='rbxm'||ext==='rbxmx'){const text=ext==='rbxm'?animationXML(readAnimationRBXM(a)):new TextDecoder().decode(a);if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Unsupported XML declarations.');const doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror'))throw Error('Invalid Roblox XML.');if(doc.querySelector('Item[class="CurveAnimation"]'))return parseCurveAnimation(doc,makeRig,$('rig').value);if(ext==='rbxm')throw Error('Unsupported binary animation');return xmlAnimation(text)}if(ext==='mesh'){const {version}=meshHeader(a),g=/^version [67]\.00$/.test(version)?await decodeChunkedMesh(a):meshGeometry(a);return {obj:new T.Mesh(g,meshMaterial(g)),animations:[]}}if(ext==='obj'){const text=new TextDecoder().decode(a);return {obj:new OBJLoader().parse(text),animations:[],sourcePolygons:countOBJPolygons(text)}};if(ext==='glb'){let g=await new GLTFLoader().parseAsync(a,'');return {obj:g.scene,animations:g.animations}}if(ext==='fbx'){let obj=new FBXLoader().parse(a,'');return {obj,animations:obj.animations||[]}}throw Error('Unsupported 3D file')}
function glb(obj,animations=[]){return new Promise((resolve,reject)=>new GLTFExporter().parse(obj,b=>resolve(new Blob([b],{type:'model/gltf-binary'})),reject,{binary:true,animations,maxTextureSize:Infinity}))}
function download(blob,name){let a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)}
async function exportMesh(root,format,name,animations=[]){
 const g=root.geometry;const expected=root.isMesh&&g?.userData?.robloxMeshVersion?(g.index?geometryReport(g):{vertices:g.getAttribute('position').count,triangles:g.getAttribute('position').count/3,attributes:Object.keys(g.attributes)}):null;
 if(format==='OBJ-ZIP')return objPackage(root,name);
 if(format==='OBJ'){
  const content=new OBJExporter().parse(root);
  if(expected&&countOBJPolygons(content)!==expected.triangles)throw Error('OBJ triangle count changed during export');
  return new Blob([content],{type:'text/plain'});
 }
 const result=await glb(root,animations);
 if(expected)await checkGLB(await result.arrayBuffer(),expected);
 return result;
}
export function hasCurrentPreview(blob,ext){return !!object&&loadedBlob===blob&&loadedExt===ext;}
async function exportPreview(format){
 if(!object)throw Error('No model loaded');
 if(optimization?.busy)throw Error('Wait for optimization to finish.');
 const target=object;
 // Export surfaces, never the temporary wireframe/points visualization.
 if($('mode').value!=='Solid'&&target.isMesh&&originalGeometry){$('mode').value='Solid';setDisplayMode();}
 return exportMesh(target,format,modelName,clips);
}
export async function convert(blob,ext,format,name){
 if(hasCurrentPreview(blob,ext))return exportPreview(format);
 const {obj,animations}=await parse(blob,ext);if(name)obj.name=exportName(name);
 return exportMesh(obj,format,name,animations);
}
function setKind(type){kind=type;$('normal-mode').disabled=true;$('viewer-title').textContent=type==='mesh'?'Mesh Preview':'Animation Preview';$('mesh-controls').hidden=type!=='mesh';$('anim-controls').hidden=$('playback').hidden=type!=='animation'}
export async function loadAsset(blob,ext,name,auto=true){
 const generation=++loadGeneration;
 loadedBlob=null;loadedExt=null;
 resetOptimization();hideMeshStats();$('view-error').textContent='';$('preview-status').textContent='Loading '+String(ext).toUpperCase()+'…';
 try{
  const {obj,animations,sourcePolygons}=await parse(blob,ext);
  if(generation!==loadGeneration||!$('viewer').open)return;
  if(auto)setKind(animations.length||ext==='rbxmx'?'animation':'mesh');
  clear();originalGeometry=null;activeView='Perspective';
  modelName=exportName(name||blob?.name||ext);obj.name=modelName;
  if(ext==='mesh'&&kind==='mesh'){
   $('color').value='#ffffff';$('mode').value='Solid';$('original').checked=true;
   setMesh(obj.geometry);
   for(const id of ['texture','texture-normal','texture-roughness','texture-metalness'])$(id).value='';
   const d=geometryReport(obj.geometry);
   $('mesh-stats-note').textContent='LOD 0: '+d.triangles.toLocaleString()+' / '+(obj.geometry.userData.sourceTriangles??d.triangles).toLocaleString()+' source triangles · '+d.attributes.join(', ')+(d.degenerate?' · '+d.degenerate+' repeated-index triangles':'')+(d.zeroNormals?' · '+d.zeroNormals+' zero normals':'')+(obj.geometry.userData.hasSkinning?' · rig not exported':'')+' · textures separate';
  }else{
   object=obj;let vertices=0,triangles=0;
   object.traverse(o=>{if(o.isMesh&&o.geometry){const g=o.geometry,p=g.getAttribute('position');vertices+=p?.count||0;triangles+=Math.floor((g.index?.count||p?.count||0)/3);for(const mat of [].concat(o.material||[])){mat.side=T.DoubleSide;mat.needsUpdate=true}}});
   scene.add(object);clips=animations;
   if(clips.length&&kind==='animation'){
    mixer=new T.AnimationMixer(object);let action=mixer.clipAction(clips[0]);action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play();duration=clips[0].duration||4;$('scrub').max=duration;$('anim-details').textContent=clips[0].name+' · '+duration.toFixed(2)+' s · '+clips.length+' clips'+(object.userData.previewNote?' · '+object.userData.previewNote:'');
   }else if(kind==='animation')$('anim-details').textContent='No animation tracks in this file';
   else $('details').textContent=vertices.toLocaleString()+' vertices · '+triangles.toLocaleString()+' triangles';
   time=0;frame();
   if(!['rbxm','rbxmx'].includes(ext)){showMeshStats(object,sourcePolygons??null,ext);setupOptimization(ext,sourcePolygons??null);}
  }
  loadedBlob=blob;loadedExt=ext;
  $('preview-status').textContent='';$('view-error').textContent='';
 }catch(e){if(generation===loadGeneration){$('preview-status').textContent='';$('view-error').textContent=e.message||String(e)}throw e}
}
export function open(type,showDemo=true){
 ++loadGeneration;
 hideMeshStats();if(!renderer)init();clear();setKind(type);activeView='Perspective';originalGeometry=null;
 $('view-error').textContent='';$('preview-status').textContent=showDemo?'':'Loading asset…';$('details').textContent='';playing=false;time=0;$('play').textContent='Play';$('scrub').max=4;
 if(showDemo){if(type==='mesh')demo();else{rig();$('anim-details').textContent='Sample rig · 4s · 6 joints'}}
 resize();
}