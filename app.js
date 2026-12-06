// ============ 基础工具 ============
const $ = (s) => document.querySelector(s);
const LS_KEY = "quizstore_unlocked";
const cache = { catalog: null, codes: null, banks: {} };

async function sha256Hex(str) {
  const buf = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function normalizeCode(c) { return (c || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function getUnlocked() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; } }
function setUnlocked(m) { localStorage.setItem(LS_KEY, JSON.stringify(m)); }
function isUnlocked(id) { return !!getUnlocked()[id]; }
async function loadJSON(url) { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error("加载失败 " + url); return r.json(); }

let state = { bank: null, list: [], idx: 0, selected: [], showAnswer: false, score: 0, lastOk: false, isFill: false };
let unlockTarget = null;
const LETTERS = ["A","B","C","D","E","F","G","H"];

async function showCatalog() {
  $("#catalogView").classList.remove("hidden");
  $("#quizView").classList.add("hidden");
  $("#resultView").classList.add("hidden");
  if (!cache.catalog) cache.catalog = await loadJSON("data/banks/index.json");
  const box = $("#bankList"); box.innerHTML = "";
  for (const b of cache.catalog.banks) {
    const unlocked = isUnlocked(b.id);
    const card = document.createElement("div"); card.className = "bank-card";
    card.innerHTML = '<h3>' + escapeHtml(b.title) + '</h3>' +
      '<p class="desc">' + escapeHtml(b.desc || "") + '</p>' +
      '<div class="meta"><span class="price">￥' + (b.price / 100).toFixed(2) + '</span>' +
      (unlocked ? '<span class="tag-unlocked">✓ 已解锁</span>' : '<span class="muted">未解锁</span>') + '</div>';
    const btn = document.createElement("button");
    btn.className = "btn " + (unlocked ? "btn-main" : "btn-next");
    btn.textContent = unlocked ? "开始刷题" : "输入兑换码解锁";
    btn.onclick = () => unlocked ? startQuiz(b) : openUnlock(b);
    card.appendChild(btn); box.appendChild(card);
  }
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));}

function openUnlock(bank){
  unlockTarget=bank; $("#unlockBankName").textContent=bank.title; $("#codeInput").value="";
  $("#unlockMsg").textContent=""; $("#unlockMsg").className="msg";
  $("#unlockModal").classList.remove("hidden"); setTimeout(()=>$("#codeInput").focus(),50);
}
async function doUnlock(){
  const norm=normalizeCode($("#codeInput").value);
  if(!norm){showMsg("请输入兑换码",true);return;}
  if(!cache.codes) cache.codes=await loadJSON("data/codes.json");
  const hash=await sha256Hex(norm);
  const hit=(cache.codes.codes||[]).find(c=>c.h===hash);
  if(!hit){showMsg("兑换码无效，请核对",true);return;}
  if(hit.bankId!==unlockTarget.id){showMsg("这个码不是本套题库的",true);return;}
  const m=getUnlocked(); m[unlockTarget.id]=true; setUnlocked(m);
  showMsg("解锁成功！",false); setTimeout(()=>{closeUnlock();showCatalog();},500);
}
function showMsg(t,err){const el=$("#unlockMsg");el.textContent=t;el.className="msg "+(err?"err":"ok");}
function closeUnlock(){$("#unlockModal").classList.add("hidden");}

async function startQuiz(bank){
  if(!cache.banks[bank.id]) cache.banks[bank.id]=await loadJSON("data/banks/"+bank.file);
  state={bank,list:cache.banks[bank.id].questions,idx:0,selected:[],showAnswer:false,score:0,lastOk:false,isFill:false};
  $("#catalogView").classList.add("hidden"); $("#resultView").classList.add("hidden");
  $("#quizView").classList.remove("hidden"); renderQuestion();
}

function renderQuestion(){
  const q=state.list[state.idx];
  state.isFill=(q.type==="fill");
  $("#progress").textContent="第 "+(state.idx+1)+" / "+state.list.length+" 题";
  $("#scoreTag").textContent="已答对 "+state.score;
  const typeName={multiple:"多选题",judge:"判断题",fill:"填空题/简答"}[q.type]||"单选题";
  $("#stem").innerHTML='<span class="qtype">'+typeName+'</span>'+escapeHtml(q.stem);

  const optBox=$("#options"); optBox.innerHTML="";
  state.selected=[]; state.showAnswer=false;
  $("#analysis").classList.add("hidden");
  $("#fillGrade").classList.add("hidden");
  $("#nextBtn").classList.add("hidden");
  const cb=$("#confirmBtn");

  if(state.isFill){
    cb.textContent="显示答案"; cb.disabled=false; cb.classList.remove("hidden");
  } else {
    (q.options||[]).forEach((text,i)=>{
      const el=document.createElement("div"); el.className="opt"; el.dataset.idx=i;
      el.innerHTML='<span class="opt-idx">'+LETTERS[i]+'</span><span class="opt-text">'+escapeHtml(text)+'</span>';
      el.onclick=()=>onChoose(i); optBox.appendChild(el);
    });
    cb.textContent="确认作答"; cb.disabled=true; cb.classList.remove("hidden");
  }
}

