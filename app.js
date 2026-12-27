/* Screens, storage, camera, sharing. Scans live only in this browser's IndexedDB. */
{
const $=id=>document.getElementById(id),el=(t,p={},...k)=>{const e=Object.assign(document.createElement(t),p);e.append(...k);return e};
const pref=(k,v)=>{try{if(v===undefined)return localStorage.getItem('scanner-'+k);localStorage.setItem('scanner-'+k,v)}catch{return null}};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
let toastT;const toast=(s,ms=3500)=>{$('toast').textContent=s;$('toast').hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>$('toast').hidden=true,ms)};
const oops=(what,e)=>{console.error(e);toast(what+(e?.name==='QuotaExceededError'?' The phone is out of space for this app.':''),6000)};
const inClaude=!!self.claude,VERSION=5; /* keep in step with V in sw.js */

/* ---------- storage: docs {id,name,made,pages:[ids],text}, pages {id,doc,src,quad,mode,out,thumb,w,h,a4,words,text} ---------- */
const mem={docs:new Map(),pages:new Map()};
const dbReady=new Promise(ok=>{try{const r=indexedDB.open('scanner',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('docs',{keyPath:'id'});r.result.createObjectStore('pages',{keyPath:'id'})};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>ok(null)}catch{ok(null)}});
const run=async(store,mode,f)=>{const db=await dbReady;return new Promise((ok,no)=>{const t=db.transaction(store,mode),r=f(t.objectStore(store));
  t.oncomplete=()=>ok(r.result);t.onerror=t.onabort=()=>no(t.error)})};
const db={
  async all(){return await dbReady?run('docs','readonly',s=>s.getAll()):[...mem.docs.values()]},
  async get(st,id){return await dbReady?run(st,'readonly',s=>s.get(id)):mem[st].get(id)},
  async put(st,v){return await dbReady?run(st,'readwrite',s=>s.put(v)):mem[st].set(v.id,v)},
  async del(st,id){return await dbReady?run(st,'readwrite',s=>s.delete(id)):mem[st].delete(id)}
};
dbReady.then(d=>{if(!d)toast('Storage is off in this browser. Scans will be lost when you close the page.',8000)});

/* ---------- pixels ---------- */
let worker=null,seq=0;const waits=new Map();
try{worker=new Worker('imaging.js');
  worker.onmessage=e=>{const w=waits.get(e.data.id);waits.delete(e.data.id);e.data.err?w.no(Error(e.data.err)):w.ok(e.data.out)};
  worker.onerror=()=>{worker=null;for(const w of waits.values())w.redo();waits.clear()}}catch{worker=null}
/* job: find | make. Runs in the worker, or here if the worker cannot start. */
const pixels=(job,im,o={})=>{
  const here=async d=>{const I=self.Imaging,x={data:d,w:im.width,h:im.height};
    if(job==='find'){const f=I.findPage(x,o.near);return f&&{...f,quad:o.quick?f.quad:I.refine(x,f.quad)}}
    const r=I.clean(I.warp(x,o.quad,o.max),o.mode);return{buf:r.data.buffer,w:r.w,h:r.h,a4:r.a4}};
  if(!worker)return here(im.data);
  return new Promise((ok,no)=>{const id=++seq,copy=o.keep||job==='find'&&!o.quick?im.data.slice():im.data;
    waits.set(id,{ok,no,redo:()=>here(copy.byteLength?copy:im.data).then(ok,no)});
    worker.postMessage({id,job,buf:copy.buffer,w:im.width,h:im.height,quad:o.quick||o.quad,mode:o.mode,max:o.max,near:o.near})})};
const toBlob=(c,q=.85)=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('No picture')),'image/jpeg',q));
const canvas=(w,h)=>el('canvas',{width:w,height:h});
const load=async blob=>{const u=URL.createObjectURL(blob),i=new Image;i.src=u;try{await i.decode()}finally{setTimeout(()=>URL.revokeObjectURL(u),2000)}return i};
/* Up to 12 megapixels: more than that and iPhones refuse the canvas. */
const raster=async(blob,cap=12.6e6)=>{const i=await load(blob),k=Math.min(1,Math.sqrt(cap/(i.naturalWidth*i.naturalHeight))),c=canvas(Math.round(i.naturalWidth*k),Math.round(i.naturalHeight*k)),x=c.getContext('2d',{willReadFrequently:true});
  x.drawImage(i,0,0,c.width,c.height);const d=x.getImageData(0,0,c.width,c.height);c.width=c.height=0;return d};
