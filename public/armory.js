import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {OBJExporter} from 'three/addons/exporters/OBJExporter.js';
const $=id=>document.getElementById(id),ui=$('viewport');
let scene,camera,renderer,controls,prop,fx,tex,body,trim,glow,wire=false,animStart=-Infinity,tip=new T.Vector3(),raf=0;
const status=(s,error=false)=>{$('status').textContent=s;$('status').classList.toggle('error',error)};
function save(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);}
function dispose(root,materials=false){root.traverse(o=>{o.geometry?.dispose();if(materials)for(const m of [].concat(o.material||[]))m.dispose()});scene.remove(root);}
function seeded(n){return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}}
function texture(){const c=$('texture-preview'),x=c.getContext('2d'),rng=seeded(841),wear=+$('wear').value/100;
x.fillStyle=$('body-color').value;x.fillRect(0,0,512,512);
const mode=$('pattern').value;
if(mode==='brushed'){for(let i=0;i<900;i++){x.fillStyle=rng()>.5?'rgba(255,255,255,.055)':'rgba(0,0,0,.09)';x.fillRect(0,rng()*512,512,1+rng()*2)}}
if(mode==='panels'){x.lineWidth=3;x.strokeStyle='#15121e';for(let y=0;y<512;y+=128)for(let k=-128;k<512;k+=128)x.strokeRect(k+(y%256?64:0),y,128,128);}
if(mode==='carbon'){for(let y=0;y<512;y+=8)for(let k=0;k<512;k+=8){x.fillStyle=((y+k)/8)%2?'#ffffff13':'#00000033';x.fillRect(k,y,8,8)}}
for(let i=0;i<Math.floor(wear*1200);i++){x.strokeStyle=rng()>.4?'#ffffff38':'#00000055';x.lineWidth=.4+rng();const a=rng()*512,b=rng()*512;x.beginPath();x.moveTo(a,b);x.lineTo(a+rng()*25,b+rng()*4);x.stroke();}
if(tex)tex.needsUpdate=true;
}
function box(w,h,d,x,y,z,m){const o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);prop.add(o);return o}
function crystal(r,len,x,y,z,m){const o=new T.Mesh(new T.CylinderGeometry(r*.65,r,len,6),m);o.rotation.z=Math.PI/2;o.position.set(x,y,z);prop.add(o);return o}
function build(){if(prop)dispose(prop);prop=new T.Group();const preset=$('preset').value;
if(preset==='pulse'){
 box(2.2,.68,.62,-.1,.2,0,body);box(1.1,.4,.45,1.22,.22,0,trim);box(.46,.9,.5,-.55,-.48,0,trim).rotation.z=-.24;box(.42,.85,.62,-1.25,.1,0,body);crystal(.23,.55,1.88,.22,0,glow);box(1.1,.09,.67,-.05,.61,0,glow);tip.set(2.2,.22,0);
}else if(preset==='arc'){
 box(1.65,.8,.85,-.5,.18,0,body);box(.5,.83,.5,-.9,-.55,0,trim).rotation.z=-.15;for(const z of [-.43,.43]){box(1.35,.34,.22,.95,.26,z,trim);box(.98,.08,.25,.97,.46,z,glow)}const core=new T.Mesh(new T.IcosahedronGeometry(.37,1),glow);core.position.set(1.52,.26,0);prop.add(core);tip.set(1.9,.26,0);
}else{
 box(1.65,.95,.88,-.52,.12,0,body);box(.55,.9,.56,-.8,-.6,0,trim);crystal(.48,1.4,.85,.13,0,trim);crystal(.39,.35,1.65,.13,0,glow);for(const z of [-.46,.46])box(.9,.13,.08,-.44,.24,z,glow);tip.set(1.9,.13,0);
}
for(const z of [-.325,.325]){for(let i=0;i<3;i++)box(.11,.28,.045,-.35+i*.2,.16,z,trim)}
prop.name='Dulcan_'+preset;scene.add(prop);let triangles=0,vertices=0;prop.traverse(o=>{if(o.isMesh){const p=o.geometry.attributes.position;vertices+=p.count;triangles+=(o.geometry.index?.count??p.count)/3;}});$('tri').textContent=triangles.toLocaleString();$('vert').textContent=vertices.toLocaleString();if(fx)fx.position.copy(tip);frame();}
function frame(){if(!prop)return;const b=new T.Box3().setFromObject(prop),center=b.getCenter(new T.Vector3()),r=b.getBoundingSphere(new T.Sphere()).radius;controls.target.copy(center);camera.position.copy(center).add(new T.Vector3(1.1,.65,1.8).normalize().multiplyScalar(r*3.4));controls.update();}
function appearance(){texture();body.color.set('#ffffff');body.metalness=+$('metal').value/100;body.roughness=+$('rough').value/100;glow.color.set($('accent-color').value);glow.emissive.set($('accent-color').value);if(fx)fx.material.color.set($('accent-color').value)}
function resize(){const w=ui.clientWidth,h=ui.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
function setup(){scene=new T.Scene();scene.background=new T.Color(0x0c0a12);camera=new T.PerspectiveCamera(43,1,.01,100);renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=T.SRGBColorSpace;ui.append(renderer.domElement);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;scene.add(new T.HemisphereLight(0xe8e1ff,0x302541,2.5));for(const [color,intensity,pos] of [[0xffffff,3,[3,5,4]],[0xb38aff,4,[-3,1,-4]]]){const l=new T.DirectionalLight(color,intensity);l.position.set(...pos);scene.add(l)}const grid=new T.GridHelper(12,24,0x3e315c,0x21192e);grid.position.y=-1.2;scene.add(grid);
texture();tex=new T.CanvasTexture($('texture-preview'));tex.colorSpace=T.SRGBColorSpace;body=new T.MeshStandardMaterial({map:tex,metalness:.65,roughness:.48});trim=new T.MeshStandardMaterial({color:0x252131,metalness:.6,roughness:.5});glow=new T.MeshStandardMaterial({color:0xb38aff,emissive:0xb38aff,emissiveIntensity:1.6,roughness:.3});build();
const rng=seeded(64),points=new Float32Array(180*3);fx=new T.Points(new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(points,3)),new T.PointsMaterial({color:0xb38aff,size:.09,transparent:true,opacity:0,blending:T.AdditiveBlending,depthWrite:false}));fx.userData.seeds=Array.from({length:180},()=>[rng(),rng(),rng()]);fx.position.copy(tip);scene.add(fx);appearance();
new ResizeObserver(resize).observe(ui);resize();renderer.setAnimationLoop(ms=>{const age=(ms-animStart)/1000,mode=$('fx').value,amp=+$('intensity').value/100;fx.visible=mode!=='off'&&age>=0&&age<1.2; if(fx.visible){const a=fx.geometry.attributes.position;for(let i=0;i<a.count;i++){const [u,v,w]=fx.userData.seeds[i],theta=v*6.283+age*2,r=(.04+u*age)*amp;let x=age*(1+w*2)*amp;if(mode==='arc'){x=(w-.5)*.65;r=(.2+u*.45)*amp;}else if(mode==='spark'){r*=1.8;}a.setXYZ(i,x,Math.cos(theta)*r-age*(mode==='spark'?.5:0),Math.sin(theta)*r);}a.needsUpdate=true;fx.geometry.computeBoundingSphere();fx.material.opacity=Math.max(0,1-age/1.2);fx.material.size=mode==='spark'?.04:.10;}controls.update();renderer.render(scene,camera);});
status('Studio ready.');
}
const styles={industrial:['#494454','#b38aff','brushed'],neon:['#26283d','#42f3db','panels'],desert:['#a28c6b','#ff9e48','carbon']};
try{setup();$('preset').onchange=build;$('style').onchange=()=>{const [a,b,c]=styles[$('style').value];$('body-color').value=a;$('accent-color').value=b;$('pattern').value=c;appearance();};for(const id of ['body-color','accent-color','wear','metal','rough','pattern'])$(id).oninput=appearance;
$('wire').onclick=()=>{wire=!wire;for(const m of [body,trim,glow])m.wireframe=wire;$('wire').setAttribute('aria-pressed',String(wire));};$('orbit').onclick=()=>{controls.autoRotate=!controls.autoRotate;$('orbit').setAttribute('aria-pressed',String(controls.autoRotate));};$('frame').onclick=frame;$('play-fx').onclick=()=>{animStart=performance.now()};$('reset').onclick=()=>{$('preset').value='pulse';$('style').value='industrial';$('wear').value=28;$('metal').value=65;$('rough').value=48;$('style').onchange();build();};$('tex').onclick=()=>$('texture-preview').toBlob(b=>{if(b)save(b,'dulcan-material.png')});$('shot').onclick=()=>renderer.domElement.toBlob(b=>{if(b)save(b,'dulcan-preview.png')});$('obj').onclick=()=>{try{save(new Blob([new OBJExporter().parse(prop)],{type:'text/plain'}),prop.name+'.obj');status('OBJ exported.');}catch(e){status(e.message,true)}};$('glb').onclick=async()=>{$('glb').disabled=true;try{const b=await new GLTFExporter().parseAsync(prop,{binary:true});save(new Blob([b],{type:'model/gltf-binary'}),prop.name+'.glb');status('GLB exported.');}catch(e){status(e.message,true)}finally{$('glb').disabled=false}};
}catch(e){status(e.message||'Unable to initialize 3D studio.',true);}
