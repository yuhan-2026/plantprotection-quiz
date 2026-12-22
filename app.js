"use strict";
const $=s=>document.querySelector(s);
const LS_DATA="quizstore_data_v2";
const TYPE_NAME={single:"单选",multiple:"多选",judge:"判断",fill:"填空/简答",short:"名词解释"};
const TYPE_TAG={single:"单",multiple:"多",judge:"判",fill:"填",short:"释"};

function defaultSettings(){return {dark:false,font:1.0,autoNext:true,examCount:50,examSec:60};}
function defaultDB(){return {settings:defaultSettings(),banks:{},custom:[],edits:{},deletions:{},runs:[]};}
let DB=defaultDB();
function loadDB(){try{const d=JSON.parse(localStorage.getItem(LS_DATA)||"null");if(d)DB=Object.assign(defaultDB(),d);}catch(e){}
  if(!DB.banks)DB.banks={};if(!DB.custom)DB.custom=[];if(!DB.edits)DB.edits={};if(!DB.deletions)DB.deletions={};if(!DB.runs)DB.runs=[];
  DB.settings=Object.assign(defaultSettings(),DB.settings||{});}
function saveDB(){const json=JSON.stringify(DB);try{localStorage.setItem(LS_DATA,json);}catch(e){
  // 存满了（QuotaExceededError）就让用户先把数据导出，别静默丢掉进度
  const quota=e&&(e.name==="QuotaExceededError"||e.code===22||e.code===1014);
  toast(quota?"存储空间已满，进度没存上！请到设置导出错题后清理":"保存失败："+(e&&e.name||"未知"));
  console.error("saveDB failed",e);}}
function bs(id){if(!DB.banks[id])DB.banks[id]={results:{},wrong:[],fav:[],notes:{},lastPos:{},doneAt:{},wrongCnt:{},srs:{},myAns:{},picks:{}};const b=DB.banks[id];
  b.results=b.results||{};b.wrong=b.wrong||[];b.fav=b.fav||[];b.notes=b.notes||{};b.lastPos=b.lastPos||{};b.doneAt=b.doneAt||{};b.wrongCnt=b.wrongCnt||{};b.srs=b.srs||{};b.myAns=b.myAns||{};b.picks=b.picks||{};return b;}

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
  bar.style.cssText="position:fixed;left:12px;right:12px;bottom:16px;z-index:98;background:"+(dark?"#1e2528":"#fff")+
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
function bankCacheGet(bankId){try{const o=JSON.parse(localStorage.getItem(LS_BANK_PREFIX+bankId)||"null");return o&&o.data?o:null;}catch(e){return null;}}
function bankCachePut(bankId,data){try{localStorage.setItem(LS_BANK_PREFIX+bankId,JSON.stringify({data,at:Date.now()}));
  const ids=bankCacheIds();if(ids.indexOf(bankId)<0){ids.push(bankId);localStorage.setItem(LS_BANK_IDS,JSON.stringify(ids));}}catch(e){toast("题库缓存写入失败，存储可能已满");}}
function clearBankCaches(){bankCacheIds().forEach(id=>localStorage.removeItem(LS_BANK_PREFIX+id));localStorage.removeItem(LS_BANK_IDS);localStorage.removeItem(LS_BANK_OLD);}
async function fetchFresh(bankId,file,title,silent){try{const r=await fetch("data/banks/"+file+"?t="+Date.now());
  if(!r.ok)return null;const data=await r.json();data.title=data.title||title;bankCachePut(bankId,data);
  if(B&&B.bankId===bankId){B=makeBank(bankId,data.title,data.questions||[]);if(!silent&&window.CURRENT_SCREEN==="screenHome")renderHome();}
  return data;}catch(e){return null;}}

function escapeHtml(s){return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function fallbackCopy(text){try{const ta=document.createElement("textarea");ta.value=text;ta.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(ta);ta.focus();ta.select();const ok=document.execCommand("copy");ta.remove();return ok;}catch(e){return false;}}
function copyText(text){if(navigator.clipboard&&navigator.clipboard.writeText){return navigator.clipboard.writeText(text).then(()=>true).catch(()=>fallbackCopy(text));}return Promise.resolve(fallbackCopy(text));}
function toast(msg){let t=document.getElementById("toast");if(!t){t=document.createElement("div");t.id="toast";document.body.appendChild(t);}
  t.textContent=msg;t.style.cssText="position:fixed;left:50%;bottom:60px;transform:translateX(-50%);background:rgba(30,40,35,.92);color:#fff;padding:10px 18px;border-radius:22px;font-size:14px;z-index:99;max-width:80%;text-align:center";
  t.style.opacity="1";clearTimeout(t._t);t._t=setTimeout(()=>{t.style.opacity="0";},1600);}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}

function showOnly(id){["screenCatalog","screenHome","screenQuiz","screenResult","screenDocs","screenRedeem","screenSettings"].forEach(x=>{const el=$("#"+x);if(el)el.classList.toggle("hidden",x!==id);});
  window.CURRENT_SCREEN=id;
  const tb=$("#tabbar");if(tb)tb.classList.toggle("hidden",id==="screenQuiz"||id==="screenResult");
  const tabMap={screenCatalog:"bank",screenHome:"bank",screenDocs:"docs",screenRedeem:"redeem",screenSettings:"settings"};
  const active=tabMap[id]||"";
  if(document.querySelectorAll)document.querySelectorAll(".tab-btn").forEach(btn=>btn.classList.toggle("on",btn.dataset.tab===active));}
// App 壳的返回键调用：能退一屏就退并返回 true，退不了了返回 false 让安卓自己关 App
window.appBack=function(){
  // 弹层优先：任何弹层打开时，返回键先关弹层，不退出当前板块/题目
  const open=Array.from(document.querySelectorAll(".overlay")).filter(o=>!o.classList.contains("hidden"));
  if(open.length){open.forEach(o=>{if(o.id==="cardOverlay")o.classList.add("hidden");else o.remove();});return true;}
  const cur=window.CURRENT_SCREEN;
  if(cur==="screenQuiz"){goHome();return true;}
  if(cur==="screenHome"){showCatalog();return true;}
  if(cur==="screenDocs"||cur==="screenRedeem"||cur==="screenSettings"){showCatalog();return true;}
  if(cur==="screenResult"){goHome();return true;}
  return false;};