const WHOLE=[[0,0],[1,0],[1,1],[0,1]];
async function render(page,im){
  im??=await raster(page.src);
  const r=await pixels('make',im,{quad:page.quad,mode:page.mode,max:3000});
  const c=canvas(r.w,r.h);c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.buf),r.w,r.h),0,0);
  page.out=await toBlob(c,.88);page.w=r.w;page.h=r.h;page.a4=r.a4;
  const k=420/Math.max(r.w,r.h),t=canvas(Math.round(r.w*k),Math.round(r.h*k)),x=t.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(c,0,0,t.width,t.height);
  page.thumb=await toBlob(t,.8);c.width=c.height=t.width=t.height=0;page.words=null;page.text='';return page;
}

/* ---------- adding pages, one at a time so memory stays low ---------- */
let queue=Promise.resolve(),waiting=0;
const stamp=()=>{const d=new Date,p=v=>String(v).padStart(2,'0');return`Scan ${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`};
const newDoc=async()=>{const d={id:uid(),name:stamp(),made:Date.now(),pages:[],text:''};await db.put('docs',d);return d.id};
const change=async(id,f)=>{const d=await db.get('docs',id);if(!d)return null;f(d);await db.put('docs',d);return d};
/* Changes to one document must not overlap. */
let docLock=Promise.resolve();const edit=(id,f)=>docLock=docLock.catch(()=>{}).then(()=>change(id,f));
function add(docId,blob,seen){
  waiting++;show();
  return queue=queue.then(async()=>{
    try{
      const im=await raster(blob),found=seen===undefined?await pixels('find',im):seen;
      const page=await render({id:uid(),doc:docId,src:blob,quad:found?.quad||WHOLE,mode:pref('mode')||'colour'},im);
      await db.put('pages',page);
      if(!await edit(docId,d=>d.pages.push(page.id)))await db.del('pages',page.id);
      if(!found)toast('Could not see the edges of the page. Open it and use Corners to set them.',5000);
      return page;
    }catch(e){oops('That picture could not be added.',e)}finally{waiting--;show()}
  });
}
async function addFiles(files,docId){
  files=[...files];if(!files.length)return;
  docId??=await newDoc();navigator.storage?.persist?.().catch(()=>{});
  go('doc-'+docId);for(const f of files)add(docId,f);
}

