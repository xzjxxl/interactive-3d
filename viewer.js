(() => {
'use strict';
const $=id=>document.getElementById(id), stage=$('stage'), cv=$('scene'), poster=$('poster'), cfg=window.SKULL;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], sub=(a,b)=>a.map((v,i)=>v-b[i]), mul=(a,s)=>a.map(v=>v*s), add=(a,b)=>a.map((v,i)=>v+b[i]), unit=a=>mul(a,1/Math.max(1e-8,Math.hypot(...a))), clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const rotate=(v,a,t)=>add(add(mul(v,Math.cos(t)),mul(cross(a,v),Math.sin(t))),mul(a,dot(a,v)*(1-Math.cos(t))));
const DEFAULT_ZOOM=1.32, FAR_ZOOM=3.6, NEAR_ZOOM=.56;
let gl, ext, buf, prog, model, order, depth, rows, yaw=0, pitch=0, zoom=DEFAULT_ZOOM, frame=0, mode='loading', ix=0, slide=0;
const views=cfg.views;
const root=sub(cfg.eye,cfg.center), up=unit(cfg.up);
function fallback(){
  mode='fallback'; cv.hidden=true; poster.hidden=false; applyZoom(); $('mode').textContent='多角度预览';
  $('hint').textContent='左右滑动 · 切换角度';
  show(0);
}
function show(i){
  ix=(i+views.length)%views.length; poster.src=views[ix];
  $('status').textContent='角度 '+(ix+1)+' / '+views.length+' · 轻量模式';
}
function shader(type,src){
 const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
 if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));return s;
}
function init(){
 gl=cv.getContext('webgl',{alpha:false,antialias:false,depth:false,powerPreference:'low-power'});
 if(!gl) throw Error('WebGL unavailable');
 ext=gl.getExtension('ANGLE_instanced_arrays');if(!ext)throw Error('Instancing unavailable');
 prog=gl.createProgram();
 gl.attachShader(prog,shader(gl.VERTEX_SHADER,'attribute vec2 quad,center,axisA,axisB;attribute vec4 tint;varying vec2 v;varying vec4 col;void main(){v=quad;col=tint;gl_Position=vec4(center+axisA*quad.x+axisB*quad.y,0.,1.);}'));
 gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec2 v;varying vec4 col;void main(){float r=dot(v,v);if(r>9.)discard;float a=col.a*exp(-.5*r);if(a<0.003)discard;gl_FragColor=vec4(col.rgb,a);}'));
 gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));gl.useProgram(prog);
 let quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-3,-3,3,-3,-3,3,-3,3,3,-3,3,3]),gl.STATIC_DRAW);
 let loc=gl.getAttribLocation(prog,'quad');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
 buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);
 for(const [name,n,offset] of [['center',2,0],['axisA',2,8],['axisB',2,16],['tint',4,24]]){loc=gl.getAttribLocation(prog,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,40,offset);ext.vertexAttribDivisorANGLE(loc,1);}
 gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.clearColor(.118,.124,.118,1);
}
function parse(ab){
 const prefix=new TextDecoder().decode(ab.slice(0,16*1024)), mark=prefix.match(/end_header\r?\n/);
 if(!mark||!prefix.includes('binary_little_endian')) throw Error('PLY format');
 const head=prefix.slice(0,mark.index), pos=mark.index+mark[0].length;
 const n=Number(head.match(/element vertex (\d+)/)[1]), fields=[...head.matchAll(/property float (\w+)/g)].map(x=>x[1]);
 if(n<1||n>100000||pos+n*fields.length*4!==ab.byteLength)throw Error('PLY size');
 const data=new DataView(ab,pos), map=Object.fromEntries(fields.map((k,i)=>[k,i])), out=new Float32Array(n*22), C=.28209479177387814;
 for(let j=0;j<n;j++){
  const read=k=>data.getFloat32((j*fields.length+map[k])*4,true), o=j*22;
  let w=read('rot_0'),x=read('rot_1'),y=read('rot_2'),z=read('rot_3'),l=Math.hypot(w,x,y,z)||1;
  w/=l;x/=l;y/=l;z/=l;
  const a=[1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y)],b=[2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x)],c=[2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)];
  const s=[0,1,2].map(i=>Math.exp(clamp(2*read('scale_'+i),-32,16))), cov=(i,k)=>a[i]*a[k]*s[0]+b[i]*b[k]*s[1]+c[i]*c[k]*s[2];
  out.set([read('x'),read('y'),read('z'),cov(0,0),cov(0,1),cov(0,2),cov(1,1),cov(1,2),cov(2,2),1/(1+Math.exp(-read('opacity')))],o);
  for(let k=0;k<3;k++){out[o+10+k]=.5+C*read('f_dc_'+k);for(let h=0;h<3;h++)out[o+13+3*k+h]=map['f_rest_'+(3*k+h)]===undefined?0:read('f_rest_'+(3*k+h));}
 }
 return {out,n};
}
function applyZoom(){if(mode==='fallback'){poster.style.transform='scale('+clamp(1.08/zoom,.35,2)+')';}else{update();}}
function update(){if(mode==='3d'&&!frame)frame=requestAnimationFrame(draw);}
function draw(){
 frame=0;
 const rect=stage.getBoundingClientRect(), dpr=Math.min(1.6,devicePixelRatio||1,960/rect.height);
 const W=Math.max(1,Math.round(rect.width*dpr)),H=Math.max(1,Math.round(rect.height*dpr));
 if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;gl.viewport(0,0,W,H);}
 const orbit=rotate(root,up,yaw), aside=unit(cross(orbit,up)), eye=add(cfg.center,mul(rotate(orbit,aside,pitch),zoom));
 const F=unit(sub(cfg.center,eye)), right=unit(cross(F,up)), down=unit(cross(F,right));
 const dat=model.out,n=model.n,f=Math.min(H*.9/(2*Math.tan(cfg.verticalFov*Math.PI/360)),W*.98);
 const ex=eye[0],ey=eye[1],ez=eye[2];
 for(let j=0;j<n;j++){const o=j*22;depth[j]=(dat[o]-ex)*F[0]+(dat[o+1]-ey)*F[1]+(dat[o+2]-ez)*F[2];}
 order.sort((a,b)=>depth[b]-depth[a]);
 let k=0;
 for(let i=0;i<n;i++){
  const j=order[i],o=j*22,Z=depth[j]; if(Z<.095||dat[o+9]<.009)continue;
  const X=dat[o]-ex,Y=dat[o+1]-ey,zz=dat[o+2]-ez, A=right[0]*X+right[1]*Y+right[2]*zz, B=down[0]*X+down[1]*Y+down[2]*zz;
  const cx=f*A/Z,cy=f*B/Z;if(Math.abs(cx)>W*.83||Math.abs(cy)>H*.83)continue;
  const p=f/Z,ax=p*(right[0]-F[0]*A/Z),ay=p*(right[1]-F[1]*A/Z),az=p*(right[2]-F[2]*A/Z),
    bx=p*(down[0]-F[0]*B/Z),by=p*(down[1]-F[1]*B/Z),bz=p*(down[2]-F[2]*B/Z);
  const d0=dat[o+3],d1=dat[o+4],d2=dat[o+5],d3=dat[o+6],d4=dat[o+7],d5=dat[o+8];
  const u0=d0*ax+d1*ay+d2*az,u1=d1*ax+d3*ay+d4*az,u2=d2*ax+d4*ay+d5*az;
  const v0=d0*bx+d1*by+d2*bz,v1=d1*bx+d3*by+d4*bz,v2=d2*bx+d4*by+d5*bz;
  const a=ax*u0+ay*u1+az*u2+.30,b=bx*u0+by*u1+bz*u2,c=bx*v0+by*v1+bz*v2+.30;
  const theta=.5*Math.atan2(2*b,a-c),cs=Math.cos(theta),sn=Math.sin(theta),h=Math.hypot(a-c,2*b);
  const r1=Math.min(Math.max(W,H),Math.sqrt(Math.max(.3,(a+c+h)/2))),r2=Math.min(Math.max(W,H),Math.sqrt(Math.max(.3,(a+c-h)/2)));
  rows[k++]=2*cx/W; rows[k++]=-2*cy/H;
  rows[k++]=2*cs*r1/W; rows[k++]=-2*sn*r1/H;
  rows[k++]=-2*sn*r2/W; rows[k++]=-2*cs*r2/H;
  const D=.4886025119/Math.hypot(X,Y,zz);
  for(let col=0;col<3;col++){const h=o+13+col*3;rows[k++]=clamp(dat[o+10+col]+D*(-Y*dat[h]+zz*dat[h+1]-X*dat[h+2]),0,1);}
  rows[k++]=dat[o+9];
 }
 gl.clear(gl.COLOR_BUFFER_BIT);gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,rows.subarray(0,k),gl.DYNAMIC_DRAW);
 ext.drawArraysInstancedANGLE(gl.TRIANGLES,0,6,k/10);
 if(cv.hidden&&k){cv.hidden=false;poster.hidden=true;}
}
function step(s){if(mode==='fallback')show(ix+s);else{yaw+=s*.25;update();}}
$('turn-left').onclick=()=>step(-1);$('turn-right').onclick=()=>step(1);
$('reset').onclick=()=>{yaw=pitch=0;zoom=DEFAULT_ZOOM; if(mode==='fallback')show(0);applyZoom();};
document.addEventListener('keydown',e=>{if(!stage.contains(document.activeElement))return;if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}});
function move(dx,dy){
 if(mode==='fallback'){slide+=dx;if(Math.abs(slide)>=38){show(ix+(slide<0?1:-1));slide=0;}return;}
 yaw-=dx*.008; pitch=clamp(pitch+dy*.006,-.4,.6);update();
}
const pointers=new Map();let pinch=0;
if(window.PointerEvent){
 stage.addEventListener('pointerdown',e=>{stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);slide=0;pinch=0;});
 stage.addEventListener('pointermove',e=>{const prev=pointers.get(e.pointerId);if(!prev)return;const cur=[e.clientX,e.clientY];pointers.set(e.pointerId,cur);if(pointers.size===2){const q=[...pointers.values()], l=Math.hypot(q[0][0]-q[1][0],q[0][1]-q[1][1]);if(pinch&&l>4){zoom=clamp(zoom*pinch/l,NEAR_ZOOM,FAR_ZOOM);applyZoom();}pinch=l;}else if(pointers.size===1)move(cur[0]-prev[0],cur[1]-prev[1]);});
 for(const x of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(x,e=>{pointers.delete(e.pointerId);pinch=0;});
}else{
 let previous=null;
 stage.addEventListener('touchstart',e=>{let t=e.touches[0];previous=[t.clientX,t.clientY];slide=0;pinch=0;},{passive:true});
 stage.addEventListener('touchmove',e=>{if(!previous)return;e.preventDefault();const t=e.touches[0];if(e.touches.length===2){const s=e.touches[1],l=Math.hypot(t.clientX-s.clientX,t.clientY-s.clientY);if(pinch&&l>4){zoom=clamp(zoom*pinch/l,NEAR_ZOOM,FAR_ZOOM);applyZoom();}pinch=l;}else{pinch=0;move(t.clientX-previous[0],t.clientY-previous[1]);}previous=[t.clientX,t.clientY];},{passive:false});
 for(const x of ['touchend','touchcancel'])stage.addEventListener(x,()=>{previous=null;pinch=0;});
}
stage.addEventListener('wheel',e=>{if(mode==='loading')return;e.preventDefault();zoom=clamp(zoom*Math.exp(e.deltaY*.001),NEAR_ZOOM,FAR_ZOOM);applyZoom();},{passive:false});
cv.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback();});
stage.addEventListener('dblclick',()=>reset.click());
window.addEventListener('resize',update);
if(new URLSearchParams(location.search).has('lite')){fallback();return;}
let timer=setTimeout(()=>{if(mode==='loading')fallback();},8000);
try{init();fetch('model.ply').then(r=>{if(!r.ok)throw Error(r.status);return r.arrayBuffer();}).then(ab=>{
 model=parse(ab);order=Uint32Array.from({length:model.n},(_,i)=>i);depth=new Float32Array(model.n);rows=new Float32Array(model.n*10);
 mode='3d'; $('mode').textContent='实时 3D';$('hint').textContent='一指拖动旋转 · 双指缩放';$('status').textContent='原版高斯泼溅 · '+model.n.toLocaleString('zh-CN')+' 个高斯';update();
}).catch(fallback).finally(()=>clearTimeout(timer));}catch(e){clearTimeout(timer);fallback();}
})();