function isCustomBank(id){return CATALOG.some(b=>b.id===id&&b.custom&&!b.docs);}

async function loadCatalog(background){CATALOG=[];DOCS=[];
  try{const idx=await (await fetch("data/banks/index.json?t="+Date.now())).json();
    (idx.banks||[]).forEach(b=>{
      if(b.docs&&b.docs.length)DOCS.push({title:b.title||"知识点资料",desc:b.desc||"",docs:b.docs});
      else CATALOG.push({id:b.id,title:b.title,desc:b.desc,price:b.price,file:b.file});});
    checkBanksUpdate(idx.banksVersion);
    if(background&&window.CURRENT_SCREEN==="screenCatalog")renderCatalog();
    if(background&&window.CURRENT_SCREEN==="screenDocs")renderDocs();
  }catch(e){if(!background)toast("网络未就绪，稍后自动重试");setTimeout(()=>loadCatalog(true),1500);}   // 冷启动常撞上网络没起来，重试一次
  DB.custom.forEach(cb=>CATALOG.push({id:cb.id,title:cb.title,questions:cb.questions,custom:true,desc:"自定义导入"}));}

// 把本地对题目的修改套回题库（按 bankId -> 题 id）
function applyEdits(bankId,questions){const map=DB.edits&&DB.edits[bankId];if(!map)return questions;
  questions.forEach(q=>{const e=map[q.id];if(!e)return;Object.keys(e).forEach(k=>{if(e[k]!==undefined)q[k]=Array.isArray(e[k])?e[k].slice():e[k];});});return questions;}
function deletedIds(bankId){const d=DB.deletions&&DB.deletions[bankId];return Array.isArray(d)?d:[];}
function makeBank(bankId,title,questions){const del=deletedIds(bankId);
  const qs=applyEdits(bankId,normalizeBank(questions||[])).filter(q=>del.indexOf(q.id)<0);
  normalizeBank(qs);   // 编辑/备份恢复后答案可能不是数组，再规范一次，避免判分时报错无反应
  return {bankId,title,questions:qs};}
async function enterBank(id){const meta=CATALOG.find(b=>b.id===id);if(!meta){toast("题库不存在");return;}
  let data;
  if(meta.custom){data={title:meta.title,questions:JSON.parse(JSON.stringify(meta.questions||[]))};}
  else{const c=bankCacheGet(id);
    if(c&&c.data){data=c.data;fetchFresh(id,meta.file,meta.title,true);}  // 先用缓存秒开，后台静默更新
    else{data=await fetchFresh(id,meta.file,meta.title);if(!data){toast("题库加载失败，请检查网络后重试");return;}}}
  B=makeBank(id,data.title||meta.title,data.questions||[]);
  renderHome();}

function renderBankSelect(){const sel=$("#bankSelect");if(CATALOG.length<=1){sel.classList.add("hidden");return;}
  sel.classList.remove("hidden");sel.innerHTML=CATALOG.map(b=>'<option value="'+b.id+'"'+(B&&b.id===B.bankId?" selected":"")+'>'+escapeHtml(b.title)+'</option>').join("");}

