const CACHE="lucasstudios-cache-v1";
const CORE=["./","./index.html","./style.css","./app.js","./manifest.webmanifest"];
self.addEventListener("install",(e)=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE))));
self.addEventListener("activate",(e)=>e.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)));
})()));
self.addEventListener("fetch",(e)=>e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request))));
