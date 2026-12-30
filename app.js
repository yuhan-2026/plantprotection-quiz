"use strict";
const $=s=>document.querySelector(s);
const LS_DATA="quizstore_data_v2";
const TYPE_NAME={single:"单选",multiple:"多选",judge:"判断",fill:"填空/简答",short:"名词解释"};
const TYPE_TAG={single:"单",multiple:"多",judge:"判",fill:"填",short:"释"};

function defaultSettings(){return {dark:false,font:1.0,autoNext:true,examCount:50,examSec:60,fillAuto:true,shuffleOptions:false,dailyGoal:30,backupRemind:true,examWarn:true,drillSrs:false,examDate:""};}
function defaultDB(){return {settings:defaultSettings(),banks:{},custom:[],edits:{},deletions:{},reports:[],runs:[]};}
let DB=defaultDB();
function loadDB(){try{const d=JSON.parse(localStorage.getItem(LS_DATA)||"null");if(d)DB=Object.assign(defaultDB(),d);}catch(e){}
  if(!DB.banks)DB.banks={};if(!DB.custom)DB.custom=[];if(!DB.edits)DB.edits={};if(!DB.deletions)DB.deletions={};if(!DB.reports)DB.reports=[];if(!DB.runs)DB.runs=[];
  DB.settings=Object.assign(defaultSettings(),DB.settings||{});}
// IndexedDB 镜像：localStorage 容量小，进度/题库缓存在写入 localStorage 的同时镜像到 IndexedDB；
// localStorage 写满时题库缓存自动回退到 IndexedDB，刷新/重启后可从 IndexedDB 恢复。
let __idbPromise=null;
function idbOpen(){if(typeof indexedDB==="undefined")return Promise.reject(new Error("no-idb"));
  if(__idbPromise)return __idbPromise;
  __idbPromise=new Promise((res,rej)=>{let done=false;const timer=setTimeout(()=>{if(done)return;done=true;rej(new Error("idb-timeout"));},1200);
    const rq=indexedDB.open("quizstore_idb",1);
    rq.onupgradeneeded=()=>{const db=rq.result;if(!db.objectStoreNames.contains("kv"))db.createObjectStore("kv");};
    rq.onsuccess=()=>{if(done)return;done=true;clearTimeout(timer);res(rq.result);};
    rq.onerror=()=>{if(done)return;done=true;clearTimeout(timer);rej(rq.error||new Error("idb"));};
    rq.onblocked=()=>{if(done)return;done=true;clearTimeout(timer);rej(new Error("idb-blocked"));};});
  return __idbPromise;}
function idbSet(key,val){return idbOpen().then(db=>new Promise((res,rej)=>{const tx=db.transaction("kv","readwrite");tx.objectStore("kv").put(val,key);tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);})).catch(()=>false);}
function idbGet(key){return idbOpen().then(db=>new Promise((res,rej)=>{const rq=db.transaction("kv","readonly").objectStore("kv").get(key);rq.onsuccess=()=>res(rq.result==null?null:rq.result);rq.onerror=()=>rej(rq.error);})).catch(()=>null);}
function idbDel(key){return idbOpen().then(db=>new Promise((res,rej)=>{const tx=db.transaction("kv","readwrite");tx.objectStore("kv").delete(key);tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);})).catch(()=>false);}
async function hydrateFromIdb(){if(localStorage.getItem(LS_DATA))return;const raw=await idbGet("db");if(raw){try{localStorage.setItem(LS_DATA,raw);}catch(e){}}}
// 落盘节流：DB 在内存里随时是最新的，磁盘写入按最小间隔合并。
// 全部题库刷完时这份 JSON 约 300KB，串行化 + 同步写 localStorage 在千元安卓机上要几十毫秒，
// 每敲一个字/每选一个选项就写一次会明显掉帧，所以合并成 400ms 一次；退出、切后台时强制 flush。
const SAVE_GAP=400;
let _saveTimer=null,_saveAt=0,_saveDirty=false;
function flushDB(){
  if(_saveTimer){clearTimeout(_saveTimer);_saveTimer=null;}
  if(!_saveDirty)return;_saveDirty=false;_saveAt=Date.now();
  const json=JSON.stringify(DB);idbSet("db",json);
  try{localStorage.setItem(LS_DATA,json);}catch(e){
    // localStorage 满了也别丢：已经镜像写入 IndexedDB
    const quota=e&&(e.name==="QuotaExceededError"||e.code===22||e.code===1014);
    toast(quota?"本地存储已满，进度已备份到 IndexedDB；建议到设置导出备份后清理":"保存失败："+(e&&e.name||"未知"));
    console.error("saveDB failed",e);}}
function cancelPendingSave(){if(_saveTimer){clearTimeout(_saveTimer);_saveTimer=null;}_saveDirty=false;}
function saveDB(){_saveDirty=true;
  const wait=SAVE_GAP-(Date.now()-_saveAt);
  if(wait<=0){flushDB();return;}                    // 距上次写入足够久，立即落盘（首题不会丢）
  if(!_saveTimer)_saveTimer=setTimeout(()=>{_saveTimer=null;flushDB();},wait);}
function bs(id){if(!DB.banks[id])DB.banks[id]={results:{},wrong:[],fav:[],notes:{},lastPos:{},doneAt:{},wrongCnt:{},srs:{},myAns:{},picks:{},reason:{}};const b=DB.banks[id];
  b.results=b.results||{};b.wrong=b.wrong||[];b.fav=b.fav||[];b.notes=b.notes||{};b.lastPos=b.lastPos||{};b.doneAt=b.doneAt||{};b.wrongCnt=b.wrongCnt||{};b.srs=b.srs||{};b.myAns=b.myAns||{};b.picks=b.picks||{};b.reason=b.reason||{};return b;}

let CATALOG=[], DOCS=[], B=null, S=null, timerId=null;
// 题库版本弹窗：管理员每次上传题库把 index.json 的 banksVersion +1，用户这边就会提示更新
const LS_BANKVER="quizstore_bankver";
// 题库缓存：每个题库单独一份，离线也能打开任意已缓存的题库
const LS_BANK_OLD="quizstore_bank_v1", LS_BANK_PREFIX="quizstore_bank_v2:", LS_BANK_IDS="quizstore_bank_ids";
function checkBanksUpdate(remoteVer){
  if(remoteVer==null)return;
  const local=+(localStorage.getItem(LS_BANKVER)||0);
  if(local===0){localStorage.setItem(LS_BANKVER,String(remoteVer));return;}  // 首次装不弹
  if(remoteVer>local)showUpdateBar(remoteVer);
}
function showUpdateBar(ver){
  if(document.getElementById("updateBar"))return;
  const bar=document.createElement("div");bar.id="updateBar";
  const dark=document.body.classList.contains("dark");
  bar.style.cssText="position:fixed;left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:98;background:"+(dark?"#1e2528":"#fff")+
    ";border:1px solid #1f6f43;border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.15);display:flex;align-items:center;gap:10px;font-size:14px";
  bar.innerHTML='<span style="flex:1;color:'+(dark?"#dfe6e1":"#1b2a20")+'">📚 题库有新版本，点击更新</span>'+
    '<button id="updGo" class="btn main" style="min-width:auto;padding:8px 16px;font-size:14px">更新</button>'+
    '<button id="updNo" class="btn ghost" style="min-width:auto;padding:8px 12px;font-size:14px">稍后</button>';
  document.body.appendChild(bar);
  const close=()=>bar.remove();
  bar.querySelector("#updNo").onclick=()=>{localStorage.setItem(LS_BANKVER,String(ver));close();};  // 稍后=这次不催了
  bar.querySelector("#updGo").onclick=async()=>{
    bar.remove();toast("正在更新题库…");
    clearBankCaches();                                    // 清缓存，下次进题库强制拉新版
    await loadCatalog();
    localStorage.setItem(LS_BANKVER,String(ver));
    toast("题库已更新到 v"+ver);
  };
}

function bankCacheIds(){try{const a=JSON.parse(localStorage.getItem(LS_BANK_IDS)||"[]");return Array.isArray(a)?a:[];}catch(e){return [];}}
// 题库原文一个题库就有 100~660KB，5 个全塞 localStorage 会把 5MB 配额撑爆（进度存档就写不进去了）。
// 所以：原文一律进 IndexedDB，localStorage 只留最近打开过的 LS_BANK_KEEP 个作应急副本。
const LS_BANK_LSIDS="quizstore_bank_lsids", LS_BANK_KEEP=2;
function bankLsIds(){try{const a=JSON.parse(localStorage.getItem(LS_BANK_LSIDS)||"[]");return Array.isArray(a)?a:[];}catch(e){return [];}}
function bankCacheGet(bankId){try{const o=JSON.parse(localStorage.getItem(LS_BANK_PREFIX+bankId)||"null");return o&&o.data?o:null;}catch(e){return null;}}
async function bankCacheGetAsync(bankId){const c=bankCacheGet(bankId);if(c)return c;const raw=await idbGet("bank:"+bankId);if(!raw)return null;try{const o=JSON.parse(raw);return o&&o.data?o:null;}catch(e){return null;}}
function bankCachePut(bankId,data){const payload=JSON.stringify({data,at:Date.now()});
  idbSet("bank:"+bankId,payload);   // 主存：IndexedDB
  invalidateAllBanks();
  try{localStorage.setItem(LS_BANK_PREFIX+bankId,payload);
    const ids=bankCacheIds();if(ids.indexOf(bankId)<0){ids.push(bankId);localStorage.setItem(LS_BANK_IDS,JSON.stringify(ids));}
    const ls=bankLsIds().filter(x=>x!==bankId);ls.unshift(bankId);
    while(ls.length>LS_BANK_KEEP)localStorage.removeItem(LS_BANK_PREFIX+ls.pop());
    localStorage.setItem(LS_BANK_LSIDS,JSON.stringify(ls));
  }catch(e){
    // localStorage 满了也无所谓：题库原文已经在 IndexedDB 里了，只需把 id 记下来
    try{const ids=bankCacheIds();if(ids.indexOf(bankId)<0){ids.push(bankId);localStorage.setItem(LS_BANK_IDS,JSON.stringify(ids));}}catch(e2){}}}
function clearBankCaches(){const ids=bankCacheIds();ids.forEach(id=>{localStorage.removeItem(LS_BANK_PREFIX+id);idbDel("bank:"+id);});localStorage.removeItem(LS_BANK_IDS);localStorage.removeItem(LS_BANK_LSIDS);localStorage.removeItem(LS_BANK_OLD);invalidateAllBanks();}
async function fetchFresh(bankId,file,title,silent){try{const r=await fetch("data/banks/"+file+"?t="+Date.now());
  if(!r.ok)return null;const data=await r.json();data.title=data.title||title;bankCachePut(bankId,data);
  if(B&&B.bankId===bankId){B=makeBank(bankId,data.title,data.questions||[]);if(!silent&&window.CURRENT_SCREEN==="screenHome")renderHome();}
  return data;}catch(e){return null;}}

function escapeHtml(s){return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function fallbackCopy(text){try{const ta=document.createElement("textarea");ta.value=text;ta.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(ta);ta.focus();ta.select();const ok=document.execCommand("copy");ta.remove();return ok;}catch(e){return false;}}
function copyText(text){if(navigator.clipboard&&navigator.clipboard.writeText){return navigator.clipboard.writeText(text).then(()=>true).catch(()=>fallbackCopy(text));}return Promise.resolve(fallbackCopy(text));}
function toast(msg){let t=document.getElementById("toast");if(!t){t=document.createElement("div");t.id="toast";document.body.appendChild(t);}
  t.textContent=msg;t.style.cssText="position:fixed;left:50%;bottom:60px;transform:translateX(-50%);background:rgba(30,40,35,.92);color:#fff;padding:10px 18px;border-radius:22px;font-size:14px;z-index:99;max-width:80%;text-align:center;pointer-events:none";
  t.style.opacity="1";clearTimeout(t._t);t._t=setTimeout(()=>{t.style.opacity="0";},1600);}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}

function showOnly(id){["screenCatalog","screenHome","screenQuiz","screenResult","screenDocs","screenRedeem","screenSettings"].forEach(x=>{const el=$("#"+x);if(el)el.classList.toggle("hidden",x!==id);});
  window.CURRENT_SCREEN=id;
  const tb=$("#tabbar");if(tb)tb.classList.toggle("hidden",id==="screenQuiz"||id==="screenResult");
  const tabMap={screenCatalog:"bank",screenHome:"bank",screenDocs:"docs",screenRedeem:"redeem",screenSettings:"settings"};
  const active=tabMap[id]||"";
  if(document.querySelectorAll)document.querySelectorAll(".tab-btn").forEach(btn=>btn.classList.toggle("on",btn.dataset.tab===active));
  if(id!=="screenQuiz"){const t=$("#qTimerInfo");if(t)t.textContent="";}}
// App 壳的返回键调用：能退一屏就退并返回 true，退不了了返回 false 让安卓自己关 App
window.appBack=function(){
  // 弹层优先：任何弹层打开时，返回键先关弹层，不退出当前板块/题目
  const open=Array.from(document.querySelectorAll(".overlay")).filter(o=>!o.classList.contains("hidden"));
  if(open.length){const top=open[open.length-1];
    if(top.id==="noticeOverlay")return true;   // 更新公告不认返回键，只能点「我知道了」
    if(top.id==="cardOverlay")top.classList.add("hidden");else top.remove();return true;}
  const cur=window.CURRENT_SCREEN;
  if(cur==="screenQuiz"){goHome();return true;}
  if(cur==="screenHome"){showCatalog();return true;}
  if(cur==="screenDocs"||cur==="screenRedeem"||cur==="screenSettings"){showCatalog();return true;}
  if(cur==="screenResult"){goHome();return true;}
  return false;};
function isCustomBank(id){return CATALOG.some(b=>b.id===id&&b.custom&&!b.docs);}

const LS_INDEX="quizstore_index_v1";
function applyCatalogIndex(idx){CATALOG=[];DOCS=[];
  (idx&&idx.banks||[]).forEach(b=>{
    if(b.docs&&b.docs.length)DOCS.push({title:b.title||"知识点资料",desc:b.desc||"",docs:b.docs});
    else CATALOG.push({id:b.id,title:b.title,desc:b.desc,price:b.price,file:b.file});});
  DB.custom.forEach(cb=>CATALOG.push({id:cb.id,title:cb.title,questions:cb.questions,custom:true,desc:"自定义导入"}));}
// 冷启动先用上次的目录把列表画出来，别让用户对着「暂无题库」等网络
function primeCatalogFromCache(){
  if(CATALOG.length||DOCS.length)return false;
  try{const cached=localStorage.getItem(LS_INDEX);if(!cached)return false;
    applyCatalogIndex(JSON.parse(cached));
    if(window.CURRENT_SCREEN==="screenCatalog")renderCatalog();
    if(window.CURRENT_SCREEN==="screenDocs")renderDocs();
    return true;}catch(e){return false;}}
async function loadCatalog(background){
  try{const idx=await (await fetch("data/banks/index.json?t="+Date.now())).json();
    try{localStorage.setItem(LS_INDEX,JSON.stringify(idx));}catch(e){}
    idbSet("index",JSON.stringify(idx));
    applyCatalogIndex(idx);
    invalidateAllBanks();   // 题库目录（含版本/自定义题库）变了，重新算全库缓存
    checkBanksUpdate(idx.banksVersion);
    if(background&&window.CURRENT_SCREEN==="screenCatalog")renderCatalog();
    if(background&&window.CURRENT_SCREEN==="screenDocs")renderDocs();
  }catch(e){
    let usedCache=false;
    if(!CATALOG.length){try{const cached=localStorage.getItem(LS_INDEX);if(cached){applyCatalogIndex(JSON.parse(cached));usedCache=true;if(window.CURRENT_SCREEN==="screenCatalog")renderCatalog();}}catch(e2){}}
    if(!usedCache&&!CATALOG.length&&!background)toast("网络未就绪，稍后自动重试");
    setTimeout(()=>loadCatalog(true),1500);   // 冷启动常撞上网络没起来，重试一次
  }}

// 把本地对题目的修改套回题库（按 bankId -> 题 id）
function applyEdits(bankId,questions){const map=DB.edits&&DB.edits[bankId];if(!map)return questions;
  questions.forEach(q=>{const e=map[q.id];if(!e)return;Object.keys(e).forEach(k=>{if(e[k]!==undefined)q[k]=Array.isArray(e[k])?e[k].slice():e[k];});});return questions;}
function deletedIds(bankId){const d=DB.deletions&&DB.deletions[bankId];return Array.isArray(d)?d:[];}
function makeBank(bankId,title,questions){const del=deletedIds(bankId);
  const qs=applyEdits(bankId,normalizeBank(questions||[])).filter(q=>del.indexOf(q.id)<0);
  normalizeBank(qs);   // 编辑/备份恢复后答案可能不是数组，再规范一次，避免判分时报错无反应
  return {bankId,title,questions:qs};}
let bankOpenSeq=0;
async function enterBank(id){const meta=CATALOG.find(b=>b.id===id);if(!meta){toast("题库不存在");return;}
  const seq=++bankOpenSeq;let data;
  if(meta.custom){data={title:meta.title,questions:JSON.parse(JSON.stringify(meta.questions||[]))};}
  else{const c=await bankCacheGetAsync(id);
    if(c&&c.data){data=c.data;fetchFresh(id,meta.file,meta.title,true);}  // 先用缓存秒开，后台静默更新
    else{if(seq===bankOpenSeq)toast("正在加载题库…");data=await fetchFresh(id,meta.file,meta.title);if(!data){if(seq===bankOpenSeq)toast("题库加载失败，请检查网络后重试");return;}}}
  if(seq!==bankOpenSeq)return;   // 连续点了不同题库时，丢弃过期返回
  B=makeBank(id,data.title||meta.title,data.questions||[]);
  noteBankTotal(id,B.questions.length);   // 记下题库总量，首页才能算「还有多少题没做」
  renderHome();}

function renderBankSelect(){const sel=$("#bankSelect");if(CATALOG.length<=1){sel.classList.add("hidden");return;}
  sel.classList.remove("hidden");sel.innerHTML=CATALOG.map(b=>'<option value="'+b.id+'"'+(B&&b.id===B.bankId?" selected":"")+'>'+escapeHtml(b.title)+'</option>').join("");}

function showCatalog(){showOnly("screenCatalog");renderCatalog();}
function bankCardInfo(id){const st=DB.banks&&DB.banks[id];const goal=Math.max(1,+DB.settings.dailyGoal||30);
  if(!st)return {today:0,goal,answered:0,acc:0};
  const tk=dateKey(Date.now());let today=0;
  Object.keys(st.doneAt||{}).forEach(qid=>{if(dateKey(st.doneAt[qid])===tk)today++;});
  const ids=Object.keys(st.results||{});let right=0;ids.forEach(qid=>{if(st.results[qid]==="right")right++;});
  return {today,goal,answered:ids.length,acc:ids.length?Math.round(right/ids.length*100):0};}
function renderCatalog(){const wrap=$("#catalogList");if(!wrap)return;wrap.innerHTML="";if(!CATALOG.length){wrap.innerHTML='<p style="color:#889">暂无题库</p>';}
  CATALOG.forEach(function(b){const card=document.createElement("div");card.className="bank-card";
    const info=bankCardInfo(b.id);const pct=Math.min(100,Math.round(info.today/info.goal*100));
    card.innerHTML='<div class="bc-head"><h3>'+escapeHtml(b.title)+'</h3><span style="font-size:12px;color:#889">题库</span></div>'+
      '<p class="bc-desc">'+escapeHtml(b.desc||"")+'</p>'+
      '<div class="bc-progress"><div class="bc-prog-txt"><span>今日 '+info.today+'/'+info.goal+' 题'+(info.today>=info.goal?' ✅':'')+'</span><span>已做 '+info.answered+' 题 · 正确率 '+info.acc+'%</span></div><div class="goal-bar"><div class="goal-fill" style="width:'+pct+'%"></div></div></div>'+
      '<button class="btn main bc-btn">开始刷题</button>';
    card.querySelector(".bc-btn").onclick=function(){enterBank(b.id);};
    wrap.appendChild(card);});}
function renderDocs(){const wrap=$("#docsList");if(!wrap)return;wrap.innerHTML="";
  if(!DOCS.length){wrap.innerHTML='<p class="muted-line">暂无知识点资料</p>';return;}
  DOCS.forEach(function(g){const card=document.createElement("div");card.className="bank-card";
    card.innerHTML='<div class="bc-head"><h3>'+escapeHtml(g.title)+'</h3><span style="font-size:12px;color:#889">资料</span></div>'+
      (g.desc?'<p class="bc-desc">'+escapeHtml(g.desc)+'</p>':'')+
      g.docs.map(function(d){return '<a class="btn main bc-btn docs-btn" style="display:block;margin-top:8px;color:#fff;text-decoration:none;text-align:center" href="data/docs/'+encodeURIComponent(d.file)+'" download>📄 '+escapeHtml(d.title)+' <span style="opacity:.75;font-weight:400">下载</span></a>';}).join("");
    Array.from(card.querySelectorAll("a.docs-btn")).forEach(function(a){
      a.addEventListener("click",function(ev){
        if(window.AppShell){
          if(typeof window.AppShell.openUrl==="function"){ev.preventDefault();try{window.AppShell.openUrl(a.href);}catch(e){}}
          else{ev.preventDefault();showLinkHelp(a.href,"下载资料","当前 App 版本过旧，没法自动跳到浏览器。请复制链接到手机浏览器打开下载；或更新 App 到 3.1 后直接下载。");}
        }
      });
    });
    wrap.appendChild(card);});}
function renderSettingsInfo(){const el=$("#settingsBankInfo");if(!el)return;
  el.textContent="导出、学习统计、练习记录、错题本、编辑题目都作用于全部题库"+(B?"（当前打开："+B.title+"）":"");}
function showTab(tab){
  if(tab==="bank"){showCatalog();}
  else if(tab==="docs"){showOnly("screenDocs");renderDocs();}
  else if(tab==="redeem"){showOnly("screenRedeem");}
  else if(tab==="settings"){showOnly("screenSettings");applySettings();refreshStorageInfo();renderSettingsInfo();}
}
function populateSourceFilter(){const sel=$("#filterSource");const cur=sel.value;
  const srcs=[];B.questions.forEach(q=>{if(q.source&&srcs.indexOf(q.source)<0)srcs.push(q.source);});
  sel.closest("label").classList.toggle("hidden",srcs.length<2);
  sel.innerHTML='<option value="">全部</option>'+srcs.map(function(x){return '<option value="'+escapeHtml(x)+'">'+escapeHtml(x)+'</option>';}).join("");
  sel.value=(cur&&srcs.indexOf(cur)>=0)?cur:"";}
function todayCount(){let n=0;const tk=dateKey(Date.now());Object.keys(DB.banks||{}).forEach(bid=>{const st=bs(bid);Object.keys(st.doneAt||{}).forEach(qid=>{if(dateKey(st.doneAt[qid])===tk)n++;});});return n;}
function globalProgress(){let answered=0,right=0,wrong=0;const seen={};
  Object.keys(DB.banks||{}).forEach(bid=>{const st=bs(bid);Object.keys(st.results||{}).forEach(qid=>{const k=bid+":"+qid;if(seen[k])return;seen[k]=1;answered++;if(st.results[qid]==="right")right++;});wrong+=st.wrong.length;});
  return {answered,right,acc:answered?Math.round(right/answered*100):0,wrong};}
function renderHome(){if(!B){showCatalog();return;}showOnly("screenHome");
  $("#homeTitle").textContent=B.title;renderBankSelect();populateSourceFilter();renderChapterBox();renderResume();renderStats();renderGlobalHome();renderModeBadges();}