function showCatalog(){showOnly("screenCatalog");renderCatalog();}
function renderCatalog(){const wrap=$("#catalogList");if(!wrap)return;wrap.innerHTML="";if(!CATALOG.length){wrap.innerHTML='<p style="color:#889">暂无题库</p>';}
  CATALOG.forEach(function(b){const card=document.createElement("div");card.className="bank-card";
    card.innerHTML='<div class="bc-head"><h3>'+escapeHtml(b.title)+'</h3><span style="font-size:12px;color:#889">题库</span></div>'+
      '<p class="bc-desc">'+escapeHtml(b.desc||"")+'</p><button class="btn main bc-btn">开始刷题</button>';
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
function renderHome(){if(!B){showCatalog();return;}showOnly("screenHome");
  $("#homeTitle").textContent=B.title;renderBankSelect();populateSourceFilter();renderChapterBox();renderResume();renderStats();}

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

function startMode(mode){const id=B.bankId,st=bs(id);
  let base=B.questions.filter(matchChapter);
  if(mode==="wrong"){base=base.filter(q=>st.wrong.includes(q.id));if(!base.length){toast("错题本是空的，先去刷题吧~");return;}}
  if(mode==="due"){const now=Date.now();
    base=base.filter(q=>st.wrong.includes(q.id)&&((st.srs&&st.srs[q.id]&&st.srs[q.id].next)||0)<=now);
    if(!base.length){toast(st.wrong.length?"今天的复习都做完了，明天再来~":"错题本是空的，先去刷题吧~");return;}}
  if(mode==="fav"){base=base.filter(q=>st.fav.includes(q.id));if(!base.length){toast("还没有收藏题目，刷题时点右上角★收藏");return;}}
  if(mode==="random"){base=shuffle(base.slice());}
  if(mode==="exam"){base=base.filter(q=>q.type!=="fill"&&q.type!=="short");if(base.length<5){toast("可考题目太少");return;}openExamConfig(base);return;}
  if(!base.length){toast("当前筛选下没有题目");return;}
  const rs=sessionState(base,st,mode!=="recite");
  S={bankId:id,list:base,idx:0,mode,picked:rs.picked,status:rs.status,showAnswer:false,exam:null};
  if(mode==="sequence"||mode==="random"){const at=resumeIndex(base,st,mode);if(at>0){S.idx=at;toast("已续做上次第"+(at+1)+"题");}}
  showOnly("screenQuiz");renderQ();}

// 做题状态恢复：把暂停/退出前选过的选项和判分结果按题目 id 还原到当前练习列表
function sessionState(list,st,restore){
  const picked=list.map(()=>null),status=list.map(()=>null);
  if(restore)list.forEach((q,i)=>{
    const r=st.results[q.id];if(r==="right"||r==="wrong")status[i]=r;
    const p=st.picks&&st.picks[q.id];
    if(Array.isArray(p)&&p.length)picked[i]=p.slice();
  });
  return {picked,status};}
// 重新练习：清空本题库所有题的作答记录（笔记、收藏保留），当前停在哪个界面就留在哪个界面
function resetBankPractice(bid){
  bid=bid||(S&&S.bankId)||(B&&B.bankId);if(!bid){toast("先进入一个题库");return;}
  const st=bs(bid);
  st.results={};st.wrong=[];st.lastPos={};st.doneAt={};st.wrongCnt={};st.srs={};st.myAns={};st.picks={};
  saveDB();
  if(S&&S.bankId===bid){S.picked=new Array(S.list.length).fill(null);S.status=new Array(S.list.length).fill(null);S.showAnswer=false;renderQ();}
  else if(B&&B.bankId===bid)renderHome();
  toast("已清空本题库作答记录，可以重新开始练习");}
function confirmResetPractice(){
  const bid=(S&&S.bankId)||(B&&B.bankId);if(!bid){toast("先进入一个题库");return;}
  confirmBox("重新练习","会清空这个题库全部题目的作答记录、错题本和统计（笔记和收藏保留），确定吗？","重新练习",()=>resetBankPractice(bid));}

function startExam(base,sec){sec=sec||DB.settings.examSec||60;
  S={bankId:B.bankId,list:base,idx:0,mode:"exam",picked:new Array(base.length).fill(null),status:new Array(base.length).fill(null),showAnswer:false,exam:{remaining:base.length*sec,sec:sec}};
  showOnly("screenQuiz");renderQ();startTimer();}
// 练习记录：完成一轮/交卷时写入 DB.runs
function finishAndHome(){if(S&&!S.recorded){S.recorded=true;recordRun();}goHome();}
function recordRun(){if(!S)return;
  const done=S.mode==="exam"?S.list.filter((q,i)=>S.picked[i]&&S.picked[i].length).length:S.status.filter(x=>x).length;
  const right=S.status.filter(x=>x==="right").length;
  const names={sequence:"顺序",random:"随机",recite:"背题",exam:"考试",wrong:"错题重刷",due:"今日复习",fav:"收藏"};
  DB.runs.unshift({id:"r"+Date.now()+"_"+Math.floor(Math.random()*1000),bankId:S.bankId,title:B?B.title:"",mode:S.mode,modeName:names[S.mode]||S.mode,at:Date.now(),total:S.list.length,done,right});
  if(DB.runs.length>60)DB.runs.length=60;saveDB();}
function openExamConfig(base){
  const ov=document.createElement("div");ov.className="overlay";ov.id="examCfg";
  const cntOpts=[10,20,30,50,100,0].map(n=>'<option value="'+n+'"'+(n===(+DB.settings.examCount||0)?" selected":"")+'>'+(n?n+" 题":"全部 "+base.length+" 题")+'</option>').join("");
  const secOpts=[30,45,60,90,120].map(n=>'<option value="'+n+'"'+(n===(+DB.settings.examSec||60)?" selected":"")+'>'+n+' 秒/题</option>').join("");
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>模拟考试设置</h3><button class="ibtn" id="ecClose">×</button></div>'+
    '<div class="setting-row"><span>题数（可选 '+base.length+' 题）</span><select id="ecCount" class="mini-select">'+cntOpts+'</select></div>'+
    '<div class="setting-row"><span>时间</span><select id="ecSec" class="mini-select">'+secOpts+'</select></div>'+
    '<button class="btn main" id="ecStart" style="width:100%;margin-top:14px">开始考试</button></div>';
  document.body.appendChild(ov);
  ov.querySelector("#ecClose").onclick=()=>ov.remove();
  ov.querySelector("#ecStart").onclick=()=>{const n=+ov.querySelector("#ecCount").value,sec=+ov.querySelector("#ecSec").value;
    DB.settings.examCount=n;DB.settings.examSec=sec;saveDB();ov.remove();
    startExam(shuffle(base.slice()).slice(0,n>0?Math.min(n,base.length):base.length),sec);};
}
function startTimer(){clearInterval(timerId);timerId=setInterval(()=>{if(!S||!S.exam){clearInterval(timerId);return;}S.exam.remaining--;updateTimer();if(S.exam.remaining<=0){clearInterval(timerId);submitExam(true);}},1000);updateTimer();}
function fmt(t){t=Math.max(0,t);const m=Math.floor(t/60),s=t%60;return String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");}
function updateTimer(){if(S&&S.exam)$("#examTimer").textContent=fmt(S.exam.remaining);}

function answerText(q){if(q.type==="fill"||q.type==="short")return typeof q.answer==="string"?q.answer:(Array.isArray(q.answer)?q.answer.join("、"):String(q.answer==null?"":q.answer));
  if(typeof q.answer==="string")return q.answer;
  if(q.type==="judge")return (q.answer||[]).map(function(i){return (q.options&&q.options[i])||"";}).join("、");
  return (q.answer||[]).map(i=>String.fromCharCode(65+i)).join("");}

function renderQ(){const q=S.list[S.idx],st=bs(S.bankId);$("#noteBox").value=st.notes[q.id]||"";
  const ma=$("#myAnsBox");
  if(ma){const subj=(q.type==="fill"||q.type==="short")&&S.mode!=="recite";ma.classList.toggle("hidden",!subj);if(subj)ma.value=st.myAns[q.id]||"";}
  $("#qProgress").textContent=(S.idx+1)+"/"+S.list.length;
  $("#qScore").textContent="对 "+S.status.filter(x=>x==="right").length;
  $("#btnFav").textContent=st.fav.includes(q.id)?"★":"☆";
  if(S.exam){$("#examTimer").classList.remove("hidden");updateTimer();}else{$("#examTimer").classList.add("hidden");}
  $("#stem").innerHTML='<span class="qtag">'+(TYPE_NAME[q.type]||"")+'</span>'+(q.source?'<span class="stag">'+escapeHtml(q.source)+'</span>':'')+'<div style="margin-top:10px">'+escapeHtml(q.stem)+'</div>';
  renderOptions(q);
  const an=$("#analysis"),graded=S.status[S.idx];
  an.classList.add("hidden");an.innerHTML="";
  if(q.type==="fill"||q.type==="short"){
    if(S.showAnswer||graded){an.classList.remove("hidden");an.innerHTML='<div class="res">参考答案：</div>'+escapeHtml(answerText(q))+(q.analysis?"\n辨析："+escapeHtml(q.analysis):"");}
  }else if(graded){const ok=graded==="right";an.classList.remove("hidden");
    an.innerHTML='<div class="res '+(ok?"good":"bad")+'">'+(ok?"✓ 回答正确":"✗ 回答错误")+"　正确答案："+answerText(q)+"</div>"+(q.analysis?escapeHtml(q.analysis):"");
  }else if(S.mode==="recite"){an.classList.remove("hidden");an.innerHTML='<div class="res">正确答案：'+answerText(q)+"</div>"+(q.analysis?escapeHtml(q.analysis):"");}
  $("#qBody").style.animation="none";$("#qBody").offsetHeight;$("#qBody").style.animation="qIn .12s ease-out";
  renderActions();}

function renderOptions(q){const wrap=$("#options");wrap.innerHTML="";const graded=S.status[S.idx];
  if(q.type==="fill"||q.type==="short"){wrap.innerHTML='<div style="color:#889;font-size:14px;padding:8px 0">这是一道填空/简答题，想好后点“显示答案”对照自评。</div>';return;}
  (q.options||[]).forEach((text,i)=>{const div=document.createElement("div");div.className="opt";
    const picked=(S.picked[S.idx]||[]).includes(i);if(picked)div.classList.add("picked");
    if(graded){if((q.answer||[]).includes(i))div.classList.add("right");else if(picked)div.classList.add("wrong");}
    if(S.mode==="recite"){if((q.answer||[]).includes(i))div.classList.add("right");}
    div.innerHTML='<div class="oi">'+String.fromCharCode(65+i)+'</div><div class="ot">'+escapeHtml(text)+"</div>";
    if(S.mode!=="recite")div.onclick=()=>onPick(i);
    wrap.appendChild(div);});}

function onPick(i){const q=S.list[S.idx];
  if(S.mode==="exam"){S.picked[S.idx]=S.picked[S.idx]||[];
    if(q.type==="multiple"){const arr=S.picked[S.idx],p=arr.indexOf(i);if(p>=0)arr.splice(p,1);else arr.push(i);}
    else S.picked[S.idx]=[i];
    renderQ();return;}
  if(S.status[S.idx])return;
  if(q.type==="multiple"){S.picked[S.idx]=S.picked[S.idx]||[];const arr=S.picked[S.idx],p=arr.indexOf(i);if(p>=0)arr.splice(p,1);else arr.push(i);
    bs(S.bankId).picks[q.id]=arr.slice();saveDB();renderQ();return;}
  S.picked[S.idx]=[i];bs(S.bankId).picks[q.id]=[i];gradeCurrent();}

function gradeCurrent(){const q=S.list[S.idx];const picked=S.picked[S.idx]||[];if(!picked.length){toast("先选选项再确认");return;}  // 空选确认会被判错，先拦住
  if(!Array.isArray(q.answer))normAnswer(q);   // 兼容旧备份/旧编辑里答案不是数组的情况
  const ansArr=Array.isArray(q.answer)?q.answer:[];
  const pick=picked.slice().sort((a,b)=>a-b).join(","),ans=ansArr.slice().sort((a,b)=>a-b).join(",");
  const ok=!!ans&&pick===ans;S.status[S.idx]=ok?"right":"wrong";
  bs(S.bankId).picks[q.id]=picked.slice();
  updateResult(q,ok);renderQ();autoNext(ok);}
function selfGrade(ok){const q=S.list[S.idx];S.status[S.idx]=ok?"right":"wrong";updateResult(q,ok);renderQ();autoNext(ok);}
// 答对自动下一题：设置里可关；用 idx 快照判重，避免延时期间用户已手动滑走被连跳两题
function autoNext(ok){if(!ok||!DB.settings.autoNext||S.exam)return;const at=S.idx;
  if(at>=S.list.length-1)return;
  setTimeout(()=>{if(S&&S.bankId&&window.CURRENT_SCREEN==="screenQuiz"&&S.idx===at&&S.status[at]==="right"){S.idx++;S.showAnswer=false;renderQ();}},600);}
function updateResult(q,ok){const st=bs(S.bankId);st.results[q.id]=ok?"right":"wrong";
  st.doneAt[q.id]=Date.now();                       // 报告要按天统计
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
  if(ok&&mastered){if(idx>=0)st.wrong.splice(idx,1);delete st.wrongCnt[q.id];delete st.srs[q.id];}
  else if(ok){if(idx>=0&&st.wrongCnt[q.id]!=null)st.wrongCnt[q.id]=Math.max(1,st.wrongCnt[q.id]);}
  else{if(idx<0)st.wrong.push(q.id);st.wrongCnt[q.id]=(st.wrongCnt[q.id]||0)+1;}
  st.lastPos[S.mode]=q.id;saveDB();}

function renderActions(){const q=S.list[S.idx],st=bs(S.bankId),graded=!!S.status[S.idx],act=$("#quizActions");act.innerHTML="";
  // 翻页统一走左右滑动，不再放上一题/下一题按钮
  const mk=(label,cls,fn)=>{const b=document.createElement("button");b.className="btn "+cls;b.textContent=label;b.onclick=fn;act.appendChild(b);};
  if(S.mode==="recite"){return;}
  if(S.mode==="exam"){mk("答题卡","ghost",openCard);mk("交卷","main",()=>submitExam(false));return;}
  if(q.type==="fill"||q.type==="short"){
    if(!graded){if(!S.showAnswer){mk("显示答案","main",()=>{S.showAnswer=true;renderQ();});}else{mk("答对了","ghost",()=>selfGrade(true));mk("答错了","ghost",()=>selfGrade(false));}}
    else{if(S.idx===S.list.length-1)mk("完成","main",finishAndHome);}
    return;}
  if(!graded){
    if(q.type==="multiple"){mk("确认作答","main",gradeCurrent);
      if(!(S.picked[S.idx]||[]).length)act.lastChild.classList.add("ghost");}  // 未选时按钮变灰，选了才亮绿
    else if(!act.children.length){const t=document.createElement("div");t.style.cssText="color:#889;font-size:13px";t.textContent="点选项作答，左右滑动切题";act.appendChild(t);}}
  else{const wc=st.wrongCnt&&st.wrongCnt[q.id]||1;
    const tip=document.createElement("div");tip.style.cssText="color:"+(graded==="wrong"?"#d9534f":"#889")+";font-size:13px;flex:1";
    tip.textContent=graded==="wrong"?(wc>1?"已错 "+wc+" 次":"错题已记录"):"";
    act.appendChild(tip);
    if(S.idx===S.list.length-1)mk("完成","main",finishAndHome);}}

function openCard(){renderCard();$("#cardOverlay").classList.remove("hidden");}
function closeCard(){$("#cardOverlay").classList.add("hidden");}
function renderCard(){const grid=$("#cardGrid");grid.innerHTML="";
  S.list.forEach((q,i)=>{const c=document.createElement("div");c.className="card-cell";
    if(S.mode==="exam"){const p=S.picked[i];if(p&&p.length)c.classList.add("done");}
    else{if(S.status[i]==="right")c.classList.add("right");else if(S.status[i]==="wrong")c.classList.add("wrong");else if(S.picked[i]&&S.picked[i].length)c.classList.add("done");}
    if(i===S.idx)c.classList.add("cur");
    c.textContent=(i+1);c.onclick=()=>{S.idx=i;closeCard();renderQ();};grid.appendChild(c);});
  $("#btnSubmitExam").classList.toggle("hidden",S.mode!=="exam");}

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
  if(total)recordRun();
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

function goHome(){clearInterval(timerId);if(S&&S.exam)S.exam=null;renderHome();}

function toggleFav(){const q=S.list[S.idx],st=bs(S.bankId);const i=st.fav.indexOf(q.id);
  if(i>=0)st.fav.splice(i,1);else st.fav.push(q.id);saveDB();$("#btnFav").textContent=st.fav.includes(q.id)?"★":"☆";}

function hl(text,kw){const esc=escapeHtml(text||"");if(!kw)return esc;
  const terms=kw.split(/\s+/).filter(Boolean).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  if(!terms.length)return esc;
  try{return esc.replace(new RegExp("("+terms.join("|")+")","gi"),"<mark>$1</mark>");}catch(e){return esc;}}
function searchHay(q,st){return [(q.stem||""),(q.options||[]).join(" "),(q.analysis||""),(q.source||""),(st.notes&&st.notes[q.id])||"",(st.myAns&&st.myAns[q.id])||""].join(" ").toLowerCase();}
function doSearch(){const box=$("#searchResults");const kwRaw=$("#searchInput").value.trim();const kw=kwRaw.toLowerCase();
  if(!kw){box.classList.add("hidden");return;}
  if(!B){box.classList.remove("hidden");box.innerHTML='<div class="sr-item">先进入一个题库再搜索</div>';return;}
  const st=bs(B.bankId);const terms=kw.split(/\s+/).filter(Boolean);
  const scope=B.questions.filter(matchChapter);
  const hits=scope.filter(q=>{const hay=searchHay(q,st);return terms.every(t=>hay.indexOf(t)>=0);});
  box.classList.remove("hidden");
  if(!hits.length){box.innerHTML='<div class="sr-item">没找到相关题目</div>';return;}
  const shown=hits.slice(0,50);
  box.innerHTML='<div class="sr-count">共找到 '+hits.length+' 题'+(hits.length>shown.length?'（显示前 '+shown.length+' 题）':'')+'</div>'+
    shown.map((q,i)=>{let snippet=(q.stem||"");
      if(!snippet.toLowerCase().includes(terms[0])&&q.analysis)snippet=q.analysis;
      return '<div class="sr-item" data-i="'+i+'"><span class="qtag">'+(TYPE_NAME[q.type]||"")+'</span>'+(q.source?'<span class="stag">'+escapeHtml(q.source)+'</span>':'')+hl(snippet.slice(0,70),kwRaw)+'…</div>';}).join("");
  Array.from(box.querySelectorAll(".sr-item")).forEach(el=>{el.onclick=()=>{if(el.dataset.i===undefined)return;const i=+el.dataset.i;
    const st=bs(B.bankId),rs=sessionState(shown,st,true);
    S={bankId:B.bankId,list:shown,idx:i,mode:"sequence",picked:rs.picked,status:rs.status,showAnswer:false,exam:null};
    box.classList.add("hidden");showOnly("screenQuiz");renderQ();};});}

function applySettings(){document.body.classList.toggle("dark",!!DB.settings.dark);
  document.documentElement.style.setProperty("--fs",DB.settings.font||1.0);
  $('#darkToggle').checked=!!DB.settings.dark;$('#fontRange').value=DB.settings.font||1.0;
  $('#autoNextToggle').checked=DB.settings.autoNext!==false;}

// 读全部题库（含管理员编辑/删除后的版本），设置里的统计、错题本、导出、编辑器都用它
async function loadAllBanks(){
  if(!CATALOG.length)await loadCatalog();
  const metas=CATALOG.filter(b=>!b.docs).slice();
  const list=await Promise.all(metas.map(async meta=>{
    if(meta.custom){const qs=JSON.parse(JSON.stringify(meta.questions||[]));
      return {id:meta.id,title:meta.title,questions:makeBank(meta.id,meta.title,qs).questions};}
    const c=bankCacheGet(meta.id);let data=c&&c.data;
    if(!data)data=await fetchFresh(meta.id,meta.file,meta.title,true);
    if(!data)return {id:meta.id,title:meta.title,questions:[],offline:true};
    const title=data.title||meta.title;
    return {id:meta.id,title,questions:makeBank(meta.id,title,data.questions||[]).questions};}));
  return list;}

function downloadText(name,text){const blob=new Blob([text],{type:"text/plain;charset=utf-8"});const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download=name;a.click();}

async function exportQuestions(onlyWrong){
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
    if(st.notes[q.id])txt+="   我的笔记："+st.notes[q.id]+"\n";txt+="\n";});
  downloadText(onlyWrong?"错题报告.txt":"题库导出.txt",txt);}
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
    if(!d.questions||!Array.isArray(d.questions))throw new Error("缺少 questions 数组");
    const bad=[];d.questions.forEach(q=>{if(q.type==="fill"||q.type==="short")return;const r=normAnswer(q);if(r.bad)bad.push(r.bad);});
    const id="custom_"+Date.now();const title=d.title||("导入题库"+DB.custom.length);
    DB.custom.push({id,title,questions:d.questions});saveDB();
    loadCatalog().then(()=>enterBank(id));
    toast("导入成功："+title+"（"+d.questions.length+"题）"+(bad.length?"，"+bad.length+" 题答案异常："+bad.slice(0,3).join("、"):""));}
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
  const _ft=$("#filterType"),_fs=$("#filterSource");
  if(_ft)_ft.addEventListener("change",()=>{if(B)renderResume();});
  if(_fs)_fs.addEventListener("change",()=>{if(B)renderResume();});
  $("#fontRange").oninput=e=>{DB.settings.font=+e.target.value;saveDB();applySettings();};
  $("#btnExportWrong").onclick=exportWrong;
  const _ea=$("#btnExportAll");if(_ea)_ea.onclick=()=>exportQuestions(false);
  const _bk=$("#btnBackup");if(_bk)_bk.onclick=exportBackup;
  const _rs=$("#btnRestore");if(_rs)_rs.onclick=()=>{const f=$("#restoreFile");if(f)f.click();};
  const _rf=$("#restoreFile");if(_rf)_rf.onchange=e=>{if(e.target.files&&e.target.files[0])chooseRestoreFile(e.target.files[0]);e.target.value="";};
  const _st=$("#btnStats");if(_st)_st.onclick=()=>openStats();
  const _rn=$("#btnRuns");if(_rn)_rn.onclick=openRuns;
  const _wb=$("#btnWrongBook");if(_wb)_wb.onclick=()=>openWrongBook();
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
  $("#noteBox").addEventListener("input",e=>{if(!S)return;const q=S.list[S.idx];bs(S.bankId).notes[q.id]=e.target.value;saveDB();});
  const _ma=$("#myAnsBox");
  if(_ma){_ma.addEventListener("input",e=>{if(!S)return;const q=S.list[S.idx];if(q.type!=="fill"&&q.type!=="short")return;bs(S.bankId).myAns[q.id]=e.target.value;saveDB();});}
  $("#noteBox").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing)e.preventDefault();});
  $("#bankSelect").onchange=e=>enterBank(e.target.value);
  $("#btnImport").onclick=()=>$("#importFile").click();
  $("#importFile").onchange=e=>{if(e.target.files[0])importBank(e.target.files[0]);e.target.value="";};
  $("#btnResultHome").onclick=goHome;
  $("#btnResultRetry").onclick=()=>{const base=B.questions.filter(matchFilter).filter(q=>q.type!=="fill"&&q.type!=="short");const n=+DB.settings.examCount||0;startExam(shuffle(base.slice()).slice(0,n>0?Math.min(n,base.length):base.length),DB.settings.examSec||60);};
}

