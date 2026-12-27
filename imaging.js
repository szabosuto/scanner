/* Page finding, straightening and clean-up. Plain functions on {data,w,h} RGBA pixels.
   The same file is loaded by the page and by its worker (see the end). */
{
const mix=(a,b,t)=>a+(b-a)*t;
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const area=q=>Math.abs(q.reduce((s,p,i)=>{const n=q[(i+1)%4];return s+p[0]*n[1]-n[0]*p[1]},0))/2;

/* Box-average down to a long side of `size`. */
function shrink(im,size){
  const k=Math.max(im.w,im.h)/size;if(k<=1)return im;
  const w=Math.round(im.w/k),h=Math.round(im.h/k),o=new Uint8ClampedArray(w*h*4),d=im.data,st=Math.max(1,Math.floor(k/3));
  for(let y=0;y<h;y++){const y0=Math.floor(y*im.h/h),y1=Math.max(y0+1,Math.floor((y+1)*im.h/h));
    for(let x=0;x<w;x++){const x0=Math.floor(x*im.w/w),x1=Math.max(x0+1,Math.floor((x+1)*im.w/w));let r=0,g=0,b=0,n=0;
      for(let v=y0;v<y1;v+=st)for(let u=x0;u<x1;u+=st){const i=(v*im.w+u)*4;r+=d[i];g+=d[i+1];b+=d[i+2];n++}
      const j=(y*w+x)*4;o[j]=r/n;o[j+1]=g/n;o[j+2]=b/n;o[j+3]=255}}
  return{data:o,w,h};
}

/* Strongest colour-channel gradient at each pixel, after a small blur that quietens text. */
function gradients(im,blur){
  const{w,h,data}=im,n=w*h,gx=new Float32Array(n),gy=new Float32Array(n),mag=new Float32Array(n),lum=new Float32Array(n);
  let a=new Float32Array(n),t=new Float32Array(n);
  for(let c=0;c<3;c++){
    for(let i=0;i<n;i++)a[i]=data[i*4+c];
    for(let r=0;r<blur;r++){
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;t[i]=(a[x?i-1:i]+2*a[i]+a[x<w-1?i+1:i])/4}
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;a[i]=(t[y?i-w:i]+2*t[i]+t[y<h-1?i+w:i])/4}
    }
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;
      const X=(a[i-w+1]+2*a[i+1]+a[i+w+1]-a[i-w-1]-2*a[i-1]-a[i+w-1])/4,Y=(a[i+w-1]+2*a[i+w]+a[i+w+1]-a[i-w-1]-2*a[i-w]-a[i-w+1])/4,m=Math.hypot(X,Y);
      if(m>mag[i]){mag[i]=m;gx[i]=X;gy[i]=Y}}
    for(let i=0;i<n;i++)lum[i]+=a[i]/3;
  }
  return{gx,gy,mag,lum,w,h};
}

/* Finds the sheet of paper. Returns {quad:[tl,tr,br,bl], score} or null, in shares of the width and height.
   near: where it was a moment ago, which settles a close call between two outlines. */
