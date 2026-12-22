// Yuhan 网页壳：只接管页面与自身静态资源，题库和下载文件始终走网络
const CACHE="yuhan-shell-v4";
const SHELL=["./","index.html","style.css","app.js","download.html","manifest.json","icon.svg"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:"reload"})))).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("yuhan-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{const url=new URL(e.request.url);if(e.request.method!=="GET"||url.origin!==location.origin)return;
 const rel=url.pathname.slice(new URL(self.registration.scope).pathname.length);
 if(rel.startsWith("data/")||rel.endsWith(".apk"))return;
 if(e.request.mode==="navigate"){e.respondWith(fetch(e.request,{cache:"no-store"}).then(r=>{if(r.ok){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));}return r}).catch(()=>caches.match(e.request).then(hit=>hit||caches.match("index.html"))));return;}
 if(rel!=="app.js"&&rel!=="style.css")return;
 e.respondWith(caches.match(e.request).then(hit=>{const net=fetch(e.request,{cache:"no-store"}).then(r=>{if(r.ok)caches.open(CACHE).then(c=>c.put(e.request,r.clone()));return r}).catch(()=>hit);return hit||net}));});