// 首页模式按钮右上角的小数字：今日该复习 / 错题 / 收藏，一眼看出还剩多少要练
function dueCount(bankId){const st=bs(bankId),now=Date.now();let n=0;
  idSet(st.wrong).forEach(qid=>{const s=st.srs&&st.srs[qid];if(((s&&s.next)||0)<=now)n++;});return n;}
function setModeBadge(mode,n){const b=document.querySelector('.mode-btn[data-mode="'+mode+'"]');if(!b)return;
  let s=null;try{s=b.querySelector(".mode-badge");}catch(e){}
  if(!n){if(s&&s.remove)s.remove();return;}
  if(!s){s=document.createElement("span");s.className="mode-badge";if(b.appendChild)b.appendChild(s);}
  s.textContent=n>99?"99+":String(n);}
function renderModeBadges(){if(!B)return;const st=bs(B.bankId);
  setModeBadge("due",dueCount(B.bankId));setModeBadge("wrong",st.wrong.length);setModeBadge("fav",st.fav.length);}
function renderGlobalHome(){
  const today=todayCount(),goal=Math.max(1,+DB.settings.dailyGoal||30);
  const box=$("#dailyGoalBox");
  if(box){const pct=Math.min(100,Math.round(today/goal*100));
    box.innerHTML='<div style="display:flex;justify-content:space-between;font-size:13px"><span>今日目标 '+today+' / '+goal+' 题'+(today>=goal?' ✅ 已完成':'')+'</span><span>'+pct+'%</span></div>'+
      '<div class="goal-bar"><div class="goal-fill" style="width:'+pct+'%"></div></div>';}
  renderExamPlan();
  const g=$("#globalStats");if(g){const gp=globalProgress();
    g.textContent="全部题库：已做 "+gp.answered+" 题 · 正确率 "+gp.acc+"% · 错题 "+gp.wrong+" 题";}}

// 考前倒排：在设置里填了考试日期，首页就把「还剩几天、每天多少题」算出来。
// 剩余量 = 错题本里的题 + 还没做过的题（后者需要知道题库总量，只有打开/加载过才有，
// 没数据时只报错题，不编总量）。
const LS_BANKCOUNTS="quizstore_bankcounts";
function noteBankTotal(id,n){try{const m=JSON.parse(localStorage.getItem(LS_BANKCOUNTS)||"{}")||{};
  if(m[id]===n)return;m[id]=n;localStorage.setItem(LS_BANKCOUNTS,JSON.stringify(m));}catch(e){}}
function bankTotals(){try{return JSON.parse(localStorage.getItem(LS_BANKCOUNTS)||"{}")||{};}catch(e){return {};}}
function examPlan(){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(DB.settings.examDate||"").trim());
  if(!m)return null;
  const exam=new Date(+m[1],+m[2]-1,+m[3],23,59,59);
  if(isNaN(exam.getTime()))return null;
  const daysLeft=Math.max(0,Math.ceil((exam.getTime()-Date.now())/864e5));
  const totals=bankTotals();let remaining=0,known=false;
  // 题库总量可能比本机记录多（没打开过的题库也要算进待清总量），所以两边的 key 都走一遍；
  // 这里只读 DB.banks，不调 bs()——否则每次渲染首页都会给没打开过的题库建空记录。
  const ids={};Object.keys(DB.banks||{}).forEach(id=>{ids[id]=1;});Object.keys(totals).forEach(id=>{ids[id]=1;});
  Object.keys(ids).forEach(function(bid){const st=(DB.banks&&DB.banks[bid])||{};remaining+=(st.wrong||[]).length;
    const t=+totals[bid]||0;
    if(t>0){known=true;const done=Object.keys(st.results||{}).length;remaining+=Math.max(0,t-done);}});
  return {daysLeft:daysLeft,remaining:remaining,known:known,
    perDay:daysLeft>0?Math.ceil(remaining/daysLeft):remaining};}
function renderExamPlan(){const el=$("#examPlanBox");if(!el)return;
  const plan=examPlan();
  if(!plan){el.classList.add("hidden");el.innerHTML="";return;}
  el.classList.remove("hidden");
  const goal=Math.max(1,+DB.settings.dailyGoal||30);
  const behind=plan.perDay>goal;
  const head=plan.daysLeft<=0?"今天就是考试日":"距考试还有 "+plan.daysLeft+" 天";
  el.innerHTML='<div class="plan-line'+(behind?' warn':'')+'">'+head+' · 要清 '+(plan.known?"":"错题 ")+plan.remaining+' 题'+
    (plan.daysLeft>0&&plan.remaining>0?' · 每天约 '+plan.perDay+' 题':'')+'</div>'+
    (behind?'<div class="plan-hint">每天比目标多 '+(plan.perDay-goal)+' 题；来不及就先只清错题</div>':'');}

// 选项乱序：按题目 id 确定顺序，保证刷新后选项顺序不变；picked/answer 仍存原下标，显示时转换
function hashSeed(str){let h=2166136261>>>0;const s=String(str||"");for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function displayOrder(q){const n=(q.options||[]).length;const arr=[];for(let i=0;i<n;i++)arr.push(i);
  if(!DB.settings.shuffleOptions||q.type==="fill"||q.type==="short"||n<2)return arr;
  let s=hashSeed((q.id||q.stem||"")+"opt");
  const rnd=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};
  for(let i=n-1;i>0;i--){const j=Math.floor(rnd()*(i+1));const t=arr[i];arr[i]=arr[j];arr[j]=t;}return arr;}
function displayAnswerText(q){if(q.type==="fill"||q.type==="short"||q.type==="judge")return answerText(q);
  const ord=displayOrder(q),ans=q.answer||[];
  return ord.map((orig,pos)=>ans.indexOf(orig)>=0?String.fromCharCode(65+pos):"").join("");}