function findPage(full,near){
  const im=shrink(full,300),{w,h}=im,G=gradients(im,2),n=w*h,{gx,gy,mag,lum}=G;
  const sorted=Float32Array.from(mag).sort(),cut=Math.max(5,Math.min(sorted[Math.floor(n*.88)],14)),
    faint=Math.max(3.5,Math.min(cut,sorted[Math.floor(n*.6)]));
  const edge=new Uint8Array(n),T=180,R=Math.ceil(Math.hypot(w,h)),acc=new Float32Array(T*(2*R+1)),cos=[],sin=[];
  for(let t=0;t<T;t++){cos[t]=Math.cos(t*Math.PI/T);sin[t]=Math.sin(t*Math.PI/T)}
  for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){const i=y*w+x,m=mag[i];if(m<faint)continue;
    const ax=Math.abs(gx[i]),ay=Math.abs(gy[i]);
    const s=ay<ax*.4?1:ax<ay*.4?w:(gx[i]*gy[i]>0?w+1:w-1);
    if(m<mag[i-s]||m<mag[i+s])continue;
    edge[i]=m<cut?1:2;const t0=Math.round(Math.atan2(gy[i],gx[i])*T/Math.PI),v=m<cut?m*.7:Math.min(m,16)+8;
    for(let k=-4;k<=4;k++){const t=((t0+k)%T+T)%T;acc[t*(2*R+1)+Math.round(x*cos[t]+y*sin[t])+R]+=v}}
  /* Peaks, kept apart by direction: V lines are upright, H lines are level. */
  const V=[],H=[],W=2*R+1,cells=[],MOST=26;
  for(let t=0;t<T;t++)for(let r=2;r<W-2;r++){const i=t*W+r,v=acc[i];if(v<260)continue;
    let top=true;for(let dt=-2;dt<=2&&top;dt++){let T2=t+dt,mirror=false;if(T2<0){T2+=T;mirror=true}else if(T2>=T){T2-=T;mirror=true}
      for(let dr=-2;dr<=2;dr++){if(!dt&&!dr)continue;const o=acc[T2*W+(mirror?W-1-r:r)+dr];if(o>v||o===v&&(dt<0||!dt&&dr<0)){top=false;break}}}
    if(top)cells.push(i)}
  cells.sort((a,b)=>acc[b]-acc[a]);
  for(const c of cells){const t=Math.floor(c/W),r=c%W-R,L=(t<45||t>=135)?V:H;if(L.length>=MOST)continue;
    if(L.some(l=>{let dt=Math.abs(l.t-t),lr=l.r;if(dt>90){dt=180-dt;lr=-lr}return dt<=4&&Math.abs(lr-r)<=4}))continue;
    L.push({t,r,c:cos[t],s:sin[t]})}
  const frame=[{c:1,s:0,r:2},{c:1,s:0,r:w-3}],frameH=[{c:0,s:1,r:2},{c:0,s:1,r:h-3}];
  for(const f of frame)V.push({...f,border:1});for(const f of frameH)H.push({...f,border:1});
  const meet=(a,b)=>{const d=a.c*b.s-a.s*b.c;return Math.abs(d)<.2?null:[(a.r*b.s-b.r*a.s)/d,(a.c*b.r-b.c*a.r)/d]};
  const P=V.map(v=>H.map(l=>meet(v,l)));
  /* For a side from p to q on line l: [share that lies on a real edge, share where the inside (+1: right or down) is brighter]. */
  /* Mean colour along a side, some pixels off it. */
  const strip=(p,q,l,off)=>{let r=0,g=0,b=0,m=0;for(let k=1;k<24;k++)for(let o=0;o<3;o++){const e=off+Math.sign(off)*o*1.5,X=Math.round(mix(p[0],q[0],k/24)+l.c*e),Y=Math.round(mix(p[1],q[1],k/24)+l.s*e);
    if(X<0||Y<0||X>=w||Y>=h)continue;const i=(Y*w+X)*4;r+=im.data[i];g+=im.data[i+1];b+=im.data[i+2];m++}return m>8?[r/m,g/m,b/m]:null};
  const side=(p,q,l,inward)=>{
    if(l.border){const c=strip(p,q,l,4*inward);return[.6,.4,c,c]}
    const N=Math.max(16,Math.round(dist(p,q)/4));let hit=0,br=0,m=0;
    const nx=l.c,ny=l.s,sg=(Math.abs(nx)>Math.abs(ny)?Math.sign(nx):Math.sign(ny))*inward;
    for(let k=1;k<N;k++){const x=mix(p[0],q[0],k/N),y=mix(p[1],q[1],k/N);if(x<3||y<3||x>w-4||y>h-4){m+=.5;hit+=.2;continue}m++;
      let ok=0;for(let o=-2;o<=2&&ok<1;o++){const X=Math.round(x+nx*o),Y=Math.round(y+ny*o),i=Y*w+X;if(edge[i]&&Math.abs(gx[i]*nx+gy[i]*ny)>.86*mag[i])ok=Math.max(ok,edge[i]>1?1:.5)}
      hit+=ok;
      const at=o=>{const X=Math.round(x+nx*o*sg),Y=Math.round(y+ny*o*sg);return X<0||Y<0||X>=w||Y>=h?null:lum[Y*w+X]},a=at(5),b=at(-5);
      if(a!==null&&b!==null&&a>b+4)br++}
    return[hit/m,br/m,strip(p,q,l,5*sg),strip(p,q,l,-5*sg)]};
  /* Whether an edge runs on past the corner q. It does at a printed band or a table, not at the end of the sheet. */
  const runsOn=(p,q,l)=>{
    if(l.border)return 0;
    const L=dist(p,q),dx=(q[0]-p[0])/L,dy=(q[1]-p[1])/L,N=9;let hit=0,m=0;
    for(let k=3;k<3+N;k++){const x=q[0]+dx*k,y=q[1]+dy*k;if(x<3||y<3||x>w-4||y>h-4)break;m++;
      for(let o=-1;o<=1;o++){const X=Math.round(x+l.c*o),Y=Math.round(y+l.s*o),i=Y*w+X;if(edge[i]>1&&Math.abs(gx[i]*l.c+gy[i]*l.s)>.86*mag[i]){hit++;break}}}
    return m>=6&&hit/m>.7?1:0};
  /* Each side is shared by many outlines, so it is measured once. */
  const nv=V.length,nh=H.length,sides=[new Map(),new Map(),new Map(),new Map()],ends=[new Map(),new Map()];
  const once=(map,key,f)=>{let v=map.get(key);if(v===undefined)map.set(key,v=f());return v};
  const level=(i,j,k,inward,which)=>once(sides[which],(i*nv+j)*nh+k,()=>side(P[i][k],P[j][k],H[k],inward));
  const upright=(k,l,i,inward,which)=>once(sides[which],(k*nh+l)*nv+i,()=>side(P[i][k],P[i][l],V[i],inward));
  const levelEnds=(i,j,k)=>once(ends[0],(i*nv+j)*nh+k,()=>runsOn(P[i][k],P[j][k],H[k])+runsOn(P[j][k],P[i][k],H[k]));
  const uprightEnds=(k,l,i)=>once(ends[1],(k*nh+l)*nv+i,()=>runsOn(P[i][k],P[i][l],V[i])+runsOn(P[i][l],P[i][k],V[i]));
  /* A corner may lie a little outside the picture. */
  /* What lies outside should look like the table, not like the page. A side whose outside looks like the page is a line printed
     on it; a side on the picture's rim that shows the table is not where the page ends. */
  const apart=(a,b)=>a&&b?Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]):999;
  const odd=S=>{let bad=0;for(const s of S){let table=999,paper=999;
      for(const t of S)if(t!==s){if(!t[1].border)table=Math.min(table,apart(s[0][3],t[0][3]));paper=Math.min(paper,apart(s[0][3],t[0][2]))}
      if(s[1].border){if(table<paper*.6&&paper>25)bad+=.15}else if(paper<table*.6&&table>25)bad+=.12}return bad};
  const tilt=(a,b)=>Math.acos(Math.min(1,Math.abs(a.c*b.c+a.s*b.s)))*180/Math.PI;
  let best=null;const lim=22,ok=P.map(r=>r.map(p=>p&&p[0]>-lim&&p[1]>-lim&&p[0]<w+lim&&p[1]<h+lim));
  for(let i=0;i<nv;i++)for(let j=0;j<nv;j++){if(i===j)continue;
    for(let k=0;k<nh;k++){if(!ok[i][k]||!ok[j][k])continue;const a=P[i][k],b=P[j][k];if(b[0]-a[0]<w*.12)continue;
      const top=level(i,j,k,1,0);if(top[0]<.3)continue;
      for(let l=0;l<nh;l++){if(l===k||!ok[j][l]||!ok[i][l])continue;const c=P[j][l],d=P[i][l];
        if(c[0]-d[0]<w*.12||d[1]-a[1]<h*.1||c[1]-b[1]<h*.1)continue;
        const q=[a,b,c,d],A=area(q)/n;if(A<.07)continue;
        const borders=(V[i].border|0)+(V[j].border|0)+(H[k].border|0)+(H[l].border|0);if(borders>2)continue;
        const s1=dist(a,b),s2=dist(b,c),s3=dist(c,d),s4=dist(d,a);
        if(Math.min(s1,s3)/Math.max(s1,s3)<.45||Math.min(s2,s4)/Math.max(s2,s4)<.45)continue;
        /* A flat sheet seen by a camera: opposite sides stay nearly parallel, however it is held. */
        const lean=Math.max(tilt(H[k],H[l]),tilt(V[i],V[j]));if(lean>28)continue;
        const S1=level(i,j,l,-1,1);if(S1[0]<.3)continue;const S2=upright(k,l,i,1,2);if(S2[0]<.3)continue;const S3=upright(k,l,j,-1,3);if(S3[0]<.3)continue;
        const mean=(top[0]+S1[0]+S2[0]+S3[0])/4,min=Math.min(top[0],S1[0],S2[0],S3[0]),bright=(top[1]+S1[1]+S2[1]+S3[1])/4;
        if(mean<.58)continue;
        let score=.65*mean+.35*min+.6*Math.sqrt(A)+.1*bright-.02*borders-.012*Math.max(0,lean-8);
        if(near){const off=Math.max(...q.map((p,i)=>Math.hypot(p[0]/w-near[i][0],p[1]/h-near[i][1])));if(off<.06)score+=.1*(1-off/.06)}
        if(best&&score<=best.score)continue;
        score-=.12*(levelEnds(i,j,k)+levelEnds(i,j,l)+uprightEnds(k,l,i)+uprightEnds(k,l,j));
        if(best&&score<=best.score)continue;
        score-=odd([[top,H[k]],[S1,H[l]],[S2,V[i]],[S3,V[j]]]);
        if(!best||score>best.score)best={score,mean,min,q}}}}
  if(!best)return null;
  return{score:best.score,mean:best.mean,quad:best.q.map(p=>[(p[0]+.5)/w,(p[1]+.5)/h])};
}