/* ---------- screens, by address: #doc-ID and #page-ID ---------- */
const go=h=>{if(location.hash.slice(1)===h)show();else location.hash=h};
const urls={};const fresh=(where,blob)=>{const u=URL.createObjectURL(blob);(urls[where]??=[]).push(u);return u};
const drop=where=>{const old=urls[where]||[];urls[where]=[];setTimeout(()=>old.forEach(u=>URL.revokeObjectURL(u)),1500)};
const plural=(n,w)=>n+' '+w+(n===1?'':'s');
const day=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
let cur=null,page=null,turn=0;
async function show(){
  const my=++turn,[,kind,id]=location.hash.match(/^#(doc|page)-(\w+)$/)||[];
  try{
    if(kind==='page'){const p=await db.get('pages',id);if(my!==turn)return;if(p){await openPage(p);return}}
    page=null;$('edit').hidden=true;
    if(kind==='doc'){const d=await db.get('docs',id);if(my!==turn)return;if(d){await openDoc(d,my);return}}
    cur=null;$('doc').hidden=true;$('home').hidden=false;await openHome(my);
  }catch(e){oops('Something went wrong opening that.',e)}
}
addEventListener('hashchange',()=>{closeCrop();show();if(!$('edit').hidden)return;scrollTo(0,0)});

async function openHome(my){
  const docs=(await db.all()).sort((a,b)=>b.made-a.made),q=$('q').value.trim().toLocaleLowerCase();
  const hits=docs.filter(d=>!q||(d.name+' '+d.text).toLocaleLowerCase().includes(q));
  const tiles=[];
  for(const d of hits){const p=d.pages[0]&&await db.get('pages',d.pages[0]);if(my!==turn)return;tiles.push([d,p])}
  drop('home');
  $('list').replaceChildren(...tiles.map(([d,p])=>{const s=el('span',{className:'sheet'});if(p)s.append(el('img',{src:fresh('home',p.thumb),alt:''}));else s.append(el('em',{textContent:waiting?'Working…':'Empty'}));
    return el('button',{onclick:()=>go('doc-'+d.id)},s,el('b',{textContent:d.name}),el('small',{textContent:plural(d.pages.length,'page')+', '+day(d.made)}))}));
  $('about').textContent='Version '+VERSION+(pref('camera')?', camera '+pref('camera'):'');
  $('empty').hidden=docs.length>0;$('q').hidden=!docs.length;$('none').hidden=!docs.length||hits.length>0;
}
$('q').oninput=show;

async function openDoc(d,my){
  const ps=(await Promise.all(d.pages.map(i=>db.get('pages',i)))).filter(Boolean);if(my!==turn)return;
  const same=cur?.id===d.id;cur=d;$('home').hidden=true;$('doc').hidden=false;
  if(!same||document.activeElement!==$('name'))$('name').value=d.name;
  const size=ps.reduce((s,p)=>s+p.out.size,0);
  $('meta').textContent=[plural(ps.length,'page'),ps.length&&mb(size),day(d.made)].filter(Boolean).join(', ');
  drop('doc');
  const tiles=ps.map((p,i)=>el('button',{onclick:()=>go('page-'+p.id),ariaLabel:'Open page '+(i+1)},el('span',{className:'sheet'},el('img',{src:fresh('doc',p.thumb),alt:''})),el('small',{textContent:'Page '+(i+1)})));
  for(let i=0;i<waiting;i++)tiles.push(el('div',{},el('span',{className:'sheet'},el('em',{textContent:'Straightening…'}))));
  if(!tiles.length)tiles.push(el('p',{className:'note',textContent:'No pages yet. Use Add to scan one.'}));
  $('pages').replaceChildren(...tiles);
  $('share').disabled=!ps.length||waiting>0;$('kill').disabled=waiting>0;
  if(!ocrBusy){const left=ps.filter(p=>!p.words).length;$('ocr').hidden=!ps.length;$('ocrgo').hidden=!left;$('ocrgo').disabled=waiting>0;$('ocrgo').textContent='Recognise text';
    $('ocrsay').textContent=left?'Make the text searchable and copyable, in Hungarian and English. It is read on this device.':'The text is recognised. You can search for it here and in the PDF.'}
}
const mb=b=>b>1e6?(b/1e6).toFixed(1)+' MB':Math.ceil(b/1e3)+' KB';
const rename=async()=>{const n=$('name').value.trim();if(!cur||n===cur.name)return;if(!n){$('name').value=cur.name;return}cur.name=n;await edit(cur.id,d=>d.name=n)};
$('name').onchange=rename;$('name').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('back').onclick=()=>go('');
const sure=text=>new Promise(ok=>{$('suretext').textContent=text;const d=$('sure');d.returnValue='';$('sureyes').onclick=()=>d.close('yes');$('sureno').onclick=()=>d.close();d.onclose=()=>ok(d.returnValue==='yes');d.showModal()});
$('kill').onclick=async()=>{const d=await db.get('docs',cur.id);if(!d||!await sure(`Delete “${d.name}” and its ${plural(d.pages.length,'page')}?`))return;
  await db.del('docs',d.id);for(const p of d.pages)await db.del('pages',p);go('')};

/* ---------- one page ---------- */
async function openPage(p){
  const d=await db.get('docs',p.doc);if(!d)return go('');
  cur=d;page=p;$('home').hidden=true;$('edit').hidden=false;$('doc').hidden=false;
  drop('page');$('shot').src=fresh('page',p.out);
  const i=d.pages.indexOf(p.id);$('edno').textContent=`Page ${i+1} of ${d.pages.length}`;
  $('tprev').disabled=i<=0;$('tnext').disabled=i>=d.pages.length-1;
  for(const b of document.querySelectorAll('[data-mode]'))b.ariaPressed=String(b.dataset.mode===p.mode);
}
const busy=on=>{$('busy').hidden=!on;for(const b of document.querySelectorAll('#edtools button,#croptools button,#edit>.bar button'))b.disabled=on};
async function redo(ch){
  const p={...page,...ch};busy(true);
  try{await render(p);await db.put('pages',p);await refreshText(p.doc);if(page?.id===p.id)page=p}catch(e){oops('That change did not work.',e)}finally{busy(false);show()}
}
const refreshText=async id=>{const d=await db.get('docs',id);if(!d)return;const t=[];for(const i of d.pages)t.push((await db.get('pages',i))?.text||'');await edit(id,x=>x.text=t.join('\n\n').trim())};
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>{pref('mode',b.dataset.mode);if(page.mode!==b.dataset.mode)redo({mode:b.dataset.mode})};
$('trot').onclick=()=>{const q=page.quad;redo({quad:[q[3],q[0],q[1],q[2]]})};
const move=async by=>{await edit(page.doc,d=>{const i=d.pages.indexOf(page.id),j=i+by;if(d.pages[j])[d.pages[i],d.pages[j]]=[d.pages[j],d.pages[i]]});await refreshText(page.doc);show()};
$('tprev').onclick=()=>move(-1);$('tnext').onclick=()=>move(1);
$('edback').onclick=()=>go('doc-'+page.doc);
$('eddel').onclick=async()=>{const p=page;if(!await sure('Delete this page?'))return;await edit(p.doc,d=>d.pages=d.pages.filter(i=>i!==p.id));await db.del('pages',p.id);await refreshText(p.doc);go('doc-'+p.doc)};
$('tpic').onclick=()=>give([new File([page.out],fileName(cur.name)+` page ${cur.pages.indexOf(page.id)+1}.jpg`,{type:'image/jpeg'})]);

/* Corners */
let quad=null,photo=null;const crop=$('crop'),grips=[0,1,2,3].map(i=>{const g=el('button',{className:'grip',ariaLabel:['Top left','Top right','Bottom right','Bottom left'][i]+' corner'});crop.append(g);
  const put=(x,y)=>{quad[i]=[Math.min(1,Math.max(0,x)),Math.min(1,Math.max(0,y))];drawCrop();lens(i)};let off=null;
  g.onpointerdown=e=>{e.preventDefault();g.setPointerCapture(e.pointerId);const r=crop.getBoundingClientRect();off=[quad[i][0]*r.width-(e.clientX-r.left),quad[i][1]*r.height-(e.clientY-r.top)];lens(i)};
  g.onpointermove=e=>{if(!off)return;const r=crop.getBoundingClientRect();put((e.clientX-r.left+off[0])/r.width,(e.clientY-r.top+off[1])/r.height)};
  g.onpointerup=g.onpointercancel=()=>{off=null;$('lens').hidden=true};
  g.onkeydown=e=>{const m={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(m){e.preventDefault();put(quad[i][0]+m[0]*.004,quad[i][1]+m[1]*.004)}};
  g.onblur=()=>$('lens').hidden=true;return g});
function fitCrop(){if(!photo)return;const s=$('edstage').getBoundingClientRect(),k=Math.min((s.width-44)/photo.naturalWidth,(s.height-44)/photo.naturalHeight),w=photo.naturalWidth*k,h=photo.naturalHeight*k;
  Object.assign(crop.style,{width:w+'px',height:h+'px',left:(s.width-w)/2+'px',top:(s.height-h)/2+'px'});drawCrop()}
function drawCrop(){const w=crop.clientWidth,h=crop.clientHeight;crop.querySelector('polygon').setAttribute('points',quad.map(p=>p[0]*w+','+p[1]*h).join(' '));
  grips.forEach((g,i)=>{g.style.left=quad[i][0]*100+'%';g.style.top=quad[i][1]*100+'%'})}
/* A magnifier beside the finger, which would otherwise hide the corner. */
function lens(i){const c=$('lens'),x=c.getContext('2d'),W=photo.naturalWidth,H=photo.naturalHeight,r=Math.max(W,H)/18,[a,b]=quad[i];
  x.fillStyle='#000';x.fillRect(0,0,248,248);const k=248/(2*r);x.drawImage(photo,(-a*W+r)*k,(-b*H+r)*k,W*k,H*k);
  x.strokeStyle='#00b4e6';x.lineWidth=4;x.beginPath();for(const j of[(i+3)%4,i,(i+1)%4])x.lineTo((quad[j][0]*W-a*W+r)*k,(quad[j][1]*H-b*H+r)*k);x.stroke();
  c.style.left=(a<.5?crop.clientWidth-124:0)+'px';c.style.top=(b<.5?crop.clientHeight-124:0)+'px';c.hidden=false}
$('tcrop').onclick=async()=>{busy(true);try{photo=await load(page.src);const i=crop.querySelector('img');i.src=fresh('page',page.src);
  /* Corners are shown in the order they sit in the photo; a rotation is kept apart. */
  const s=page.quad.map(p=>p[0]+p[1]);spin=s.indexOf(Math.min(...s));quad=[0,1,2,3].map(k=>[...page.quad[(k+spin)%4]]);
  crop.hidden=false;$('shot').hidden=true;$('edtools').hidden=true;$('croptools').hidden=false;fitCrop()}catch(e){oops('The original photo could not be opened.',e)}finally{busy(false)}};
let spin=0;
const closeCrop=()=>{photo=null;crop.hidden=true;$('lens').hidden=true;$('shot').hidden=false;$('edtools').hidden=false;$('croptools').hidden=true};
$('cno').onclick=closeCrop;
$('cauto').onclick=async()=>{busy(true);try{const f=await pixels('find',await raster(page.src));if(f){quad=f.quad;drawCrop()}else toast('No page edges found. Drag the corners by hand.')}catch(e){oops('That did not work.',e)}finally{busy(false)}};
$('cyes').onclick=()=>{const t=quad.reduce((s,p,i)=>{const a=quad[(i+1)%4],b=quad[(i+2)%4];return s+((a[0]-p[0])*(b[1]-a[1])-(a[1]-p[1])*(b[0]-a[0])>0?1:0)},0);
  if(t<4)return toast('The corners cross over each other. Put each one on its own corner of the page.');
  const q=[0,1,2,3].map(k=>quad[(k-spin+4)%4]);closeCrop();redo({quad:q})};
addEventListener('resize',()=>{fitCrop();fitCam()});

/* ---------- camera ---------- */
const cam=$('cam'),video=cam.querySelector('video'),over=cam.querySelector('svg.o'),poly=over.querySelector('polygon');
let stream=null,target=null,shots=0,camBox=null,auto=pref('auto')==='on',held=null,seenAt=null,loopId=0;
const tip=s=>{if($('tip').textContent!==s)$('tip').textContent=s};
const small=canvas(1,1);
function fitCam(){if(!video.videoWidth)return;const s=$('camstage').getBoundingClientRect(),k=Math.min(s.width/video.videoWidth,s.height/video.videoHeight),w=video.videoWidth*k,h=video.videoHeight*k;
  camBox=[w,h];Object.assign(over.style,{left:(s.width-w)/2+'px',top:(s.height-h)/2+'px',width:w+'px',height:h+'px'})}
async function openCam(docId,n=0){
  target=docId||null;shots=n;cam.hidden=false;
  $('nocam').hidden=true;$('hd').hidden=false;endAsk();seenAt=null;$('shutter').disabled=true;$('torch').hidden=true;$('tip').hidden=false;poly.setAttribute('hidden','');tip('Starting camera…');drawAuto();
  const id=++loopId;
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw Error('none');
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:3840},height:{ideal:2160}}});
    if(id!==loopId){s.getTracks().forEach(t=>t.stop());return}
    stream=s;video.srcObject=s;await video.play();fitCam();pref('camera',video.videoWidth+' × '+video.videoHeight);$('shutter').disabled=false;
    $('torch').hidden=!s.getVideoTracks()[0].getCapabilities?.().torch;$('torch').ariaPressed='false';$('torch').textContent='Light';
    watch(id);
  }catch(e){if(id!==loopId)return;stopCam();$('tip').hidden=true;$('hd').hidden=true;$('nocam').hidden=false}
}
const stopCam=()=>{stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null};
function closeCam(){loopId++;stopCam();endAsk();cam.hidden=true;if(target&&shots)go('doc-'+target);else show()}
video.onresize=fitCam;
/* Looks for the page a few times a second. With Auto on, a page held still for about a second is taken by itself. */
async function watch(id){
  /* goal and drawn are pinned to the page (see motion in imaging.js), so the outline moves with every video frame,
     while the slower search for the page only corrects it. */
  let prev=null,still=0,armed=true,taken=null,gone=0,track,move,goal,drawn,last=0;
  const start=()=>{track=self.Imaging.tracker();move=self.Imaging.motion();goal=drawn=null};start();
  const tiny=canvas(1,1),tx=tiny.getContext('2d',{willReadFrequently:true});
  const look=()=>{const k=110/Math.max(video.videoWidth,video.videoHeight),w=Math.round(video.videoWidth*k),h=Math.round(video.videoHeight*k);if(tiny.width!==w||tiny.height!==h){tiny.width=w;tiny.height=h}
    tx.drawImage(video,0,0,w,h);return move.see({data:tx.getImageData(0,0,w,h).data,w,h})};
  const nextFrame=f=>video.requestVideoFrameCallback?video.requestVideoFrameCallback(f):requestAnimationFrame(f);
  const follow=()=>{if(id!==loopId||!stream)return;nextFrame(follow);if(held||document.hidden||!video.videoWidth)return;
    const t=performance.now(),k=1-Math.exp(-(t-last)/120);last=t;look();if(!goal){drawn=null;outline(null);return}
    drawn=drawn?drawn.map((p,i)=>[p[0]+(goal[i][0]-p[0])*k,p[1]+(goal[i][1]-p[1])*k]):goal;outline(seenAt=move.place(drawn))};
  nextFrame(follow);
  while(id===loopId&&stream){
    await new Promise(r=>setTimeout(r,90));if(!video.videoWidth||document.hidden||held){prev=null;start();continue}
    const k=300/Math.max(video.videoWidth,video.videoHeight);small.width=Math.round(video.videoWidth*k);small.height=Math.round(video.videoHeight*k);
    const x=small.getContext('2d',{willReadFrequently:true});x.drawImage(video,0,0,small.width,small.height);const at=look();
    const f=await pixels('find',x.getImageData(0,0,small.width,small.height),{quick:true,near:goal&&move.place(goal)}).catch(()=>null);if(id!==loopId)return;if(held)continue;
    goal=track.step(f&&move.pin(f.quad,at));const q=goal&&move.place(goal);if(!q)seenAt=null;
    if(!q){still=0;prev=null;if(++gone>2)armed=true;tip('Point at a page');continue}
    gone=0;const far=(a,b)=>Math.max(...a.map((p,i)=>Math.hypot(p[0]-b[i][0],p[1]-b[i][1])));
    if(taken&&far(q,taken)>.1)armed=true;
    const now=performance.now();if(!prev||far(q,prev)>.025){prev=q;still=now}
    if(!auto){tip('Page found');continue}
    if(!armed){tip('Point at the next page');continue}
    tip('Hold still');
    if(now-still>1000&&f&&f.mean>.8){taken=q;armed=false;await take()}
  }
}
/* A taken page stays on screen with its border drawn, and nothing more is scanned until the person says so. */
const outline=q=>{if(q){poly.setAttribute('points',q.map(p=>p[0]*camBox[0]+','+p[1]*camBox[1]).join(' '));poly.removeAttribute('hidden')}else poly.setAttribute('hidden','')};
const camSay=()=>{$('last').textContent=shots||'';$('last').className=shots?'has':'';$('done').hidden=!shots;$('camx').textContent=shots?'':'Cancel';$('camx').disabled=!!shots};
function endAsk(){held=null;$('still').hidden=true;$('ask').hidden=true;cam.querySelector('.shoot').hidden=false;$('auto').disabled=$('hd').disabled=false;camSay()}
async function take(){
  if(held||!stream||!video.videoWidth)return;
  const c=$('still'),me=held={};c.width=video.videoWidth;c.height=video.videoHeight;const x=c.getContext('2d');
  $('shutter').disabled=true;tip('Hold still');await sharpest(x,c.width,c.height);$('shutter').disabled=false;if(held!==me)return;
  c.hidden=false;
  $('flash').classList.remove('on');void $('flash').offsetWidth;$('flash').classList.add('on');outline(null);tip('Finding the borders…');
  cam.querySelector('.shoot').hidden=true;$('ask').hidden=false;$('auto').disabled=$('hd').disabled=true;$('next').disabled=$('fin').disabled=true;
  try{
    const f=await pixels('find',x.getImageData(0,0,c.width,c.height),{near:seenAt}),b=await toBlob(c,.93);if(held!==me)return;
    me.quad=f?.quad||null;me.blob=b;fitCam();outline(me.quad);
    tip(f?'Borders found. Scan another page?':'No borders seen. Retake, or set them later');$('next').disabled=$('fin').disabled=false;
  }catch(e){if(held===me){endAsk();oops('That page could not be taken.',e)}}
}
/* Hands shake: of several frames in a row, keeps the one with the crispest detail. */
async function sharpest(x,w,h){
  const n=Math.min(480,w,h),probe=canvas(n,n),y=probe.getContext('2d',{willReadFrequently:true});let best=-1;
  for(let k=0;k<6;k++){
    if(k)await new Promise(r=>video.requestVideoFrameCallback?(video.requestVideoFrameCallback(r),setTimeout(r,150)):setTimeout(r,50));
    if(!stream)return;
    /* Measured on the very picture that would be kept: four patches of the middle, at full detail. */
    let s=0;const f=n/2;for(let i=0;i<4;i++)y.drawImage(video,w*(i%2?.62:.38)-f/2,h*(i>1?.62:.38)-f/2,f,f,i%2*f,(i>>1)*f,f,f);
    const d=y.getImageData(0,0,n,n).data;for(let v=1;v<n-1;v++)for(let u=1;u<n-1;u++){const i=(v*n+u)*4+1,l=4*d[i]-d[i-4]-d[i+4]-d[i-n*4]-d[i+n*4];s+=l*l}
    if(s>best*1.03){best=s;x.drawImage(video,0,0,w,h)}
  }
}
async function keep(){const{blob,quad}=held;shots++;
  if(!target){target=await newDoc();navigator.storage?.persist?.().catch(()=>{})}
  add(target,blob,quad&&{quad})}
