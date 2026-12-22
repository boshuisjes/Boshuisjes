// Keeps only the empty app page for offline use. Guest data under /desk/api/ is never stored on the phone.
const C='desk-1',SHELL=['/desk/','/desk/icon-192.png'];
addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/desk/api/'))return;
 if(e.request.mode==='navigate')e.respondWith(fetch(e.request).then(r=>{if(r.ok&&u.pathname==='/desk/'){const k=r.clone();e.waitUntil(caches.open(C).then(c=>c.put('/desk/',k)))}return r}).catch(()=>caches.match('/desk/')))});