/* Pulls each side onto the exact paper edge at a larger scale. */
function refine(full,quad){
  const im=shrink(full,1100),{w,h}=im,{gx,gy,mag}=gradients(im,1),q=quad.map(p=>[p[0]*w,p[1]*h]),reach=7,lines=[];
  for(let s=0;s<4;s++){
    const a=q[s],b=q[(s+1)%4],L=dist(a,b),dx=(b[0]-a[0])/L,dy=(b[1]-a[1])/L,nx=-dy,ny=dx,pts=[];
    for(let k=4;k<=96;k++){const x=mix(a[0],b[0],k/100),y=mix(a[1],b[1],k/100);let m=6,o=null;
      for(let r=-reach;r<=reach;r++){const X=Math.round(x+nx*r),Y=Math.round(y+ny*r);if(X<1||Y<1||X>=w-1||Y>=h-1)continue;
        const i=Y*w+X,g=Math.abs(gx[i]*nx+gy[i]*ny);if(g>m&&g>.8*mag[i]){m=g;o=r}}
      if(o!==null)pts.push([k/100*L,o])}
    let A=0,B=0,use=pts;
    if(pts.length>25)for(let it=0;it<5;it++){
      const N=use.length;let sx=0,sy=0,xx=0,xy=0;for(const[x,y]of use){sx+=x;sy+=y;xx+=x*x;xy+=x*y}
      const D=N*xx-sx*sx;if(!D)break;B=(N*xy-sx*sy)/D;A=(sy-B*sx)/N;
      const lim=Math.max(1,3-it*.6),nx2=pts.filter(([x,y])=>Math.abs(y-A-B*x)<lim);if(nx2.length<20)break;use=nx2}
    const p=[a[0]+nx*A,a[1]+ny*A],e=[b[0]+nx*(A+B*L),b[1]+ny*(A+B*L)];lines.push([p,e])}
  const X=(l,m)=>{const[[x1,y1],[x2,y2]]=l,[[x3,y3],[x4,y4]]=m,d=(x1-x2)*(y3-y4)-(y1-y2)*(x3-x4),u=x1*y2-y1*x2,v=x3*y4-y3*x4;return[(u*(x3-x4)-(x1-x2)*v)/d,(u*(y3-y4)-(y1-y2)*v)/d]};
  const out=[0,1,2,3].map(i=>X(lines[(i+3)%4],lines[i]));
  /* A hair inside the edge, so no sliver of the table shows. */
  const mx=out.reduce((s,p)=>s+p[0]/4,0),my=out.reduce((s,p)=>s+p[1]/4,0);
  return out.map((p,i)=>dist(p,q[i])<14&&isFinite(p[0])?[p[0]+(mx-p[0])*.006,p[1]+(my-p[1])*.006]:null).map((p,i)=>p?[Math.min(1,Math.max(0,p[0]/w)),Math.min(1,Math.max(0,p[1]/h))]:quad[i]).map(p=>p.map(v=>Math.min(1,Math.max(0,v))));
}