$('again').onclick=()=>{endAsk();outline(null);tip('Point at the page')};
for(const[b,end]of[['next',false],['fin',true]])$(b).onclick=async()=>{if(!held?.blob)return;$('next').disabled=$('fin').disabled=true;
  try{await keep();endAsk();outline(null);tip('Point at the next page');if(end)closeCam()}catch(e){oops('That page could not be saved.',e);endAsk()}};
$('shutter').onclick=take;$('camx').onclick=$('done').onclick=closeCam;
const drawAuto=()=>{$('auto').textContent='Auto: '+(auto?'on':'off');$('auto').ariaPressed=String(auto)};
$('auto').onclick=()=>{auto=!auto;pref('auto',auto?'on':'off');drawAuto()};
$('torch').onclick=async()=>{const on=$('torch').ariaPressed!=='true';try{await stream.getVideoTracks()[0].applyConstraints({advanced:[{torch:on}]});$('torch').ariaPressed=String(on);$('torch').textContent=on?'Light: on':'Light'}catch{$('torch').hidden=true}};
document.addEventListener('visibilitychange',()=>{if(cam.hidden)return;if(held)return;if(document.hidden){loopId++;stopCam()}else if(!stream&&$('nocam').hidden)openCam(target,shots)});
$('scan').onclick=()=>openCam();$('more').onclick=()=>openCam(cur.id);
let into=null;
$('import').onclick=()=>{into=null;$('file').click()};$('moreph').onclick=()=>{into=cur.id;$('file').click()};
$('hd').onclick=$('native').onclick=()=>{into=target;$('snap').click()};
for(const f of['file','snap'])$(f).onchange=async e=>{const list=[...e.target.files];e.target.value='';if(!list.length)return;cam.hidden=true;loopId++;stopCam();
  try{await addFiles(list,into)}catch(x){oops('That picture could not be added.',x)}};

