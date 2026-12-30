// Yuhan 网页壳：只接管页面与自身静态资源，题库和下载文件始终走网络
// 策略：页面与 app.js/style.css 缓存优先、网络后台更新下一版。
// 旧版是网络优先，冷启动必须等 GitHub Pages 的握手，弱网下就是白屏；缓存优先后第二次起秒开。
const CACHE="yuhan-shell-v9";   // v3.3：shell 文件变了，旧缓存连同带旧 ?v= 的条目一起清掉
const SHELL=["./","index.html","style.css","app.js","download.html","manifest.json","icon.svg"];
// clone 必须同步取，等网页读走了 body 再 clone 会抛 Response body is already used
const put=(req,res)=>{if(!res||!res.ok)return;const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});};
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:"reload"})))).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("yuhan-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{const url=new URL(e.request.url);if(e.request.method!=="GET"||url.origin!==location.origin)return;
 const rel=url.pathname.slice(new URL(self.registration.scope).pathname.length);
 if(rel.startsWith("data/")||rel.endsWith(".apk"))return;
 if(e.request.mode==="navigate"){
   // 有缓存立刻返回，网络只用来更新下一版；断网/弱网也不白屏
   e.respondWith(caches.match(e.request,{ignoreVary:true}).then(hit=>hit||caches.match("index.html",{ignoreVary:true})).then(hit=>{
     const net=fetch(e.request,{cache:"no-store"}).then(r=>{put(e.request,r);return r;});
     if(hit){net.catch(()=>{});return hit;}
     return net.catch(()=>Response.error());}));
   return;}
 if(rel!=="app.js"&&rel!=="style.css")return;
 e.respondWith(caches.match(e.request,{ignoreVary:true}).then(hit=>{const net=fetch(e.request,{cache:"no-store"}).then(r=>{put(e.request,r);return r}).catch(()=>hit);return hit||net;}));
});