/* True width:height of the sheet from its perspective (Zhang and He's whiteboard method). */
function aspect(q,w,h){
  const c=q.map(p=>[(p[0]-.5)*w,(p[1]-.5)*h]),[m1,m2,m4,m3]=c;
  const plain=(dist(c[0],c[1])+dist(c[3],c[2]))/(dist(c[0],c[3])+dist(c[1],c[2]));
  const H=a=>[a[0],a[1],1],X=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],D=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const M1=H(m1),M2=H(m2),M3=H(m3),M4=H(m4);
  const k2=D(X(M1,M4),M3)/D(X(M2,M4),M3),k3=D(X(M1,M4),M2)/D(X(M3,M4),M2);
  const n2=[0,1,2].map(i=>k2*M2[i]-M1[i]),n3=[0,1,2].map(i=>k3*M3[i]-M1[i]);
  let r=plain;
  if(Math.abs(n2[2])>.03||Math.abs(n3[2])>.03){
    const f2=-(n2[0]*n3[0]+n2[1]*n3[1])/(n2[2]*n3[2]),L=Math.max(w,h);
    if(f2>(.5*L)**2&&f2<(2.5*L)**2)r=Math.sqrt(((n2[0]**2+n2[1]**2)/f2+n2[2]**2)/((n3[0]**2+n3[1]**2)/f2+n3[2]**2))}
  if(!(r>plain*.7&&r<plain*1.4))r=plain;
  const A4=Math.SQRT1_2;
  if(Math.abs(r/A4-1)<.05)return{r:A4,a4:true};if(Math.abs(r*A4-1)<.05)return{r:1/A4,a4:true};
  return{r,a4:false};
}

