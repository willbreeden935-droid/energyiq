// EnergyIQ offline cache: app shell + data. Network first, cache as fallback. Bump VERSION when files change.
const VERSION='eiq-v4';
const D='data/ercot/';
const FILES=['./','index.html','js/engine.js','js/app.js','manifest.webmanifest','img/earth_day.jpg','img/earth_lights.jpg','img/icon-192.png','img/icon-512.png',
 D+'common.json',D+'forecast.json',D+'live.json',...['HB_HUBAVG','HB_NORTH','HB_HOUSTON','HB_SOUTH','HB_WEST','LZ_NORTH','LZ_HOUSTON','LZ_SOUTH','LZ_WEST'].map(l=>D+'p_'+l+'.json')];
self.addEventListener('install',e=>e.waitUntil(caches.open(VERSION).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).then(r=>{const c=r.clone();if(r.ok&&new URL(e.request.url).origin===location.origin)caches.open(VERSION).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))});