// 填空/简答自动判分：去空格标点、忽略大小写，多个可接受答案用 | 或 ｜ 分隔
function normText(s){return String(s==null?"":s).trim().toLowerCase().replace(/[\s\u3000]+/g,"").replace(/[，。；：、！？,.;:!?'"“”‘’（）()【】\[\]《》<>\-—]/g,"");}
function fillAnswerVariants(q){const raw=typeof q.answer==="string"?q.answer:(Array.isArray(q.answer)?q.answer.join("|"):String(q.answer==null?"":q.answer));
  return raw.split(/\||｜|\n/).map(normText).filter(Boolean);}
function checkFillAuto(q,text){const t=normText(text);if(!t)return false;return fillAnswerVariants(q).some(v=>v===t);}

function questionGroup(q){const m=/^\s*第\s*([0-9一二三四五六七八九十百]+)\s*讲/.exec(q.source||q.stem||"");return m?"第"+m[1]+"讲":(q.source||"");}
function chapterList(){const seen=[];B.questions.forEach(q=>{const c=questionGroup(q);if(c&&seen.indexOf(c)<0)seen.push(c);});
  // 讲数按自然顺序；其他题库按来源名保留出现顺序
  const cn={"一":1,"二":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"十":10};
  const num=c=>{let s=String(c).replace(/^第|讲$/g,"");if(/^[0-9]+$/.test(s))return +s;if(s.length===1)return cn[s]||999;if(s.length===2&&s[0]==="十")return 10+(cn[s[1]]||0);if(s.length===2)return (cn[s[0]]||0)*10+(cn[s[1]]||0);return 999;};
  return seen.slice().sort((a,b)=>num(a)-num(b));}
function matchChapter(q){if(!matchFilter(q))return false;const c=$("#chapterBox .chip.on");if(!c||c.dataset.c==="")return true;return questionGroup(q)===c.dataset.c;}

function renderChapterBox(){const box=$("#chapterBox");const cur=$(".chapter-box .chip.on");const keep=cur?cur.dataset.c:"";
  box.innerHTML='<button class="chip" data-c="">全部</button>'+chapterList().map(c=>{
    const n=B.questions.filter(q=>questionGroup(q)===c).length;
    return '<button class="chip" data-c="'+escapeHtml(c)+'">'+escapeHtml(c)+'<small>'+n+'</small></button>';}).join("");
  Array.from(box.querySelectorAll(".chip")).forEach(b=>b.onclick=()=>{
    box.querySelectorAll(".chip").forEach(x=>x.classList.remove("on"));b.classList.add("on");if(B)renderResume();});
  const hit=box.querySelector('.chip[data-c="'+keep+'"]');(hit||box.firstChild).classList.add("on");}

// 续做定位：优先按题 id 在当前筛选列表里找；旧数据存的是数字下标时兼容回退
function resumeIndex(list,st,mode){const lp=st.lastPos&&st.lastPos[mode];
  if(typeof lp==="string"){const i=list.findIndex(q=>q.id===lp);return i>=0?i:-1;}
  if(typeof lp==="number"&&lp>0&&lp<list.length)return lp;
  return -1;}
function renderResume(){const st=bs(B.bankId);const box=$("#homeResume");
  const base=B.questions.filter(matchChapter);
  let at=resumeIndex(base,st,"sequence");
  if(at<0){for(let i=base.length-1;i>=0;i--){if(st.results[base[i].id]){at=i;break;}}}
  if(at<0||!base[at]){box.classList.add("hidden");return;}
  const last=base[at];
  box.classList.remove("hidden");
  $("#homeResumeTxt").textContent="上次做到第 "+(at+1)+" 题："+(last.stem||"").slice(0,18)+"…";
  $("#btnResume").onclick=()=>{
    const rs=sessionState(base,st,true);
    S={bankId:B.bankId,list:base,idx:at,mode:"sequence",picked:rs.picked,status:rs.status,showAnswer:false,exam:null};
    showOnly("screenQuiz");renderQ();};}

function renderStats(){const st=bs(B.bankId);let answered=0,right=0;
  B.questions.forEach(q=>{const r=st.results[q.id];if(r){answered++;if(r==="right")right++;}});
  const acc=answered?Math.round(right/answered*100):0;
  const wb=st.wrong.length>0?'<div><b style="color:#d9534f">'+st.wrong.length+'</b>错题</div>':'<div><b>0</b>错题</div>';
  $("#homeStats").innerHTML="<div><b>"+B.questions.length+"</b>总题</div><div><b>"+answered+"</b>已做</div><div><b>"+acc+"%</b>正确率</div>"+wb+"<div><b>"+st.fav.length+"</b>收藏</div>";}

function matchFilter(q){const ft=$("#filterType").value,fs=$("#filterSource").value;
  if(ft&&(ft==="fill"?(q.type!=="fill"&&q.type!=="short"):q.type!==ft))return false;if(fs&&q.source!==fs)return false;return true;}

function startMode(mode){if(mode==="wrongpick"){openWrongPickConfig();return;}if(mode==="recite"){openReciteConfig();return;}flushRun();const id=B.bankId,st=bs(id);
  const wrongSet=idSet(st.wrong),favSet=idSet(st.fav);   // Set 查比 indexOf 快：2804 题 × 上千道错题时会卡
  let base=B.questions.filter(matchChapter);
  if(mode==="wrong"){base=base.filter(q=>wrongSet.has(q.id));if(!base.length){toast("错题本是空的，先去刷题吧~");return;}}
  if(mode==="due"){const now=Date.now();
    base=base.filter(q=>wrongSet.has(q.id)&&((st.srs&&st.srs[q.id]&&st.srs[q.id].next)||0)<=now);
    if(!base.length){toast(st.wrong.length?"今天的复习都做完了，明天再来~":"错题本是空的，先去刷题吧~");return;}}
  if(mode==="fav"){base=base.filter(q=>favSet.has(q.id));if(!base.length){toast("还没有收藏题目，刷题时点右上角★收藏");return;}}
  if(mode==="random"){base=shuffle(base.slice());}
  if(mode==="exam"){base=base.filter(q=>q.type!=="fill"&&q.type!=="short");if(base.length<5){toast("可考题目太少");return;}openExamConfig(base);return;}
  if(!base.length){toast("当前筛选下没有题目");return;}
  const drill=drillMode(mode);   // 错题/收藏：每轮都从零开始，且不回写题库进度
  const rs=sessionState(base,st,mode!=="recite"&&!drill);
  S={bankId:id,list:base,idx:0,mode,picked:rs.picked,status:rs.status,showAnswer:false,exam:null,marked:new Array(base.length).fill(false),recorded:false,myAns:{},drill};
  if(mode==="sequence"||mode==="random"){const at=resumeIndex(base,st,mode);if(at>0){S.idx=at;toast("已续做上次第"+(at+1)+"题");}}
  if(drill)toast("本轮只练不改记录，不影响正常刷题进度和错题本");
  showOnly("screenQuiz");renderQ();}

// 做题状态恢复：把暂停/退出前选过的选项和判分结果按题目 id 还原到当前练习列表
function sessionState(list,st,restore){   // drill 模式传 restore=false，进来就是干净的
  const picked=list.map(()=>null),status=list.map(()=>null);
  if(restore)list.forEach((q,i)=>{
    const r=st.results[q.id];if(r==="right"||r==="wrong")status[i]=r;
    const p=st.picks&&st.picks[q.id];
    if(Array.isArray(p)&&p.length)picked[i]=p.slice();
  });
  return {picked,status};}
// 错题本/收藏里的重新练习是“本轮纯练”：只更新当前这轮的对错，不回写题库的作答记录、
// 错题本和收藏，所以练错题或练收藏既不打乱正常刷题的进度，也不会把错题本清掉。
function drillMode(mode){return mode==="wrong"||mode==="fav"||mode==="wrongpick";}
function drillNow(){return !!(S&&S.drill);}
function myAnsOf(q){if(drillNow()){S.myAns=S.myAns||{};return S.myAns[q.id]||"";}return bs(S.bankId).myAns[q.id]||"";}
function setMyAnsOf(q,val){const v=String(val==null?"":val);
  if(drillNow()){S.myAns=S.myAns||{};if(v)S.myAns[q.id]=v;else delete S.myAns[q.id];return;}
  const m=bs(S.bankId).myAns;if(v)m[q.id]=v;else delete m[q.id];touchHayText();saveDB();}

// 重新练习的范围：当前这轮练习 / 当前筛选出的题型章节 / 整个题库
// 一律不动错题本、收藏、笔记和错题复习排期，只有清空作答记录
function filterLabel(){
  const parts=[];const ftEl=$("#filterType"),fsEl=$("#filterSource");
  const ft=ftEl?ftEl.value:"",fs=fsEl?fsEl.value:"";
  const ch=$("#chapterBox .chip.on");
  if(ft)parts.push(ft==="fill"?"填空/名词解释":(TYPE_NAME[ft]||ft));
  if(fs)parts.push(fs);
  if(ch&&ch.dataset&&ch.dataset.c)parts.push(ch.dataset.c);
  return parts.join("·");}
function resetScope(){
  const inQuiz=window.CURRENT_SCREEN==="screenQuiz"&&S&&S.list;
  const bid=inQuiz?S.bankId:((B&&B.bankId)||(S&&S.bankId));if(!bid)return null;
  const filters=filterLabel();
  if(inQuiz)
    return {bankId:bid,kind:S.drill?"drill":"session",ids:S.list.map(q=>q.id),count:S.list.length,filters};
  if(!B||B.bankId!==bid)return null;
  const list=B.questions.filter(matchChapter);
  return {bankId:bid,kind:"bank",ids:list.map(q=>q.id),count:list.length,filters};}
function clearProgress(st,ids){ids.forEach(qid=>{delete st.results[qid];delete st.picks[qid];delete st.myAns[qid];delete st.doneAt[qid];});
  Object.keys(st.lastPos||{}).forEach(k=>{if(ids.indexOf(st.lastPos[k])>=0)delete st.lastPos[k];});}
function resetPractice(){
  const scope=resetScope();if(!scope){toast("先进入一个题库");return;}
  if(scope.kind==="drill"){
    // 错题本/收藏练习本来就没写题库数据，这里只重置本轮
    S.picked=new Array(S.list.length).fill(null);S.status=new Array(S.list.length).fill(null);
    S.myAns={};S.showAnswer=false;if(S.marked)S.marked=new Array(S.list.length).fill(false);
    renderQ();toast("已重置本轮练习，题库进度和错题本都没变");return;}
  clearProgress(bs(scope.bankId),scope.ids);touchHayText();saveDB();
  if(scope.kind==="session"){S.picked=new Array(S.list.length).fill(null);S.status=new Array(S.list.length).fill(null);
    S.myAns={};S.showAnswer=false;renderQ();}
  else if(B&&B.bankId===scope.bankId)renderHome();
  toast("已清空"+(scope.filters?scope.filters+" ":"本题库 ")+scope.count+" 道题的作答记录（错题本和收藏保留）");}
function confirmResetPractice(){
  const scope=resetScope();if(!scope){toast("先进入一个题库");return;}
  if(!scope.count){toast("当前范围没有题目");return;}
  if(scope.kind==="drill"){
    confirmBox("重新练习","会重置本轮这 "+scope.count+" 道练习题的作答，题库进度、错题本和收藏都不受影响。","重新练习",resetPractice);return;}
  const where=scope.kind==="session"?"本轮 ":(scope.filters?"当前范围（"+scope.filters+"）":"本题库");
  confirmBox("重新练习","会清空"+where+"这 "+scope.count+" 道题的作答记录，错题本、收藏、笔记和复习排期都保留。确定吗？","重新练习",resetPractice);}

// 背题模式范围：全部 / 只看未掌握 / 只看错题
function isUnmastered(q,st){return st.wrong.indexOf(q.id)>=0||st.results[q.id]!=="right";}
function openReciteConfig(){
  if(!B)return;const st=bs(B.bankId);const base=B.questions.filter(matchChapter);
  const un=base.filter(q=>isUnmastered(q,st)).length,wr=base.filter(q=>st.wrong.indexOf(q.id)>=0).length,fv=base.filter(q=>st.fav.indexOf(q.id)>=0).length;
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>背题模式</h3><button class="ibtn" id="rcClose">×</button></div>'+
    '<p class="muted-line">按当前筛选共 '+base.length+' 题：未掌握 '+un+' 题，错题 '+wr+' 题，收藏 '+fv+' 题。</p>'+
    '<div class="setting-row"><span>背题范围</span><select id="rcScope" class="mini-select"><option value="all">全部题目（'+base.length+'）</option><option value="unmastered">只看未掌握（'+un+'）</option><option value="wrong">只看错题（'+wr+'）</option><option value="fav">只看收藏（'+fv+'）</option></select></div>'+
    '<button class="btn main" id="rcStart" style="width:100%;margin-top:14px">开始背题</button></div>';
  document.body.appendChild(ov);ov.querySelector("#rcClose").onclick=()=>ov.remove();
  ov.querySelector("#rcStart").onclick=()=>{
    const scope=ov.querySelector("#rcScope").value;const s2=bs(B.bankId);
    let list=base.slice();if(scope==="unmastered")list=list.filter(q=>isUnmastered(q,s2));else if(scope==="wrong")list=list.filter(q=>s2.wrong.includes(q.id));else if(scope==="fav")list=list.filter(q=>s2.fav.includes(q.id));
    if(!list.length){toast(scope==="wrong"?"错题本是空的":scope==="fav"?"还没有收藏题目":"没有符合范围的题目");return;}
    ov.remove();flushRun();const bid=B.bankId;
    S={bankId:bid,list,idx:0,mode:"recite",picked:new Array(list.length).fill(null),status:new Array(list.length).fill(null),showAnswer:false,exam:null,marked:new Array(list.length).fill(false),recorded:false};
    showOnly("screenQuiz");renderQ();};
}

// 错题精练：按章节 / 题型 / 至少错几次 筛选错题
function openWrongPickConfig(){
  if(!B){return;}const st=bs(B.bankId);
  const chapters=chapterList();
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>错题精练</h3><button class="ibtn" id="wpClose">×</button></div>'+
    '<p class="muted-line">当前题库共 '+st.wrong.length+' 道错题，可按章节、题型、错误次数筛选后重刷。</p>'+
    '<div class="setting-row"><span>章节</span><select id="wpChapter" class="mini-select"><option value="">全部</option>'+chapters.map(c=>'<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>').join("")+'</select></div>'+
    '<div class="setting-row"><span>题型</span><select id="wpType" class="mini-select"><option value="">全部</option><option value="single">单选</option><option value="multiple">多选</option><option value="judge">判断</option><option value="fill">填空/名词解释</option></select></div>'+
    '<div class="setting-row"><span>至少错几次</span><select id="wpMin" class="mini-select"><option value="1">1 次</option><option value="2">2 次</option><option value="3">3 次</option></select></div>'+
    '<div class="setting-row"><span>只看今日待复习</span><label class="switch"><input type="checkbox" id="wpDue"><span class="slider"></span></label></div>'+
    '<button class="btn main" id="wpStart" style="width:100%;margin-top:14px">开始重刷</button></div>';
  document.body.appendChild(ov);ov.querySelector("#wpClose").onclick=()=>ov.remove();
  ov.querySelector("#wpStart").onclick=()=>{
    const chap=ov.querySelector("#wpChapter").value,type=ov.querySelector("#wpType").value,min=+ov.querySelector("#wpMin").value||1,due=ov.querySelector("#wpDue").checked;
    const now=Date.now();const st2=bs(B.bankId);
    const base=B.questions.filter(q=>{
      if(st2.wrong.indexOf(q.id)<0)return false;
      if(chap&&questionGroup(q)!==chap)return false;
      if(type&&(type==="fill"?(q.type!=="fill"&&q.type!=="short"):q.type!==type))return false;
      if((st2.wrongCnt[q.id]||1)<min)return false;
      if(due&&((st2.srs&&st2.srs[q.id]&&st2.srs[q.id].next)||0)>now)return false;
      return true;});
    if(!base.length){toast("没有符合条件的错题");return;}
    ov.remove();flushRun();const rs=sessionState(base,bs(B.bankId),false);
    S={bankId:B.bankId,list:base,idx:0,mode:"wrongpick",picked:rs.picked,status:rs.status,showAnswer:false,exam:null,marked:new Array(base.length).fill(false),recorded:false,myAns:{},drill:true};
    showOnly("screenQuiz");renderQ();};
}

function startExam(base,sec){flushRun();sec=sec||DB.settings.examSec||60;
  const total=base.length*sec;
  S={bankId:B.bankId,list:base,idx:0,mode:"exam",picked:new Array(base.length).fill(null),status:new Array(base.length).fill(null),marked:new Array(base.length).fill(false),showAnswer:false,exam:{remaining:total,total,sec,endAt:Date.now()+total*1000},recorded:false};
  showOnly("screenQuiz");renderQ();startTimer();}
// 练习记录：完成一轮/交卷/中途退出时写入 DB.runs
function flushRun(){if(!S||S.recorded)return;
  const done=S.mode==="exam"?S.list.filter((q,i)=>S.picked[i]&&S.picked[i].length).length:S.status.filter(x=>x).length;
  if(!done)return;S.recorded=true;recordRun();}
function finishAndHome(){if(S&&!S.recorded){S.recorded=true;recordRun();}goHome();}
function recordRun(){if(!S)return;
  const done=S.mode==="exam"?S.list.filter((q,i)=>S.picked[i]&&S.picked[i].length).length:S.status.filter(x=>x).length;
  const right=S.status.filter(x=>x==="right").length;
  const names={sequence:"顺序",random:"随机",recite:"背题",exam:"考试",wrong:"错题重刷",due:"今日复习",fav:"收藏",wrongpick:"错题精练"};
  const title=(B&&B.bankId===S.bankId)?B.title:((CATALOG.find(x=>x.id===S.bankId)||{}).title||(B?B.title:""));
  const sec=S.startedAt?Math.max(0,Math.round((Date.now()-S.startedAt)/1000)):0;
  DB.runs.unshift({id:"r"+Date.now()+"_"+Math.floor(Math.random()*1000),bankId:S.bankId,title,mode:S.mode,modeName:names[S.mode]||S.mode,at:Date.now(),total:S.list.length,done,right,sec});
  if(DB.runs.length>60)DB.runs.length=60;saveDB();}
function openExamConfig(base){
  const ov=document.createElement("div");ov.className="overlay";ov.id="examCfg";
  const et=DB.settings.examTypes||{};
  const cntOpts=[10,20,30,50,100,0].map(n=>'<option value="'+n+'"'+(n===(+DB.settings.examCount||0)?" selected":"")+'>'+(n?n+" 题":"全部 "+base.length+" 题")+'</option>').join("");
  const secOpts=[30,45,60,90,120].map(n=>'<option value="'+n+'"'+(n===(+DB.settings.examSec||60)?" selected":"")+'>'+n+' 秒/题</option>').join("");
  const tpRows=[['single','单选','ecSingle'],['multiple','多选','ecMultiple'],['judge','判断','ecJudge']].map(x=>
    '<div class="setting-row"><span>'+x[1]+'（不按题型抽就填 0）</span><input id="'+x[2]+'" class="mini-select" type="number" min="0" max="999" style="width:90px" value="'+(+et[x[0]]||0)+'"></div>').join("");
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>模拟考试设置</h3><button class="ibtn" id="ecClose">×</button></div>'+
    '<div class="setting-row"><span>总题数（可选 '+base.length+' 题）</span><select id="ecCount" class="mini-select">'+cntOpts+'</select></div>'+
    '<div class="setting-row"><span>时间</span><select id="ecSec" class="mini-select">'+secOpts+'</select></div>'+
    '<h4 class="stat-h">按题型分配题数（任一项大于 0 时生效，总题数选择忽略）</h4>'+tpRows+
    '<button class="btn main" id="ecStart" style="width:100%;margin-top:14px">开始考试</button></div>';
  document.body.appendChild(ov);
  ov.querySelector("#ecClose").onclick=()=>ov.remove();
  ov.querySelector("#ecStart").onclick=()=>{const n=+ov.querySelector("#ecCount").value,sec=+ov.querySelector("#ecSec").value;
    const types={single:Math.max(0,+ov.querySelector("#ecSingle").value||0),multiple:Math.max(0,+ov.querySelector("#ecMultiple").value||0),judge:Math.max(0,+ov.querySelector("#ecJudge").value||0)};
    DB.settings.examCount=n;DB.settings.examSec=sec;DB.settings.examTypes=types;saveDB();ov.remove();
    let list;
    if(types.single||types.multiple||types.judge){list=[];
      ['single','multiple','judge'].forEach(t=>{if(types[t]>0){const pool=base.filter(q=>q.type===t);list=list.concat(shuffle(pool.slice()).slice(0,Math.min(types[t],pool.length)));}});
      list=shuffle(list);
      if(list.length<5){toast("按题型分配的题目太少，至少 5 题");return;}
    }else{list=shuffle(base.slice()).slice(0,n>0?Math.min(n,base.length):base.length);}
    startExam(list,sec);};
}
// 计时用绝对截止时间 endAt 算，不靠“每秒减一”：WebView 切后台/息屏时 setInterval 会被节流甚至暂停，
// 递减写法会白送时间（回来发现还剩 4 分钟）。按 endAt 算，后台也算数，切回来立刻校正。
function tickExam(){const ex=S&&S.exam;if(!ex)return;if(!ex.endAt)ex.endAt=Date.now()+ex.remaining*1000;
  ex.remaining=Math.max(0,Math.ceil((ex.endAt-Date.now())/1000));updateTimer();
  if(DB.settings.examWarn!==false&&!ex.warned&&ex.remaining<=300&&ex.remaining>0){ex.warned=true;toast("⏰ 还剩 5 分钟，注意时间");}
  if(ex.remaining<=0){clearInterval(timerId);submitExam(true);}}
function startTimer(){clearInterval(timerId);timerId=setInterval(()=>{if(!S||!S.exam){clearInterval(timerId);return;}tickExam();},1000);tickExam();}
function fmt(t){t=Math.max(0,t);const m=Math.floor(t/60),s=t%60;return String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");}
function updateTimer(){if(S&&S.exam)$("#examTimer").textContent=fmt(S.exam.remaining);}

function answerText(q){if(q.type==="fill"||q.type==="short")return typeof q.answer==="string"?q.answer:(Array.isArray(q.answer)?q.answer.join("、"):String(q.answer==null?"":q.answer));
  if(typeof q.answer==="string")return q.answer;
  if(q.type==="judge")return (q.answer||[]).map(function(i){return (q.options&&q.options[i])||"";}).join("、");
  return (q.answer||[]).map(i=>String.fromCharCode(65+i)).join("");}

function fmtClock(sec){sec=Math.max(0,Math.floor(sec||0));const h=Math.floor(sec/3600),m=Math.floor((sec%3600)/60),s=sec%60;
  return h?h+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0"):String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");}
function touchQuestionIdx(){
  if(!S)return;if(!S.startedAt)S.startedAt=Date.now();if(!S.qTimes)S.qTimes=[];
  const now=Date.now();
  if(S._lastIdx!==S.idx){
    if(S._lastIdx!=null&&S._qStartAt)S.qTimes[S._lastIdx]=(S.qTimes[S._lastIdx]||0)+(now-S._qStartAt)/1000;
    S._lastIdx=S.idx;S._qStartAt=now;}
  if(!S._qStartAt)S._qStartAt=now;}
function updateQuizTiming(){
  const el=$("#qTimerInfo");if(!el)return;
  if(!S||window.CURRENT_SCREEN!=="screenQuiz"){el.textContent="";return;}
  if(!S.startedAt)S.startedAt=Date.now();
  const now=Date.now();
  const cur=(S.qTimes&&S.qTimes[S.idx]||0)+((S._lastIdx===S.idx&&S._qStartAt)?(now-S._qStartAt)/1000:0);
  el.textContent="本题 "+fmtClock(cur)+" · 本轮 "+fmtClock((now-S.startedAt)/1000);}
// 错因标签：答错当场选一下“错在哪”，错题本和统计就能按原因看。
// 只存一个标签（多标签在手机上点得慢），点另一个就换成它，再点同一个取消。
const WRONG_REASONS=[["concept","概念没懂"],["careless","审题/粗心"],["memory","记不牢"],["method","方法不会"],["calc","算错"],["trap","被干扰项坑"]];
function reasonLabel(key){for(let i=0;i<WRONG_REASONS.length;i++){if(WRONG_REASONS[i][0]===key)return WRONG_REASONS[i][1];}return "";}
function reasonChips(q,st){const cur=(st.reason&&st.reason[q.id])||"";
  return '<div class="reason-row"><span class="reason-label">错在哪：</span>'+WRONG_REASONS.map(function(r){
    return '<button class="reason-chip'+(cur===r[0]?" on":"")+'" data-r="'+r[0]+'">'+r[1]+'</button>';}).join("")+'</div>';}
function bindReasonChips(root,q,st){
  if(!root||!root.querySelectorAll)return;
  Array.from(root.querySelectorAll(".reason-chip")).forEach(function(btn){btn.onclick=function(){
    st.reason=st.reason||{};
    if(st.reason[q.id]===btn.dataset.r)delete st.reason[q.id];else st.reason[q.id]=btn.dataset.r;
    saveDB();
    Array.from(root.querySelectorAll(".reason-chip")).forEach(function(b){b.classList.toggle("on",st.reason[q.id]===b.dataset.r);});
    toast(st.reason[q.id]?("已标："+reasonLabel(st.reason[q.id])):"已取消错因");};});}
function renderQ(){touchQuestionIdx();const q=S.list[S.idx],st=bs(S.bankId);$("#noteBox").value=st.notes[q.id]||"";
  const ma=$("#myAnsBox");
  if(ma){const subj=(q.type==="fill"||q.type==="short")&&S.mode!=="recite";ma.classList.toggle("hidden",!subj);if(subj)ma.value=myAnsOf(q);}
  $("#qProgress").textContent=(S.idx+1)+"/"+S.list.length;
  $("#qScore").textContent="对 "+S.status.filter(x=>x==="right").length;
  $("#btnFav").textContent=st.fav.includes(q.id)?"★":"☆";
  if(S.exam){$("#examTimer").classList.remove("hidden");updateTimer();}else{$("#examTimer").classList.add("hidden");}
  $("#stem").innerHTML='<span class="qtag">'+(TYPE_NAME[q.type]||"")+'</span>'+(q.source?'<span class="stag">'+escapeHtml(q.source)+'</span>':'')+'<div style="margin-top:10px">'+escapeHtml(q.stem)+'</div>';
  renderOptions(q);
  const an=$("#analysis"),graded=S.status[S.idx];
  an.classList.add("hidden");an.innerHTML="";
  if(q.type==="fill"||q.type==="short"){
    if(S.mode==="recite"){
      an.classList.remove("hidden");an.innerHTML='<div class="res">参考答案：</div>'+escapeHtml(answerText(q))+(q.analysis?"\n辨析："+escapeHtml(q.analysis):"");
    }else if(S.showAnswer||graded){
      const typed=myAnsOf(q);
      const hint=(!graded&&DB.settings.fillAuto!==false&&typed)?'<div class="fill-hint">自动判分未匹配，请对照参考答案手动自评</div>':'';
      an.classList.remove("hidden");an.innerHTML=hint+'<div class="res">参考答案：</div>'+escapeHtml(answerText(q))+(q.analysis?"\n辨析："+escapeHtml(q.analysis):"")+(graded==="wrong"?reasonChips(q,st):"");
      if(graded==="wrong")bindReasonChips(an,q,st);}
  }else if(graded){const ok=graded==="right";an.classList.remove("hidden");
    an.innerHTML='<div class="res '+(ok?"good":"bad")+'">'+(ok?"✓ 回答正确":"✗ 回答错误")+"　正确答案："+displayAnswerText(q)+"</div>"+(q.analysis?escapeHtml(q.analysis):"")+(ok?"":reasonChips(q,st));
    if(!ok)bindReasonChips(an,q,st);
  }else if(S.mode==="recite"){an.classList.remove("hidden");an.innerHTML='<div class="res">正确答案：'+displayAnswerText(q)+"</div>"+(q.analysis?escapeHtml(q.analysis):"");}
  $("#qBody").style.animation="none";$("#qBody").offsetHeight;$("#qBody").style.animation="qIn .12s ease-out";
  renderActions();updateQuizTiming();}

function renderOptions(q){const wrap=$("#options");wrap.innerHTML="";const graded=S.status[S.idx];
  if(q.type==="fill"||q.type==="short"){wrap.innerHTML=S.mode==="recite"?'':'<div style="color:#889;font-size:14px;padding:8px 0">这是一道填空/简答题，想好后点“显示答案”对照自评。</div>';return;}
  const ord=displayOrder(q);
  ord.forEach((orig,pos)=>{const text=(q.options||[])[orig]||"";const div=document.createElement("div");div.className="opt";
    const picked=(S.picked[S.idx]||[]).includes(orig);if(picked)div.classList.add("picked");
    if(graded){if((q.answer||[]).includes(orig))div.classList.add("right");else if(picked)div.classList.add("wrong");}
    if(S.mode==="recite"){if((q.answer||[]).includes(orig))div.classList.add("right");}
    div.innerHTML='<div class="oi">'+String.fromCharCode(65+pos)+'</div><div class="ot">'+escapeHtml(text)+"</div>";
    if(S.mode!=="recite")div.onclick=()=>onPick(orig);
    wrap.appendChild(div);});}

function onPick(i){const q=S.list[S.idx];
  if(S.mode==="exam"){S.picked[S.idx]=S.picked[S.idx]||[];
    if(q.type==="multiple"){const arr=S.picked[S.idx],p=arr.indexOf(i);if(p>=0)arr.splice(p,1);else arr.push(i);}
    else S.picked[S.idx]=[i];
    renderQ();return;}
  if(S.status[S.idx])return;
  if(q.type==="multiple"){S.picked[S.idx]=S.picked[S.idx]||[];const arr=S.picked[S.idx],p=arr.indexOf(i);if(p>=0)arr.splice(p,1);else arr.push(i);
    if(!drillNow()){bs(S.bankId).picks[q.id]=arr.slice();saveDB();}renderQ();return;}
  S.picked[S.idx]=[i];if(!drillNow())bs(S.bankId).picks[q.id]=[i];gradeCurrent();}

function gradeCurrent(){const q=S.list[S.idx];const picked=S.picked[S.idx]||[];if(!picked.length){toast("先选选项再确认");return;}  // 空选确认会被判错，先拦住
  if(!Array.isArray(q.answer))normAnswer(q);   // 兼容旧备份/旧编辑里答案不是数组的情况
  const ansArr=Array.isArray(q.answer)?q.answer:[];
  const pick=picked.slice().sort((a,b)=>a-b).join(","),ans=ansArr.slice().sort((a,b)=>a-b).join(",");
  const ok=!!ans&&pick===ans;S.status[S.idx]=ok?"right":"wrong";
  if(!drillNow())bs(S.bankId).picks[q.id]=picked.slice();
  updateResult(q,ok);renderQ();autoNext(ok);}
function selfGrade(ok){const q=S.list[S.idx];S.status[S.idx]=ok?"right":"wrong";updateResult(q,ok);renderQ();autoNext(ok);}
function showFillAnswer(){const q=S.list[S.idx];const ta=$("#myAnsBox");const typed=myAnsOf(q)||(ta&&ta.value)||"";
  if(typed&&DB.settings.fillAuto!==false&&checkFillAuto(q,typed)){S.status[S.idx]="right";updateResult(q,true);renderQ();autoNext(true);return;}
  S.showAnswer=true;renderQ();}
function redoCurrent(){const q=S.list[S.idx],st=bs(S.bankId);S.status[S.idx]=null;S.picked[S.idx]=null;S.showAnswer=false;
  if(drillNow()){if(S.myAns)delete S.myAns[q.id];}
  else{delete st.results[q.id];delete st.picks[q.id];saveDB();}
  renderQ();}
function retrySessionWrong(){if(!S)return;const wrong=[];S.list.forEach((q,i)=>{if(S.status[i]==="wrong")wrong.push(q);});
  if(!wrong.length){toast("本轮没有错题");return;}const bid=S.bankId,drill=drillNow();flushRun();
  S={bankId:bid,list:wrong,idx:0,mode:"wrong",picked:new Array(wrong.length).fill(null),status:new Array(wrong.length).fill(null),showAnswer:false,exam:null,marked:new Array(wrong.length).fill(false),recorded:false,myAns:{},drill};
  showOnly("screenQuiz");renderQ();}
// 答对自动下一题：设置里可关；用 idx 快照判重，避免延时期间用户已手动滑走被连跳两题
function autoNext(ok){if(!ok||!DB.settings.autoNext||S.exam)return;const at=S.idx;
  if(at>=S.list.length-1)return;
  setTimeout(()=>{if(S&&S.bankId&&window.CURRENT_SCREEN==="screenQuiz"&&S.idx===at&&S.status[at]==="right"){S.idx++;S.showAnswer=false;renderQ();}},600);}
function updateResult(q,ok){
  const drill=drillNow(),st=bs(S.bankId);
  // 错题/收藏练习默认只算本轮：不写 results/doneAt/错题本。
  // 设置里开了「错题练习也计入掌握判定」时只更新掌握程度和复习排期，已做题数/正确率仍不动。
  if(drill&&!DB.settings.drillSrs)return;
  if(!drill){st.results[q.id]=ok?"right":"wrong";st.doneAt[q.id]=Date.now();}   // 报告要按天统计
  // 错题复习阶梯：错一次归零(明天再练)，连对升级(间隔拉长)，连对 3 次算掌握不再进错题池
  const DAY=864e5,srs=st.srs[q.id]||{lv:0,streak:0};
  if(ok){srs.streak++;srs.lv=Math.min(6,srs.lv+1);}
  else{srs.streak=0;srs.lv=0;}
  const gap=[1,1,3,7,14,30,60][srs.lv]||1;
  srs.next=srs.streak>=3&&ok?0:Date.now()+gap*DAY;
  st.srs[q.id]=srs;
  const mastered=ok&&srs.streak>=3;
  const idx=st.wrong.indexOf(q.id);
  // 错题至少连续答对 3 次才移出；首次答对不能直接清除复习记录
  if(ok&&mastered){if(idx>=0)st.wrong.splice(idx,1);delete st.wrongCnt[q.id];delete st.srs[q.id];
    if(st.reason)delete st.reason[q.id];}   // 错因跟着错题一起走，不能留着污染下一轮统计
  else if(ok){if(idx>=0&&st.wrongCnt[q.id]!=null)st.wrongCnt[q.id]=Math.max(1,st.wrongCnt[q.id]);}
  else{if(idx<0)st.wrong.push(q.id);st.wrongCnt[q.id]=(st.wrongCnt[q.id]||0)+1;}
  if(!drill)st.lastPos[S.mode]=q.id;saveDB();}

function hasWrongInSession(){return !!(S&&S.list&&S.status&&S.list.some((q,i)=>S.status[i]==="wrong"));}
function renderActions(){const q=S.list[S.idx],st=bs(S.bankId),graded=!!S.status[S.idx],act=$("#quizActions");act.innerHTML="";
  // 翻页统一走左右滑动，不再放上一题/下一题按钮
  const mk=(label,cls,fn)=>{const b=document.createElement("button");b.className="btn "+cls;b.textContent=label;b.onclick=fn;act.appendChild(b);};
  if(S.mode==="recite"){return;}
  if(S.mode==="exam"){
    const marked=S.marked&&S.marked[S.idx];
    mk(marked?"取消待查":"标记待查","ghost",()=>{if(!S.marked)S.marked=[];S.marked[S.idx]=!S.marked[S.idx];renderQ();});
    mk("答题卡","ghost",openCard);mk("交卷","main",()=>submitExam(false));return;}
  if(q.type==="fill"||q.type==="short"){
    if(!graded){if(!S.showAnswer){mk("显示答案","main",showFillAnswer);}else{mk("答对了","ghost",()=>selfGrade(true));mk("答错了","ghost",()=>selfGrade(false));}}
    else{if(graded==="wrong")mk("重做本题","ghost",redoCurrent);
      if(S.idx===S.list.length-1){if(hasWrongInSession())mk("重刷本轮错题","ghost",retrySessionWrong);mk("完成","main",finishAndHome);}}
    return;}
  if(!graded){
    if(q.type==="multiple"){mk("确认作答","main",gradeCurrent);
      if(!(S.picked[S.idx]||[]).length)act.lastChild.classList.add("ghost");}  // 未选时按钮变灰，选了才亮绿
    else if(!act.children.length){const t=document.createElement("div");t.style.cssText="color:#889;font-size:13px";t.textContent="点选项作答，左右滑动切题";act.appendChild(t);}}
  else{const wc=st.wrongCnt&&st.wrongCnt[q.id]||1;
    const tip=document.createElement("div");tip.style.cssText="color:"+(graded==="wrong"?"#d9534f":"#889")+";font-size:13px;flex:1";
    tip.textContent=graded==="wrong"?(wc>1?"已错 "+wc+" 次":"错题已记录"):"";
    act.appendChild(tip);
    if(graded==="wrong")mk("重做本题","ghost",redoCurrent);
    if(S.idx===S.list.length-1){if(hasWrongInSession())mk("重刷本轮错题","ghost",retrySessionWrong);mk("完成","main",finishAndHome);}}}

function openCard(){renderCard();$("#cardOverlay").classList.remove("hidden");}
function closeCard(){$("#cardOverlay").classList.add("hidden");}
function renderCard(){const grid=$("#cardGrid");grid.innerHTML="";
  let done=0;
  S.list.forEach((q,i)=>{const c=document.createElement("div");c.className="card-cell";
    if(S.mode==="exam"){const p=S.picked[i];if(p&&p.length){c.classList.add("done");done++;}}
    else{if(S.status[i]==="right"){c.classList.add("right");done++;}else if(S.status[i]==="wrong"){c.classList.add("wrong");done++;}else if(S.picked[i]&&S.picked[i].length){c.classList.add("done");done++;}}
    if(S.marked&&S.marked[i])c.classList.add("mark");
    if(i===S.idx)c.classList.add("cur");
    c.textContent=(i+1);c.onclick=()=>{S.idx=i;closeCard();renderQ();};grid.appendChild(c);});
  const pr=$("#cardProgress");if(pr)pr.textContent="已答 "+done+" / "+S.list.length+" 题";
  $("#btnSubmitExam").classList.toggle("hidden",S.mode!=="exam");}
function jumpFirstUnanswered(){if(!S)return;let at=-1;
  for(let i=0;i<S.list.length;i++){const answered=S.status[i]||(S.picked[i]&&S.picked[i].length);if(!answered){at=i;break;}}
  if(at<0){toast("全部题目都已作答");return;}S.idx=at;closeCard();renderQ();}

function submitExam(auto){if(!S||S.mode!=="exam")return;clearInterval(timerId);
  let right=0,unanswered=0;S.byType={};
  S.list.forEach((q,i)=>{const p=S.picked[i];
    const t=S.byType[q.type]=S.byType[q.type]||{total:0,right:0};t.total++;
    const answered=!!(p&&p.length);
    const ok=answered&&p.slice().sort().join(",")===((q.answer||[]).slice().sort().join(","));
    S.status[i]=ok?"right":"wrong";
    updateResult(q,ok);            // 未作答按答错计入错题本，保证分母与错题口径一致
    if(ok){right++;t.right++;}else if(!answered){unanswered++;}});
  const total=S.list.length;const rate=Math.round(right/total*100);
  if(total&&!S.recorded){S.recorded=true;recordRun();}
  showResult(rate,right,total,auto,unanswered);}

function showResult(rate,right,total,auto,unanswered){showOnly("screenResult");
  $("#resultRate").textContent=rate;
  $("#resultText").textContent="答对 "+right+" / "+total+" 题"+(unanswered?"（未答 "+unanswered+" 题，按答错计）":"")+"（及格线 60%）"+(auto?"　⏰ 时间到自动交卷":"");
  $("#resultComment").textContent=rate>=60?(rate>=85?"优秀！稳了 👍":"及格啦，继续加油！"):"还差一点，去错题本复盘一下~";
  // 按题型看哪一块弱：行测/选择失分和填空失分是两种问题
  let box=document.getElementById("resultByType");
  if(!box){box=document.createElement("div");box.id="resultByType";box.style.cssText="margin:16px auto 8px;max-width:320px;font-size:13px;color:#556;line-height:1.9";
    $(".result-wrap").insertBefore(box,$("#btnResultRetry"));}
  const bt=S&&S.byType||{};box.innerHTML=Object.keys(bt).map(t=>{
    const o=bt[t],p=Math.round(o.right/o.total*100);
    return '<div style="display:flex;justify-content:space-between"><span>'+escapeHtml(TYPE_NAME[t]||t)+'</span><span><b>'+o.right+'/'+o.total+'</b>（'+p+'%）</span></div>';}).join("");}
function openReviewOverlay(){
  if(!S||!S.list)return;
  const html=S.list.map((q,i)=>{const p=S.picked[i]||[];const ok=S.status[i]==="right";
    const my=p.length?p.slice().sort((a,b)=>a-b).map(x=>String.fromCharCode(65+x)).join(""):(q.type==="fill"||q.type==="short"?(myAnsOf(q)||"未作答"):"未作答");
    return '<div class="rv-item"><div class="rv-head"><span class="qtag">'+escapeHtml(TYPE_NAME[q.type]||"")+'</span><b>'+(i+1)+". "+escapeHtml(q.stem||"")+'</b></div>'+
      '<div class="rv-line '+(ok?"good":"bad")+'">你的答案：'+(p.length||my!=="未作答"?escapeHtml(my):"未作答")+(ok?' ✓':' ✗')+'　正确答案：'+escapeHtml(answerText(q))+'</div>'+
      (q.analysis?'<div class="rv-ana">'+escapeHtml(q.analysis)+'</div>':'')+'</div>';}).join("");
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box" style="max-width:620px"><div class="overlay-head"><h3>逐题解析</h3><button class="ibtn" id="rvClose">×</button></div><div style="max-height:65vh;overflow:auto">'+html+'</div></div>';
  document.body.appendChild(ov);ov.querySelector("#rvClose").onclick=()=>ov.remove();}
function retryExamWrong(){if(!S)return;const wrong=S.list.filter((q,i)=>S.status[i]==="wrong");
  if(!wrong.length){toast("本次没有错题");return;}const bid=S.bankId;
  S={bankId:bid,list:wrong,idx:0,mode:"wrong",picked:new Array(wrong.length).fill(null),status:new Array(wrong.length).fill(null),showAnswer:false,exam:null,marked:new Array(wrong.length).fill(false),recorded:false,myAns:{},drill:false};
  showOnly("screenQuiz");renderQ();}

function goHome(){clearInterval(timerId);flushRun();if(S&&S.exam)S.exam=null;renderHome();}

function toggleFav(){const q=S.list[S.idx],st=bs(S.bankId);const i=st.fav.indexOf(q.id);
  if(i>=0)st.fav.splice(i,1);else st.fav.push(q.id);saveDB();$("#btnFav").textContent=st.fav.includes(q.id)?"★":"☆";}

function hl(text,kw){const esc=escapeHtml(text||"");if(!kw)return esc;
  const terms=kw.split(/\s+/).filter(Boolean).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  if(!terms.length)return esc;
  try{return esc.replace(new RegExp("("+terms.join("|")+")","gi"),"<mark>$1</mark>");}catch(e){return esc;}}
function searchHay(q,st){return [(q.stem||""),(q.options||[]).join(" "),(q.analysis||""),(q.source||""),(st.notes&&st.notes[q.id])||"",(st.myAns&&st.myAns[q.id])||""].join(" ").toLowerCase();}
// 搜索索引缓存：全部题库搜索会拼接 2804 条小写长串，缓一次就行。
// 键里带题目数/笔记数/作答数指纹 + _hayVer，改题干或改已有笔记时靠 touchHayText() 手动失效。
let _hayVer=0;const _hayCache=new Map();
function touchHayText(){_hayVer++;}
function bankHays(bankId,questions,st){
  const sig=questions.length+"|"+Object.keys(st.notes||{}).length+"|"+Object.keys(st.myAns||{}).length+"|"+_hayVer;
  const key=bankId+"#"+sig;let arr=_hayCache.get(key);
  if(!arr){arr=questions.map(q=>searchHay(q,st));_hayCache.clear();_hayCache.set(key,arr);}
  return arr;}
function idSet(a){return new Set(a||[]);}
let _searchHits=[];
async function doSearch(){const box=$("#searchResults");const kwRaw=$("#searchInput").value.trim();const kw=kwRaw.toLowerCase();
  if(!kw){box.classList.add("hidden");return;}
  const terms=kw.split(/\s+/).filter(Boolean);
  const all=$("#searchAll")&&$("#searchAll").checked;
  if(all){
    toast("正在搜索全部题库…");
    const banks=await loadAllBanks();const hits=[];
    banks.forEach(b=>{const st=bs(b.id),hays=bankHays(b.id,b.questions,st);b.questions.forEach((q,i)=>{const hay=hays[i];if(terms.every(t=>hay.indexOf(t)>=0))hits.push({q,bankId:b.id,bankTitle:b.title});});});
    box.classList.remove("hidden");
    if(!hits.length){box.innerHTML='<div class="sr-item">没找到相关题目</div>';return;}
    const shown=hits.slice(0,80);_searchHits=shown;
    box.innerHTML='<div class="sr-count">全部题库共找到 '+hits.length+' 题'+(hits.length>shown.length?'（显示前 '+shown.length+' 题）':'')+'</div>'+
      shown.map((x,i)=>{const q=x.q;let snippet=(q.stem||"");if(!snippet.toLowerCase().includes(terms[0])&&q.analysis)snippet=q.analysis;
        return '<div class="sr-item" data-i="'+i+'"><span class="stag">'+escapeHtml(x.bankTitle)+'</span><span class="qtag">'+(TYPE_NAME[q.type]||"")+'</span>'+hl(snippet.slice(0,60),kwRaw)+'…</div>';}).join("");
    Array.from(box.querySelectorAll(".sr-item")).forEach(el=>{el.onclick=async()=>{if(el.dataset.i===undefined)return;const hit=_searchHits[+el.dataset.i];if(!hit)return;
      box.classList.add("hidden");flushRun();await enterBank(hit.bankId);if(!B||B.bankId!==hit.bankId)return;
      const list=B.questions;const at=list.findIndex(q=>q.id===hit.q.id);if(at<0)return;
      const st=bs(B.bankId),rs=sessionState(list,st,true);
      S={bankId:B.bankId,list,idx:at,mode:"sequence",picked:rs.picked,status:rs.status,showAnswer:false,exam:null,marked:new Array(list.length).fill(false),recorded:false};
      showOnly("screenQuiz");renderQ();};});
    return;}
  if(!B){box.classList.remove("hidden");box.innerHTML='<div class="sr-item">先进入一个题库再搜索</div>';return;}
  const st=bs(B.bankId);
  const hays=bankHays(B.bankId,B.questions,st);
  const hits=B.questions.filter((q,i)=>matchChapter(q)&&terms.every(t=>hays[i].indexOf(t)>=0));
  box.classList.remove("hidden");
  if(!hits.length){box.innerHTML='<div class="sr-item">没找到相关题目</div>';return;}
  const shown=hits.slice(0,50);
  box.innerHTML='<div class="sr-count">共找到 '+hits.length+' 题'+(hits.length>shown.length?'（显示前 '+shown.length+' 题）':'')+'</div>'+
    shown.map((q,i)=>{let snippet=(q.stem||"");
      if(!snippet.toLowerCase().includes(terms[0])&&q.analysis)snippet=q.analysis;
      return '<div class="sr-item" data-i="'+i+'"><span class="qtag">'+(TYPE_NAME[q.type]||"")+'</span>'+(q.source?'<span class="stag">'+escapeHtml(q.source)+'</span>':'')+hl(snippet.slice(0,70),kwRaw)+'…</div>';}).join("");
  Array.from(box.querySelectorAll(".sr-item")).forEach(el=>{el.onclick=()=>{if(el.dataset.i===undefined)return;const i=+el.dataset.i;
    const st=bs(B.bankId),rs=sessionState(shown,st,true);flushRun();
    S={bankId:B.bankId,list:shown,idx:i,mode:"sequence",picked:rs.picked,status:rs.status,showAnswer:false,exam:null,marked:new Array(shown.length).fill(false),recorded:false};
    box.classList.add("hidden");showOnly("screenQuiz");renderQ();};});}

function applySettings(){document.body.classList.toggle("dark",!!DB.settings.dark);
  document.documentElement.style.setProperty("--fs",DB.settings.font||1.0);
  $('#darkToggle').checked=!!DB.settings.dark;$('#fontRange').value=DB.settings.font||1.0;
  $('#autoNextToggle').checked=DB.settings.autoNext!==false;
  const _fa=$('#fillAutoToggle');if(_fa)_fa.checked=DB.settings.fillAuto!==false;
  const _so=$('#shuffleOptToggle');if(_so)_so.checked=!!DB.settings.shuffleOptions;
  syncDailyGoalUI();
  const _ew=$('#examWarnToggle');if(_ew)_ew.checked=DB.settings.examWarn!==false;
  const _ds=$('#drillSrsToggle');if(_ds)_ds.checked=!!DB.settings.drillSrs;
  const _br=$('#backupRemindToggle');if(_br)_br.checked=DB.settings.backupRemind!==false;
  const _ex=$('#examDateInput');if(_ex)_ex.value=String(DB.settings.examDate||"");}

function syncDailyGoalUI(){const sel=$("#dailyGoalSel"),inp=$("#dailyGoalCustom");if(!sel||!inp)return;
  const goal=Math.max(1,+DB.settings.dailyGoal||30);const presets=[10,20,30,50,100];
  if(presets.indexOf(goal)>=0){sel.value=String(goal);inp.style.display="none";inp.value="";}
  else{sel.value="custom";inp.style.display="";inp.value=String(goal);}}

// 读全部题库（含管理员编辑/删除后的版本），设置里的统计、错题本、导出、编辑器都用它
// 全部题库共 1.4MB JSON，每次打开统计/错题本都重新解析一遍太浪费，这里整体缓存；
// 题库、编辑、删除、导入、恢复备份任何一处变动都调 invalidateAllBanks() 失效。
let _allBanksCache=null;
function invalidateAllBanks(){_allBanksCache=null;}
async function loadAllBanks(){
  if(_allBanksCache)return _allBanksCache;   // 只读共享，调用方不要改返回的 questions
  if(!CATALOG.length)await loadCatalog();
  const metas=CATALOG.filter(b=>!b.docs).slice();
  const list=await Promise.all(metas.map(async meta=>{
    if(meta.custom){const qs=JSON.parse(JSON.stringify(meta.questions||[]));
      return {id:meta.id,title:meta.title,questions:makeBank(meta.id,meta.title,qs).questions};}
    const c=await bankCacheGetAsync(meta.id);let data=c&&c.data;
    if(!data)data=await fetchFresh(meta.id,meta.file,meta.title,true);
    if(!data)return {id:meta.id,title:meta.title,questions:[],offline:true};
    const title=data.title||meta.title;
    return {id:meta.id,title,questions:makeBank(meta.id,title,data.questions||[]).questions};}));
  _allBanksCache=list;
  list.forEach(function(b){if(b.questions.length)noteBankTotal(b.id,b.questions.length);});
  return list;}

// 导出前让用户自己命名：文件名去掉系统不允许的字符，扩展名自动补上
function sanitizeFileName(name,fallback,ext){
  let s=String(name==null?"":name).replace(/[\\/:*?"<>|\r\n\t]/g,"").replace(/^\.+/,"").trim().slice(0,80);
  if(!s)s=String(fallback||"导出");
  const suffix=String(ext||"");
  if(suffix&&s.toLowerCase().slice(-suffix.length)!==suffix.toLowerCase())s+=suffix;
  return s;}
function askFileName(title,defName,ext,onOk){
  const full=sanitizeFileName(defName,defName,ext);
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>'+escapeHtml(title)+'</h3><button class="ibtn" id="fnClose">×</button></div>'+
    '<p class="muted-line">文件名可以自己改，空的字符会自动去掉'+escapeHtml(ext)+" 会帮你补上。</p>"+
    '<input id="fnInput" class="ed-field" style="width:100%" value="'+escapeHtml(full)+'">'+
    '<div class="ed-actions"><button class="btn ghost" id="fnCancel">取消</button><button class="btn main" id="fnOk">导出</button></div></div>';
  document.body.appendChild(ov);
  const inp=ov.querySelector("#fnInput");
  const close=()=>ov.remove();
  ov.querySelector("#fnClose").onclick=close;ov.querySelector("#fnCancel").onclick=close;
  ov.querySelector("#fnOk").onclick=()=>{const name=sanitizeFileName(inp&&inp.value,defName,ext);close();onOk(name);};
  if(inp&&inp.focus)inp.focus();
}
// 导出落盘：壳（Yuhan App）里的 WebView 不认 blob: 下载 —— 点 <a download> 时 DownloadListener
// 收不到 blob 链接，用户点了「导出备份」什么文件都不会出现。壳提供了 AppShell.saveText，
// 由原生侧写进系统「下载/Yuhan/」并把真实路径回传；浏览器打开时没有这个桥，仍走原来的 blob 下载。
let __savePath=null,__saveFailed=false;
function saveTextFile(name,text,mime){
  __savePath=null;__saveFailed=false;
  try{const api=window.AppShell;
    if(api&&typeof api.saveText==="function"){
      const p=api.saveText(String(name),String(text));
      __savePath=(p==null?"":String(p));
      __saveFailed=!__savePath;
      return __savePath;}}
  catch(e){__saveFailed=true;console.error("shell save failed",e);return "";}
  const blob=new Blob([text],{type:mime||"text/plain;charset=utf-8"});const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download=name;a.click();return "";}
// 导出后的提示：壳里给真实路径（下载目录里能看到），浏览器里给文件名
function exportMsg(name){if(__savePath)return "已保存到 "+__savePath;
  if(__saveFailed)return "写不进下载目录，可以在下面复制内容";
  return "已导出 "+name;}
function downloadText(name,text){saveTextFile(name,text,"text/plain;charset=utf-8");}
function downloadJson(name,obj){saveTextFile(name,JSON.stringify(obj,null,2),"application/json;charset=utf-8");}
async function exportAllBanksJson(){const banks=await loadAllBanks();
  askFileName("导出全部题库","全部题库-"+dateKey(Date.now()),".json",name=>{
    const payload={app:"quizstore-bank",version:1,exportedAt:new Date().toISOString(),title:"全部题库",
      banks:banks.map(b=>({id:b.id,title:b.title,questions:b.questions}))};
    downloadJson(name,payload);toast(exportMsg(name)+"（"+banks.length+" 个题库）");});}
function exportCurrentBankJson(){if(!B){toast("先进入一个题库");return;}
  const payload={app:"quizstore-bank",version:1,exportedAt:new Date().toISOString(),title:B.title,questions:B.questions};
  askFileName("导出本题库 JSON",(B.title||"题库")+"-"+dateKey(Date.now()),".json",name=>{
    downloadJson(name,payload);toast(exportMsg(name)+"（"+B.questions.length+" 题）");});}

async function exportQuestions(onlyWrong,name){
  if(!name){askFileName(onlyWrong?"导出错题报告":"导出全部题目",onlyWrong?"错题报告":"题库导出",".txt",n=>exportQuestions(onlyWrong,n));return;}
  toast("正在整理全部题库…");
  const banks=await loadAllBanks();
  let totalQ=0,answered=0,right=0,wrongTotal=0;
  const perBank=[];
  banks.forEach(b=>{const st=bs(b.id);let a=0,r=0,w=0;
    b.questions.forEach(q=>{const x=st.results[q.id];if(x){a++;if(x==="right")r++;}});
    w=b.questions.filter(q=>st.wrong.includes(q.id)).length;
    totalQ+=b.questions.length;answered+=a;right+=r;wrongTotal+=w;
    perBank.push({b,st,total:b.questions.length,answered:a,right:r,wrong:w});});
  const acc=answered?Math.round(right/answered*100):0;
  const items=[];
  perBank.forEach(o=>{o.b.questions.forEach(q=>{if(onlyWrong&&!o.st.wrong.includes(q.id))return;items.push({b:o.b,st:o.st,q});});});
  if(!items.length){toast(onlyWrong?"错题本是空的":"题库是空的");return;}
  if(onlyWrong)items.sort((a,b)=>(b.st.wrongCnt[b.q.id]||1)-(a.st.wrongCnt[a.q.id]||1));
  const head=(onlyWrong?"刷题报告 · ":"全部题目 · ")+"全部题库（"+banks.length+" 个）\n生成时间："+new Date().toLocaleString("zh-CN")+"\n";
  let txt=head+"\n【总览】共 "+banks.length+" 个题库、"+totalQ+" 题　已做 "+answered+"　正确率 "+acc+"%　错题 "+wrongTotal+" 题\n";
  perBank.forEach(o=>{txt+="  "+o.b.title+"：总题 "+o.total+"，已做 "+o.answered+"，正确率 "+(o.answered?Math.round(o.right/o.answered*100):0)+"%"+(o.wrong?"，错题 "+o.wrong:"")+"\n";});
  txt+="\n";
  const top=items.filter(x=>x.st.wrong.includes(x.q.id)&&(x.st.wrongCnt[x.q.id]||1)>=2);
  if(top.length){txt+="【重点：错了 2 次以上的题】\n";top.forEach((x,n)=>{txt+="  "+(n+1)+". ["+x.b.title+"] "+x.q.stem.slice(0,40)+"（错 "+(x.st.wrongCnt[x.q.id])+" 次）\n";});txt+="\n";}
  txt+=(onlyWrong?"【当前错题，共"+items.length+"题】":"【全部题目，共"+items.length+"题】")+"\n\n";
  items.forEach((x,n)=>{const q=x.q,st=x.st;
    txt+=(n+1)+". ["+(TYPE_NAME[q.type]||"")+"]（"+(q.source||x.b.title)+"）"+(st.wrongCnt[q.id]>1?"（错"+st.wrongCnt[q.id]+"次）":"")+" "+q.stem+"\n";
    if(q.options)q.options.forEach((o,i)=>{txt+="   "+String.fromCharCode(65+i)+". "+o+"\n";});
    txt+="   答案："+answerText(q)+"\n";
    if(q.analysis)txt+="   解析："+q.analysis+"\n";
    if(st.myAns[q.id])txt+="   我的作答："+st.myAns[q.id]+"\n";
    if(st.notes[q.id])txt+="   我的笔记："+st.notes[q.id]+"\n";
    if(st.reason&&st.reason[q.id])txt+="   错因："+reasonLabel(st.reason[q.id])+"\n";
    txt+="\n";});
  downloadText(name,txt);toast(exportMsg(name));}

// 打印用试卷：前半是纯题干（填空/简答留手写空白），后面用分页符接「答案与解析」。
// 想自测就只打前半，对答案再翻后半——一份文件两用，不用导两遍。
function paperAnswer(q){if(q.type==="fill"||q.type==="short")return answerText(q);
  const idx=Array.isArray(q.answer)?q.answer:[];
  const letters=idx.map(function(i){return String.fromCharCode(65+i);}).join("、");
  const texts=idx.map(function(i){return (q.options||[])[i]||"";}).filter(Boolean).join("；");
  return letters+(texts?"　"+texts:"");}
async function exportPaper(onlyWrong,name){
  if(!name){askFileName(onlyWrong?"导出错题试卷":"导出练习试卷",(onlyWrong?"错题卷":"练习卷")+"-"+dateKey(Date.now()),".txt",n=>exportPaper(onlyWrong,n));return;}
  toast("正在整理试卷…");
  const banks=await loadAllBanks();
  const items=[];
  banks.forEach(b=>{const st=bs(b.id);
    b.questions.forEach(q=>{if(onlyWrong&&st.wrong.indexOf(q.id)<0)return;items.push({b,st,q});});});
  if(!items.length){toast(onlyWrong?"错题本是空的":"题库是空的");return;}
  const title=onlyWrong?"错题自测卷":"练习试卷";
  let paper=title+"\n生成时间："+new Date().toLocaleString("zh-CN")+"　共 "+items.length+" 题\n姓名＿＿＿＿＿＿　日期＿＿＿＿＿＿　得分＿＿＿＿＿＿\n\n";
  items.forEach(function(x,n){const q=x.q;
    paper+=(n+1)+"．["+(TYPE_NAME[q.type]||"")+"]（"+(q.source||x.b.title)+"）"+q.stem+"\n";
    if(q.options)q.options.forEach(function(o,i){paper+="　　"+String.fromCharCode(65+i)+"．"+o+"\n";});
    // 选择题留两行空白，填空/简答多留几行（手写空间）
    paper+=((q.type==="fill"||q.type==="short")?"\n\n\n\n":"\n\n");});
  let key="\f\n"+title+" · 答案与解析（共 "+items.length+" 题）\n\n";
  items.forEach(function(x,n){const q=x.q;
    key+=(n+1)+"．"+paperAnswer(q)+"\n";
    if(q.analysis)key+="　　解析："+q.analysis+"\n";
    const r=reasonLabel((x.st.reason||{})[q.id]);
    if(r)key+="　　上次错因："+r+"\n";
    key+="\n";});
  downloadText(name,paper+key);toast(exportMsg(name));
}
function exportWrong(){return exportQuestions(true);}

function answeredCount(){const st=bs(B.bankId);return B.questions.filter(q=>st.results[q.id]).length;}
function accRate(){const st=bs(B.bankId);let a=0,r=0;
  B.questions.forEach(q=>{if(st.results[q.id]){a++;if(st.results[q.id]==="right")r++;}});
  return a?Math.round(r/a*100):0;}
function chapterStats(){const st=bs(B.bankId);return chapterList().map(c=>{
  const qs=B.questions.filter(q=>questionGroup(q)===c);
  let a=0,r=0;qs.forEach(q=>{if(st.results[q.id]){a++;if(st.results[q.id]==="right")r++;}});
  return {name:c,total:qs.length,done:a,acc:a?Math.round(r/a*100):0};});}

// 答案归一化：把 "A、C" / "(A)" / "A-D" / "ABCD" / "对√T" 各种写法统一成选项下标数组。
// 题库里的 answer 有时是数组、有时是字符串，判分只认下标数组，所以入口处先规范化一次。
function normAnswer(q){
  const opts=q.options||[],n=opts.length;
  const finish=arr=>{const s=Array.from(new Set(arr)).filter(i=>i>=0&&i<n).sort((a,b)=>a-b);
    return s.length?s:null;};
  let a=q.answer;
  // 判断题：答案可能写"对/错/正确/错误/√/×/T/F"
  if(q.type==="judge"){
    // 已经是下标数组的直接用（题库里绝大多数就是 [0]/[1]），别再走文本匹配
    if(Array.isArray(a)&&a.length&&a.every(x=>typeof x==="number")){q.answer=finish(a);return {bad:q.answer?null:q.id};}
    const t=Array.isArray(a)?a.map(x=>String(x)).join(""):String(a==null?"":a).trim();const T=t.toUpperCase();
    if(/对|正确|√|TRUE|^T$|^A$|^Y$/i.test(t)||T==="T"){q.answer=finish([0]);return {bad:null};}
    if(/错|错误|×|✗|FALSE|^F$|^B$|^N$/i.test(t)||T==="F"){q.answer=finish([1]);return {bad:null};}
    if(Array.isArray(a)&&a.length){q.answer=finish(a.map(Number));return {bad:null};}
    return {bad:q.id};
  }
  if(Array.isArray(a)){q.answer=finish(a.map(x=>typeof x==="number"?x:NaN));return {bad:q.answer?null:q.id};}
  if(a==null||a===""){q.answer=null;return {bad:q.id};}
  let s=String(a).toUpperCase();
  if(/^(全选|ALL|全部)$/.test(s)){q.answer=finish(opts.map((_,i)=>i));return {bad:q.answer?null:q.id};}
  const out=[];
  // 区间 A-D 展开
  const range=/([A-H])\s*[-~—－至]\s*([A-H])/g;let m;
  while((m=range.exec(s))){const x=m[1].charCodeAt(0),y=m[2].charCodeAt(0);
    for(let c=Math.min(x,y);c<=Math.max(x,y);c++)out.push(c-65);}
  s=s.replace(range," ");
  // 余下的单个字母
  (s.match(/[A-H]/g)||[]).forEach(ch=>out.push(ch.charCodeAt(0)-65));
  q.answer=finish(out);
  return {bad:q.answer?null:q.id};
}
// 进题库时把整个题库过一遍，保证后面判分拿到的一定是下标数组
function normalizeBank(questions){(questions||[]).forEach(q=>{if(q.type!=="fill"&&q.type!=="short")normAnswer(q);});return questions;}

function importBank(file){const rd=new FileReader();rd.onload=()=>{try{const d=JSON.parse(rd.result);
    const items=[];
    if(Array.isArray(d.banks)){d.banks.forEach(b=>{if(b&&Array.isArray(b.questions)&&b.questions.length)items.push({title:b.title||"导入题库",questions:b.questions});});}
    else if(Array.isArray(d.questions)){if(d.questions.length)items.push({title:d.title||("导入题库"+DB.custom.length),questions:d.questions});}
    else throw new Error("缺少 questions 数组或 banks 数组");
    if(!items.length)throw new Error("没有题目可导入");
    const bad=[];let firstId=null,totalQ=0;const names=[];
    items.forEach((it,idx)=>{
      it.questions.forEach(q=>{if(q.type==="fill"||q.type==="short")return;const r=normAnswer(q);if(r.bad)bad.push(r.bad);});
      const id="custom_"+Date.now()+"_"+idx;const title=it.title||("导入题库"+(DB.custom.length+1));
      DB.custom.push({id,title,questions:it.questions});CATALOG.push({id,title,questions:it.questions,custom:true,desc:"自定义导入"});if(!firstId)firstId=id;totalQ+=it.questions.length;names.push(title);});
    invalidateAllBanks();touchHayText();
    saveDB();loadCatalog().then(()=>enterBank(firstId));
    toast("导入成功："+(items.length>1?items.length+" 个题库":names[0])+"（"+totalQ+" 题）"+(bad.length?"，"+bad.length+" 题答案异常："+bad.slice(0,3).join("、"):""));}
  catch(e){toast("导入失败："+e.message);}};rd.readAsText(file,"utf-8");}

function bind(){
  // 左滑下一题 / 右滑上一题：唯一翻页方式，未作答也能滑过（不计入错题本）
  (function(){let x0=null,y0=null;const sec=$("#screenQuiz"),body=$("#qBody");
    sec.addEventListener("touchstart",e=>{if(e.touches.length!==1||!body.contains(e.target))return;
      if(e.target.closest("#noteBox"))return;x0=e.touches[0].clientX;y0=e.touches[0].clientY;},{passive:true});
    sec.addEventListener("touchend",e=>{if(x0==null)return;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;
      x0=null;if(Math.abs(dx)<60||Math.abs(dy)>Math.abs(dx)*1.2||!S)return;
      // 只移动指针，不写 results/wrong，滑过去的题就当没做过
      if(dx<0){if(S.idx<S.list.length-1){S.idx++;S.showAnswer=false;renderQ();}}
      else{if(S.idx>0){S.idx--;S.showAnswer=false;renderQ();}}},{passive:true});})();

  $("#btnToCatalog").onclick=showCatalog;
  document.querySelectorAll(".mode-btn").forEach(b=>b.onclick=()=>startMode(b.dataset.mode));
  $("#btnBack").onclick=goHome;
  $("#btnFav").onclick=toggleFav;
  const _dt=$("#btnDetail");if(_dt)_dt.onclick=()=>{if(S)openDetail(S.list[S.idx]);};
  $("#btnCard").onclick=openCard;
  $("#closeCard").onclick=closeCard;
  $("#btnSubmitExam").onclick=()=>submitExam(false);
  if(document.querySelectorAll)document.querySelectorAll(".tab-btn").forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
  $('#darkToggle').onchange=e=>{DB.settings.dark=e.target.checked;saveDB();applySettings();};
  $('#autoNextToggle').onchange=e=>{DB.settings.autoNext=e.target.checked;saveDB();};
  const _fa=$('#fillAutoToggle');if(_fa)_fa.onchange=e=>{DB.settings.fillAuto=e.target.checked;saveDB();};
  const _so=$('#shuffleOptToggle');if(_so)_so.onchange=e=>{DB.settings.shuffleOptions=e.target.checked;saveDB();if(window.CURRENT_SCREEN==="screenQuiz"&&S)renderQ();};
  const _dg=$('#dailyGoalSel');if(_dg)_dg.onchange=e=>{
    const inp=$('#dailyGoalCustom');
    if(e.target.value==="custom"){if(inp){inp.style.display="";inp.focus();}}
    else{DB.settings.dailyGoal=+e.target.value||30;saveDB();syncDailyGoalUI();if(B&&window.CURRENT_SCREEN==="screenHome")renderGlobalHome();}};
  const _dgc=$('#dailyGoalCustom');if(_dgc)_dgc.onchange=e=>{
    const v=Math.max(1,Math.floor(+e.target.value||0));if(!v){syncDailyGoalUI();return;}
    DB.settings.dailyGoal=v;saveDB();syncDailyGoalUI();if(B&&window.CURRENT_SCREEN==="screenHome")renderGlobalHome();};
  const _ew=$('#examWarnToggle');if(_ew)_ew.onchange=e=>{DB.settings.examWarn=e.target.checked;saveDB();};
  const _ds=$('#drillSrsToggle');if(_ds)_ds.onchange=e=>{DB.settings.drillSrs=e.target.checked;saveDB();};
  const _br=$('#backupRemindToggle');if(_br)_br.onchange=e=>{DB.settings.backupRemind=e.target.checked;saveDB();};
  const _ft=$("#filterType"),_fs=$("#filterSource");
  if(_ft)_ft.addEventListener("change",()=>{if(B)renderResume();});
  if(_fs)_fs.addEventListener("change",()=>{if(B)renderResume();});
  $("#fontRange").oninput=e=>{DB.settings.font=+e.target.value;saveDB();applySettings();};
  $("#btnExportWrong").onclick=exportWrong;
  const _ea=$("#btnExportAll");if(_ea)_ea.onclick=()=>exportQuestions(false);
  const _ej=$("#btnExportJson");if(_ej)_ej.onclick=()=>exportAllBanksJson();
  const _pw=$("#btnPaperWrong");if(_pw)_pw.onclick=()=>exportPaper(true);
  const _pa=$("#btnPaperAll");if(_pa)_pa.onclick=()=>exportPaper(false);
  const _exd=$("#examDateInput");if(_exd)_exd.onchange=e=>{DB.settings.examDate=String(e.target.value||"").trim();saveDB();if(window.CURRENT_SCREEN==="screenHome")renderExamPlan();};
  const _ebj=$("#btnExportBankJson");if(_ebj)_ebj.onclick=exportCurrentBankJson;
  const _bk=$("#btnBackup");if(_bk)_bk.onclick=exportBackup;
  const _bkt=$("#btnBackupTop");if(_bkt)_bkt.onclick=exportBackup;
  const _rst=$("#btnRestoreTop");if(_rst)_rst.onclick=openRestoreDialog;
  const _sct=$("#btnSyncTop");if(_sct)_sct.onclick=openSyncCode;
  const _rs=$("#btnRestore");if(_rs)_rs.onclick=openRestoreDialog;
  const _rf=$("#restoreFile");if(_rf)_rf.onchange=e=>{if(e.target.files&&e.target.files[0])chooseRestoreFile(e.target.files[0]);e.target.value="";};
  const _st=$("#btnStats");if(_st)_st.onclick=()=>openStats();
  const _rn=$("#btnRuns");if(_rn)_rn.onclick=openRuns;
  const _wb=$("#btnWrongBook");if(_wb)_wb.onclick=()=>openWrongBook();
  const _fb=$("#btnFavBook");if(_fb)_fb.onclick=()=>openFavBook();
  const _sc=$("#btnSyncCode");if(_sc)_sc.onclick=openSyncCode;
  const _of=$("#btnOffline");if(_of)_of.onclick=openOfflineManager;
  const _in=$("#btnInstall");if(_in)_in.onclick=installApp;
  const _ed=$("#btnEditor");if(_ed)_ed.onclick=()=>requireAdmin(()=>openEditor());
  const _rb=$("#btnResetBank");if(_rb)_rb.onclick=confirmResetPractice;
  const _rq=$("#btnResetQuiz");if(_rq)_rq.onclick=confirmResetPractice;
  const _ad=$("#btnAdmin");if(_ad)_ad.onclick=toggleAdmin;
  const _au=$("#btnAppUpdate");if(_au)_au.onclick=openAppUpdate;
  const _sh=$("#btnShare");if(_sh)_sh.onclick=()=>{
    const url=new URL("download.html",location.href).href;
    copyText(url).then(ok=>toast(ok?"下载链接已复制":"复制失败，请手动复制："+url));
  };
  const _cl=$("#btnClear");if(_cl)_cl.onclick=clearAllData;
  $("#btnChangelog").onclick=showChangelog;
  $("#searchBtn").onclick=doSearch;
  $("#searchInput").addEventListener("keydown",e=>{if(e.key==="Enter")doSearch();});
  $("#noteBox").addEventListener("input",e=>{if(!S)return;const q=S.list[S.idx];bs(S.bankId).notes[q.id]=e.target.value;touchHayText();saveDB();});
  const _ma=$("#myAnsBox");
  if(_ma){_ma.addEventListener("input",e=>{if(!S)return;const q=S.list[S.idx];if(q.type!=="fill"&&q.type!=="short")return;setMyAnsOf(q,e.target.value);});}
  $("#noteBox").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing)e.preventDefault();});
  $("#bankSelect").onchange=e=>enterBank(e.target.value);
  $("#btnImport").onclick=()=>$("#importFile").click();
  $("#importFile").onchange=e=>{if(e.target.files[0])importBank(e.target.files[0]);e.target.value="";};
  const _rv=$("#btnResultReview");if(_rv)_rv.onclick=openReviewOverlay;
  const _rw=$("#btnResultWrong");if(_rw)_rw.onclick=retryExamWrong;
  const _fu=$("#btnFirstUnanswered");if(_fu)_fu.onclick=jumpFirstUnanswered;
  $("#btnResultHome").onclick=goHome;
  $("#btnResultRetry").onclick=()=>{const base=B.questions.filter(matchFilter).filter(q=>q.type!=="fill"&&q.type!=="short");const n=+DB.settings.examCount||0;startExam(shuffle(base.slice()).slice(0,n>0?Math.min(n,base.length):base.length),DB.settings.examSec||60);};
}

let deferredInstall=null;
async function init(){
  loadDB();applySettings();bind();bindKeys();updateAdminUI();
  // 落盘保险：切到后台/关闭页面时把节流中的存档立即写出去
  window.addEventListener("pagehide",flushDB);
  window.addEventListener("blur",flushDB);
  document.addEventListener("visibilitychange",()=>{
    if(document.visibilityState==="hidden"){flushDB();return;}
    // 回到前台：考试倒计时按绝对时间校正一次，不再等下一跳
    if(S&&S.exam&&window.CURRENT_SCREEN==="screenQuiz")tickExam();
  });
  hydrateFromIdb().then(()=>{if(localStorage.getItem(LS_DATA)){loadDB();applySettings();updateAdminUI();if(window.CURRENT_SCREEN==="screenSettings")renderSettingsInfo();}});
  window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstall=e;const b=$("#btnInstall");if(b)b.classList.remove("hidden");});
  if("serviceWorker" in navigator&&location.protocol==="https:"){navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).catch(()=>{});
    if(!window.__swReloaded)navigator.serviceWorker.addEventListener("controllerchange",()=>{if(window.__swReloaded)return;window.__swReloaded=true;flushDB();location.reload();});}
  setInterval(updateQuizTiming,1000);
  // 先上屏（缓存目录 → 立即显示），再等网络刷新，避免冷启动白等
  primeCatalogFromCache();
  renderCatalog();showOnly("screenCatalog");
  await loadCatalog();
  if(window.CURRENT_SCREEN==="screenCatalog")renderCatalog();
  if(window.CURRENT_SCREEN==="screenDocs")renderDocs();
  checkNotice().then(()=>checkApkUpdate());
  setTimeout(checkBackupReminder,1200);
}
function installApp(){
  if(deferredInstall){deferredInstall.prompt();deferredInstall.userChoice&&deferredInstall.userChoice.then(()=>{deferredInstall=null;});return;}
  toast("当前环境不支持一键安装：可在浏览器菜单选「添加到主屏幕」");
}