async function init(){
  loadDB();applySettings();bind();bindKeys();updateAdminUI();
  if("serviceWorker" in navigator&&location.protocol==="https:"){navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).catch(()=>{});
    if(!window.__swReloaded)navigator.serviceWorker.addEventListener("controllerchange",()=>{if(window.__swReloaded)return;window.__swReloaded=true;location.reload();});}
  await loadCatalog();
  renderCatalog();showOnly("screenCatalog");
  checkApkUpdate();
}

// App 版本更新提示：壳把 versionName 注入成 window.AppShell.version()；纯浏览器打开时不弹
const LS_APKSEEN="quizstore_apkseen", LS_APKSNOOZE="quizstore_apksnooze";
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
function exportBackup(){
  const payload={app:"quizstore",version:1,exportedAt:new Date().toISOString(),
    settings:DB.settings,banks:DB.banks,custom:DB.custom,edits:DB.edits,deletions:DB.deletions,runs:DB.runs};
  const blob=new Blob([JSON.stringify(payload,null,1)],{type:"application/json"});
  const d=new Date(),stamp=d.getFullYear()+String(d.getMonth()+1).padStart(2,"0")+String(d.getDate()).padStart(2,"0");
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="刷题备份-"+stamp+".json";a.click();toast("备份已导出");
}
function emptyProgress(){return {results:{},wrong:[],fav:[],notes:{},lastPos:{},doneAt:{},wrongCnt:{},srs:{},myAns:{},picks:{}};}
function mergeBackup(cur,imp){
  const out=JSON.parse(JSON.stringify(cur));
  out.settings=Object.assign(defaultSettings(),imp.settings||{},cur.settings||{});
  out.banks=out.banks||{};out.edits=out.edits||{};out.deletions=out.deletions||{};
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
  const seen={};(out.runs||[]).forEach(r=>{if(r&&r.id)seen[r.id]=1;});
  (imp.runs||[]).forEach(r=>{if(r&&r.id&&!seen[r.id]){out.runs.push(r);seen[r.id]=1;}});
  out.runs=(out.runs||[]).sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,60);
  return out;
}
function chooseRestoreFile(file){
  const rd=new FileReader();rd.onload=()=>{
    let d;try{d=JSON.parse(rd.result);}catch(e){toast("文件不是有效 JSON："+e.message);return;}
    if(!d||typeof d!=="object"||(!d.banks&&!d.custom)){toast("这不是刷题备份文件");return;}
    const ov=document.createElement("div");ov.className="overlay";
    ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>恢复备份</h3><button class="ibtn" id="rsClose">×</button></div>'+
      '<p class="muted-line">备份包含：'+Object.keys(d.banks||{}).length+' 个题库进度、'+((d.custom||[]).length)+' 个自定义题库、'+((d.runs||[]).length)+' 条练习记录。</p>'+
      '<div class="ed-actions" style="flex-direction:column;align-items:stretch">'+
      '<button class="btn main" id="rsMerge">合并（保留本机已有进度，补入备份内容）</button>'+
      '<button class="btn ghost" id="rsOver">覆盖（替换本机全部数据）</button>'+
      '<button class="btn ghost" id="rsCancel">取消</button></div></div>';
    document.body.appendChild(ov);
    const close=()=>ov.remove();ov.querySelector("#rsClose").onclick=close;ov.querySelector("#rsCancel").onclick=close;
    const done=()=>{saveDB();applySettings();loadCatalog().then(()=>{if(B&&B.bankId&&CATALOG.some(x=>x.id===B.bankId)){enterBank(B.bankId);}else{renderCatalog();showCatalog();}toast("备份已恢复");});};
    ov.querySelector("#rsMerge").onclick=()=>{DB=mergeBackup(DB,d);close();done();};
    ov.querySelector("#rsOver").onclick=()=>{
      const nd=defaultDB();nd.settings=Object.assign(defaultSettings(),d.settings||{});nd.banks=d.banks||{};nd.custom=Array.isArray(d.custom)?d.custom:[];nd.edits=d.edits||{};nd.deletions=d.deletions||{};nd.runs=Array.isArray(d.runs)?d.runs:[];
      DB=nd;close();done();};
  };rd.readAsText(file,"utf-8");
}
function storageBytes(){let total=(localStorage.getItem(LS_DATA)||"").length;
  bankCacheIds().forEach(id=>{total+=(localStorage.getItem(LS_BANK_PREFIX+id)||"").length;});return total;}
