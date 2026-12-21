/* 2D Position-Based Fluids liquid solver. Density constraints (SPH kernels),
   viscosity, surface cohesion, gravity, collision response and spatial hashing.
   Runs in a dedicated Worker and renders to a transferred OffscreenCanvas. */
'use strict';
let canvas,ctx,maskCanvas,maskCtx,w=1,h=1,dpr=1,fluid=null,count=0,head=null,next=null,cols=1,rows=1;
let spacing=9.2,mass=spacing*spacing,radius=20.24,radius2=radius*radius,rho0=1,poly=0,spiky=0;
let colors=[],running=false,last=0,acc=0;
const step=1/90,gravity=1050,viscosity=.14,surfaceTension=44,iterations=4,maxSpeed=1500,escape=120;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const poly6=r2=>{if(r2>=radius2)return 0;const q=radius2-r2;return poly*q*q*q;};
function restDensity(){let sum=0,limit=Math.ceil(radius/spacing);for(let y=-limit;y<=limit;y++)for(let x=-limit;x<=limit;x++)sum+=mass*poly6((x*spacing)**2+(y*spacing)**2);return Math.max(sum,.0001);}
function gridBuild(){
  cols=Math.max(1,Math.ceil(w/radius)+1);rows=Math.max(1,Math.ceil((h+radius*8)/radius)+1);
  const n=cols*rows;if(!head||head.length!==n)head=new Int32Array(n);if(!next||next.length<count)next=new Int32Array(count);head.fill(-1);
  for(let i=0;i<count;i++){const x=clamp(Math.floor(fluid.x[i]/radius),0,cols-1),y=clamp(Math.floor(fluid.y[i]/radius),0,rows-1),k=x+y*cols;next[i]=head[k];head[k]=i;}
}
function densityPass(){
  const inv=1/rho0;
  for(let i=0;i<count;i++){
    const x=fluid.x[i],y=fluid.y[i],cx=Math.floor(x/radius),cy=Math.floor(y/radius);
    let density=mass*poly6(0),sx=0,sy=0,den=0;
    for(let oy=-1;oy<=1;oy++){const yy=cy+oy;if(yy<0||yy>=rows)continue;
      for(let ox=-1;ox<=1;ox++){const xx=cx+ox;if(xx<0||xx>=cols)continue;let j=head[xx+yy*cols];
        while(j!==-1){if(j!==i){const dx=x-fluid.x[j],dy=y-fluid.y[j],r2=dx*dx+dy*dy;
          if(r2<radius2&&r2>1e-6){const r=Math.sqrt(r2),q=radius2-r2;density+=mass*poly*q*q*q;
            const g=-spiky*(radius-r)**2/r, gx=dx*g*mass*inv,gy=dy*g*mass*inv;sx+=gx;sy+=gy;den+=gx*gx+gy*gy;}}
          j=next[j];}
      }
    }
    den+=sx*sx+sy*sy;fluid.rho[i]=density;fluid.lambda[i]=-Math.max(density*inv-1,0)/(den+8e-7);
  }
}
function solveDensity(){
  const inv=1/rho0,limit=spacing*.28,rd=radius*.31,rv=radius2-rd*rd,rw=poly*rv*rv*rv||1;
  for(let i=0;i<count;i++){
    const x=fluid.x[i],y=fluid.y[i],li=fluid.lambda[i],cx=Math.floor(x/radius),cy=Math.floor(y/radius);let sx=0,sy=0;
    for(let oy=-1;oy<=1;oy++){const yy=cy+oy;if(yy<0||yy>=rows)continue;
      for(let ox=-1;ox<=1;ox++){const xx=cx+ox;if(xx<0||xx>=cols)continue;let j=head[xx+yy*cols];
        while(j!==-1){if(j!==i){const dx=x-fluid.x[j],dy=y-fluid.y[j],r2=dx*dx+dy*dy;
          if(r2<radius2&&r2>1e-6){const r=Math.sqrt(r2),g=-spiky*(radius-r)**2/r,q=radius2-r2,ratio=poly*q*q*q/rw;
            const sc=-.00018*Math.pow(ratio,4),scale=mass*(li+fluid.lambda[j]+sc)*inv*g;sx+=scale*dx;sy+=scale*dy;}}
          j=next[j];}
      }
    }
    const m=Math.hypot(sx,sy);if(m>limit){const k=limit/m;sx*=k;sy*=k;}fluid.dx[i]=sx;fluid.dy[i]=sy;
  }
  for(let i=0;i<count;i++){fluid.x[i]+=fluid.dx[i];fluid.y[i]+=fluid.dy[i];}
}
function walls(i){
  const r=spacing*.46;
  if(fluid.x[i]<r){fluid.x[i]=r;fluid.vx[i]=Math.abs(fluid.vx[i])*.24;}
  else if(fluid.x[i]>w-r){fluid.x[i]=w-r;fluid.vx[i]=-Math.abs(fluid.vx[i])*.24;}
  if(fluid.y[i]<r){fluid.y[i]=r;fluid.vy[i]=Math.abs(fluid.vy[i])*.2;}
}
function cohesionViscosity(dt){
  const inv=1/rho0,nvx=fluid.nvx,nvy=fluid.nvy;
  for(let i=0;i<count;i++){
    const x=fluid.x[i],y=fluid.y[i],vx=fluid.vx[i],vy=fluid.vy[i],cx=Math.floor(x/radius),cy=Math.floor(y/radius);
    let sx=0,sy=0,vxSum=0,vySum=0,neighbors=0;
    for(let oy=-1;oy<=1;oy++){const yy=cy+oy;if(yy<0||yy>=rows)continue;
      for(let ox=-1;ox<=1;ox++){const xx=cx+ox;if(xx<0||xx>=cols)continue;let j=head[xx+yy*cols];
        while(j!==-1){if(j!==i){const dx=fluid.x[j]-x,dy=fluid.y[j]-y,r2=dx*dx+dy*dy;
          if(r2<radius2&&r2>1e-6){const r=Math.sqrt(r2),fall=1-r/radius,cohesion=surfaceTension*fall*fall;
            sx+=dx/r*cohesion;sy+=dy/r*cohesion;const q=radius2-r2,weight=mass*poly*q*q*q*inv;
            vxSum+=(fluid.vx[j]-vx)*weight;vySum+=(fluid.vy[j]-vy)*weight;neighbors++;}}
          j=next[j];}
      }
    }
    const norm=neighbors?1/Math.sqrt(neighbors):0;nvx[i]=vx+sx*norm*dt+viscosity*vxSum;nvy[i]=vy+(gravity+sy*norm)*dt+viscosity*vySum;
  }
  for(let i=0;i<count;i++){fluid.vx[i]=clamp(nvx[i],-maxSpeed,maxSpeed);fluid.vy[i]=clamp(nvy[i],-maxSpeed,maxSpeed);}
}
function removeGone(){
  let n=0;for(let i=0;i<count;i++){if(fluid.y[i]>h+escape||!Number.isFinite(fluid.x[i])||!Number.isFinite(fluid.y[i]))continue;
    if(n!==i){for(const k of ['x','y','ox','oy','vx','vy','lambda','rho','dx','dy','nvx','nvy'])fluid[k][n]=fluid[k][i];colors[n]=colors[i];}n++;}
  count=n;
}
function simulate(dt){
  for(let i=0;i<count;i++){fluid.ox[i]=fluid.x[i];fluid.oy[i]=fluid.y[i];fluid.vy[i]+=gravity*dt;fluid.x[i]+=fluid.vx[i]*dt;fluid.y[i]+=fluid.vy[i]*dt;walls(i);}
  for(let k=0;k<iterations;k++){gridBuild();densityPass();solveDensity();for(let i=0;i<count;i++)walls(i);}
  for(let i=0;i<count;i++){fluid.vx[i]=(fluid.x[i]-fluid.ox[i])/dt;fluid.vy[i]=(fluid.y[i]-fluid.oy[i])/dt;}
  gridBuild();cohesionViscosity(dt);removeGone();
}
function render(){
  if(!ctx||!maskCtx)return;
  maskCtx.setTransform(dpr,0,0,dpr,0,0);
  maskCtx.clearRect(0,0,w,h);
  maskCtx.globalCompositeOperation='source-over';
  maskCtx.filter='blur('+Math.max(3.5,spacing*.62)+'px)';
  maskCtx.fillStyle='#fff';
  maskCtx.beginPath();
  const blobRadius=spacing*.78;
  for(let i=0;i<count;i++){maskCtx.moveTo(fluid.x[i]+blobRadius,fluid.y[i]);maskCtx.arc(fluid.x[i],fluid.y[i],blobRadius,0,Math.PI*2);}
  maskCtx.fill();
  maskCtx.filter='none';

  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  ctx.globalCompositeOperation='source-over';
  ctx.drawImage(maskCanvas,0,0,w,h);
  ctx.globalCompositeOperation='source-in';
  const liquid=ctx.createLinearGradient(0,0,w,h);
  liquid.addColorStop(0,'#f3e7ff');
  liquid.addColorStop(.26,'#ddc8ff');
  liquid.addColorStop(.62,'#bd9be9');
  liquid.addColorStop(.84,'#e9c8e3');
  liquid.addColorStop(1,'#ad8ad9');
  ctx.fillStyle=liquid;
  ctx.fillRect(0,0,w,h);
  ctx.globalCompositeOperation='source-atop';
  ctx.lineCap='round';
  ctx.lineWidth=1.2;
  ctx.strokeStyle='rgba(255,250,255,.22)';
  for(let i=0;i<count;i+=Math.max(1,Math.floor(count/34))){
    const x=fluid.x[i],y=fluid.y[i];
    ctx.beginPath();ctx.moveTo(x-spacing*.42,y-spacing*.18);
    ctx.quadraticCurveTo(x,y-spacing*.56,x+spacing*.44,y-spacing*.08);ctx.stroke();
  }
  ctx.globalCompositeOperation='source-over';
}
function seed(rect){
  spacing=clamp(Math.min(rect.width,rect.height)/21,8.2,9.2);radius=spacing*2.2;radius2=radius*radius;mass=spacing*spacing;
  poly=4/(Math.PI*Math.pow(radius,8));spiky=30/(Math.PI*Math.pow(radius,5));rho0=restDensity();cols=Math.max(1,Math.ceil(w/radius)+1);rows=Math.max(1,Math.ceil((h+radius*8)/radius)+1);
  const corner=clamp(Math.min(rect.width,rect.height)*.15,12,32),palette=['#e9d8ff','#d7baff','#cba7f0','#e7bdda','#b99be9','#f1d8ee'],xs=[],ys=[];
  for(let y=spacing*.55;y<rect.height-spacing*.35;y+=spacing)for(let x=spacing*.55;x<rect.width-spacing*.35;x+=spacing){
    const nx=clamp(x,corner,rect.width-corner),ny=clamp(y,corner,rect.height-corner),dx=x-nx,dy=y-ny;if(dx*dx+dy*dy>corner*corner)continue;
    xs.push(rect.left+x+(Math.random()-.5)*.55);ys.push(rect.top+y+(Math.random()-.5)*.55);
    colors.push(palette[clamp(Math.floor(x/rect.width*3+y/rect.height*2)+Math.floor(Math.random()*2),0,palette.length-1)]);
  }
  count=xs.length;fluid={};for(const k of ['x','y','ox','oy','vx','vy','lambda','rho','dx','dy','nvx','nvy'])fluid[k]=new Float32Array(count);
  for(let i=0;i<count;i++){fluid.x[i]=xs[i];fluid.y[i]=ys[i];fluid.vx[i]=(Math.random()-.5)*24;fluid.vy[i]=18+Math.random()*30;}
}
function resize(nextW,nextH,ratio){
  w=Math.max(1,nextW);h=Math.max(1,nextH);dpr=clamp(ratio||1,1,1.75);
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  ctx=canvas.getContext('2d',{alpha:true,desynchronized:true});
  if(typeof OffscreenCanvas==='undefined')throw new Error('OffscreenCanvas is unavailable in this worker.');
  maskCanvas=new OffscreenCanvas(canvas.width,canvas.height);
  maskCtx=maskCanvas.getContext('2d',{alpha:true,desynchronized:true});
  if(!ctx||!maskCtx)throw new Error('Could not create the liquid drawing contexts.');
  cols=Math.ceil(w/radius)+1;rows=Math.ceil((h+radius*8)/radius)+1;
}
function tick(now){
  if(!running)return;
  try{
    if(!last)last=now;acc+=Math.min((now-last)/1000,.04);last=now;let n=0;
    while(acc>=step&&n<5){simulate(step);acc-=step;n++;}
    render();self.postMessage({type:'progress',count:count});
    if(count<=0){running=false;render();self.postMessage({type:'finished'});return;}
    if(self.requestAnimationFrame)self.requestAnimationFrame(tick);else self.setTimeout(()=>tick(performance.now()),16);
  }catch(error){running=false;self.postMessage({type:'error',message:error&&error.message?error.message:String(error)});}
}
self.onmessage=e=>{
  const m=e.data||{};
  try{
    if(m.type==='start'){
      canvas=m.canvas;if(!canvas){self.postMessage({type:'error',message:'No transferred canvas.'});return;}
      resize(m.width,m.height,m.pixelRatio);seed(m.rect);acc=0;last=0;running=true;render();
      self.postMessage({type:'started',count:count});
      if(self.requestAnimationFrame)self.requestAnimationFrame(tick);else self.setTimeout(()=>tick(performance.now()),16);
    }else if(m.type==='resize'&&canvas){
      resize(m.width,m.height,m.pixelRatio);for(let i=0;i<count;i++)walls(i);render();
    }
  }catch(error){running=false;self.postMessage({type:'error',message:error&&error.message?error.message:String(error)});}
};