// App 版本更新提示：壳把 versionName 注入成 window.AppShell.version()；纯浏览器打开时不弹
const LS_APKSEEN="quizstore_apkseen", LS_APKSNOOZE="quizstore_apksnooze";
// 更新公告：每次改东西都往 data/changelog.json 最上面添一条，打开软件先弹最新那条，
// 点「我知道了」才能继续。已经确认过同一条（date+time）就不再打扰。
const LS_NOTICE="quizstore_notice_seen";
function noticeKey(v){return String((v&&v.date)||"")+" "+String((v&&v.time)||"");}
async function checkNotice(){
  let d;try{d=await (await fetch("data/changelog.json?t="+Date.now(),{cache:"no-store"})).json();}catch(e){return "miss";}
  const list=((d&&d.entries)||[]).slice().sort((a,b)=>(b.date+(b.time||"")).localeCompare(a.date+(a.time||"")));
  if(!list.length)return "miss";
  const top=list[0];
  let seen="";try{seen=localStorage.getItem(LS_NOTICE)||"";}catch(e){}
  if(seen===noticeKey(top))return "seen";
  if(document.getElementById&&document.getElementById("noticeOverlay"))return "shown";   // 已经在弹了就别再叠一个
  showNotice(top);
  return "shown";
}
function showNotice(v){
  const ov=document.createElement("div");ov.className="overlay";ov.id="noticeOverlay";
  if(ov.style)ov.style.zIndex="200";
  ov.innerHTML='<div class="overlay-box" style="max-width:520px"><div class="overlay-head"><h3>更新公告</h3></div>'+
    '<div style="font-size:12px;color:#889;margin:0 0 6px">'+escapeHtml(v.date||"")+(v.time?" "+escapeHtml(v.time):"")+'</div>'+
    '<div style="font-weight:700;font-size:15px;margin-bottom:8px">'+escapeHtml(v.title||"")+'</div>'+
    '<ul style="margin:0;padding-left:18px;max-height:44vh;overflow:auto;font-size:13.5px;line-height:1.8">'+
    (v.notes||[]).map(n=>"<li>"+escapeHtml(n)+"</li>").join("")+'</ul>'+
    '<div class="ed-actions" style="flex-direction:column;align-items:stretch;margin-top:12px">'+
    '<button class="btn main" id="noticeOk">我知道了，开始刷题</button>'+
    '<button class="btn ghost" id="noticeAll">查看全部更新记录</button></div></div>';
  document.body.appendChild(ov);
  const okBtn=ov.querySelector("#noticeOk"),allBtn=ov.querySelector("#noticeAll");
  if(okBtn)okBtn.onclick=()=>{try{localStorage.setItem(LS_NOTICE,noticeKey(v));}catch(e){}ov.remove();};
  if(allBtn)allBtn.onclick=showChangelog;
}
function currentAppVersion(){try{if(window.AppShell&&window.AppShell.version)return String(window.AppShell.version());}catch(e){}return "";}
async function fetchApkInfo(){try{return await (await fetch("data/apk.json?t="+Date.now(),{cache:"no-store"})).json();}catch(e){return null;}}
function snoozeApk(ver){try{localStorage.setItem(LS_APKSNOOZE,JSON.stringify({v:ver,until:Date.now()+12*3600*1000}));}catch(e){}}
function apkDirectUrl(ver){return new URL("Yuhan-v"+(ver||"")+".apk",location.href).href;}
function showAppUpdateDialog(d,cur,manual){
  const latest=d.versionName||"";
  const same=cur&&latest&&cmpVer(latest,cur)<=0;
  const hasOpen=!!(window.AppShell&&typeof window.AppShell.openUrl==="function");
  const dlPage=new URL("download.html",location.href).href;
  const apkUrl=apkDirectUrl(latest);
  let action="";
  if(same)action="";
  else if(cur&&!hasOpen){
    action='<p class="muted-line">当前 App 版本过旧，没法自动跳到浏览器。请复制下面的下载链接，粘贴到手机浏览器（Chrome / 系统浏览器）打开下载安装。</p>'+
      '<button class="btn main" id="apkCopy" style="width:100%">复制下载链接</button>'+
      '<p class="muted-line" style="word-break:break-all;user-select:all;-webkit-user-select:all">'+escapeHtml(apkUrl)+'</p>';
  }else{
    action='<a class="btn main" id="apkGo" style="display:block;text-align:center;text-decoration:none;color:#fff" href="download.html">去下载新版本</a>';
  }
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>'+(same?"已是最新版 v"+escapeHtml(cur):"发现新版本 v"+escapeHtml(latest||""))+'</h3><button class="ibtn" id="apkClose">×</button></div>'+
    '<p style="margin:0 0 8px;color:#667;font-size:13px">'+(cur?"当前 App 版本 v"+escapeHtml(cur):"当前是网页版（浏览器打开）")+' · 最新 v'+escapeHtml(latest||"")+' · '+escapeHtml(d.date||"")+'</p>'+
    '<ul style="margin:0 0 16px;padding-left:18px;font-size:14px;line-height:1.8">'+
    (d.notes||[]).map(n=>"<li>"+escapeHtml(n)+"</li>").join("")+'</ul>'+action+
    '<button class="btn ghost" style="width:100%;margin-top:10px" id="apkLater">'+(same?"关闭":"以后再说")+'</button></div>';
  document.body.appendChild(ov);
  const close=()=>{if(!manual&&!same&&latest)snoozeApk(latest);ov.remove();};
  ov.querySelector("#apkClose").onclick=close;
  ov.querySelector("#apkLater").onclick=close;
  const go=ov.querySelector("#apkGo");
  if(go)go.onclick=(e)=>{
    if(window.AppShell&&typeof window.AppShell.openUrl==="function"){e.preventDefault();try{window.AppShell.openUrl(dlPage);}catch(err){}if(!manual&&latest)snoozeApk(latest);ov.remove();}
  };
  const cp=ov.querySelector("#apkCopy");
  if(cp)cp.onclick=()=>copyText(apkUrl).then(ok=>toast(ok?"下载链接已复制，请到手机浏览器粘贴打开":"复制失败，请长按链接手动复制"));
}
async function checkApkUpdate(){
  const cur=currentAppVersion();if(!cur)return;
  const d=await fetchApkInfo();if(!d)return;
  const latest=d.versionName||"";
  if(!latest||cmpVer(latest,cur)<=0)return;
  try{const s=JSON.parse(localStorage.getItem(LS_APKSNOOZE)||"null");if(s&&s.v===latest&&s.until>Date.now())return;}catch(e){}
  localStorage.removeItem(LS_APKSEEN);   // 清掉旧版永久跳过标记，让之前点过「以后再说」的用户重新收到提示
  showAppUpdateDialog(d,cur,false);
}
async function openAppUpdate(){
  const cur=currentAppVersion();
  const d=await fetchApkInfo();
  if(!d){toast("读不到版本信息，请检查网络");return;}
  showAppUpdateDialog(d,cur,true);
}
function cmpVer(a,b){const pa=String(a).split(".").map(Number),pb=String(b).split(".").map(Number);
  for(let i=0;i<Math.max(pa.length,pb.length);i++){const x=pa[i]||0,y=pb[i]||0;if(x!==y)return x-y;}return 0;}