function fmtBytes(n){return n>1048576?(n/1048576).toFixed(2)+" MB":n>1024?(n/1024).toFixed(1)+" KB":n+" B";}
function refreshStorageInfo(){const el=$("#storageInfo");if(el)el.textContent=fmtBytes(storageBytes());}
function clearAllData(){
  confirmBox("清除本地数据","会删除全部刷题进度、笔记、收藏、自定义题库和题库缓存，不可恢复。建议先导出备份。","确认清除",()=>{
    [LS_DATA,"quizstore_unlocked",LS_BANKVER,LS_APKSEEN,LS_APKSNOOZE].forEach(k=>localStorage.removeItem(k));clearBankCaches();
    try{location.reload();}catch(e){}
  });
}

// ---------- P1 学习统计 / 练习记录 / 错题本管理 ----------
function dateKey(ts){const d=new Date(ts);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
async function openStats(){
  toast("正在统计全部题库…");
  const banks=await loadAllBanks();
  let totalQ=0,answered=0,right=0,wrongTotal=0;
  const dayCnt={};const days=[];for(let i=6;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);days.push(dateKey(d.getTime()));}
  days.forEach(k=>dayCnt[k]=0);
  const rows=banks.map(b=>{const st=bs(b.id);let a=0,r=0;
    b.questions.forEach(q=>{const x=st.results[q.id];if(x){a++;if(x==="right")r++;}});
    totalQ+=b.questions.length;answered+=a;right+=r;
    const w=b.questions.filter(q=>st.wrong.includes(q.id)).length;wrongTotal+=w;
    Object.keys(st.doneAt||{}).forEach(qid=>{const k=dateKey(st.doneAt[qid]);if(dayCnt[k]!==undefined)dayCnt[k]++;});
    return '<div class="stat-row"><span>'+escapeHtml(b.title)+'（'+b.questions.length+'题）</span><b>'+(a?Math.round(r/a*100):0)+'%（'+a+'/'+b.questions.length+'）'+(w?' · 错题 '+w:'')+'</b></div>';}).join("");
  const acc=answered?Math.round(right/answered*100):0;
  const dayRows=days.map(k=>'<div class="stat-row"><span>'+k.slice(5)+'</span><b>'+dayCnt[k]+' 题</b></div>').join("");
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>学习统计 · 全部题库</h3><button class="ibtn" id="stClose">×</button></div>'+
    '<div class="stat-card"><div class="stat-big">'+acc+'%</div><div class="muted-line">共 '+banks.length+' 个题库、'+totalQ+' 题；已做 '+answered+' 题，答对 '+right+' 题，错题本共 '+wrongTotal+' 题</div></div>'+
    '<h4 class="stat-h">各题库</h4>'+rows+
    '<h4 class="stat-h">近 7 天做题量（全部题库）</h4>'+dayRows+
    '<div class="ed-actions"><button class="btn ghost sm" id="stOk">关闭</button></div></div>';
  document.body.appendChild(ov);ov.querySelector("#stClose").onclick=()=>ov.remove();ov.querySelector("#stOk").onclick=()=>ov.remove();
}
function openRuns(){
  const list=(DB.runs||[]).slice().sort((a,b)=>(b.at||0)-(a.at||0));
  const rows=list.length?list.map(r=>'<div class="run-row"><div><b>'+escapeHtml(r.modeName||r.mode||"")+'</b> · '+escapeHtml(r.title||"")+'</div>'+
    '<div class="muted-line">'+new Date(r.at).toLocaleString("zh-CN")+' · 答对 '+r.right+' / 已答 '+r.done+' / 共 '+r.total+' 题'+(r.done?' · 正确率 '+Math.round(r.right/r.done*100)+'%':"")+'</div></div>').join(""):'<p class="muted-line">还没有练习记录，完成一轮练习或交卷后会出现在这里。</p>';
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>练习记录 · 全部题库</h3><button class="ibtn" id="rnClose">×</button></div>'+rows+'</div>';
  document.body.appendChild(ov);ov.querySelector("#rnClose").onclick=()=>ov.remove();
}
async function openWrongBook(){
  toast("正在读取全部题库的错题…");
  const banks=await loadAllBanks();
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box"><div class="overlay-head"><h3>错题本管理 · 全部题库</h3><button class="ibtn" id="wbClose">×</button></div><div id="wbList"></div></div>';
  document.body.appendChild(ov);
  ov.querySelector("#wbClose").onclick=()=>ov.remove();
  function refresh(){
    const rows=[];
    banks.forEach(b=>{const st=bs(b.id);
      b.questions.forEach(q=>{if(st.wrong.indexOf(q.id)>=0)rows.push({b,st,q});});});
    rows.sort((a,b)=>(b.st.wrongCnt[b.q.id]||1)-(a.st.wrongCnt[a.q.id]||1));
    const box=ov.querySelector("#wbList");
    if(!rows.length){box.innerHTML='<p class="muted-line">错题本是空的。</p>';return;}
    box.innerHTML=rows.map(x=>'<div class="wb-row"><div class="wb-txt"><span class="stag">'+escapeHtml(x.b.title)+'</span><span class="stag">'+escapeHtml(TYPE_NAME[x.q.type]||"")+'</span>'+(x.q.source?escapeHtml(x.q.source)+" · ":"")+(x.st.wrongCnt[x.q.id]>1?"错 "+x.st.wrongCnt[x.q.id]+" 次 · ":"")+escapeHtml((x.q.stem||"").slice(0,60))+'</div><button class="btn ghost sm" data-bank="'+escapeHtml(x.b.id)+'" data-id="'+escapeHtml(x.q.id)+'">移除</button></div>').join("");
    Array.from(box.querySelectorAll("button[data-id]")).forEach(btn=>btn.onclick=()=>{
      const qid=btn.dataset.id,s=bs(btn.dataset.bank);const i=s.wrong.indexOf(qid);if(i>=0)s.wrong.splice(i,1);
      delete s.wrongCnt[qid];delete s.srs[qid];saveDB();refresh();});
  }
  refresh();
}