function onChoose(i){
  if(state.showAnswer) return;
  const q=state.list[state.idx];
  if(q.type==="multiple"){const s=new Set(state.selected); s.has(i)?s.delete(i):s.add(i); state.selected=Array.from(s).sort((a,b)=>a-b);}
  else state.selected=[i];
  [...$("#options").children].forEach((el,idx)=>el.classList.toggle("picked",state.selected.includes(idx)));
  $("#confirmBtn").disabled=state.selected.length===0;
}

function confirmAnswer(){
  if(state.showAnswer) return;
  const q=state.list[state.idx];
  if(state.isFill){
    state.showAnswer=true;
    const box=$("#analysis"); box.classList.remove("hidden");
    box.innerHTML='<div class="ans-label">答案：</div><div class="ans-body">'+escapeHtml(q.answer)+'</div>';
    $("#confirmBtn").classList.add("hidden");
    $("#fillGrade").classList.remove("hidden");
    return;
  }
  if(!state.selected.length) return;
  const ans=q.answer.slice().sort((a,b)=>a-b), sel=state.selected.slice().sort((a,b)=>a-b);
  const ok=ans.length===sel.length&&ans.every((v,i)=>v===sel[i]);
  state.lastOk=ok; state.showAnswer=true; if(ok) state.score++;
  $("#scoreTag").textContent="已答对 "+state.score;
  [...$("#options").children].forEach((el,idx)=>{el.classList.remove("picked"); if(ans.includes(idx))el.classList.add("right"); else if(sel.includes(idx))el.classList.add("wrong");});
  const ansText=ans.map(i=>LETTERS[i]).join("");
  const box=$("#analysis"); box.classList.remove("hidden");
  box.innerHTML='<div class="res '+(ok?"good":"bad")+'">'+(ok?"✓ 回答正确":"✗ 回答错误")+'</div><div>正确答案：'+ansText+'</div>'+(q.analysis?'<div class="ana">解析：'+escapeHtml(q.analysis)+'</div>':'');
  $("#confirmBtn").classList.add("hidden");
  const nb=$("#nextBtn"); nb.classList.remove("hidden"); nb.textContent=state.idx+1>=state.list.length?"查看成绩":"下一题";
}

function gradeFill(correct){
  if(correct) state.score++;
  $("#scoreTag").textContent="已答对 "+state.score;
  $("#fillGrade").classList.add("hidden");
  const nb=$("#nextBtn"); nb.classList.remove("hidden"); nb.textContent=state.idx+1>=state.list.length?"查看成绩":"下一题";
}

function nextQuestion(){
  if(state.idx+1>=state.list.length){showResult();return;}
  state.idx++; renderQuestion();
}
function showResult(){
  const total=state.list.length; const rate=total?Math.round(state.score/total*100):0;
  let comment="继续加油，多刷几遍就熟了。";
  if(rate>=90)comment="非常扎实！"; else if(rate>=70)comment="掌握得不错，个别点再巩固。"; else if(rate>=50)comment="基础尚可，重点复习错题。";
  $("#quizView").classList.add("hidden"); $("#resultView").classList.remove("hidden");
  $("#rate").textContent=rate; $("#scoreText").textContent="答对 "+state.score+" / "+total; $("#comment").textContent=comment;
}

window.addEventListener("DOMContentLoaded",()=>{
  showCatalog();
  $("#backBtn").onclick=showCatalog;
  $("#confirmBtn").onclick=confirmAnswer;
  $("#nextBtn").onclick=nextQuestion;
  $("#doUnlock").onclick=doUnlock;
  $("#cancelUnlock").onclick=closeUnlock;
  $("#codeInput").addEventListener("keydown",e=>{if(e.key==="Enter")doUnlock();});
  document.getElementById("fillRight").onclick=()=>gradeFill(true);
  document.getElementById("fillWrong").onclick=()=>gradeFill(false);
  $("#againBtn").onclick=()=>startQuiz(state.bank);
  $("#homeBtn").onclick=showCatalog;
});