// 更新记录：按日期倒序，网页改了就能看到，和安装包版本无关
async function showChangelog(){
  let d;try{d=await (await fetch("data/changelog.json?t="+Date.now(),{cache:"no-store"})).json();}catch(e){toast("读不到更新记录，检查网络");return;}
  const list=(d.entries||[]).slice().sort((a,b)=>(b.date+(b.time||"")).localeCompare(a.date+(a.time||"")));
  if(!list.length){toast("还没有更新记录");return;}
  const light=!document.body.classList.contains("dark");
  const html=list.map((v,i)=>'<div style="margin-bottom:16px;padding-left:12px;border-left:3px solid '+(i===0?"#1f6f43":"#e6ece7")+'">'+
      '<div style="font-weight:700;font-size:14.5px;color:'+(light?"#1b2a20":"#dfe6e1")+'">'+escapeHtml(v.title||"")+
      (i===0?' <span style="font-size:11px;background:#e7f3eb;color:#1f6f43;border-radius:5px;padding:1px 6px;font-weight:400">最新</span>':"")+'</div>'+
      '<div style="font-size:12px;color:#889;margin:2px 0 4px">'+escapeHtml(v.date||"")+(v.time?" "+escapeHtml(v.time):"")+'</div>'+
      '<ul style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.85;color:'+(light?"#3a4a42":"#c7d2cb")+'">'+
      (v.notes||[]).map(n=>"<li>"+escapeHtml(n)+"</li>").join("")+'</ul></div>').join("");
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>更新记录</h3>'+
    '<button class="ibtn" id="clClose">×</button></div>'+
    '<div style="max-height:62vh;overflow:auto">'+html+'</div>'+
    '<p style="font-size:12px;color:#889;margin:10px 0 0;line-height:1.6">网页改动打开就是最新，不需要重装 App。</p></div>';
  document.body.appendChild(ov);
  ov.querySelector("#clClose").onclick=()=>ov.remove();
}

// ---------- 管理员模式（仅自己可编辑题目） ----------
const LS_ADMIN="quizstore_admin", ADMIN_HASH="d35602949aaa6b1fb66dc6e5940206967b0bfee6e4c18c91f0b1c5bdfe8c9794";
function sha256hex(str){const buf=new TextEncoder().encode(str);
  if(window.crypto&&crypto.subtle&&crypto.subtle.digest)
    return crypto.subtle.digest("SHA-256",buf).then(b=>Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,"0")).join(""));
  return Promise.resolve("");}
function isAdmin(){try{return localStorage.getItem(LS_ADMIN)==="1";}catch(e){return false;}}
function updateAdminUI(){const b=$("#btnAdmin");if(b)b.textContent=isAdmin()?"已登录（退出）":"未登录";}
function askAdmin(pw,msgEl,cb){
  sha256hex(pw||"").then(h=>{
    if(h===ADMIN_HASH){try{localStorage.setItem(LS_ADMIN,"1");}catch(e){}updateAdminUI();if(msgEl){msgEl.style.color="#1f9d55";msgEl.textContent="登录成功";}cb&&cb();}
    else{if(msgEl){msgEl.style.color="#d9534f";msgEl.textContent="密码错误";}}
  });
}
function requireAdmin(cb){
  if(isAdmin()){cb();return;}
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>管理员验证</h3><button class="ibtn" id="adClose">×</button></div>'+
    '<p class="muted-line">编辑题目仅管理员可用，请输入管理员密码。</p>'+
    '<input id="adPwd" type="password" class="ed-field" style="width:100%;padding:10px;border:1px solid #dfe6e1;border-radius:9px;font-size:15px" placeholder="管理员密码">'+
    '<p id="adMsg" class="muted-line" style="min-height:20px"></p>'+
    '<div class="ed-actions"><button class="btn ghost sm" id="adCancel">取消</button><button class="btn main sm" id="adOk">验证</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();
  const go=()=>{const pw=ov.querySelector("#adPwd").value;
    askAdmin(pw,ov.querySelector("#adMsg"),()=>{setTimeout(()=>{close();cb();},250);});};
  ov.querySelector("#adClose").onclick=close;ov.querySelector("#adCancel").onclick=close;ov.querySelector("#adOk").onclick=go;
  ov.querySelector("#adPwd").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();go();}});
  try{ov.querySelector("#adPwd").focus();}catch(e){}
}
function toggleAdmin(){
  if(isAdmin()){try{localStorage.removeItem(LS_ADMIN);}catch(e){}updateAdminUI();toast("已退出管理员模式");}
  else requireAdmin(()=>toast("管理员已登录"));
}

function showLinkHelp(url, title, tip){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>'+escapeHtml(title||"请在浏览器打开")+'</h3><button class="ibtn" id="lhClose">×</button></div>'+
    '<p class="muted-line">'+escapeHtml(tip||"当前 App 版本无法自动跳到浏览器。请复制下面的链接，粘贴到手机浏览器（Chrome / 系统浏览器）打开。")+'</p>'+
    '<p class="muted-line" style="word-break:break-all;user-select:all;-webkit-user-select:all">'+escapeHtml(url)+'</p>'+
    '<div class="ed-actions"><button class="btn main sm" id="lhCopy">复制链接</button><button class="btn ghost sm" id="lhOk">关闭</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();
  ov.querySelector("#lhClose").onclick=close;ov.querySelector("#lhOk").onclick=close;
  ov.querySelector("#lhCopy").onclick=()=>copyText(url).then(ok=>toast(ok?"链接已复制，请到浏览器粘贴打开":"复制失败，请长按链接手动复制"));
}

// ---------- 通用确认框 ----------
function confirmBox(title,msg,okText,onOk){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>'+escapeHtml(title)+'</h3><button class="ibtn" id="cbClose">×</button></div>'+
    '<p class="muted-line">'+escapeHtml(msg)+'</p><div class="ed-actions"><button class="btn ghost" id="cbNo">取消</button><button class="btn main" id="cbOk">'+escapeHtml(okText)+'</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();ov.querySelector("#cbClose").onclick=close;ov.querySelector("#cbNo").onclick=close;
  ov.querySelector("#cbOk").onclick=()=>{close();onOk();};
}