// ---------- P2.2 题目编辑器（本地覆盖层，可随时还原/删除） ----------
async function getBankForEdit(id,ignoreCurrent){
  if(!CATALOG.length)await loadCatalog();
  const meta=CATALOG.find(b=>b.id===id);if(!meta)return null;
  if(!ignoreCurrent&&B&&B.bankId===id)return B;
  if(meta.custom){const qs=JSON.parse(JSON.stringify(meta.questions||[]));return makeBank(meta.id,meta.title,qs);}
  const c=bankCacheGet(id);let data=c&&c.data;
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
  function updateDelBar(){
    const del=deletedIds(curId);
    delBar.innerHTML=del.length?('<span>已删除 '+del.length+' 题</span> <button class="btn ghost sm" id="edRestoreDel">恢复已删除</button>'):'<span>需要删除题目？点开题目后选「删除题目」</span>';
    const btn=delBar.querySelector("#edRestoreDel");
    if(btn)btn.onclick=()=>confirmBox("恢复已删除题目","会把本题库已删除的 "+del.length+" 题恢复到题库里。","恢复",async()=>{
      delete DB.deletions[curId];saveDB();
      const fresh=await getBankForEdit(curId,true);
      if(fresh){EB=fresh;if(B&&B.bankId===curId){B=EB;if(window.CURRENT_SCREEN==="screenHome")renderHome();}}
      updateDelBar();renderList();formEl.classList.add("hidden");toast("已恢复删除的题目");});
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
      DB.edits[bid]=DB.edits[bid]||{};DB.edits[bid][q.id]=e;saveDB();
      Object.keys(e).forEach(k=>{q[k]=Array.isArray(e[k])?e[k].slice():e[k];});
      toast("已保存修改");renderList();openForm(q);
    };
    formEl.querySelector("#edReset").onclick=async()=>{
      const map=DB.edits&&DB.edits[bid];
      if(!map||!map[q.id]){toast("这题还没有修改过");return;}
      delete map[q.id];if(!Object.keys(map).length)delete DB.edits[bid];
      saveDB();
      const fresh=await getBankForEdit(bid,true);
      if(fresh){EB=fresh;if(B&&B.bankId===bid)B=EB;}
      updateDelBar();renderList();formEl.classList.add("hidden");toast("已还原为原题");
    };
    formEl.querySelector("#edDelete").onclick=()=>confirmBox("删除题目","会从题库里移除这道题（本地删除，可在编辑器顶部恢复）。确定删除吗？","删除",()=>{
      const list=DB.deletions[bid]=Array.isArray(DB.deletions[bid])?DB.deletions[bid]:[];
      if(list.indexOf(q.id)<0)list.push(q.id);
      if(DB.edits[bid]){delete DB.edits[bid][q.id];if(!Object.keys(DB.edits[bid]).length)delete DB.edits[bid];}
      saveDB();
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
  if(st.notes[qid])rows.push(["我的笔记",st.notes[qid]]);
  const ov=document.createElement("div");ov.className="overlay";
  ov.innerHTML='<div class="overlay-box detail-box"><div class="overlay-head"><h3>题目详情</h3><button class="ibtn" id="dtClose">×</button></div>'+
    '<div class="dt-stem">'+escapeHtml(q.stem||"")+'</div>'+(opts?'<div class="dt-opts">'+opts+'</div>':'')+
    '<div class="dt-ans">正确答案：'+escapeHtml(answerText(q))+'</div>'+
    (q.analysis?'<div class="dt-ana">'+escapeHtml(q.analysis)+'</div>':'')+
    '<div class="dt-rows">'+rows.map(x=>'<div class="dt-row"><span>'+escapeHtml(x[0])+'</span><div>'+escapeHtml(x[1])+'</div></div>').join("")+'</div>'+
    '<div class="ed-actions"><button class="btn ghost sm" id="dtEdit">编辑本题</button><button class="btn main sm" id="dtOk">知道了</button></div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();ov.querySelector("#dtClose").onclick=close;ov.querySelector("#dtOk").onclick=close;
  ov.querySelector("#dtEdit").onclick=()=>{close();requireAdmin(()=>openEditor(q.id));};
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
      if((q.type==="fill"||q.type==="short")&&!S.showAnswer){S.showAnswer=true;renderQ();}return;}
    if(/^[1-8]$/.test(e.key)){
      const i=+e.key-1;if(!q.options||i>=q.options.length||S.mode==="recite")return;
      onPick(i);e.preventDefault();}
  });
}

document.addEventListener("DOMContentLoaded",init);
