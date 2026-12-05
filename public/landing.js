(()=>{'use strict';
const star=document.getElementById('stars'),mark=document.getElementById('mark');
if(!star||!mark)return;
const s=star.getContext('2d',{alpha:true}),m=mark.getContext('2d',{alpha:true});
if(!s||!m)return;
const mq=matchMedia('(prefers-reduced-motion: reduce)'),TAU=Math.PI*2;
let sw=0,sh=0,mw=0,mh=0,rect,stars=[],dots=[],frame=0,last=0,seed=83,trail=[],entered=0,resizePending=false;
const mouse={x:-10000,y:-10000,sx:-10000,sy:-10000,vx:0,vy:0,active:false,last:0};
const logoPath=new Path2D('M 24 18 L 94 18 Q 181 18 181 100 Q 181 182 94 182 L 24 182 L 52 143 L 96 143 Q 140 143 140 100 Q 140 57 96 57 L 52 57 Z');
const mask=document.createElement('canvas').getContext('2d');
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function fit(canvas,ctx,w,h){const d=Math.min(devicePixelRatio||1,1.8);canvas.width=Math.max(1,Math.round(w*d));canvas.height=Math.max(1,Math.round(h*d));ctx.setTransform(d,0,0,d,0,0)}
function sprite(){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');const a=g.createRadialGradient(32,32,0,32,32,32);a.addColorStop(0,'rgba(255,250,255,1)');a.addColorStop(.13,'rgba(240,215,255,.95)');a.addColorStop(.30,'rgba(182,115,255,.36)');a.addColorStop(.65,'rgba(133,72,255,.075)');a.addColorStop(1,'rgba(133,72,255,0)');g.fillStyle=a;g.fillRect(0,0,64,64);return c}
const spark=sprite();
function glow(ctx,x,y,r,alpha){if(alpha<.005||r<=0)return;const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,'rgba(152,99,255,'+alpha+')');g.addColorStop(.36,'rgba(124,71,240,'+alpha*.42+')');g.addColorStop(.72,'rgba(96,59,200,'+alpha*.11+')');g.addColorStop(1,'rgba(96,59,200,0)');ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2)}
function resize(){resizePending=false;sw=innerWidth;sh=innerHeight;fit(star,s,sw,sh);rect=mark.getBoundingClientRect();mw=rect.width;mh=rect.height;fit(mark,m,mw,mh);seed=83;
 stars=Array.from({length:Math.min(900,Math.max(120,Math.floor(sw*sh/2200)))},()=>({x:rand()*sw,y:rand()*sh,r:.3+rand()*.95,p:rand()*TAU,a:.15+rand()*.65,depth:.15+rand()*.85}));
 dots=[];const total=sw<700?1750:3300;
 for(let i=0;i<total*12&&dots.length<total;i++){const x=rand()*200,y=rand()*200;if(mask.isPointInPath(logoPath,x,y))dots.push({x:(x-100)/200,y:(y-100)/200,z:(rand()-.5)*.095,phase:rand()*TAU,r:.45+rand()*.75,a:.4+rand()*.6,dx:0,dy:0,vx:0,vy:0,noise:rand()})}
 mark.parentElement.classList.add('ready');if(mq.matches)paint(0,1,true);
}
function paint(t,dt,still=false){
 const time=t*.001;
 if(!entered)entered=t||1;
 const motion=still?0:time,visible=mouse.active&&!still;
 const targetX=visible?mouse.x:sw*.5,targetY=visible?mouse.y:sh*.5;
 if(visible){if(mouse.sx<-1000){mouse.sx=targetX;mouse.sy=targetY}mouse.sx+=(targetX-mouse.sx)*.19*dt;mouse.sy+=(targetY-mouse.sy)*.19*dt;}
 const px=visible?(mouse.sx/sw-.5):0,py=visible?(mouse.sy/sh-.5):0;
 s.clearRect(0,0,sw,sh);s.globalCompositeOperation='source-over';s.globalAlpha=1;
 if(visible){const speed=Math.hypot(mouse.vx,mouse.vy);glow(s,mouse.sx,mouse.sy,Math.min(260,sw*.35),.16+Math.min(.08,speed*.0015));glow(s,mouse.sx,mouse.sy,80,.12);}
 for(let i=trail.length-1;i>=0;i--){const p=trail[i];p.life-=dt*.038;if(p.life<=0){trail.splice(i,1);continue}glow(s,p.x,p.y,100+p.life*45,.026*p.life*p.life)}
 s.globalCompositeOperation='lighter';
 for(const p of stars){const x=p.x-px*13*p.depth,y=p.y-py*10*p.depth,a=p.a*(.66+.34*Math.sin(motion*(.7+p.depth)+p.p));s.globalAlpha=a;s.drawImage(spark,x-p.r*4,y-p.r*4,p.r*8,p.r*8)}
 s.globalAlpha=1;s.globalCompositeOperation='source-over';
 m.clearRect(0,0,mw,mh);const scale=Math.min(mw,mh)*.74,cx=mw*.5,cy=mh*.5;
 glow(m,cx,cy,scale*.68,.12);
 const localX=mouse.x-rect.left,localY=mouse.y-rect.top;
 const hover=visible&&localX>=0&&localX<=mw&&localY>=0&&localY<=mh;
 const radius=Math.min(145,scale*.32),yaw=px*.17+Math.sin(motion*.5)*.045,pitch=py*.13;
 m.globalCompositeOperation='lighter';
 for(const p of dots){
  const wave=still?0:Math.sin(motion*1.5+p.x*9+p.y*4+p.phase)*.004;
  const bx=cx+(p.x*Math.cos(yaw)+p.z*Math.sin(yaw)+wave)*scale;
  const by=cy+(p.y*Math.cos(pitch)+p.z*Math.sin(pitch)+wave*.7)*scale;
  let tx=0,ty=0,force=0;
  if(hover){const dx=bx-localX,dy=by-localY,dist=Math.hypot(dx,dy);if(dist<radius){force=(1-dist/radius)**1.8;const angle=dist>.1?Math.atan2(dy,dx):p.phase;const amount=Math.min(66,scale*.145)*force;tx=Math.cos(angle)*amount+Math.sin(motion*3+p.phase)*force*5;ty=Math.sin(angle)*amount+Math.cos(motion*3+p.phase)*force*5}}
  if(still){p.dx=p.dy=p.vx=p.vy=0}else{
   p.vx=(p.vx+(tx-p.dx)*.075*dt)*Math.pow(.82,dt);
   p.vy=(p.vy+(ty-p.dy)*.075*dt)*Math.pow(.82,dt);
   p.dx+=p.vx*dt;p.dy+=p.vy*dt;
  }
  const x=bx+p.dx,y=by+p.dy,twinkle=.58+.42*Math.sin(motion*(.85+p.noise*1.8)+p.phase);
  const brightness=Math.min(1,(.35+.65*twinkle)*p.a+force*.32);
  const size=p.r*Math.max(.7,scale/430)*(1+force*.22);
  m.globalAlpha=brightness;m.drawImage(spark,x-size*4.4,y-size*4.4,size*8.8,size*8.8);
 }
 m.globalAlpha=1;m.globalCompositeOperation='source-over';
 mouse.vx*=Math.pow(.86,dt);mouse.vy*=Math.pow(.86,dt);
}
function loop(t){const elapsed=last?t-last:16.7;if(elapsed>=15){const dt=Math.min(2,elapsed/16.67);last=t;paint(t,dt)}frame=requestAnimationFrame(loop)}
function sync(){cancelAnimationFrame(frame);last=0;if(mq.matches||document.hidden){trail=[];paint(0,1,true)}else frame=requestAnimationFrame(loop)}
function onMove(e){if(e.pointerType==='touch'||mq.matches)return;const now=performance.now(),dx=mouse.active?e.clientX-mouse.x:0,dy=mouse.active?e.clientY-mouse.y:0;if(!mouse.active){mouse.sx=e.clientX;mouse.sy=e.clientY}mouse.active=true;mouse.vx=dx;mouse.vy=dy;mouse.x=e.clientX;mouse.y=e.clientY;if(now-mouse.last>23&&Math.hypot(dx,dy)>1){trail.push({x:mouse.x,y:mouse.y,life:1});if(trail.length>20)trail.shift();mouse.last=now}}
function leave(){mouse.active=false;mouse.sx=mouse.sy=-10000}
window.addEventListener('pointermove',onMove,{passive:true});document.documentElement.addEventListener('pointerleave',leave);window.addEventListener('blur',leave);window.addEventListener('scroll',()=>{rect=mark.getBoundingClientRect()},{passive:true});
window.addEventListener('resize',()=>{if(!resizePending){resizePending=true;requestAnimationFrame(resize)}},{passive:true});document.addEventListener('visibilitychange',sync);mq.addEventListener?.('change',sync);resize();sync();
})();