// ---------- P0 备份 / 恢复 / 存储 ----------
const LS_LASTBACKUP="quizstore_lastbackup", LS_BACKUP_SNOOZE="quizstore_backupsnooze";
function backupPayload(){return {app:"quizstore",version:1,exportedAt:new Date().toISOString(),
  settings:DB.settings,banks:DB.banks,custom:DB.custom,edits:DB.edits,deletions:DB.deletions,reports:DB.reports,runs:DB.runs};}
function exportBackup(){
  const d=new Date(),stamp=d.getFullYear()+String(d.getMonth()+1).padStart(2,"0")+String(d.getDate()).padStart(2,"0");
  askFileName("导出备份","刷题备份-"+stamp,".json",name=>{
    downloadJson(name,backupPayload());
    try{localStorage.setItem(LS_LASTBACKUP,String(Date.now()));}catch(e){}
    toast(exportMsg(name));});
}
function checkBackupReminder(){
  if(DB.settings.backupRemind===false)return;
  const today=dateKey(Date.now());const snooze=localStorage.getItem(LS_BACKUP_SNOOZE);if(snooze===today)return;
  const gp=globalProgress();if(!gp.answered)return;
  const last=+(localStorage.getItem(LS_LASTBACKUP)||0);const days=last?Math.floor((Date.now()-last)/864e5):999;
  const big=storageBytes()>3*1024*1024;
  if(days<7&&!big)return;
  if(document.getElementById("backupBar"))return;
  const bar=document.createElement("div");bar.id="backupBar";
  bar.style.cssText="position:fixed;left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:97;background:#fff;border:1px solid #e08a1e;border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.15);display:flex;align-items:center;gap:10px;font-size:13.5px";
  bar.innerHTML='<span style="flex:1">'+(big?"存储占用较大":"已经 "+days+" 天没备份进度")+'，建议导出备份</span>+'+
    '<button id="bkGo" class="btn main" style="min-width:auto;padding:8px 14px;font-size:13px">去备份</button>'+
    '<button id="bkNo" class="btn ghost" style="min-width:auto;padding:8px 12px;font-size:13px">今天不再提醒</button>';
  document.body.appendChild(bar);
  const autoHide=setTimeout(()=>bar.remove(),12000);
  bar.querySelector("#bkGo").onclick=()=>{clearTimeout(autoHide);exportBackup();bar.remove();};
  bar.querySelector("#bkNo").onclick=()=>{clearTimeout(autoHide);try{localStorage.setItem(LS_BACKUP_SNOOZE,today);}catch(e){}bar.remove();};
}
function emptyProgress(){return {results:{},wrong:[],fav:[],notes:{},lastPos:{},doneAt:{},wrongCnt:{},srs:{},myAns:{},picks:{}};}
function mergeBackup(cur,imp){
  const out=JSON.parse(JSON.stringify(cur));
  out.settings=Object.assign(defaultSettings(),imp.settings||{},cur.settings||{});
  out.banks=out.banks||{};out.edits=out.edits||{};out.deletions=out.deletions||{};out.reports=Array.isArray(out.reports)?out.reports:[];
  Object.keys(imp.banks||{}).forEach(bid=>{
    const a=out.banks[bid]||(out.banks[bid]=emptyProgress());
    const b=imp.banks[bid]||{};
    ["results","notes","myAns","lastPos","srs","doneAt","picks"].forEach(k=>{a[k]=a[k]||{};Object.keys(b[k]||{}).forEach(qid=>{if(a[k][qid]===undefined)a[k][qid]=b[k][qid];});});
    ["wrong","fav"].forEach(k=>{a[k]=Array.isArray(a[k])?a[k]:[];(b[k]||[]).forEach(qid=>{if(a[k].indexOf(qid)<0)a[k].push(qid);});});
    Object.keys(b.wrongCnt||{}).forEach(qid=>{a.wrongCnt=a.wrongCnt||{};a.wrongCnt[qid]=Math.max(a.wrongCnt[qid]||0,b.wrongCnt[qid]||0);});
  });
  out.custom=Array.isArray(out.custom)?out.custom:[];
  (imp.custom||[]).forEach(cb=>{if(cb&&cb.id&&!out.custom.some(x=>x.id===cb.id))out.custom.push(cb);});
  Object.keys(imp.edits||{}).forEach(bid=>{out.edits[bid]=out.edits[bid]||{};Object.keys(imp.edits[bid]||{}).forEach(qid=>{if(!out.edits[bid][qid])out.edits[bid][qid]=imp.edits[bid][qid];});});
  Object.keys(imp.deletions||{}).forEach(bid=>{const a=Array.isArray(out.deletions[bid])?out.deletions[bid]:[];(imp.deletions[bid]||[]).forEach(qid=>{if(a.indexOf(qid)<0)a.push(qid);});out.deletions[bid]=a;});
  const seenRep={};(out.reports||[]).forEach(r=>{if(r&&r.id)seenRep[r.id]=1;});
  (imp.reports||[]).forEach(r=>{if(r&&!seenRep[r.id]){out.reports.push(r);seenRep[r.id]=1;}});
  const seen={};(out.runs||[]).forEach(r=>{if(r&&r.id)seen[r.id]=1;});
  (imp.runs||[]).forEach(r=>{if(r&&r.id&&!seen[r.id]){out.runs.push(r);seen[r.id]=1;}});
  out.runs=(out.runs||[]).sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,60);
  return out;
}
// 恢复备份：壳里的 WebView 没有文件选择器（onShowFileChooser 没实现），所以除了选文件，
// 还必须能直接把备份内容粘进来；粘贴框同时认备份 JSON 和同步码，用户不用分辨格式。
function restoreApplyData(d,overwrite){
  if(!d||typeof d!=="object"||(!d.banks&&!d.custom)){toast("这不是刷题备份");return false;}
  if(overwrite){const nd=defaultDB();nd.settings=Object.assign(defaultSettings(),d.settings||{});
    nd.banks=d.banks||{};nd.custom=Array.isArray(d.custom)?d.custom:[];nd.edits=d.edits||{};nd.deletions=d.deletions||{};
    nd.reports=Array.isArray(d.reports)?d.reports:[];nd.runs=Array.isArray(d.runs)?d.runs:[];DB=nd;}
  else DB=mergeBackup(DB,d);
  invalidateAllBanks();touchHayText();saveDB();applySettings();
  loadCatalog().then(()=>{if(B&&B.bankId&&CATALOG.some(x=>x.id===B.bankId))enterBank(B.bankId);
    else{renderCatalog();showCatalog();}toast("备份已恢复："+Object.keys(d.banks||{}).length+" 个题库进度");});
  return true;}
async function restoreApplyText(text,overwrite){
  const raw=String(text==null?"":text).trim();
  if(!raw){toast("还没有内容");return false;}
  let d=null;
  try{d=JSON.parse(raw);}
  catch(e){
    try{d=await decodeSync(raw);}                                  // 同步码也能直接贴进来
    catch(e2){toast("内容既不是备份文件也不是同步码："+(e2&&e2.message||"格式不认"));return false;}
  }
  return restoreApplyData(d,overwrite);}
function openRestoreDialog(){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box" style="max-width:560px"><div class="overlay-head"><h3>恢复备份</h3><button class="ibtn" id="rsClose">×</button></div>'+
    '<p class="muted-line">点「选文件」，或者把备份内容整段粘到下面——备份 JSON 和同步码都认。合并＝保留本机已有进度，只补入备份里独有 的；覆盖＝整套换成备份的内容。</p>'+
    '<textarea id="rsText" class="ed-field" style="min-height:110px;font-size:12px;word-break:break-all" placeholder="在这里粘贴备份内容"></textarea>'+
    '<div class="filter-line"><button class="btn ghost sm" id="rsPick">选文件</button><button class="btn main sm" id="rsMerge">合并</button><button class="btn ghost sm" id="rsOver">覆盖</button></div>'+
    '<div class="muted-line" id="rsInfo"></div></div>';
  document.body.appendChild(ov);
  const box=ov.querySelector("#rsText"),info=ov.querySelector("#rsInfo"),pick=ov.querySelector("#rsPick");
  const close=()=>ov.remove();
  ov.querySelector("#rsClose").onclick=close;
  pick.onclick=()=>{
    const f=document.createElement("input");f.type="file";f.accept="application/json,.json,.txt,text/plain";
    f.onchange=()=>{const file=f.files&&f.files[0];if(!file)return;const rd=new FileReader();
      rd.onload=()=>{box.value=String(rd.result||"");info.textContent="已读入 "+box.value.length+" 字符";};
      rd.onerror=()=>{info.textContent="读文件失败，请改用粘贴";};
      rd.readAsText(file,"utf-8");};
    f.click();};
  ov.querySelector("#rsMerge").onclick=async()=>{if(await restoreApplyText(box.value,false))close();};
  ov.querySelector("#rsOver").onclick=async()=>{if(await restoreApplyText(box.value,true))close();};
}
function chooseRestoreFile(file){
  const rd=new FileReader();
  rd.onload=()=>{restoreApplyText(rd.result,false);};
  rd.readAsText(file,"utf-8");
}

function storageBytes(){let total=(localStorage.getItem(LS_DATA)||"").length;
  bankCacheIds().forEach(id=>{total+=(localStorage.getItem(LS_BANK_PREFIX+id)||"").length;});return total;}
function fmtBytes(n){return n>1048576?(n/1048576).toFixed(2)+" MB":n>1024?(n/1024).toFixed(1)+" KB":n+" B";}
function refreshStorageInfo(){const el=$("#storageInfo");if(el)el.textContent=fmtBytes(storageBytes());}
function clearAllData(){
  confirmBox("清除本地数据","会删除全部刷题进度、笔记、收藏、自定义题库和题库缓存，不可恢复。建议先导出备份。","确认清除",()=>{
    [LS_DATA,"quizstore_unlocked",LS_BANKVER,LS_APKSEEN,LS_APKSNOOZE,LS_LASTBACKUP,LS_BACKUP_SNOOZE].forEach(k=>localStorage.removeItem(k));cancelPendingSave();clearBankCaches();idbDel("db");
    try{location.reload();}catch(e){}
  });
}

// ---------- P1 学习统计 / 练习记录 / 错题本管理 ----------
function dateKey(ts){const d=new Date(ts);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
async function openStats(){
  toast("正在统计全部题库…");
  const banks=await loadAllBanks();
  let totalQ=0,answered=0,right=0,wrongTotal=0;
  const dayCnt={};const HEAT_DAYS=28;const days=[];
  for(let i=HEAT_DAYS-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);days.push(dateKey(d.getTime()));}
  days.forEach(k=>dayCnt[k]=0);
  const rows=banks.map(b=>{const st=bs(b.id);const wrongIds=idSet(st.wrong);let a=0,r=0;
    b.questions.forEach(q=>{const x=st.results[q.id];if(x){a++;if(x==="right")r++;}});
    totalQ+=b.questions.length;answered+=a;right+=r;
    const w=b.questions.filter(q=>wrongIds.has(q.id)).length;wrongTotal+=w;
    Object.keys(st.doneAt||{}).forEach(qid=>{const k=dateKey(st.doneAt[qid]);if(dayCnt[k]!==undefined)dayCnt[k]++;});
    return '<div class="stat-row"><span>'+escapeHtml(b.title)+'（'+b.questions.length+'题）</span><b>'+(a?Math.round(r/a*100):0)+'%（'+a+'/'+b.questions.length+'）'+(w?' · 错题 '+w:'')+'</b></div>';}).join("");
  const acc=answered?Math.round(right/answered*100):0;
  // 近 4 周热力图：一格一天，颜色深浅按当天做题量；连续天数断在今天或昨天都算
  const maxDay=Math.max(1,days.reduce((mx,k)=>Math.max(mx,dayCnt[k]),0));
  const sum=days.reduce((s,k)=>s+dayCnt[k],0);
  const activeDays=days.filter(k=>dayCnt[k]>0).length;
  const cells=days.map(function(k){const v=dayCnt[k];
    const lv=v<=0?0:Math.min(4,1+Math.floor(Math.log(v+1)/Math.log(maxDay+1)*3.99));
    return '<i class="heat-c'+lv+'" title="'+k+' · '+v+' 题"></i>';}).join("");
  // 连续天数：今天还没做不算断，从昨天往前数（否则早上打开统计永远显示 0 天）
  let streak=0;let start=days.length-1;
  if(dayCnt[days[start]]<=0)start--;
  for(let i=start;i>=0;i--){if(dayCnt[days[i]]>0)streak++;else break;}
  const heat='<div class="heat-grid">'+cells+'</div>'+
    '<div class="muted-line">近 4 周共 '+sum+' 题 · 有做题 '+activeDays+' 天 · 连续 '+streak+' 天（每天 '+Math.round(sum/HEAT_DAYS*10)/10+' 题）</div>';
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>学习统计 · 全部题库</h3><button class="ibtn" id="stClose">×</button></div>'+
    '<div class="stat-card"><div class="stat-big">'+acc+'%</div><div class="muted-line">共 '+banks.length+' 个题库、'+totalQ+' 题；已做 '+answered+' 题，答对 '+right+' 题，错题本共 '+wrongTotal+' 题</div></div>'+
    '<h4 class="stat-h">各题库</h4>'+rows+
    '<h4 class="stat-h">近 4 周做题量（全部题库）</h4>'+heat+
    '<div class="ed-actions"><button class="btn ghost sm" id="stOk">关闭</button></div></div>';
  document.body.appendChild(ov);ov.querySelector("#stClose").onclick=()=>ov.remove();ov.querySelector("#stOk").onclick=()=>ov.remove();
}
function openRuns(){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box" style="max-width:620px"><div class="overlay-head"><h3>练习记录 · 全部题库</h3><button class="ibtn" id="rnClose">×</button></div>'+
    '<div class="filter-line"><select id="rnBank" class="mini-select"><option value="">全部题库</option></select>'+
    '<button class="btn ghost sm" id="rnClear">清空记录</button></div>'+
    '<div id="rnList" style="max-height:56vh;overflow:auto"></div></div>';
  document.body.appendChild(ov);ov.querySelector("#rnClose").onclick=()=>ov.remove();
  const bankSel=ov.querySelector("#rnBank"),listEl=ov.querySelector("#rnList");
  function bankOptions(){
    const map={};(DB.runs||[]).forEach(r=>{const k=r.bankId||"_";if(!map[k])map[k]=r.title||k;});
    const cur=bankSel.value;
    bankSel.innerHTML='<option value="">全部题库</option>'+Object.keys(map).map(k=>'<option value="'+escapeHtml(k)+'">'+escapeHtml(map[k])+'</option>').join("");
    if(cur&&map[cur])bankSel.value=cur;
  }
  function refresh(){
    bankOptions();
    const bank=bankSel.value;
    const list=(DB.runs||[]).filter(r=>!bank||(r.bankId||"_")===bank).slice().sort((a,b)=>(b.at||0)-(a.at||0));
    if(!list.length){listEl.innerHTML='<p class="muted-line">'+(DB.runs&&DB.runs.length?'该题库还没有练习记录。':'还没有练习记录，完成一轮练习或交卷后会出现在这里。')+'</p>';return;}
    listEl.innerHTML=list.map(r=>'<div class="run-row" style="display:flex;gap:10px;align-items:flex-start"><div style="flex:1"><b>'+escapeHtml(r.modeName||r.mode||"")+'</b> · '+escapeHtml(r.title||"")+
      '<div class="muted-line">'+new Date(r.at).toLocaleString("zh-CN")+' · 答对 '+r.right+' / 已答 '+r.done+' / 共 '+r.total+' 题'+(r.done?' · 正确率 '+Math.round(r.right/r.done*100)+'%':'')+(r.sec?' · 用时 '+fmtClock(r.sec):'')+'</div></div>'+
      '<button class="btn ghost sm" data-del="'+escapeHtml(r.id)+'">删除</button></div>').join("");
    Array.from(listEl.querySelectorAll("button[data-del]")).forEach(btn=>btn.onclick=()=>{
      DB.runs=(DB.runs||[]).filter(r=>r.id!==btn.dataset.del);saveDB();refresh();toast("已删除该条记录");});
  }
  bankSel.onchange=refresh;
  ov.querySelector("#rnClear").onclick=()=>{
    const bank=bankSel.value;const count=(DB.runs||[]).filter(r=>!bank||(r.bankId||"_")===bank).length;
    if(!count){toast("没有可清空的记录");return;}
    confirmBox("清空练习记录","会删除"+(bank?"当前筛选题库的 ":"全部 ")+count+" 条练习记录，确定吗？","清空",()=>{
      DB.runs=(DB.runs||[]).filter(r=>bank&&(r.bankId||"_")!==bank);saveDB();refresh();toast("练习记录已清空");});};
  refresh();
}
function removeWrongQ(bankId,qid){const s=bs(bankId);const i=s.wrong.indexOf(qid);if(i>=0)s.wrong.splice(i,1);delete s.wrongCnt[qid];delete s.srs[qid];saveDB();}
function removeFavQ(bankId,qid){const s=bs(bankId);const i=s.fav.indexOf(qid);if(i>=0)s.fav.splice(i,1);saveDB();}
async function openWrongBook(){
  toast("正在读取全部题库的错题…");
  const banks=await loadAllBanks();
  const ov=document.createElement("div");ov.className="overlay";
  const bankOpts='<option value="">全部题库</option>'+banks.map(b=>'<option value="'+escapeHtml(b.id)+'">'+escapeHtml(b.title)+'</option>').join("");
  const srcs=[];banks.forEach(b=>b.questions.forEach(q=>{if(q.source&&srcs.indexOf(q.source)<0)srcs.push(q.source);}));
  const srcOpts='<option value="">全部章节/来源</option>'+srcs.map(x=>'<option value="'+escapeHtml(x)+'">'+escapeHtml(x)+'</option>').join("");
  ov.innerHTML='<div class="overlay-box" style="max-width:620px"><div class="overlay-head"><h3>错题本管理 · 全部题库</h3><button class="ibtn" id="wbClose">×</button></div>'+
    '<div class="filter-line"><select id="wbBank" class="mini-select">'+bankOpts+'</select>'+
    '<select id="wbType" class="mini-select"><option value="">全部题型</option><option value="single">单选</option><option value="multiple">多选</option><option value="judge">判断</option><option value="fill">填空/名词解释</option></select>'+
    '<select id="wbSource" class="mini-select">'+srcOpts+'</select>'+
    '<select id="wbSort" class="mini-select"><option value="cnt">按错误次数</option><option value="bank">按题库</option></select></div>'+
    '<div class="filter-line"><button class="btn ghost sm" id="wbAll">全选</button><button class="btn ghost sm" id="wbPractice">练这些错题</button><button class="btn ghost sm" id="wbRemove">移除选中</button><button class="btn ghost sm" id="wbExport">导出选中</button><button class="btn ghost sm" id="wbClear">清空筛选结果</button></div>'+
    '<div id="wbList" style="max-height:52vh;overflow:auto"></div></div>';
  document.body.appendChild(ov);
  ov.querySelector("#wbClose").onclick=()=>ov.remove();
  let currentRows=[];const selected={};
  function filterRows(){
    const bank=ov.querySelector("#wbBank").value,type=ov.querySelector("#wbType").value,src=ov.querySelector("#wbSource").value,sort=ov.querySelector("#wbSort").value;
    const rows=[];
    banks.forEach(b=>{if(bank&&b.id!==bank)return;const st=bs(b.id),wset=idSet(st.wrong);
      b.questions.forEach(q=>{if(!wset.has(q.id))return;
        if(type&&(type==="fill"?(q.type!=="fill"&&q.type!=="short"):q.type!==type))return;
        if(src&&q.source!==src)return;
        rows.push({b,st,q});});});
    if(sort==="bank")rows.sort((a,b)=>a.b.title.localeCompare(b.b.title)||(b.st.wrongCnt[b.q.id]||1)-(a.st.wrongCnt[a.q.id]||1));
    else rows.sort((a,b)=>(b.st.wrongCnt[b.q.id]||1)-(a.st.wrongCnt[a.q.id]||1));
    return rows;}
  function refresh(){
    currentRows=filterRows();
    const box=ov.querySelector("#wbList");
    if(!currentRows.length){box.innerHTML='<p class="muted-line">没有符合条件的错题。</p>';return;}
    box.innerHTML=currentRows.map(x=>{const key=x.b.id+":"+x.q.id;
      return '<div class="wb-row"><input type="checkbox" class="wb-chk" data-key="'+escapeHtml(key)+'"'+(selected[key]?' checked':'')+'>'+
        '<div class="wb-txt"><span class="stag">'+escapeHtml(x.b.title)+'</span><span class="stag">'+escapeHtml(TYPE_NAME[x.q.type]||"")+'</span>'+(x.st.reason&&x.st.reason[x.q.id]?'<span class="stag reason">'+escapeHtml(reasonLabel(x.st.reason[x.q.id]))+'</span>':'')+(x.q.source?escapeHtml(x.q.source)+" · ":"")+(x.st.wrongCnt[x.q.id]>1?"错 "+x.st.wrongCnt[x.q.id]+" 次 · ":"")+escapeHtml((x.q.stem||"").slice(0,60))+'</div>'+
        '<button class="btn ghost sm" data-bank="'+escapeHtml(x.b.id)+'" data-id="'+escapeHtml(x.q.id)+'">移除</button></div>';}).join("");
    Array.from(box.querySelectorAll("input.wb-chk")).forEach(chk=>chk.onchange=()=>{if(chk.checked)selected[chk.dataset.key]=1;else delete selected[chk.dataset.key];});
    Array.from(box.querySelectorAll("button[data-id]")).forEach(btn=>btn.onclick=()=>{removeWrongQ(btn.dataset.bank,btn.dataset.id);delete selected[btn.dataset.bank+":"+btn.dataset.id];refresh();});
  }
  function selectedRows(){return currentRows.filter(x=>selected[x.b.id+":"+x.q.id]);}
  ov.querySelector("#wbBank").onchange=refresh;ov.querySelector("#wbType").onchange=refresh;ov.querySelector("#wbSource").onchange=refresh;ov.querySelector("#wbSort").onchange=refresh;
  ov.querySelector("#wbAll").onclick=()=>{const allSelected=currentRows.length&&currentRows.every(x=>selected[x.b.id+":"+x.q.id]);
    currentRows.forEach(x=>{const k=x.b.id+":"+x.q.id;if(allSelected)delete selected[k];else selected[k]=1;});refresh();};
  ov.querySelector("#wbRemove").onclick=()=>{const sel=selectedRows();if(!sel.length){toast("先勾选要移除的错题");return;}
    sel.forEach(x=>{removeWrongQ(x.b.id,x.q.id);delete selected[x.b.id+":"+x.q.id];});refresh();toast("已移除 "+sel.length+" 道错题");};
  ov.querySelector("#wbClear").onclick=()=>{const rows=filterRows();if(!rows.length){toast("没有可清空的结果");return;}
    confirmBox("清空筛选结果","会从错题本移除当前筛选出的 "+rows.length+" 道错题。","清空",()=>{rows.forEach(x=>removeWrongQ(x.b.id,x.q.id));refresh();toast("已清空");});};
  ov.querySelector("#wbExport").onclick=()=>{const rows=selectedRows().length?selectedRows():currentRows;if(!rows.length){toast("没有可导出的错题");return;}
    let txt="错题导出 · "+rows.length+" 题\n生成时间："+new Date().toLocaleString("zh-CN")+"\n\n";
    rows.forEach((x,n)=>{txt+=(n+1)+". ["+(TYPE_NAME[x.q.type]||"")+"]（"+x.b.title+"）"+x.q.stem+"\n";
      if(x.q.options)x.q.options.forEach((o,i)=>{txt+="   "+String.fromCharCode(65+i)+". "+o+"\n";});
      txt+="   答案："+answerText(x.q)+"\n";if(x.q.analysis)txt+="   解析："+x.q.analysis+"\n";if(x.st.myAns[x.q.id])txt+="   我的作答："+x.st.myAns[x.q.id]+"\n";
      if(x.st.reason&&x.st.reason[x.q.id])txt+="   错因："+reasonLabel(x.st.reason[x.q.id])+"\n";txt+="\n";});
    downloadText("错题导出.txt",txt);toast(exportMsg("错题导出.txt"));};
  // 把当前筛出来的错题直接开一轮练习：只练本轮，不写正常进度、不动错题本
  ov.querySelector("#wbPractice").onclick=()=>{
    const rows=selectedRows().length?selectedRows():currentRows;
    if(!rows.length){toast("没有可练的错题");return;}
    const bankId=rows[0].b.id;
    if(rows.some(x=>x.b.id!==bankId)){toast("这批错题跨了多个题库，先在左侧选一个题库再练");return;}
    const list=rows.map(x=>x.q);
    ov.remove();flushRun();
    enterBank(bankId).then(()=>{
      if(!B||B.bankId!==bankId)return;
      const st=bs(bankId),rs=sessionState(list,st,false);
      S={bankId,list,idx:0,mode:"wrongpick",picked:rs.picked,status:rs.status,showAnswer:false,exam:null,marked:new Array(list.length).fill(false),recorded:false,myAns:{},drill:true};
      showOnly("screenQuiz");renderQ();toast("本轮只练不改记录，不影响正常刷题进度和错题本");});};
  refresh();
}
async function openFavBook(){
  toast("正在读取全部题库的收藏…");
  const banks=await loadAllBanks();
  const ov=document.createElement("div");ov.className="overlay";
  const bankOpts='<option value="">全部题库</option>'+banks.map(b=>'<option value="'+escapeHtml(b.id)+'">'+escapeHtml(b.title)+'</option>').join("");
  const srcs=[];banks.forEach(b=>b.questions.forEach(q=>{if(q.source&&srcs.indexOf(q.source)<0)srcs.push(q.source);}));
  const srcOpts='<option value="">全部章节/来源</option>'+srcs.map(x=>'<option value="'+escapeHtml(x)+'">'+escapeHtml(x)+'</option>').join("");
  ov.innerHTML='<div class="overlay-box" style="max-width:620px"><div class="overlay-head"><h3>收藏管理 · 全部题库</h3><button class="ibtn" id="fbClose">×</button></div>'+
    '<div class="filter-line"><select id="fbBank" class="mini-select">'+bankOpts+'</select>'+
    '<select id="fbType" class="mini-select"><option value="">全部题型</option><option value="single">单选</option><option value="multiple">多选</option><option value="judge">判断</option><option value="fill">填空/名词解释</option></select>'+
    '<select id="fbSource" class="mini-select">'+srcOpts+'</select>'+
    '<button class="btn ghost sm" id="fbExport">导出收藏</button></div>'+
    '<div id="fbList" style="max-height:55vh;overflow:auto"></div></div>';
  document.body.appendChild(ov);ov.querySelector("#fbClose").onclick=()=>ov.remove();
  function rows(){const bank=ov.querySelector("#fbBank").value,type=ov.querySelector("#fbType").value,src=ov.querySelector("#fbSource").value;const out=[];
    banks.forEach(b=>{if(bank&&b.id!==bank)return;const st=bs(b.id);
      b.questions.forEach(q=>{if(st.fav.indexOf(q.id)<0)return;
        if(type&&(type==="fill"?(q.type!=="fill"&&q.type!=="short"):q.type!==type))return;
        if(src&&q.source!==src)return;
        out.push({b,st,q});});});return out;}
  function refresh(){const list=rows(),box=ov.querySelector("#fbList");
    if(!list.length){box.innerHTML='<p class="muted-line">还没有收藏题目。</p>';return;}
    box.innerHTML=list.map(x=>'<div class="wb-row"><div class="wb-txt"><span class="stag">'+escapeHtml(x.b.title)+'</span><span class="stag">'+escapeHtml(TYPE_NAME[x.q.type]||"")+'</span>'+(x.q.source?escapeHtml(x.q.source)+" · ":"")+escapeHtml((x.q.stem||"").slice(0,60))+'</div><button class="btn ghost sm" data-bank="'+escapeHtml(x.b.id)+'" data-id="'+escapeHtml(x.q.id)+'">取消收藏</button></div>').join("");
    Array.from(box.querySelectorAll("button[data-id]")).forEach(btn=>btn.onclick=()=>{removeFavQ(btn.dataset.bank,btn.dataset.id);refresh();});}
  ov.querySelector("#fbBank").onchange=refresh;ov.querySelector("#fbType").onchange=refresh;ov.querySelector("#fbSource").onchange=refresh;
  ov.querySelector("#fbExport").onclick=()=>{const list=rows();if(!list.length){toast("没有可导出的收藏");return;}
    let txt="收藏导出 · "+list.length+" 题\n生成时间："+new Date().toLocaleString("zh-CN")+"\n\n";
    list.forEach((x,n)=>{txt+=(n+1)+". ["+(TYPE_NAME[x.q.type]||"")+"]（"+x.b.title+"）"+x.q.stem+"\n";
      if(x.q.options)x.q.options.forEach((o,i)=>{txt+="   "+String.fromCharCode(65+i)+". "+o+"\n";});
      txt+="   答案："+answerText(x.q)+"\n";if(x.q.analysis)txt+="   解析："+x.q.analysis+"\n\n";});
    downloadText("收藏导出.txt",txt);toast(exportMsg("收藏导出.txt"));};
  refresh();
}
// 手动云同步：把全部数据编成同步码，在另一台设备粘贴或读文件导入
// 同步码 v2：二进制打包。题号按后缀排序做增量（相邻题号只占 1 字节），时间按天/分钟存，
// 浏览器支持时再 gzip 一遍。老版是「整份 JSON 转 base64」，满进度 2804 题 35 万字符，选都选不动。
const SYNC_V2="YQ2-", SYNC_V2GZ="YQ2G-";
const SYNC_DAY_BASE=10957;      // 2000-01-01 距 1970-01-01 的天数
const SYNC_MIN_BASE=28377600;   // 2024-01-01 距 1970-01-01 的分钟数
function utf8ToBytes(s){if(typeof TextEncoder!=="undefined")return new TextEncoder().encode(String(s==null?"":s));
  const out=[];const str=String(s==null?"":s);
  for(let i=0;i<str.length;i++){const c=str.charCodeAt(i);
    if(c<128)out.push(c);else if(c<2048)out.push(192|(c>>6),128|(c&63));else out.push(224|(c>>12),128|((c>>6)&63),128|(c&63));}
  return new Uint8Array(out);}
