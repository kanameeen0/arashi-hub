const V='arashi-hub-v20';
const CORE=['./','index.html','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','px/ohno.png','px/sakurai.png','px/aiba.png','px/nino.png','px/mj.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  if(u.origin===location.origin){ // always ask the server first (skip browser cache), use saved copy only when offline
    const key=r.mode==='navigate'?'index.html':r;
    e.respondWith(fetch(r.mode==='navigate'?r.url:r,{cache:'no-cache'}).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(x=>x.put(key,c))}return res}).catch(()=>caches.match(key).then(h=>h||caches.match(r))));return}
  if(/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))
    e.respondWith(caches.match(r).then(hit=>hit||fetch(r).then(res=>{const c=res.clone();caches.open(V).then(x=>x.put(r,c));return res})));
});
// ---- push notifications (sent by the scheduled job via FCM, data-only) ----
self.addEventListener('push',e=>{
  let j={};try{j=e.data?e.data.json():{}}catch(x){j={data:{body:e.data&&e.data.text()}}}
  const d=j.data||j.notification||j;const n=j.notification||{};
  const title=d.title||n.title||'嵐ハブ',body=d.body||n.body||'';
  e.waitUntil(self.registration.showNotification(title,{body,icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:d.tag||undefined,data:{url:d.url||'./'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();const url=new URL((e.notification.data&&e.notification.data.url)||'./',self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if(c.url.startsWith(self.registration.scope)&&'focus' in c){c.navigate&&c.navigate(url);return c.focus()}}return clients.openWindow(url)}));
});