/* Straightens the quad into a rectangle whose long side is at most `max`. Small sources are enlarged a little, which leaves
   room to sharpen the letters. */
function warp(im,quad,max){
  const{w,h,data}=im,q=quad.map(p=>[p[0]*w-.5,p[1]*h-.5]),{r,a4}=aspect(quad,w,h);
  const top=Math.max(dist(q[0],q[1]),dist(q[3],q[2])),left=Math.max(dist(q[0],q[3]),dist(q[1],q[2]));
  let H=Math.max(left,top/r),W=H*r;const long=Math.max(W,H),k=Math.min(max/long,Math.max(1,Math.min(1.6,2400/long)));W=Math.max(8,Math.round(W*k));H=Math.max(8,Math.round(H*k));
  const[[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=q,dx1=x1-x2,dx2=x3-x2,sx=x0-x1+x2-x3,dy1=y1-y2,dy2=y3-y2,sy=y0-y1+y2-y3,D=dx1*dy2-dx2*dy1;
  const g=(sx*dy2-dx2*sy)/D,hh=(dx1*sy-sx*dy1)/D,a=x1-x0+g*x1,b=x3-x0+hh*x3,d=y1-y0+g*y1,e=y3-y0+hh*y3;
  const o=new Uint8ClampedArray(W*H*4),mx=w-1.001,my=h-1.001;
  for(let y=0,j=0;y<H;y++){const v=(y+.5)/H;for(let x=0;x<W;x++,j+=4){const u=(x+.5)/W,z=g*u+hh*v+1;
    let X=(a*u+b*v+x0)/z,Y=(d*u+e*v+y0)/z;X=X<0?0:X>mx?mx:X;Y=Y<0?0:Y>my?my:Y;
    const xi=X|0,yi=Y|0,fx=X-xi,fy=Y-yi,i=(yi*w+xi)*4,l=i+w*4,A=(1-fx)*(1-fy),B=fx*(1-fy),C=(1-fx)*fy,E=fx*fy;
    o[j]=data[i]*A+data[i+4]*B+data[l]*C+data[l+4]*E;
    o[j+1]=data[i+1]*A+data[i+5]*B+data[l+1]*C+data[l+5]*E;
    o[j+2]=data[i+2]*A+data[i+6]*B+data[l+2]*C+data[l+6]*E;o[j+3]=255}}
  return{data:o,w:W,h:H,a4};
}

/* The colour of the bare paper across the page: a coarse grid, with printed areas filled in from around them. */
function paperMap(im){
  const{w,h,data}=im,cell=Math.max(8,Math.round(Math.max(w,h)/56)),cw=Math.ceil(w/cell),ch=Math.ceil(h/cell),N=cw*ch;
  const g=[new Float32Array(N),new Float32Array(N),new Float32Array(N)],L=new Float32Array(N),st=Math.max(1,cell>>4);
  for(let c=0;c<N;c++){const X=c%cw*cell,Y=(c/cw|0)*cell,hist=new Uint32Array(256);let n=0;
    const each=f=>{for(let y=Y;y<Math.min(h,Y+cell);y+=st)for(let x=X;x<Math.min(w,X+cell);x+=st){const i=(y*w+x)*4;f(i,(data[i]*77+data[i+1]*150+data[i+2]*29)>>8)}};
    each((i,l)=>{hist[l]++;n++});
    let k=0,t=0;for(k=255;k>0&&(t+=hist[k])<n*.3;k--);
    let r=0,gr=0,b=0,m=0;each((i,l)=>{if(l>=k){r+=data[i];gr+=data[i+1];b+=data[i+2];m++}});
    g[0][c]=r/m;g[1][c]=gr/m;g[2][c]=b/m;L[c]=(r*.3+gr*.59+b*.11)/m}
  const order=[...L.keys()].sort((a,b)=>L[b]-L[a]),top=order.slice(0,Math.ceil(N*.4)),med=f=>{const v=top.map(f).sort((a,b)=>a-b);return v[v.length>>1]};
  const rl=med(c=>g[0][c]/L[c]),bl=med(c=>g[2][c]/L[c]),ref=L[order[Math.floor(N*.05)]];
  const ok=new Uint8Array(N);let good=0;
  for(let c=0;c<N;c++){const x=c%cw,y=c/cw|0;let m=0;
    for(let v=-3;v<=3;v++)for(let u=-3;u<=3;u++){const X=x+u,Y=y+v;if(X>=0&&Y>=0&&X<cw&&Y<ch)m=Math.max(m,L[Y*cw+X])}
    if(L[c]>ref*.3&&L[c]>m*.8&&Math.abs(g[0][c]/L[c]-rl)<.09&&Math.abs(g[2][c]/L[c]-bl)<.12){ok[c]=1;good++}}
  /* Mostly picture, or a coloured cover: one even correction, so its colours stay true. Lamps tint paper from blue to
     orange, but never green, purple or strongly red or blue. */
  const gl=(1-.3*rl-.11*bl)/.59,green=gl/((rl+bl)/2),warm=rl/Math.max(.01,bl);
  if(good<N*.4||green>1.25||green<.78||warm>2.8||warm<.45){for(let c=0;c<N;c++){g[0][c]=g[1][c]=g[2][c]=Math.max(ref,120)}return{g,cw,ch,cell,picture:true}}
  for(let left=N-good,guard=0;left&&guard<200;guard++){const add=[];
    for(let c=0;c<N;c++)if(!ok[c]){const x=c%cw,y=c/cw|0;let n=0,s=[0,0,0];
      for(let v=-1;v<=1;v++)for(let u=-1;u<=1;u++){const X=x+u,Y=y+v,i=Y*cw+X;if(X>=0&&Y>=0&&X<cw&&Y<ch&&ok[i]){n++;for(let k=0;k<3;k++)s[k]+=g[k][i]}}
      if(n)add.push([c,s.map(v=>v/n)])}
    for(const[c,s]of add){ok[c]=1;left--;for(let k=0;k<3;k++)g[k][c]=s[k]}}
  for(let k=0;k<3;k++)for(let it=0;it<2;it++){const s=g[k].slice();
    for(let c=0;c<N;c++){const x=c%cw,y=c/cw|0;let n=0,t=0;for(let v=-1;v<=1;v++)for(let u=-1;u<=1;u++){const X=x+u,Y=y+v;if(X>=0&&Y>=0&&X<cw&&Y<ch){t+=s[Y*cw+X];n++}}g[k][c]=t/n}}
  return{g,cw,ch,cell};
}

/* A small blur (5-tap, run twice) of one byte per pixel. */
function soften(src,w,h){
  const a=new Uint8Array(src.length),b=new Uint8Array(src.length);
  for(let it=0,from=src;it<2;it++,from=b){
    for(let y=0,p=0;y<h;y++){a[p]=from[p];a[p+1]=from[p+1];const e=p+w;a[e-1]=from[e-1];a[e-2]=from[e-2];
      for(let i=p+2;i<e-2;i++)a[i]=(from[i-2]+from[i+2]+4*(from[i-1]+from[i+1])+6*from[i]+8)>>4;p=e}
    for(let y=0;y<h;y++){const p=y*w;if(y<2||y>h-3){b.set(a.subarray(p,p+w),p);continue}
      for(let i=p;i<p+w;i++)b[i]=(a[i-2*w]+a[i+2*w]+4*(a[i-w]+a[i+w])+6*a[i]+8)>>4}
  }
  return b;
}

/* mode: colour (white paper, true colours), photo (as taken), grey, bw. */
function clean(im,mode){
  if(mode==='photo')return im;
  const{w,h,data}=im,{g,cw,ch,cell,picture}=paperMap(im),[R,G,B]=g,ONE=200,lum=new Uint8Array(w*h),fit=v=>v>255?255:v;
  /* 1. Divide by the paper, so that bare paper is ONE everywhere. */
  for(let y=0,j=0,p=0;y<h;y++){
    const cy=Math.max(0,Math.min(ch-1.001,(y+.5)/cell-.5)),yi=cy|0,fy=cy-yi,r0=yi*cw,r1=Math.min(ch-1,yi+1)*cw;
    for(let x=0;x<w;x++,j+=4,p++){
      const cx=Math.max(0,Math.min(cw-1.001,(x+.5)/cell-.5)),xi=cx|0,xj=Math.min(cw-1,xi+1),fx=cx-xi;
      const a=(1-fx)*(1-fy)/ONE,b=fx*(1-fy)/ONE,c=(1-fx)*fy/ONE,d=fx*fy/ONE;
      const r=fit(data[j]/(R[r0+xi]*a+R[r0+xj]*b+R[r1+xi]*c+R[r1+xj]*d)),gr=fit(data[j+1]/(G[r0+xi]*a+G[r0+xj]*b+G[r1+xi]*c+G[r1+xj]*d)),bb=fit(data[j+2]/(B[r0+xi]*a+B[r0+xj]*b+B[r1+xi]*c+B[r1+xj]*d));
      data[j]=r;data[j+1]=gr;data[j+2]=bb;lum[p]=r*.3+gr*.59+bb*.11+.5}}
  const soft=soften(lum,w,h),sharp=picture?.7:1.5;
  /* 2. How dark the ink came out. Small print is photographed as grey, so that level becomes black. */
  const hist=new Uint32Array(256);let n=0;
  for(let p=0;p<lum.length;p+=3){const l=lum[p]+(lum[p]-soft[p])*sharp;if(l<ONE*.72&&soft[p]-lum[p]>4){const j=p*4,m=Math.max(data[j],data[j+1],data[j+2]);
    if(m-Math.min(data[j],data[j+1],data[j+2])<m*.3+6){hist[l<0?0:l|0]++;n++}}}
  let ink=0;if(n>200)for(let t=0;ink<255&&(t+=hist[ink])<n*.45;)ink++;
  ink=picture?.03:Math.min(.46,Math.max(.1,ink/ONE));
  const curve=(lo,hi,smooth)=>Float32Array.from({length:1024},(_,i)=>{let t=Math.min(1,Math.max(0,((i-256)/ONE-lo)/(hi-lo)));if(smooth)t=t*t*(3-2*t);return 255*t});
  const top=picture?1.05:.93,plain=curve(picture?.03:.1,top),dark=mode==='bw'?curve(.5,.82,true):curve(ink,top);
  /* 3. Sharpen, then set black and white. Greys are pushed to black ink; real colours keep their own tone. */
  for(let p=0,j=0;p<lum.length;p++,j+=4){
    let e=lum[p]-soft[p];e=e>2?(e-2)*sharp:e<-2?(e+2)*sharp:0;
    const l=lum[p]+e;
    if(mode!=='colour'){data[j]=data[j+1]=data[j+2]=dark[Math.max(0,Math.min(1023,l+256))|0];continue}
    let r=data[j]+e,gr=data[j+1]+e,b=data[j+2]+e;
    const m=Math.max(data[j],data[j+1],data[j+2],1),sat=(m-Math.min(data[j],data[j+1],data[j+2]))/m,c=sat<.1?0:sat>.26?1:(sat-.1)/.16,s=picture?1.05:.7+.65*c;
    r=l+(r-l)*s+256;gr=l+(gr-l)*s+256;b=l+(b-l)*s+256;
    r=r<0?0:r>1023?1023:r|0;gr=gr<0?0:gr>1023?1023:gr|0;b=b<0?0:b>1023?1023:b|0;
    data[j]=dark[r]+(plain[r]-dark[r])*c;data[j+1]=dark[gr]+(plain[gr]-dark[gr])*c;data[j+2]=dark[b]+(plain[b]-dark[b])*c}
  return im;
}

/* Steadies the live outline. Small wobbles are averaged out, real movement is followed quickly,
   and a single wrong or missed frame changes nothing. step(quad or null) returns the outline to show, or null. */
function tracker(){
  let cur=null,missed=0,jumps=0;
  return{step(q){
    if(!q){if(++missed>4)cur=null;return cur}
    missed=0;if(!cur){jumps=0;return cur=q.map(p=>[...p])}
    if(Math.max(...q.map((p,i)=>dist(p,cur[i])))>.07){if(++jumps>=3){jumps=0;cur=q.map(p=>[...p])}return cur}
    jumps=0;return cur=cur.map((c,i)=>{const a=Math.min(.7,.06+dist(q[i],c)*9);return[mix(c[0],q[i][0],a),mix(c[1],q[i][1],a)]});
  }};
}

/* Follows how the whole picture moves from one video frame to the next (shift, turn and zoom), much faster than looking for
   the page again. Positions are kept in a frame of reference that moves with the page: pin() takes a quad seen on a given
   frame into it, place() brings it back onto the current frame. A pose is [ar,ai,bx,by], meaning z -> a*z+b, in widths. */
function motion(){
  let last=null,pose=[1,0,0,0],W=0,H=0;
  const grey=im=>{const{w,h,data}=im,n=w*h;let a=new Float32Array(n),b=new Float32Array(n);for(let i=0;i<n;i++)a[i]=data[i*4]*.3+data[i*4+1]*.59+data[i*4+2]*.11;
    for(let r=0;r<2;r++){for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;b[i]=(a[x?i-1:i]+2*a[i]+a[x<w-1?i+1:i])/4}
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;a[i]=(b[y?i-w:i]+2*b[i]+b[y<h-1?i+w:i])/4}}return a};
  /* Least squares for the move that best explains the change between two frames, refined four times. */
  const between=(A,B,w,h)=>{
    let ar=1,ai=0,bx=0,by=0;const cx=w/2,cy=h/2;let mean=0;for(let i=0;i<A.length;i++)mean+=B[i]-A[i];mean/=A.length;
    for(let it=0;it<4;it++){
      const M=[0,0,0,0,0,0,0,0,0,0],v=[0,0,0,0];
      for(let y=2;y<h-2;y+=1)for(let x=2+(y&1);x<w-2;x+=2){const X=x-cx,Y=y-cy,u=ar*X-ai*Y+bx+cx,t=ai*X+ar*Y+by+cy;if(u<1||t<1||u>w-2.01||t>h-2.01)continue;
        const xi=u|0,yi=t|0,fx=u-xi,fy=t-yi,i=yi*w+xi,p=B[i],q=B[i+1],r=B[i+w],s=B[i+w+1];
        const e=A[y*w+x]+mean-(p*(1-fx)*(1-fy)+q*fx*(1-fy)+r*(1-fx)*fy+s*fx*fy);
        const gx=(q-p)*(1-fy)+(s-r)*fy,gy=(r-p)*(1-fx)+(s-q)*fx,k=1/(1+Math.abs(e)/8),a=gx*X+gy*Y,b=gy*X-gx*Y;
        M[0]+=k*gx*gx;M[1]+=k*gx*gy;M[2]+=k*gx*a;M[3]+=k*gx*b;M[4]+=k*gy*gy;M[5]+=k*gy*a;M[6]+=k*gy*b;M[7]+=k*a*a;M[8]+=k*a*b;M[9]+=k*b*b;
        v[0]+=k*gx*e;v[1]+=k*gy*e;v[2]+=k*a*e;v[3]+=k*b*e}
      const m=[[M[0],M[1],M[2],M[3],v[0]],[M[1],M[4],M[5],M[6],v[1]],[M[2],M[5],M[7],M[8],v[2]],[M[3],M[6],M[8],M[9],v[3]]];
      for(let c=0;c<4;c++){let p=c;for(let r=c+1;r<4;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;[m[c],m[p]]=[m[p],m[c]];if(Math.abs(m[c][c])<1)return null;
        for(let r=0;r<4;r++)if(r!==c){const f=m[r][c]/m[c][c];for(let k=c;k<5;k++)m[r][k]-=f*m[c][k]}}
      bx+=m[0][4]/m[0][0];by+=m[1][4]/m[1][1];ar+=m[2][4]/m[2][2];ai+=m[3][4]/m[3][3]}
    if(Math.hypot(bx,by)>w*.15||Math.hypot(ar-1,ai)>.12)return null;
    /* from about the centre to about the corner */
    return[ar,ai,(bx+cx-ar*cx+ai*cy)/w,(by+cy-ai*cx-ar*cy)/w]};
  const go=(p,[ar,ai,bx,by])=>{const y=p[1]*H/W;return[ar*p[0]-ai*y+bx,(ai*p[0]+ar*y+by)*W/H]};
  const back=(p,[ar,ai,bx,by])=>{const x=p[0]-bx,y=p[1]*H/W-by,n=ar*ar+ai*ai;return[(ar*x+ai*y)/n,(ar*y-ai*x)/n*W/H]};
  return{
    see(im){const g=grey(im);if(last&&W===im.w&&H===im.h){const d=between(last,g,W,H);
        if(d){const[a,b,x,y]=pose,[c,e,u,v]=d;pose=[c*a-e*b,c*b+e*a,c*x-e*y+u,e*x+c*y+v]}}
      last=g;W=im.w;H=im.h;return pose},
    pose:()=>pose,pin:(q,at)=>q.map(p=>back(p,at)),place:(q,at=pose)=>q.map(p=>go(p,at))};
}

const api={tracker,motion,shrink,findPage,refine,aspect,warp,clean};
self.Imaging=api;
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope)self.onmessage=e=>{
  const{id,job,buf,w,h,quad,mode,max,near}=e.data,im={data:new Uint8ClampedArray(buf),w,h};
  try{
    if(job==='find'){const f=findPage(im,near);self.postMessage({id,out:f&&{...f,quad:quad?f.quad:refine(im,f.quad)}})}
    else{const o=clean(warp(im,quad,max),mode);self.postMessage({id,out:{buf:o.data.buffer,w:o.w,h:o.h,a4:o.a4}},[o.data.buffer])}
  }catch(err){self.postMessage({id,err:String(err)})}
};
}