function utf8FromBytes(b){if(typeof TextDecoder!=="undefined")return new TextDecoder().decode(b);
  let s="";for(let i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return decodeURIComponent(escape(s));}
function b64Encode(bytes){let s="";const CH=0x8000;
  for(let i=0;i<bytes.length;i+=CH)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+CH));return btoa(s);}
function b64Decode(str){const clean=String(str||"").replace(/[^A-Za-z0-9+/=_-]/g,"").replace(/-/g,"+").replace(/_/g,"/");
  if(!clean)throw new Error("同步码里没有内容");const bin=atob(clean);const out=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out;}
// 进度时间按「本地日期」存，换设备换时区也是同一天；恢复时落在当天 12:00，不会跨日
function syncDayNo(ts){const d=new Date(+ts||0);const day=Math.floor((Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-Date.UTC(1970,0,1))/864e5);
  return Math.max(0,day-SYNC_DAY_BASE);}
function syncDayTs(n){const d=new Date((n+SYNC_DAY_BASE)*864e5);return new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),12,0,0).getTime();}
function syncMinNo(ts){return Math.max(0,Math.round((+ts||0)/6e4)-SYNC_MIN_BASE);}
function syncMinTs(n){return (n+SYNC_MIN_BASE)*6e4;}
function syncWriteBytes(){const a=[];return {a,
  u8(v){a.push(v&255);return this;},
  num(n){n=Math.max(0,Math.floor(+n||0));while(n>=128){a.push((n%128)|128);n=Math.floor(n/128);}a.push(n);return this;},
  str(s){const b=utf8ToBytes(s);this.num(b.length);for(let i=0;i<b.length;i++)a.push(b[i]);return this;},
  json(v){return this.str(JSON.stringify(v==null?null:v));},
  out(){return new Uint8Array(a);}};}
function syncReadBytes(bytes){let i=0;const bad=()=>new Error("同步码不完整或已损坏");return {
  u8(){if(i>=bytes.length)throw bad();return bytes[i++];},
  num(){let n=0,m=1,b,k=0;do{if(i>=bytes.length)throw bad();b=bytes[i++];n+=(b%128)*m;m*=128;k++;if(k>8)throw bad();}while(b>=128);return n;},
  str(){const n=this.num();if(i+n>bytes.length)throw bad();const s=utf8FromBytes(bytes.slice(i,i+n));i+=n;return s;},
  json(){return JSON.parse(this.str());},bytes(n){if(i+n>bytes.length)throw bad();const b=bytes.slice(i,i+n);i+=n;return b;}};}
function syncCommonPrefix(ids){if(!ids.length)return "";let pre=String(ids[0]);
  ids.forEach(id=>{const s=String(id);let k=0;while(k<pre.length&&k<s.length&&pre[k]===s[k])k++;pre=pre.slice(0,k);});return pre;}
// 题号能拆成「公共前缀 + 纯数字」就用数字，否则整串存（题库 id 前缀不统一，不能写死 bankId+"-"）
function syncQNum(pre,id){const s=String(id);if(!pre||s.slice(0,pre.length)!==pre)return -1;
  const rest=s.slice(pre.length);if(!/^\d{1,7}$/.test(rest))return -1;const n=+rest;return String(n)===rest?n:-1;}
function syncWriteQMap(w,pre,map,writeVal){
  const nums=[],strs=[];
  Object.keys(map||{}).forEach(k=>{const v=map[k];if(v===undefined)return;
    const n=syncQNum(pre,k);if(n>=0)nums.push([n,v]);else strs.push([k,v]);});
  nums.sort((x,y)=>x[0]-y[0]);
  w.num(nums.length);let last=0;nums.forEach(p=>{w.num(p[0]-last);last=p[0];});
  nums.forEach(p=>writeVal(w,p[1]));
  w.num(strs.length);strs.forEach(p=>{w.str(p[0]);writeVal(w,p[1]);});}
function syncReadQMap(r,pre,readVal){
  const out={},keys=[];let n=r.num(),last=0;
  for(let i=0;i<n;i++){last+=r.num();keys.push(pre+String(last));}
  for(let i=0;i<n;i++)out[keys[i]]=readVal(r);
  const m=r.num();
  for(let i=0;i<m;i++)out[r.str()]=readVal(r);
  return out;}
function syncWriteQArr(w,pre,arr){
  const nums=[],strs=[];
  (arr||[]).forEach(k=>{if(k==null)return;const n=syncQNum(pre,k);if(n>=0)nums.push(n);else strs.push(String(k));});
  nums.sort((x,y)=>x-y);w.num(nums.length);let last=0;nums.forEach(n=>{w.num(n-last);last=n;});
  w.num(strs.length);strs.forEach(k=>w.str(k));}
function syncReadQArr(r,pre){
  const out=[];let n=r.num(),last=0;
  for(let i=0;i<n;i++){last+=r.num();out.push(pre+String(last));}
  const m=r.num();for(let i=0;i<m;i++)out.push(r.str());
  return out;}
function syncWriteQid(w,pre,id){const n=syncQNum(pre,id);if(n>=0){w.u8(0);w.num(n);}else{w.u8(1);w.str(id);}}
function syncReadQid(r,pre){return r.u8()===0?pre+String(r.num()):r.str();}
function syncPack(pl){
  const w=syncWriteBytes();const banks=(pl&&pl.banks)||{};
  w.u8(2);w.str("quizstore");w.num(syncMinNo(Date.now()));
  w.json(pl.settings||{});w.json(pl.custom||[]);w.json(pl.edits||{});w.json(pl.deletions||{});w.json(pl.reports||[]);w.json(pl.runs||[]);
  const ids=Object.keys(banks);w.num(ids.length);
  ids.forEach(bid=>{
    const st=banks[bid]||{};w.str(bid);
    const qidPool=[];
    ["results","notes","myAns","doneAt","wrongCnt","srs","picks"].forEach(k=>Object.keys(st[k]||{}).forEach(q=>qidPool.push(String(q))));
    ["wrong","fav"].forEach(k=>(st[k]||[]).forEach(q=>qidPool.push(String(q))));
    Object.keys(st.lastPos||{}).forEach(m=>{if(st.lastPos[m]!=null)qidPool.push(String(st.lastPos[m]));});
    const pre=syncCommonPrefix(qidPool);w.str(pre);
    syncWriteQMap(w,pre,st.results,(x,v)=>x.u8(v==="right"?1:v==="wrong"?2:0));
    syncWriteQMap(w,pre,st.doneAt,(x,v)=>x.num(syncDayNo(v)));
    syncWriteQMap(w,pre,st.wrongCnt,(x,v)=>x.num(v||0));
    syncWriteQMap(w,pre,st.srs,(x,v)=>x.u8((v&&v.lv)||0).u8((v&&v.streak)||0).num(syncMinNo(v&&v.next)));
    syncWriteQMap(w,pre,st.picks,(x,v)=>{const arr=Array.isArray(v)?v:[];x.num(arr.length);arr.forEach(o=>x.u8(Math.max(0,Math.min(255,+o||0))));});
    syncWriteQMap(w,pre,st.notes,(x,v)=>x.str(v||""));
    syncWriteQMap(w,pre,st.myAns,(x,v)=>x.str(v||""));
    syncWriteQArr(w,pre,st.wrong);syncWriteQArr(w,pre,st.fav);
    const lp=st.lastPos||{},modes=Object.keys(lp).filter(m=>lp[m]!=null);
    w.num(modes.length);modes.forEach(m=>{w.str(m);syncWriteQid(w,pre,lp[m]);});
  });
  return w.out();
}
function syncUnpack(bytes){
  const r=syncReadBytes(bytes);const ver=r.u8();if(ver!==2)throw new Error("同步码版本不认识（"+ver+"）");
  if(r.str()!=="quizstore")throw new Error("这不是刷题 App 的同步码");
  const out={app:"quizstore",version:2,exportedAt:new Date(syncMinTs(r.num())).toISOString(),banks:{}};
  out.settings=r.json();out.custom=r.json();out.edits=r.json();out.deletions=r.json();out.reports=r.json();out.runs=r.json();
  const n=r.num();
  for(let i=0;i<n;i++){
    const bid=r.str(),pre=r.str(),st=emptyProgress();
    st.results=syncReadQMap(r,pre,x=>{const v=x.u8();return v===1?"right":v===2?"wrong":undefined;});
    Object.keys(st.results).forEach(k=>{if(st.results[k]===undefined)delete st.results[k];});
    st.doneAt=syncReadQMap(r,pre,x=>syncDayTs(x.num()));
    st.wrongCnt=syncReadQMap(r,pre,x=>x.num());
    st.srs=syncReadQMap(r,pre,x=>({lv:x.u8(),streak:x.u8(),next:syncMinTs(x.num())}));
    st.picks=syncReadQMap(r,pre,x=>{const c=x.num(),arr=[];for(let k=0;k<c;k++)arr.push(x.u8());return arr;});
    st.notes=syncReadQMap(r,pre,x=>x.str());
    st.myAns=syncReadQMap(r,pre,x=>x.str());
    st.wrong=syncReadQArr(r,pre);st.fav=syncReadQArr(r,pre);
    const m=r.num();
    for(let k=0;k<m;k++){const mode=r.str();st.lastPos[mode]=syncReadQid(r,pre);}
    out.banks[bid]=st;
  }
  return out;
}
function gzipBytes(bytes){
  if(typeof CompressionStream==="undefined"||typeof Response==="undefined"||typeof Blob==="undefined")return Promise.resolve(null);
  try{return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()
    .then(b=>new Uint8Array(b)).catch(()=>null);}catch(e){return Promise.resolve(null);}
}
function gunzipBytes(bytes){
  if(typeof DecompressionStream==="undefined"||typeof Response==="undefined"||typeof Blob==="undefined")
    return Promise.reject(new Error("这台设备的浏览器太旧，解不开压缩过的同步码；请让对方改发未压缩版"));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
    .then(b=>new Uint8Array(b));
}
function encodeSync(obj){const bytes=syncPack(obj);
  return gzipBytes(bytes).then(gz=>gz?SYNC_V2GZ+b64Encode(gz):SYNC_V2+b64Encode(bytes));}
async function decodeSync(str){
  const s=String(str||"").replace(/\s+/g,"");
  if(s.indexOf(SYNC_V2GZ)===0){const raw=await gunzipBytes(b64Decode(s.slice(SYNC_V2GZ.length)));if(raw[0]!==2)throw new Error("同步码版本不认识");return syncUnpack(raw);}
  if(s.indexOf(SYNC_V2)===0)return syncUnpack(b64Decode(s.slice(SYNC_V2.length)));
  if(!s)throw new Error("还没有内容");
  try{return JSON.parse(decodeURIComponent(escape(atob(s))));}   // 老版同步码（整份 JSON 转 base64）仍可导入
  catch(e){throw new Error("这串码既不是新版同步码，也不是老版的；可能复制时被截断或混入了别的文字");}
}
function syncSummaryText(){const p=backupPayload();let answered=0,wrong=0,notes=0;
  Object.keys(p.banks||{}).forEach(bid=>{const st=p.banks[bid]||{};answered+=Object.keys(st.results||{}).length;wrong+=(st.wrong||[]).length;notes+=Object.keys(st.notes||{}).length;});
  return "已做 "+answered+" 题、错题 "+wrong+" 题、笔记 "+notes+" 条、练习记录 "+((p.runs||[]).length)+" 轮";}
function openSyncCode(){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>同步码（跨设备同步）</h3><button class="ibtn" id="syClose">×</button></div>'+
    '<p class="muted-line">进度、笔记、错题、收藏、题目编辑和练习记录都编进一串码里（题库文件本身不传，对方打开题库时会自己下载）。新格式已经压过，满进度一般几千到一万多字符。</p>'+
    '<div class="filter-line" style="flex-wrap:wrap"><button class="btn main sm" id="syGen">生成同步码</button><button class="btn ghost sm" id="syCopy">复制</button><button class="btn ghost sm" id="sySave">存成文件</button><button class="btn ghost sm" id="syLoad">读文件</button></div>'+
    '<textarea id="syncCode" class="ed-field" style="min-height:96px;font-size:12px;word-break:break-all" placeholder="点「生成同步码」，或在这里粘贴另一台设备的同步码"></textarea>'+
    '<div class="muted-line" id="syInfo"></div>'+
    '<div class="ed-actions" style="flex-wrap:wrap"><button class="btn main sm" id="syMerge">导入合并</button><button class="btn ghost sm" id="syOver">导入覆盖</button></div>'+
    '<input id="syFile" type="file" accept="text/plain,.txt,.json" hidden></div>';
  document.body.appendChild(ov);ov.querySelector("#syClose").onclick=()=>ov.remove();
  const ta=ov.querySelector("#syncCode"),info=ov.querySelector("#syInfo"),file=ov.querySelector("#syFile");
  const setInfo=t=>{if(info)info.textContent=t;};
  setInfo(syncSummaryText());
  ov.querySelector("#syGen").onclick=async()=>{
    setInfo("正在打包…");
    try{const code=await encodeSync(backupPayload());ta.value=code;
      const gz=code.indexOf(SYNC_V2GZ)===0;
      setInfo("已生成 "+code.length+" 字符（约 "+(code.length/1024).toFixed(1)+" KB）· "+(gz?"已压缩":"未压缩（本机浏览器不支持压缩，体积偏大但能用）")+" · "+syncSummaryText());
      const ok=await copyText(code);toast(ok?"同步码已生成并复制":"同步码已生成，点「复制」或长按全选");
      if(!ok&&ta.focus)ta.focus();
    }catch(e){setInfo("生成失败："+(e&&e.message||e));toast("生成失败："+(e&&e.message||e));}
  };
  ov.querySelector("#syCopy").onclick=()=>{if(!ta.value){toast("先生成同步码");return;}
    copyText(ta.value).then(ok=>{if(!ok&&ta.select)ta.select();toast(ok?"同步码已复制（"+ta.value.length+" 字符）":"自动复制失败，已全选，长按选「复制」");});};
  ov.querySelector("#sySave").onclick=()=>{const code=ta.value;if(!code){toast("先生成或粘贴同步码");return;}
    askFileName("保存同步码","同步码-"+dateKey(Date.now()),".txt",name=>{downloadText(name,code);toast(exportMsg(name));});};
  if(file)file.onchange=e=>{const f=e.target.files&&e.target.files[0];if(!f)return;
    const rd=new FileReader();rd.onload=()=>{ta.value=String(rd.result||"").replace(/\s+/g,"");setInfo("已读入 "+ta.value.length+" 字符，点「导入合并」或「导入覆盖」应用");};
    rd.readAsText(f,"utf-8");e.target.value="";};
  ov.querySelector("#syLoad").onclick=()=>{if(file)file.click();};
  async function apply(overwrite){let d;
    try{d=await decodeSync(ta.value);}catch(e){setInfo("同步码解不开："+(e&&e.message||e));toast("同步码解不开："+(e&&e.message||e));return;}
    if(!d||typeof d!=="object"||(!d.banks&&!d.custom)){toast("这不是有效的同步码");return;}
    if(overwrite){const nd=defaultDB();nd.settings=Object.assign(defaultSettings(),d.settings||{});nd.banks=d.banks||{};nd.custom=Array.isArray(d.custom)?d.custom:[];nd.edits=d.edits||{};nd.deletions=d.deletions||{};nd.reports=Array.isArray(d.reports)?d.reports:[];nd.runs=Array.isArray(d.runs)?d.runs:[];DB=nd;}
    else DB=mergeBackup(DB,d);
    invalidateAllBanks();touchHayText();saveDB();applySettings();ov.remove();loadCatalog().then(()=>{if(B&&B.bankId&&CATALOG.some(x=>x.id===B.bankId))enterBank(B.bankId);else showCatalog();toast("同步完成");});}
  ov.querySelector("#syMerge").onclick=()=>apply(false);
  ov.querySelector("#syOver").onclick=()=>apply(true);
}
// 离线题库管理：下载全部题库到本地缓存，也可单独清理
async function downloadAllOffline(){
  if(!CATALOG.length)await loadCatalog();
  const metas=CATALOG.filter(b=>!b.docs&&!b.custom);
  let ok=0;
  for(let i=0;i<metas.length;i++){toast("正在下载离线题库 "+(i+1)+"/"+metas.length+"："+metas[i].title);
    const d=await fetchFresh(metas[i].id,metas[i].file,metas[i].title,true);if(d)ok++;}
  toast("离线题库已缓存 "+ok+"/"+metas.length+" 个");return ok;}