/* ---------- text recognition: Tesseract, run on the device ---------- */
let ocrBusy=false,reader=null,tell=()=>{};
const script=src=>new Promise((ok,no)=>document.head.append(el('script',{src,onload:ok,onerror:()=>no(Error(src))})));
async function getReader(){
  if(reader)return reader;
  if(!self.Tesseract)await script('ocr/tesseract.min.js');
  /* The language data comes as a script, since not every host serves unknown binary files. */
  const get=async code=>{if(!self.scannerData?.[code])await script(`ocr/${code}.js`);const data=Uint8Array.from(atob(scannerData[code]),c=>c.charCodeAt(0));delete scannerData[code];return{code,data}};
  const at=f=>new URL('ocr/'+f,document.baseURI).href;
  return reader=await Tesseract.createWorker(await Promise.all([get('hun'),get('eng')]),1,{workerPath:at('worker.min.js'),corePath:at('tesseract-core-simd-lstm.wasm.js'),cacheMethod:'none',logger:m=>{if(m.status==='recognizing text')tell(m.progress)},errorHandler:e=>console.error(e)});
}
$('ocrgo').onclick=async()=>{
  if(ocrBusy)return;const id=cur.id;ocrBusy=true;$('ocrgo').disabled=true;$('ocrgo').textContent='Reading…';$('ocrsay').textContent='Getting the reader ready. The first time this loads about 12 MB.';
  try{
    const d=await db.get('docs',id),r=await getReader();
    for(const[i,pid]of d.pages.entries()){
      const p=await db.get('pages',pid);if(!p||p.words)continue;
      tell=v=>{if(cur?.id===id)$('ocrsay').textContent=`Reading page ${i+1} of ${d.pages.length}: ${Math.round(v*100)}%`};tell(0);
      const{data}=await r.recognize(p.out,{},{text:true,blocks:true}),words=[],lines=[];
      for(const b of data.blocks||[])for(const g of b.paragraphs)for(const l of g.lines){const ws=l.words.filter(w=>w.confidence>30&&w.text.trim());
        for(const w of ws)words.push([w.text,w.bbox.x0,Math.min(w.bbox.y0,l.bbox.y0),w.bbox.x1,l.bbox.y1]);if(ws.length)lines.push(ws.map(w=>w.text).join(' '))}
      /* The page may have been changed while it was being read. */
      const now=await db.get('pages',pid);if(!now||now.out.size!==p.out.size)continue;
      now.words=words;now.text=lines.join('\n');await db.put('pages',now);
    }
    await refreshText(id);
  }catch(e){oops('The text could not be read. Check the connection and try again.',e);reader?.terminate?.();reader=null}
  finally{ocrBusy=false;show()}
};

