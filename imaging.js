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

/* Finds the sheet of paper. Returns {quad:[tl,tr,br,bl] in 0..1, score} or null.
   near: where it was a moment ago, which settles a close call between two outlines. */
function findPage(full,near){
  const im=shrink(full,300),{w,h}=im,G=gradients(im,2),n=w*h,{gx,gy,mag,lum}=G;
  const sorted=Float32Array.from(mag).sort(),cut=Math.max(5,Math.min(sorted[Math.floor(n*.88)],14));
  const edge=new Uint8Array(n),T=180,R=Math.ceil(Math.hypot(w,h)),acc=new Float32Array(T*(2*R+1)),cos=[],sin=[];
  for(let t=0;t<T;t++){cos[t]=Math.cos(t*Math.PI/T);sin[t]=Math.sin(t*Math.PI/T)}
  for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){const i=y*w+x,m=mag[i];if(m<cut)continue;
    const ax=Math.abs(gx[i]),ay=Math.abs(gy[i]);
    const s=ay<ax*.4?1:ax<ay*.4?w:(gx[i]*gy[i]>0?w+1:w-1);
    if(m<mag[i-s]||m<mag[i+s])continue;
    edge[i]=1;const t0=Math.round(Math.atan2(gy[i],gx[i])*T/Math.PI),v=Math.min(m,16)+8;
    for(let k=-4;k<=4;k++){const t=((t0+k)%T+T)%T;acc[t*(2*R+1)+Math.round(x*cos[t]+y*sin[t])+R]+=v}}
  /* Peaks, kept apart by direction: V lines are upright, H lines are level. */
  const cells=[];for(let i=0;i<acc.length;i++)if(acc[i]>300)cells.push(i);
  cells.sort((a,b)=>acc[b]-acc[a]);
  const V=[],H=[],W=2*R+1;
  for(const c of cells.slice(0,6000)){const t=Math.floor(c/W),r=c%W-R,L=(t<45||t>=135)?V:H;if(L.length>=16)continue;
    if(L.some(l=>{let dt=Math.abs(l.t-t),lr=l.r;if(dt>90){dt=180-dt;lr=-lr}return dt<=5&&Math.abs(lr-r)<=5}))continue;
    L.push({t,r,c:cos[t],s:sin[t]})}
  const frame=[{c:1,s:0,r:2},{c:1,s:0,r:w-3}],frameH=[{c:0,s:1,r:2},{c:0,s:1,r:h-3}];
  for(const f of frame)V.push({...f,border:1});for(const f of frameH)H.push({...f,border:1});
  const meet=(a,b)=>{const d=a.c*b.s-a.s*b.c;return Math.abs(d)<.2?null:[(a.r*b.s-b.r*a.s)/d,(a.c*b.r-b.c*a.r)/d]};
  const P=V.map(v=>H.map(l=>meet(v,l)));
  /* Share of a side that lies on a real edge, and whether the inside is the brighter part. */
  const side=(p,q,l,cx,cy)=>{
    if(l.border)return[.42,.4];
    const N=Math.max(16,Math.round(dist(p,q)/4));let hit=0,br=0,m=0;
    const nx=l.c,ny=l.s,sg=Math.sign((cx-p[0])*nx+(cy-p[1])*ny)||1;
    for(let k=1;k<N;k++){const x=mix(p[0],q[0],k/N),y=mix(p[1],q[1],k/N);if(x<3||y<3||x>w-4||y>h-4){m+=.5;hit+=.2;continue}m++;
      let ok=0;for(let o=-2;o<=2&&!ok;o++){const X=Math.round(x+nx*o),Y=Math.round(y+ny*o),i=Y*w+X;if(edge[i]&&Math.abs(gx[i]*nx+gy[i]*ny)>.86*mag[i])ok=1}
      hit+=ok;
      const at=o=>{const X=Math.round(x+nx*o*sg),Y=Math.round(y+ny*o*sg);return X<0||Y<0||X>=w||Y>=h?null:lum[Y*w+X]},a=at(5),b=at(-5);
      if(a!==null&&b!==null&&a>b+4)br++}
    return[hit/m,br/m]};
  /* Whether an edge runs on past the corner q. It does at a printed band or a table, not at the end of the sheet. */
  const runsOn=(p,q,l)=>{
    if(l.border)return 0;
    const L=dist(p,q),dx=(q[0]-p[0])/L,dy=(q[1]-p[1])/L,N=9;let hit=0,m=0;
    for(let k=3;k<3+N;k++){const x=q[0]+dx*k,y=q[1]+dy*k;if(x<3||y<3||x>w-4||y>h-4)break;m++;
      for(let o=-1;o<=1;o++){const X=Math.round(x+l.c*o),Y=Math.round(y+l.s*o),i=Y*w+X;if(edge[i]&&Math.abs(gx[i]*l.c+gy[i]*l.s)>.86*mag[i]){hit++;break}}}
    return m>=6&&hit/m>.7?1:0};
  let best=null;const lim=4;
  const inside=p=>p&&p[0]>-lim&&p[1]>-lim&&p[0]<w+lim&&p[1]<h+lim;
  for(let i=0;i<V.length;i++)for(let j=0;j<V.length;j++){if(i===j)continue;
    for(let k=0;k<H.length;k++){const a=P[i][k],b=P[j][k];if(!inside(a)||!inside(b)||b[0]-a[0]<w*.12)continue;
      for(let l=0;l<H.length;l++){if(l===k)continue;const c=P[j][l],d=P[i][l];
        if(!inside(c)||!inside(d)||c[0]-d[0]<w*.12||d[1]-a[1]<h*.1||c[1]-b[1]<h*.1)continue;
        const q=[a,b,c,d],A=area(q)/n;if(A<.07)continue;
        const s1=dist(a,b),s2=dist(b,c),s3=dist(c,d),s4=dist(d,a);
        if(Math.min(s1,s3)/Math.max(s1,s3)<.45||Math.min(s2,s4)/Math.max(s2,s4)<.45)continue;
        const borders=[V[i],V[j],H[k],H[l]].filter(x=>x.border).length;if(borders>2)continue;
        const cx=(a[0]+b[0]+c[0]+d[0])/4,cy=(a[1]+b[1]+c[1]+d[1])/4;
        const S=[side(a,b,H[k],cx,cy),side(b,c,V[j],cx,cy),side(c,d,H[l],cx,cy),side(d,a,V[i],cx,cy)];
        const hits=S.map(s=>s[0]),mean=(hits[0]+hits[1]+hits[2]+hits[3])/4,min=Math.min(...hits),bright=S.reduce((s,x)=>s+x[1],0)/4;
        if(mean<.5)continue;
        let score=.65*mean+.35*min+.6*Math.sqrt(A)+.12*bright-.04*borders;
        if(near){const off=Math.max(...q.map((p,i)=>Math.hypot(p[0]/w-near[i][0],p[1]/h-near[i][1])));if(off<.06)score+=.1*(1-off/.06)}
        if(best&&score<=best.score)continue;
        score-=.12*(runsOn(a,b,H[k])+runsOn(b,a,H[k])+runsOn(b,c,V[j])+runsOn(c,b,V[j])+runsOn(c,d,H[l])+runsOn(d,c,H[l])+runsOn(d,a,V[i])+runsOn(a,d,V[i]));
        if(!best||score>best.score)best={score,mean,min,q}}}}
  if(!best||best.mean<.58||best.min<.3)return null;
  return{score:best.score,mean:best.mean,quad:best.q.map(p=>[Math.min(1,Math.max(0,(p[0]+.5)/w)),Math.min(1,Math.max(0,(p[1]+.5)/h))])};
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
  return out.map((p,i)=>dist(p,q[i])<14&&isFinite(p[0])?[p[0]+(mx-p[0])*.006,p[1]+(my-p[1])*.006]:null).map((p,i)=>p?[Math.min(1,Math.max(0,p[0]/w)),Math.min(1,Math.max(0,p[1]/h))]:quad[i]);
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
  /* Mostly picture, hardly any paper: one even correction, so its colours stay true. */
  if(good<N*.22){for(let c=0;c<N;c++){g[0][c]=g[1][c]=g[2][c]=Math.max(ref,120)}return{g,cw,ch,cell}}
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
  const{w,h,data}=im,{g,cw,ch,cell}=paperMap(im),[R,G,B]=g,ONE=200,lum=new Uint8Array(w*h),fit=v=>v>255?255:v;
  /* 1. Divide by the paper, so that bare paper is ONE everywhere. */
  for(let y=0,j=0,p=0;y<h;y++){
    const cy=Math.max(0,Math.min(ch-1.001,(y+.5)/cell-.5)),yi=cy|0,fy=cy-yi,r0=yi*cw,r1=Math.min(ch-1,yi+1)*cw;
    for(let x=0;x<w;x++,j+=4,p++){
      const cx=Math.max(0,Math.min(cw-1.001,(x+.5)/cell-.5)),xi=cx|0,xj=Math.min(cw-1,xi+1),fx=cx-xi;
      const a=(1-fx)*(1-fy)/ONE,b=fx*(1-fy)/ONE,c=(1-fx)*fy/ONE,d=fx*fy/ONE;
      const r=fit(data[j]/(R[r0+xi]*a+R[r0+xj]*b+R[r1+xi]*c+R[r1+xj]*d)),gr=fit(data[j+1]/(G[r0+xi]*a+G[r0+xj]*b+G[r1+xi]*c+G[r1+xj]*d)),bb=fit(data[j+2]/(B[r0+xi]*a+B[r0+xj]*b+B[r1+xi]*c+B[r1+xj]*d));
      data[j]=r;data[j+1]=gr;data[j+2]=bb;lum[p]=r*.3+gr*.59+bb*.11+.5}}
  const soft=soften(lum,w,h),sharp=1.5;
  /* 2. How dark the ink came out. Small print is photographed as grey, so that level becomes black. */
  const hist=new Uint32Array(256);let n=0;
  for(let p=0;p<lum.length;p+=3){const l=lum[p]+(lum[p]-soft[p])*sharp;if(l<ONE*.72&&soft[p]-lum[p]>4){const j=p*4,m=Math.max(data[j],data[j+1],data[j+2]);
    if(m-Math.min(data[j],data[j+1],data[j+2])<m*.3+6){hist[l<0?0:l|0]++;n++}}}
  let ink=0;if(n>200)for(let t=0;ink<255&&(t+=hist[ink])<n*.45;)ink++;
  ink=Math.min(.46,Math.max(.1,ink/ONE));
  const curve=(lo,hi,smooth)=>Float32Array.from({length:1024},(_,i)=>{let t=Math.min(1,Math.max(0,((i-256)/ONE-lo)/(hi-lo)));if(smooth)t=t*t*(3-2*t);return 255*t});
  const plain=curve(.1,.93),dark=mode==='bw'?curve(.5,.82,true):curve(ink,.93);
  /* 3. Sharpen, then set black and white. Greys are pushed to black ink; real colours keep their own tone. */
  for(let p=0,j=0;p<lum.length;p++,j+=4){
    let e=lum[p]-soft[p];e=e>2?(e-2)*sharp:e<-2?(e+2)*sharp:0;
    const l=lum[p]+e;
    if(mode!=='colour'){data[j]=data[j+1]=data[j+2]=dark[Math.max(0,Math.min(1023,l+256))|0];continue}
    let r=data[j]+e,gr=data[j+1]+e,b=data[j+2]+e;
    const m=Math.max(data[j],data[j+1],data[j+2],1),sat=(m-Math.min(data[j],data[j+1],data[j+2]))/m,c=sat<.1?0:sat>.26?1:(sat-.1)/.16,s=.7+.65*c;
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
    jumps=0;return cur=cur.map((c,i)=>{const a=Math.min(.75,.1+dist(q[i],c)*14);return[mix(c[0],q[i][0],a),mix(c[1],q[i][1],a)]});
  }};
}

const api={tracker,shrink,findPage,refine,aspect,warp,clean};
self.Imaging=api;
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope)self.onmessage=e=>{
  const{id,job,buf,w,h,quad,mode,max,near}=e.data,im={data:new Uint8ClampedArray(buf),w,h};
  try{
    if(job==='find'){const f=findPage(im,near);self.postMessage({id,out:f&&{...f,quad:quad?f.quad:refine(im,f.quad)}})}
    else{const o=clean(warp(im,quad,max),mode);self.postMessage({id,out:{buf:o.data.buffer,w:o.w,h:o.h,a4:o.a4}},[o.data.buffer])}
  }catch(err){self.postMessage({id,err:String(err)})}
};
}