async function openOfflineManager(){
  if(!CATALOG.length)await loadCatalog();
  const metas=CATALOG.filter(b=>!b.docs);
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box" style="max-width:560px"><div class="overlay-head"><h3>离线题库与存储</h3><button class="ibtn" id="ofClose">×</button></div>'+
    '<p class="muted-line">下载过的题库无网也能刷题；题库原文存在 IndexedDB，localStorage 只留最近打开过的 '+LS_BANK_KEEP+' 个作应急副本。</p>'+
    '<div class="filter-line"><button class="btn main sm" id="ofAll">下载全部题库（离线）</button><button class="btn ghost sm" id="ofClearAll">清空全部缓存</button></div>'+
    '<div id="ofList" style="max-height:50vh;overflow:auto"></div>'+
    '<div class="muted-line" id="ofInfo"></div></div>';
  document.body.appendChild(ov);ov.querySelector("#ofClose").onclick=()=>ov.remove();
  async function refresh(){const box=ov.querySelector("#ofList");let html="";let total=0;
    for(const m of metas){let c=null,size=0;
      if(m.custom){c={data:{questions:m.questions}};size=JSON.stringify(m.questions||[]).length;}
      else{c=await bankCacheGetAsync(m.id);
        if(c){const r=await idbGet("bank:"+m.id);size=r?String(r).length:(localStorage.getItem(LS_BANK_PREFIX+m.id)||"").length;}}   // 只算一份，不算重复存储
      total+=size;
      html+='<div class="wb-row"><div class="wb-txt"><b>'+escapeHtml(m.title)+'</b><div class="muted-line">'+(m.custom?"自定义导入":(c?"已缓存 · "+fmtBytes(size):"未缓存"))+'</div></div>'+(m.custom?'':'<button class="btn ghost sm" data-clear="'+escapeHtml(m.id)+'">清理</button>')+'</div>';}
    box.innerHTML=html;ov.querySelector("#ofInfo").textContent="浏览器本地占用约 "+fmtBytes(storageBytes())+"（缓存 "+fmtBytes(total)+"）";
    Array.from(box.querySelectorAll("button[data-clear]")).forEach(btn=>btn.onclick=()=>{const id=btn.dataset.clear;localStorage.removeItem(LS_BANK_PREFIX+id);idbDel("bank:"+id);
      try{const ids=bankCacheIds().filter(x=>x!==id);localStorage.setItem(LS_BANK_IDS,JSON.stringify(ids));const ls=bankLsIds().filter(x=>x!==id);localStorage.setItem(LS_BANK_LSIDS,JSON.stringify(ls));}catch(e){}invalidateAllBanks();toast("已清理 "+id);refresh();});
    refreshStorageInfo();}
  ov.querySelector("#ofAll").onclick=async()=>{await downloadAllOffline();refresh();};
  ov.querySelector("#ofClearAll").onclick=()=>confirmBox("清空全部缓存","只清题库缓存，不会删除刷题进度、笔记和收藏。","清空",()=>{clearBankCaches();refresh();toast("缓存已清空");});
  refresh();
}

// ---------- P2.2 题目编辑器（本地覆盖层，可随时还原/删除） ----------
async function getBankForEdit(id,ignoreCurrent){
  if(!CATALOG.length)await loadCatalog();
  const meta=CATALOG.find(b=>b.id===id);if(!meta)return null;
  if(!ignoreCurrent&&B&&B.bankId===id)return B;
  if(meta.custom){const qs=JSON.parse(JSON.stringify(meta.questions||[]));return makeBank(meta.id,meta.title,qs);}
  const c=await bankCacheGetAsync(id);let data=c&&c.data;
  if(!data)data=await fetchFresh(meta.id,meta.file,meta.title,true);
  if(!data)return null;
  return makeBank(meta.id,data.title||meta.title,data.questions||[]);
}
async function openEditor(focusId){
  if(!CATALOG.length)await loadCatalog();
  const metas=CATALOG.filter(b=>!b.docs);
  if(!metas.length){toast("还没有题库可编辑");return;}
  let curId=(B&&metas.some(m=>m.id===B.bankId))?B.bankId:metas[0].id;
  let EB=await getBankForEdit(curId);
  if(!EB){toast("题库加载失败，请检查网络");return;}
  const ov=document.createElement("div");ov.className="overlay";ov.id="editorOverlay";
  ov.innerHTML='<div class="overlay-box editor-box"><div class="overlay-head"><h3>编辑题目（全部题库）</h3><button class="ibtn" id="edClose">×</button></div>'+
    '<div class="setting-row"><span>选择题库</span><select id="edBank" class="mini-select">'+metas.map(m=>'<option value="'+escapeHtml(m.id)+'"'+(m.id===curId?' selected':'')+'>'+escapeHtml(m.title)+'</option>').join("")+'</select></div>'+
    '<div id="edDelBar" class="muted-line"></div>'+
    '<div class="search-row"><input id="edSearch" placeholder="搜索题干 / 选项 / 解析…"><button class="sbtn" id="edSearchBtn">搜</button></div>'+
    '<div id="edList" class="ed-list"></div><div id="edForm" class="ed-form hidden"></div></div>';
  document.body.appendChild(ov);
  ov.querySelector("#edClose").onclick=()=>ov.remove();
  const listEl=ov.querySelector("#edList"),formEl=ov.querySelector("#edForm"),searchEl=ov.querySelector("#edSearch"),bankSel=ov.querySelector("#edBank"),delBar=ov.querySelector("#edDelBar");
  function bankHealthIssues(bank){
    const issues=[];const seen={};const cnt={};
    bank.questions.forEach(q=>{const key=String(q.stem||"").trim().replace(/\s+/g,"");if(key)cnt[key]=(cnt[key]||0)+1;});
    bank.questions.forEach(q=>{
      if(!String(q.stem||"").trim())issues.push({q,msg:"题干为空"});
      const key=String(q.stem||"").trim().replace(/\s+/g,"");
      if(key&&cnt[key]>1){if(seen[key])issues.push({q,msg:"题干重复（第 "+seen[key]+" 题也相同）"});else seen[key]=bank.questions.indexOf(q)+1;}
      if(q.type==="fill"||q.type==="short"){if(!String(q.answer||"").trim())issues.push({q,msg:"缺少参考答案"});return;}
      const opts=q.options||[];if(opts.length<2)issues.push({q,msg:"选项少于 2 个"});
      if(opts.some(o=>!String(o||"").trim()))issues.push({q,msg:"存在空选项"});
      const ans=q.answer||[];if(!Array.isArray(ans)||!ans.length)issues.push({q,msg:"缺少正确答案"});
      else if(ans.some(i=>i<0||i>=opts.length))issues.push({q,msg:"答案下标超出选项范围"});
      if(q.type==="single"&&Array.isArray(ans)&&ans.length>1)issues.push({q,msg:"单选题有多个答案"});
    });
    return issues;}
  function showHealth(){const issues=bankHealthIssues(EB);
    const hov=document.createElement("div");hov.className="overlay";
    hov.innerHTML='<div class="overlay-box" style="max-width:560px"><div class="overlay-head"><h3>题库检查 · '+escapeHtml(EB.title)+'</h3><button class="ibtn" id="hkClose">×</button></div>'+
      (issues.length?'<p class="muted-line">发现 '+issues.length+' 个可疑问题，点一条可直接定位修改：</p><div style="max-height:55vh;overflow:auto">'+issues.map((x,i)=>'<div class="wb-row"><div class="wb-txt"><span class="stag">'+escapeHtml(x.msg)+'</span>'+escapeHtml((x.q.stem||"").slice(0,55))+'</div><button class="btn ghost sm" data-i="'+i+'">定位</button></div>').join("")+'</div>'
        :'<p class="muted-line">没有发现问题：题干、选项、答案和重复题检查都通过了。</p>')+'</div>';
    document.body.appendChild(hov);hov.querySelector("#hkClose").onclick=()=>hov.remove();
    Array.from(hov.querySelectorAll("button[data-i]")).forEach(btn=>btn.onclick=()=>{const x=issues[+btn.dataset.i];hov.remove();if(x)openForm(x.q);});}
  function showReports(){
    const list=(DB.reports||[]).slice().reverse();
    const rov=document.createElement("div");rov.className="overlay";
    rov.innerHTML='<div class="overlay-box" style="max-width:600px"><div class="overlay-head"><h3>纠错反馈（'+list.length+'）</h3><button class="ibtn" id="rpClose">×</button></div>'+
      (list.length?'<div style="max-height:55vh;overflow:auto">'+list.map(r=>'<div class="wb-row"><div class="wb-txt"><span class="stag">'+escapeHtml(r.bankTitle||r.bankId||"")+'</span><span class="stag">'+escapeHtml(TYPE_NAME[r.type]||"")+'</span>'+
        escapeHtml((r.stem||"").slice(0,50))+'<div class="muted-line">'+escapeHtml(r.note||"未填说明")+' · '+new Date(r.at||Date.now()).toLocaleString("zh-CN")+'</div></div>'+
        '<button class="btn ghost sm" data-locate="'+escapeHtml(r.id)+'">定位</button><button class="btn ghost sm" data-del="'+escapeHtml(r.id)+'">删除</button></div>').join("")+'</div>'
        :'<p class="muted-line">还没有纠错反馈。用户在题目详情里点「报错/纠错」后会出现在这里。</p>')+'</div>';
    document.body.appendChild(rov);rov.querySelector("#rpClose").onclick=()=>rov.remove();
    Array.from(rov.querySelectorAll("button[data-del]")).forEach(btn=>btn.onclick=()=>{DB.reports=(DB.reports||[]).filter(x=>x.id!==btn.dataset.del);saveDB();rov.remove();updateDelBar();showReports();});
    Array.from(rov.querySelectorAll("button[data-locate]")).forEach(btn=>btn.onclick=async()=>{const r=(DB.reports||[]).find(x=>x.id===btn.dataset.locate);if(!r)return;
      rov.remove();if(metas.some(m=>m.id===r.bankId)){curId=r.bankId;bankSel.value=curId;const nb=await getBankForEdit(curId);if(nb){EB=nb;updateDelBar();renderList();const q=EB.questions.find(x=>x.id===r.qid);if(q)openForm(q);}}else toast("找不到对应题库");});
  }
  function updateDelBar(){
    const del=deletedIds(curId);
    delBar.innerHTML=(del.length?('<span>已删除 '+del.length+' 题</span> <button class="btn ghost sm" id="edRestoreDel">恢复已删除</button> '):'')+
      '<button class="btn ghost sm" id="edHealth">题库检查</button> <button class="btn ghost sm" id="edReports">纠错反馈('+((DB.reports||[]).length)+')</button>'+(del.length?'':'<div>需要删除题目？点开题目后选「删除题目」</div>');
    const btn=delBar.querySelector("#edRestoreDel");
    if(btn)btn.onclick=()=>confirmBox("恢复已删除题目","会把本题库已删除的 "+del.length+" 题恢复到题库里。","恢复",async()=>{
      delete DB.deletions[curId];delete DB.edits&&DB.edits[curId];invalidateAllBanks();saveDB();
      const fresh=await getBankForEdit(curId,true);
      if(fresh){EB=fresh;if(B&&B.bankId===curId){B=EB;if(window.CURRENT_SCREEN==="screenHome")renderHome();}}
      updateDelBar();renderList();formEl.classList.add("hidden");toast("已恢复删除的题目");});
    const hb=delBar.querySelector("#edHealth");if(hb)hb.onclick=showHealth;
    const rb=delBar.querySelector("#edReports");if(rb)rb.onclick=showReports;
  }
  function renderList(){
    const kw=(searchEl.value||"").trim().toLowerCase();
    const hits=[];
    EB.questions.forEach((q,i)=>{if(hits.length>=60)return;
      const hay=((q.stem||"")+" "+(q.options||[]).join(" ")+" "+(q.analysis||"")).toLowerCase();
      if(!kw||hay.indexOf(kw)>=0)hits.push({q,i});});
    if(!hits.length){listEl.innerHTML='<p class="muted-line">没有找到相关题目</p>';return;}
    listEl.innerHTML=hits.map(o=>'<div class="ed-item" data-i="'+o.i+'"><span class="qtag">'+escapeHtml(TYPE_NAME[o.q.type]||"")+'</span>'+escapeHtml((o.q.stem||"").slice(0,46))+'</div>').join("");
    Array.from(listEl.querySelectorAll(".ed-item")).forEach(el=>el.onclick=()=>openForm(EB.questions[+el.dataset.i]));
  }
  function openForm(q){
    const bid=EB.bankId;
    const isSubj=q.type==="fill"||q.type==="short",isJudge=q.type==="judge",isChoice=q.type==="single"||q.type==="multiple";
    const edited=DB.edits&&DB.edits[bid]&&DB.edits[bid][q.id];
    let html='<div class="ed-meta">'+escapeHtml(EB.title)+" · "+escapeHtml(TYPE_NAME[q.type]||q.type)+(q.source?" · "+escapeHtml(q.source):"")+(edited?' <span class="ed-dot">已修改</span>':"")+'</div>'+
      '<label class="ed-field"><span>题干</span><textarea id="edStem">'+escapeHtml(q.stem||"")+'</textarea></label>';
    if(isChoice){
      html+='<div class="ed-opts">'+[0,1,2,3].map(i=>'<label class="ed-field ed-opt"><span>'+String.fromCharCode(65+i)+'</span><input id="edOpt'+i+'" value="'+escapeHtml((q.options||[])[i]||"")+'"></label>').join("")+'</div>'+
        '<label class="ed-field"><span>答案（字母，多选连写如 ABC）</span><input id="edAns" value="'+escapeHtml(answerText(q))+'"></label>';
    }else if(isJudge){
      html+='<label class="ed-field"><span>答案</span><select id="edAns"><option value="0"'+((q.answer||[])[0]===0?" selected":"")+'>正确</option><option value="1"'+((q.answer||[])[0]===1?" selected":"")+'>错误</option></select></label>';
    }else{
      html+='<label class="ed-field"><span>参考答案</span><textarea id="edAns" class="ed-ans-text">'+escapeHtml(typeof q.answer==="string"?q.answer:(Array.isArray(q.answer)?q.answer.join("、"):(q.answer||"")))+'</textarea></label>';
    }
    html+='<label class="ed-field"><span>解析</span><textarea id="edAna">'+escapeHtml(q.analysis||"")+'</textarea></label>'+
      '<div class="ed-actions"><button class="btn ghost sm" id="edReset">还原</button><button class="btn ghost sm" id="edDelete" style="color:#d9534f">删除题目</button><button class="btn main sm" id="edSave">保存</button></div>';
    formEl.classList.remove("hidden");formEl.innerHTML=html;
    formEl.querySelector("#edSave").onclick=()=>{
      const e={stem:formEl.querySelector("#edStem").value.trim()};
      if(!e.stem){toast("题干不能为空");return;}
      if(isChoice){
        e.options=[0,1,2,3].map(i=>formEl.querySelector("#edOpt"+i).value.trim());
        const raw=(formEl.querySelector("#edAns").value||"").toUpperCase();
        const idx=[];raw.replace(/[^A-D]/g,"").split("").forEach(ch=>{const n="ABCD".indexOf(ch);if(n>=0&&idx.indexOf(n)<0)idx.push(n);});
        idx.sort((a,b)=>a-b);
        if(!idx.length){toast("请填写答案字母（A/B/C/D）");return;}
        if(q.type==="single"&&idx.length>1){toast("单选题只能有一个答案");return;}
        e.answer=idx;
      }else if(isJudge){const v=+formEl.querySelector("#edAns").value;e.answer=[v===0?0:1];}
      else{e.answer=formEl.querySelector("#edAns").value.trim();if(!e.answer){toast("参考答案不能为空");return;}}
      e.analysis=formEl.querySelector("#edAna").value.trim();
      DB.edits[bid]=DB.edits[bid]||{};DB.edits[bid][q.id]=e;invalidateAllBanks();touchHayText();saveDB();
      Object.keys(e).forEach(k=>{q[k]=Array.isArray(e[k])?e[k].slice():e[k];});
      toast("已保存修改");renderList();openForm(q);
    };
    formEl.querySelector("#edReset").onclick=async()=>{
      const map=DB.edits&&DB.edits[bid];
      if(!map||!map[q.id]){toast("这题还没有修改过");return;}
      delete map[q.id];if(!Object.keys(map).length)delete DB.edits[bid];
      invalidateAllBanks();touchHayText();saveDB();
      const fresh=await getBankForEdit(bid,true);
      if(fresh){EB=fresh;if(B&&B.bankId===bid)B=EB;}
      updateDelBar();renderList();formEl.classList.add("hidden");toast("已还原为原题");
    };
    formEl.querySelector("#edDelete").onclick=()=>confirmBox("删除题目","会从题库里移除这道题（本地删除，可在编辑器顶部恢复）。确定删除吗？","删除",()=>{
      const list=DB.deletions[bid]=Array.isArray(DB.deletions[bid])?DB.deletions[bid]:[];
      if(list.indexOf(q.id)<0)list.push(q.id);
      if(DB.edits[bid]){delete DB.edits[bid][q.id];if(!Object.keys(DB.edits[bid]).length)delete DB.edits[bid];}
      invalidateAllBanks();saveDB();
      const i=EB.questions.indexOf(q);if(i>=0)EB.questions.splice(i,1);
      if(B&&B.bankId===bid)B=EB;
      formEl.classList.add("hidden");updateDelBar();renderList();toast("已删除这道题");});
  }
  bankSel.onchange=async()=>{
    curId=bankSel.value;const nb=await getBankForEdit(curId);
    if(!nb){toast("题库加载失败，请检查网络");return;}
    EB=nb;searchEl.value="";formEl.classList.add("hidden");updateDelBar();renderList();
  };
  ov.querySelector("#edSearchBtn").onclick=renderList;
  searchEl.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();renderList();}});
  updateDelBar();renderList();
  if(focusId){const q=EB.questions.find(x=>x.id===focusId);if(q)openForm(q);}
}

// ---------- 单题详情 ----------
function openDetail(q){
  if(!q||!B)return;
  const st=bs(B.bankId),qid=q.id,isSubj=q.type==="fill"||q.type==="short";
  const opts=(q.options||[]).map((o,i)=>{const right=(q.answer||[]).includes(i);
    return '<div class="dt-opt'+(right?' right':'')+'"><b>'+String.fromCharCode(65+i)+'.</b> '+escapeHtml(o)+(right?' <span class="dt-mark">✓</span>':'')+'</div>';}).join("");
  const r=st.results[qid];
  const rows=[];
  rows.push(["题型",TYPE_NAME[q.type]||q.type]);
  if(q.source)rows.push(["来源",q.source]);
  rows.push(["我的记录",(r?(r==="right"?"上次答对":"上次答错"):"未作答")+(st.wrong.includes(qid)?" · 错题本中（累计错 "+(st.wrongCnt[qid]||1)+" 次）":"")+(st.fav.includes(qid)?" · 已收藏":"")]);
  if(isSubj&&st.myAns[qid])rows.push(["我的作答",st.myAns[qid]]);
  else if(!isSubj&&Array.isArray(st.picks[qid])&&st.picks[qid].length)rows.push(["我的作答",st.picks[qid].slice().sort((a,b)=>a-b).map(i=>String.fromCharCode(65+i)).join("")]);
  if(st.notes[qid])rows.push(["我的笔记",st.notes[qid]]);
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box detail-box"><div class="overlay-head"><h3>题目详情</h3><button class="ibtn" id="dtClose">×</button></div>'+
    '<div class="dt-stem">'+escapeHtml(q.stem||"")+'</div>'+(opts?'<div class="dt-opts">'+opts+'</div>':'')+
    '<div class="dt-ans">正确答案：'+escapeHtml(answerText(q))+'</div>'+
    (q.analysis?'<div class="dt-ana">'+escapeHtml(q.analysis)+'</div>':'')+
    '<div class="dt-rows">'+rows.map(x=>'<div class="dt-row"><span>'+escapeHtml(x[0])+'</span><div>'+escapeHtml(x[1])+'</div></div>').join("")+'</div>'+
    '<div class="ed-actions" style="flex-wrap:wrap"><button class="btn ghost sm" id="dtReset">重置本题</button><button class="btn ghost sm" id="dtReport">报错/纠错</button><button class="btn ghost sm" id="dtEdit">编辑本题</button><button class="btn main sm" id="dtOk">知道了</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();ov.querySelector("#dtClose").onclick=close;ov.querySelector("#dtOk").onclick=close;
  ov.querySelector("#dtEdit").onclick=()=>{close();requireAdmin(()=>openEditor(q.id));};
  ov.querySelector("#dtReset").onclick=()=>confirmBox("重置本题","会清除这道题的上次作答、判分和错题记录（笔记和收藏保留）。","重置",()=>{resetSingleQuestion(B.bankId,qid);close();toast("已重置本题");});
  ov.querySelector("#dtReport").onclick=()=>{close();openReportBox(q);};
}
function resetSingleQuestion(bankId,qid){
  const st=bs(bankId);delete st.results[qid];delete st.picks[qid];delete st.myAns[qid];delete st.doneAt[qid];delete st.wrongCnt[qid];delete st.srs[qid];
  const wi=st.wrong.indexOf(qid);if(wi>=0)st.wrong.splice(wi,1);
  Object.keys(st.lastPos||{}).forEach(k=>{if(st.lastPos[k]===qid)delete st.lastPos[k];});
  touchHayText();saveDB();
  if(S&&S.bankId===bankId&&S.list){S.list.forEach((q,i)=>{if(q.id===qid){S.status[i]=null;S.picked[i]=null;S.showAnswer=false;}});
    if(window.CURRENT_SCREEN==="screenQuiz")renderQ();}
  else if(B&&B.bankId===bankId&&window.CURRENT_SCREEN==="screenHome")renderHome();
}
function openReportBox(q){
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>报错 / 纠错</h3><button class="ibtn" id="rpClose">×</button></div>'+
    '<p class="muted-line">例如：答案有误、解析缺失、重复题、选项显示异常等。反馈会保存在本机，管理员可在「编辑题目 → 纠错反馈」查看处理。</p>'+
    '<textarea id="rpNote" class="ed-field" style="min-height:90px" placeholder="请描述这题的问题…"></textarea>'+
    '<div class="ed-actions"><button class="btn ghost sm" id="rpCancel">取消</button><button class="btn main sm" id="rpSave">提交反馈</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();ov.querySelector("#rpClose").onclick=close;ov.querySelector("#rpCancel").onclick=close;
  ov.querySelector("#rpSave").onclick=()=>{const note=ov.querySelector("#rpNote").value.trim();if(!note){toast("请填写问题描述");return;}
    DB.reports=DB.reports||[];DB.reports.push({id:"rp"+Date.now()+"_"+Math.floor(Math.random()*1000),bankId:B?B.bankId:"",bankTitle:B?B.title:"",qid:q.id,type:q.type,stem:(q.stem||"").slice(0,120),note,at:Date.now()});
    saveDB();close();toast("反馈已提交，管理员可在编辑题目里查看");};
}

// 键盘快捷键（电脑上刷题）：←/→ 翻页，Enter 确认或下一题，V 显示答案，1-8 选选项。
// 手机上没键盘，这段完全不影响触屏操作。
function bindKeys(){
  document.addEventListener("keydown",e=>{
    if(!S||window.CURRENT_SCREEN!=="screenQuiz")return;
    if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
    const t=e.target;if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable))return;
    if(document.querySelector(".overlay:not(.hidden)"))return;
    const q=S.list[S.idx];if(!q)return;
    if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
      const d=e.key==="ArrowRight"?1:-1;if(S.idx+d>=0&&S.idx+d<S.list.length){S.idx+=d;S.showAnswer=false;renderQ();e.preventDefault();}return;}
    if(e.key==="Enter"){
      if(S.mode==="exam")return;
      if(!S.status[S.idx]){
        if(q.type==="multiple")gradeCurrent();
        // 单选/判断点选项即判分；主观题必须手动点「答对了/答错了」，Enter 不判分
        return;}
      if(S.idx<S.list.length-1){S.idx++;S.showAnswer=false;renderQ();}e.preventDefault();return;}
    if(e.key==="v"||e.key==="V"){
      if((q.type==="fill"||q.type==="short")&&!S.showAnswer&&!S.status[S.idx])showFillAnswer();return;}
    if(/^[1-8]$/.test(e.key)){
      const ord=displayOrder(q);const i=+e.key-1;if(!q.options||i>=ord.length||S.mode==="recite")return;
      onPick(ord[i]);e.preventDefault();}
  });
}

document.addEventListener("DOMContentLoaded",init);
