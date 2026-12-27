/* Keeps a copy of the app on the phone so that it opens without internet. The newest version is used when online.
   The text reader (about 12 MB) is kept from the first time it is used. */
const V='scanner-5',FILES=['./','app.js','imaging.js','pdf.js','manifest.webmanifest','fonts/text.woff2','fonts/text-ext.woff2','icon-180.png','icon-192.png','icon-512.png'];
addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('scanner-')&&x!==V&&x!=='scanner-ocr').map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{
  const q=e.request,u=new URL(q.url);if(q.method!=='GET'||u.origin!==location.origin)return;
  const ocr=u.pathname.includes('/ocr/');
  e.respondWith((async()=>{
    const c=await caches.open(ocr?'scanner-ocr':V),key=q.mode==='navigate'?'./':q,old=await c.match(key,{ignoreSearch:true});
    if(ocr&&old)return old;
    try{const r=await Promise.race([fetch(q.url,{cache:'no-cache'}),...(old?[new Promise((_,no)=>setTimeout(no,3000))]:[])]);if(r.ok)await c.put(key,r.clone());return r}
    catch(x){if(old)return old;throw x}
  })());
});