/* ---------- sharing ---------- */
const fileName=s=>s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g,'-').trim().slice(0,100)||'Scan';
const downloads=inClaude?claude.use('downloads').catch(()=>null):null;
async function give(files){
  try{
    if(inClaude){const d=await downloads;if(!d)return toast('Saving files is not available in this view.',6000);for(const f of files)await d.save({filename:f.name,data:f})}
    else if(matchMedia('(pointer:coarse)').matches&&navigator.canShare?.({files}))await navigator.share({files});
    else for(const f of files){const a=el('a',{href:URL.createObjectURL(f),download:f.name});a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6e4)}
  }catch(e){if(e?.name!=='AbortError'&&e?.code!=='declined')oops('Sharing did not work. Please try again.',e)}
}
$('share').onclick=async()=>{
  try{
    await rename();const d=await db.get('docs',cur.id),ps=(await Promise.all(d.pages.map(i=>db.get('pages',i)))).filter(Boolean);
    const list=[];for(const p of ps)list.push({jpeg:new Uint8Array(await p.out.arrayBuffer()),w:p.w,h:p.h,a4:p.a4,words:p.words});
    /* Built before the button is offered: iPhones only open the share sheet straight from a tap. */
    const n=fileName(d.name),pdf=new File([makePDF(list,d.name)],n+'.pdf',{type:'application/pdf'});
    const pics=ps.map((p,i)=>new File([p.out],ps.length>1?`${n} page ${i+1}.jpg`:n+'.jpg',{type:'image/jpeg'}));
    const read=ps.every(p=>p.words);
    $('shname').textContent=pdf.name;$('shsay').textContent=`${plural(ps.length,'page')}, ${mb(pdf.size)}. `+(read?'The text can be searched and copied.':'Pictures only: use Recognise text first if you want it searchable.');
    $('shpdf').onclick=()=>give([pdf]);$('shjpg').onclick=()=>give(pics);$('shjpg').textContent=pics.length>1?'Share as pictures':'Share as a picture';
    $('shtxt').hidden=!d.text;$('shtxt').onclick=()=>navigator.clipboard.writeText(d.text).then(()=>toast('Text copied.'),()=>toast('Copying is not allowed here.'));
    $('sheet').showModal();
  }catch(e){oops('The PDF could not be made.',e)}
};
$('shx').onclick=()=>$('sheet').close();
for(const d of document.querySelectorAll('dialog'))d.onclick=e=>{if(e.target===d)d.close()};

show();
/* An app on the Home Screen is often woken rather than reopened, so it looks for a new version itself, and restarts into it
   when nothing is going on. */
if(!inClaude&&'serviceWorker'in navigator&&document.querySelector('link[rel=manifest]')){
  const had=!!navigator.serviceWorker.controller;let fresh=false;
  const restart=()=>{if(fresh&&cam.hidden&&$('edit').hidden&&!waiting&&!ocrBusy&&!document.querySelector('dialog[open]')&&document.activeElement!==$('name'))location.reload()};
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(r=>document.addEventListener('visibilitychange',()=>{if(!document.hidden)r.update().catch(()=>{})})).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had){fresh=true;restart()}});
  addEventListener('hashchange',()=>setTimeout(restart,300));
}
}
