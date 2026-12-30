"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const ROOT=path.resolve(__dirname,"..");
const APP=fs.readFileSync(path.join(ROOT,"app.js"),"utf8").replace(/document\.addEventListener\("DOMContentLoaded",init\);?\s*$/,"");
function bank(file){return JSON.parse(fs.readFileSync(path.join(ROOT,"data","banks",file),"utf8"));}
function makeRuntime(){
 const store={};const elements=new Map();const label={classList:{toggle(){}}};
 function el(tag="div",id=""){return {tagName:String(tag).toUpperCase(),id,value:"",textContent:"",innerHTML:"",checked:false,children:[],style:{},dataset:{},lastChild:null,offsetHeight:0,classList:{add(){},remove(){},toggle(){},contains(){return false}},firstChild:{classList:{add(){}}},addEventListener(){},appendChild(x){this.children.push(x)},insertBefore(){},remove(){},querySelector(){return null},querySelectorAll(){return[]},setAttribute(){},closest(){return label},click(){}}}
 for(const id of ["screenCatalog","screenHome","screenQuiz","screenResult","filterType","filterSource","qBody","chapterBox","homeTitle","homeStats","homeResume","border","searchInput","searchResults","stem","options","analysis","quizActions","qProgress","qScore","examTimer","btnFav","noteBox","resultRate","resultText","resultComment","settingsOverlay","darkToggle","fontRange","autoNextToggle","bankSelect","catalogList","btnResume","homeResumeTxt","cardGrid","btnSubmitExam","lockPanel"])elements.set(id,el("div",id));
 const document={body:{classList:{toggle(){},contains(){return false}},appendChild(){}},documentElement:{style:{setProperty(){}}},addEventListener(){},getElementById:id=>elements.get(id)||null,querySelector(sel){if(sel.startsWith("#"))return elements.get(sel.slice(1))||null;return null},querySelectorAll(){return[]},createElement:t=>el(t)};
 const ctx={console,setTimeout,clearTimeout,setInterval,clearInterval,fetch:async(url)=>{const p=String(url).split("?")[0];const asset=p.match(/data\/banks\/([^/]+)$/);if(asset)return {ok:true,json:async()=>bank(asset[1])};if(p.endsWith("data/changelog.json"))return {ok:true,json:async()=>JSON.parse(fs.readFileSync(path.join(ROOT,"data","changelog.json"),"utf8"))};return {ok:false}},window:{},document,localStorage:{getItem:k=>Object.prototype.hasOwnProperty.call(store,k)?store[k]:null,setItem:(k,v)=>store[k]=String(v),removeItem:k=>delete store[k]},crypto:{subtle:{digest:async()=>new ArrayBuffer(32)}},TextEncoder,TextDecoder,Uint8Array,btoa:s=>Buffer.from(s,"binary").toString("base64"),atob:s=>Buffer.from(s,"base64").toString("binary"),Blob:function(){},URL:{createObjectURL:()=>"blob:test"},FileReader:function(){},File:function(){},Array,Set,Map,Date,Math,JSON,String,Number,Object};
 ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(APP,ctx);return {ctx,store,elements};
}
function ev(rt,code){return vm.runInContext(code,rt.ctx)}
test("catalogue retry refreshes the visible list",async()=>{
 const rt=makeRuntime();let attempts=0;
 rt.ctx.fetch=async(url)=>{const p=String(url).split("?")[0];if(p.endsWith("data/banks/index.json")){attempts++;if(attempts===1)return {ok:false,json:async()=>{throw new Error("offline")}};return {ok:true,json:async()=>({banks:[{id:"retry",title:"重试题库",file:"missing.json"}],banksVersion:1})}}return {ok:false}};
 rt.ctx.window.CURRENT_SCREEN="screenCatalog";ev(rt,"refreshCalls=0;renderCatalog=()=>refreshCalls++;loadCatalog()");await new Promise(r=>setTimeout(r,1550));assert.equal(attempts,2);assert.equal(ev(rt,"CATALOG.length"),1);assert.equal(ev(rt,"refreshCalls"),1);
});
test("shipped banks have valid ids, answers and supported types",()=>{
 const rt=makeRuntime();let total=0;
 for(const meta of JSON.parse(fs.readFileSync(path.join(ROOT,"data","banks","index.json"),"utf8")).banks){if(meta.docs||!meta.file)continue;const d=bank(meta.file),ids=new Set();total+=d.questions.length;
  for(const q of d.questions){assert.ok(q.id,"missing id in "+meta.file);assert.ok(!ids.has(q.id),"duplicate id "+q.id);ids.add(q.id);assert.ok(q.stem,"empty stem "+q.id);assert.ok(["single","multiple","judge","fill","short"].includes(q.type),"unsupported type "+q.type);
   if(["single","multiple","judge"].includes(q.type)){rt.ctx.q=q;assert.equal(ev(rt,"normAnswer(q).bad"),null,"bad answer "+q.id);assert.ok(q.options.length>=2,"too few options "+q.id);}}
 }
 assert.equal(total,2804);
});
test("short answers render, self-grade and persist",()=>{
 const rt=makeRuntime();ev(rt,'DB=defaultDB();B={bankId:"trfl",title:"土壤肥料学",questions:[{id:"s1",type:"short",stem:"[名词解释] 土壤",answer:"土壤定义",source:"土壤肥料学"}]};S={bankId:"trfl",list:B.questions.slice(),idx:0,mode:"sequence",picked:[null],status:[null],showAnswer:false,exam:null};bs("trfl").notes.s1="我的笔记";');ev(rt,"renderQ()");
  assert.equal(ev(rt,"TYPE_NAME.short"),"名词解释");assert.equal(ev(rt,"TYPE_NAME[S.list[S.idx].type]"),"名词解释");assert.equal(ev(rt,"answerText(S.list[S.idx])"),"土壤定义");ev(rt,"S.showAnswer=true;renderQ();");assert.match(rt.elements.get("analysis").innerHTML,/土壤定义/);ev(rt,"selfGrade(true)");assert.equal(ev(rt,"bs('trfl').results.s1"),"right");assert.equal(JSON.parse(rt.store.quizstore_data_v2).banks.trfl.results.s1,"right");
  assert.equal(rt.elements.get("noteBox").value,"我的笔记");ev(rt,'$("#filterType").value="fill"');assert.equal(ev(rt,"matchFilter(S.list[0])"),true);
});
test("chapter groups use question source and sort natural lecture order",()=>{
 const rt=makeRuntime();ev(rt,'B={bankId:"x",title:"x",questions:[{id:"a",source:"第十六讲 全面从严治党",stem:"a"},{id:"b",source:"第二讲 总任务",stem:"b"},{id:"c",source:"第一讲 飞跃",stem:"c"},{id:"d",source:"第十讲 民生",stem:"d"}]}');
 assert.deepEqual(Array.from(ev(rt,"chapterList()")),["第一讲","第二讲","第十讲","第十六讲"]);assert.equal(ev(rt,"questionGroup(B.questions[2])"),"第一讲");
});
test("every shipped bank has chapter groups",()=>{const rt=makeRuntime();for(const meta of JSON.parse(fs.readFileSync(path.join(ROOT,"data","banks","index.json"),"utf8")).banks){if(meta.docs||!meta.file)continue;ev(rt,"B="+JSON.stringify({bankId:meta.id,title:meta.title,questions:bank(meta.file).questions})+";");const list=ev(rt,"chapterList()");assert.ok(list.length>0,meta.file);assert.ok(list.every(Boolean),meta.file);}});
test("normal answer formats normalize",()=>{const rt=makeRuntime();for(const [input,expected] of [["A、C",[0,2]],["(B)",[1]],["A-D",[0,1,2,3]],["全选",[0,1,2,3]],["T",[0]]]){ev(rt,'q={type:'+JSON.stringify(input==="T"?"judge":"multiple")+',options:["甲","乙","丙","丁"],answer:'+JSON.stringify(input)+'}');assert.equal(ev(rt,"normAnswer(q).bad"),null,input);assert.deepEqual(Array.from(ev(rt,"q.answer")),expected,input);}});
test("wrong answers stay until three consecutive reviews",()=>{const rt=makeRuntime();ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q",type:"single",stem:"s",options:["a","b"],answer:[0]}]};S={bankId:"b",list:B.questions.slice(),idx:0,mode:"sequence",picked:[[1]],status:[null],showAnswer:false,exam:null};q=B.questions[0]');ev(rt,"updateResult(q,false)");assert.ok(ev(rt,"bs('b').wrong.includes('q')"));assert.equal(ev(rt,"bs('b').wrongCnt.q"),1);for(let i=0;i<2;i++){ev(rt,"updateResult(q,true)");assert.ok(ev(rt,"bs('b').wrong.includes('q')"));}ev(rt,"updateResult(q,true)");assert.ok(!ev(rt,"bs('b').wrong.includes('q')"));assert.equal(ev(rt,"bs('b').srs.q"),undefined);ev(rt,"updateResult(q,true)");assert.ok(!ev(rt,"bs('b').wrong.includes('q')"));});
test("catalogue and every data file load",async()=>{const rt=makeRuntime();await ev(rt,"loadCatalog().then(()=>CATALOG)");const c=ev(rt,"CATALOG");assert.equal(c.length,5);assert.equal(ev(rt,"DOCS.length"),1);for(const meta of c){await ev(rt,"enterBank("+JSON.stringify(meta.id)+")");assert.equal(ev(rt,"B.bankId"),meta.id);assert.ok(ev(rt,"B.questions.length")>0);}});

test("site files and release metadata are internally consistent",()=>{
 const html=fs.readFileSync(path.join(ROOT,"index.html"),"utf8");
 assert.match(html,/app\.js\?v=\d+[a-z]/);assert.match(html,/style\.css\?v=\d+[a-z]/);
 const idx=JSON.parse(fs.readFileSync(path.join(ROOT,"data","banks","index.json"),"utf8"));
 for(const b of idx.banks){if(b.docs||!b.file)continue;assert.ok(fs.existsSync(path.join(ROOT,"data","banks",b.file)),b.file);const d=bank(b.file);assert.equal(d.bankId,b.id,"bankId mismatch "+b.file);}
 const log=JSON.parse(fs.readFileSync(path.join(ROOT,"data","changelog.json"),"utf8")).entries;
 assert.ok(log.length>=5);assert.ok(log[0].date>="2026-12-19");assert.ok(log[0].notes.length>=1);
 assert.ok(fs.existsSync(path.join(ROOT,"sw.js")));assert.match(fs.readFileSync(path.join(ROOT,"sw.js"),"utf8"),/yuhan-shell-v9/);
 const sw=fs.readFileSync(path.join(ROOT,"sw.js"),"utf8");assert.match(sw,/self\.registration\.scope/);assert.match(sw,/rel\.startsWith\("data\/"\)/);assert.match(sw,/rel\.endsWith\("\.apk"\)/);
 // 冷启动不能等网络：页面导航必须缓存优先（旧版网络优先，弱网下就是白屏）
 assert.match(sw,/ignoreVary:true/);
 assert.ok(!/respondWith\(fetch\(e\.request/.test(sw),"navigation must try cache first");
});
test("all shipped fill and short answers are non-empty strings",()=>{
 for(const meta of JSON.parse(fs.readFileSync(path.join(ROOT,"data","banks","index.json"),"utf8")).banks){
  if(meta.docs||!meta.file)continue;
  for(const q of bank(meta.file).questions){if(q.type==="fill"||q.type==="short")assert.ok(typeof q.answer==="string"&&q.answer.trim(),q.id);}
 }
});

test("per-bank cache stores each bank independently",()=>{
 const rt=makeRuntime();ev(rt,'DB=defaultDB();bankCachePut("a",{bankId:"a",questions:[{id:"1"}]});bankCachePut("b",{bankId:"b",questions:[{id:"2"}]});');
 assert.equal(ev(rt,'bankCacheGet("a").data.questions[0].id'),"1");
 assert.equal(ev(rt,'bankCacheGet("b").data.questions[0].id'),"2");
 assert.deepEqual(Array.from(ev(rt,'bankCacheIds()')),["a","b"]);
});
test("question edits override and can be reset",()=>{
 const rt=makeRuntime();ev(rt,'DB=defaultDB();DB.edits={x:{q1:{stem:"新题干",options:["甲","乙"],answer:[1]}}};B=makeBank("x","t",[{id:"q1",type:"single",stem:"旧题干",options:["a","b"],answer:[0]}]);');
 assert.equal(ev(rt,"B.questions[0].stem"),"新题干");
 assert.deepEqual(Array.from(ev(rt,"B.questions[0].answer")),[1]);
 ev(rt,'DB.edits={};B=makeBank("x","t",[{id:"q1",type:"single",stem:"旧题干",options:["a","b"],answer:[0]}]);');
 assert.equal(ev(rt,"B.questions[0].stem"),"旧题干");
});
test("backup merge keeps local progress and adds missing",()=>{
 const rt=makeRuntime();ev(rt,'DB=defaultDB();DB.banks.b={results:{q1:"right",q2:"wrong"},wrong:["q2"],fav:["q3"],notes:{q1:"本机"},lastPos:{},doneAt:{},wrongCnt:{q2:1},srs:{},myAns:{}};');
 const merged=ev(rt,'mergeBackup(DB,{settings:{dark:true},banks:{b:{results:{q1:"wrong",q2:"wrong",q3:"right"},notes:{q1:"备份",q4:"新笔记"},wrong:["q9"],fav:["q3","q4"],lastPos:{sequence:3},doneAt:{},wrongCnt:{q2:5,q9:2},srs:{},myAns:{q1:"我的作答"}},c:{results:{q1:"right"},wrong:[],fav:[],notes:{},lastPos:{},doneAt:{},wrongCnt:{},srs:{},myAns:{}}},edits:{x:{q1:{stem:"改"}}},runs:[{id:"r1",at:10,bankId:"b",mode:"exam",done:1,right:1,total:1}]})');
 assert.equal(merged.banks.b.results.q1,"right");
 assert.equal(merged.banks.b.results.q3,"right");
 assert.equal(merged.banks.b.notes.q1,"本机");
 assert.equal(merged.banks.b.notes.q4,"新笔记");
 assert.ok(merged.banks.b.wrong.includes("q9"));
 assert.equal(merged.banks.b.wrongCnt.q2,5);
 assert.equal(merged.banks.b.lastPos.sequence,3);
 assert.ok(merged.banks.c);
 assert.equal(merged.runs.length,1);
 assert.equal(merged.edits.x.q1.stem,"改");
});

test("resume index uses question id and falls back to legacy numeric position",()=>{
 const rt=makeRuntime();ev(rt,'list=[{id:"a"},{id:"b"},{id:"c"}];st={lastPos:{sequence:"c"}};');
 assert.equal(ev(rt,'resumeIndex(list,st,"sequence")'),2);
 ev(rt,'st={lastPos:{sequence:2}};');
 assert.equal(ev(rt,'resumeIndex(list,st,"sequence")'),2);
 ev(rt,'st={lastPos:{sequence:"missing"}};');
 assert.equal(ev(rt,'resumeIndex(list,st,"sequence")'),-1);
});
test("subjective Enter does not call option grading",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"f1",type:"fill",stem:"简答",answer:"参考答案"}]};S={bankId:"b",list:B.questions,idx:0,mode:"sequence",picked:[null],status:[null],showAnswer:true,exam:null};window.CURRENT_SCREEN="screenQuiz";');
 let called=0; rt.ctx.gradeCurrent=()=>{called++;};
 rt.ctx.document.addEventListener=()=>{};
 // trigger via bindKeys handler capture
 rt.ctx.document.addEventListener=(evt,fn)=>{rt._k=fn;};
 ev(rt,'bindKeys()');
 rt._k({key:"Enter",target:{tagName:"DIV"},preventDefault(){},ctrlKey:false,metaKey:false,altKey:false,isComposing:false});
 assert.equal(called,0);
});

test("bottom tabs switch screens without bank loaded",()=>{
 const rt=makeRuntime();ev(rt,'DB=defaultDB();showTab("docs")');assert.equal(ev(rt,"window.CURRENT_SCREEN"),"screenDocs");
 ev(rt,'showTab("redeem")');assert.equal(ev(rt,"window.CURRENT_SCREEN"),"screenRedeem");
 ev(rt,'showTab("settings")');assert.equal(ev(rt,"window.CURRENT_SCREEN"),"screenSettings");
 ev(rt,'showTab("bank")');assert.equal(ev(rt,"window.CURRENT_SCREEN"),"screenCatalog");
});

test("practice session restores last picked options and graded status",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q1",type:"multiple",stem:"多选",options:["甲","乙","丙"],answer:[0,2]},{id:"q2",type:"single",stem:"单选",options:["甲","乙"],answer:[1]}]};var st=bs("b");st.results.q1="wrong";st.picks.q1=[0,1];st.results.q2="right";st.picks.q2=[1];');
 ev(rt,'var rs=sessionState(B.questions,bs("b"),true);S={bankId:"b",list:B.questions,idx:0,mode:"sequence",picked:rs.picked,status:rs.status,showAnswer:false,exam:null};renderQ();');
 assert.deepEqual(Array.from(ev(rt,"S.picked[0]")),[0,1]);
 assert.equal(ev(rt,"S.status[0]"),"wrong");
 assert.equal(ev(rt,"S.status[1]"),"right");
 assert.match(rt.elements.get("analysis").innerHTML,/回答错误/);
 assert.match(rt.elements.get("analysis").innerHTML,/正确答案：AC/);
 assert.equal(rt.elements.get("options").children.length,3);
});

test("multiple choice confirm persists picks and does not throw on legacy string answer",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q1",type:"multiple",stem:"多选",options:["甲","乙","丙"],answer:"AC"}]};S={bankId:"b",list:B.questions,idx:0,mode:"sequence",picked:[[0,2]],status:[null],showAnswer:false,exam:null};');
 ev(rt,"gradeCurrent()");
 assert.equal(ev(rt,"S.status[0]"),"right");
 assert.deepEqual(Array.from(ev(rt,"bs('b').picks.q1")),[0,2]);
 assert.equal(ev(rt,"bs('b').results.q1"),"right");
});

test("reset practice clears answers but keeps the wrong book, favs and review schedule",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();window.CURRENT_SCREEN="screenHome";B={bankId:"b",title:"b",questions:[{id:"q1",type:"single",stem:"s",options:["a","b"],answer:[0]}]};var st=bs("b");st.results.q1="wrong";st.picks.q1=[1];st.wrong=["q1"];st.wrongCnt.q1=2;st.srs.q1={lv:0,streak:0,next:1};st.notes.q1="笔记";st.fav.push("q1");S={bankId:"b",list:B.questions,idx:0,mode:"sequence",picked:[[1]],status:["wrong"],showAnswer:false,exam:null};');
 ev(rt,'resetPractice()');
 assert.equal(ev(rt,"Object.keys(bs('b').results).length"),0);
 assert.equal(ev(rt,"Object.keys(bs('b').picks).length"),0);
 assert.deepEqual(Array.from(ev(rt,"bs('b').wrong")),["q1"]);
 assert.equal(ev(rt,"bs('b').wrongCnt.q1"),2);
 assert.equal(ev(rt,"bs('b').srs.q1.next"),1);
 assert.equal(ev(rt,"bs('b').notes.q1"),"笔记");
 assert.ok(ev(rt,"bs('b').fav.includes('q1')"));
});

test("reset practice on the home screen is scoped to the current type filter",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();window.CURRENT_SCREEN="screenHome";B={bankId:"b",title:"b",questions:[{id:"s1",type:"single",stem:"单",options:["a","b"],answer:[0]},{id:"j1",type:"judge",stem:"判",options:["对","错"],answer:[0]}]};var st=bs("b");st.results.s1="wrong";st.results.j1="right";st.picks.s1=[1];st.picks.j1=[0];$("#filterType").value="single";');
 ev(rt,'resetPractice()');
 assert.equal(ev(rt,"bs('b').results.s1"),undefined);
 assert.equal(ev(rt,"bs('b').picks.s1"),undefined);
 assert.equal(ev(rt,"bs('b').results.j1"),"right");
 assert.deepEqual(Array.from(ev(rt,"bs('b').picks.j1")),[0]);
});

test("home reset ignores a stale session from another bank",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();window.CURRENT_SCREEN="screenHome";B={bankId:"b2",title:"b2",questions:[{id:"x1",type:"single",stem:"s",options:["a","b"],answer:[0]}]};S={bankId:"b1",list:[{id:"old",type:"single",stem:"s",options:["a","b"],answer:[0]}],idx:0,mode:"sequence",picked:[null],status:[null],showAnswer:false,exam:null};var st=bs("b2");st.results.x1="right";st.picks.x1=[0];');
 ev(rt,"resetPractice()");
 assert.equal(ev(rt,"bs('b2').results.x1"),undefined);
 assert.equal(ev(rt,"Object.keys(bs('b1').results).length"),0);
 assert.equal(ev(rt,"S.status[0]"),null);
});

test("wrong-book and favourite drills never write bank progress or clear the wrong book",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();window.CURRENT_SCREEN="screenQuiz";B={bankId:"b",title:"b",questions:[{id:"q1",type:"single",stem:"s",options:["a","b"],answer:[0]}]};var st=bs("b");st.wrong=["q1"];st.wrongCnt.q1=1;st.srs.q1={lv:0,streak:0,next:1};S={bankId:"b",list:B.questions,idx:0,mode:"wrong",picked:[[0]],status:[null],showAnswer:false,exam:null,myAns:{},drill:true};');
 ev(rt,"gradeCurrent()");
 assert.equal(ev(rt,"S.status[0]"),"right");
 assert.equal(ev(rt,"Object.keys(bs('b').results).length"),0);
 assert.equal(ev(rt,"Object.keys(bs('b').picks).length"),0);
 assert.deepEqual(Array.from(ev(rt,"bs('b').wrong")),["q1"]);
 assert.equal(ev(rt,"bs('b').srs.q1.lv"),0);
 ev(rt,"resetPractice()");
 assert.equal(ev(rt,"S.status[0]"),null);
 assert.deepEqual(Array.from(ev(rt,"bs('b').wrong")),["q1"]);
});

test("drill sessions keep typed short answers in the round only",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"f1",type:"short",stem:"名词解释",answer:"参考答案"}]};S={bankId:"b",list:B.questions,idx:0,mode:"fav",picked:[null],status:[null],showAnswer:false,exam:null,myAns:{},drill:true};');
 ev(rt,'setMyAnsOf(S.list[0],"我写的")');
 assert.equal(ev(rt,'myAnsOf(S.list[0])'),"我写的");
 assert.equal(ev(rt,"bs('b').myAns.f1"),undefined);
 ev(rt,'S.drill=false;setMyAnsOf(S.list[0],"正式作答")');
 assert.equal(ev(rt,"bs('b').myAns.f1"),"正式作答");
});

test("deleted questions are removed from the bank and can be restored",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();DB.deletions={x:["q2"]};B=makeBank("x","t",[{id:"q1",type:"single",stem:"1",options:["a","b"],answer:[0]},{id:"q2",type:"single",stem:"2",options:["a","b"],answer:[0]}]);');
 assert.equal(ev(rt,"B.questions.length"),1);
 assert.equal(ev(rt,"B.questions[0].id"),"q1");
 ev(rt,'delete DB.deletions.x;B=makeBank("x","t",[{id:"q1",type:"single",stem:"1",options:["a","b"],answer:[0]},{id:"q2",type:"single",stem:"2",options:["a","b"],answer:[0]}]);');
 assert.equal(ev(rt,"B.questions.length"),2);
});

test("fill auto grading matches normalized text and pipe alternatives",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();q1={type:"fill",stem:"s",answer:"土壤 肥力"};q2={type:"fill",stem:"s",answer:"甲|乙"};q3={type:"fill",stem:"s",answer:"ABC"};');
 assert.equal(ev(rt,'checkFillAuto(q1,"土壤肥力。")'),true);
 assert.equal(ev(rt,'checkFillAuto(q2,"乙")'),true);
 assert.equal(ev(rt,'checkFillAuto(q3,"abc")'),true);
 assert.equal(ev(rt,'checkFillAuto(q1,"土壤")'),false);
});
test("option shuffle is deterministic and preserves correct answer mapping",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();DB.settings.shuffleOptions=true;q={id:"q1",type:"multiple",stem:"s",options:["甲","乙","丙","丁"],answer:[0,2]};');
 const order=Array.from(ev(rt,'displayOrder(q)'));
 assert.deepEqual(order.slice().sort((a,b)=>a-b),[0,1,2,3]);
 assert.deepEqual(Array.from(ev(rt,'displayOrder(q)')),order);
 const ans=ev(rt,'displayAnswerText(q)');
 assert.equal(ans.length,2);
 for(const ch of ans){const pos=ch.charCodeAt(0)-65;assert.ok([0,2].includes(order[pos]));}
 ev(rt,'DB.settings.shuffleOptions=false;');
 assert.deepEqual(Array.from(ev(rt,'displayOrder(q)')),[0,1,2,3]);
 assert.equal(ev(rt,'displayAnswerText(q)'),"AC");
});
test("reset single question keeps notes and favs",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q1",type:"single",stem:"s",options:["a","b"],answer:[0]}]};var st=bs("b");st.results.q1="wrong";st.picks.q1=[1];st.wrong=["q1"];st.wrongCnt.q1=2;st.srs.q1={lv:0,streak:0};st.notes.q1="笔记";st.fav.push("q1");S={bankId:"b",list:B.questions,idx:0,mode:"sequence",picked:[[1]],status:["wrong"],showAnswer:false,exam:null};window.CURRENT_SCREEN="screenQuiz";');
 ev(rt,'resetSingleQuestion("b","q1")');
 assert.equal(ev(rt,"bs('b').results.q1"),undefined);
 assert.equal(ev(rt,"bs('b').picks.q1"),undefined);
 assert.equal(ev(rt,"bs('b').wrong.length"),0);
 assert.equal(ev(rt,"bs('b').notes.q1"),"笔记");
 assert.ok(ev(rt,"bs('b').fav.includes('q1')"));
 assert.equal(ev(rt,"S.status[0]"),null);
});
test("backup merge keeps reports and deletions",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();DB.reports=[{id:"r1",note:"a"}];DB.deletions={x:["q2"]};');
 const merged=ev(rt,'mergeBackup(DB,{banks:{},reports:[{id:"r1",note:"a"},{id:"r2",note:"b"}],deletions:{x:["q2","q3"],y:["q1"]}})');
 assert.equal(merged.reports.length,2);
 assert.deepEqual(Array.from(merged.deletions.x),["q2","q3"]);
 assert.deepEqual(Array.from(merged.deletions.y),["q1"]);
});
test("saving is throttled but the first write and forced flush still land",async()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();DB.banks={a:{results:{q1:"right"}}};saveDB()');
 assert.equal(JSON.parse(rt.store.quizstore_data_v2).banks.a.results.q1,"right");   // 首次立即落盘
 ev(rt,'bs("a").results.q2="right";saveDB();bs("a").results.q3="right";saveDB();');
 assert.equal(JSON.parse(rt.store.quizstore_data_v2).banks.a.results.q2,undefined);  // 短时间内不再逐次写
 await new Promise(r=>setTimeout(r,450));
 const saved=JSON.parse(rt.store.quizstore_data_v2);
 assert.equal(saved.banks.a.results.q2,"right");                                    // 合并成一次写入
 assert.equal(saved.banks.a.results.q3,"right");
 ev(rt,'bs("a").results.q4="right";saveDB();flushDB();');
 assert.equal(JSON.parse(rt.store.quizstore_data_v2).banks.a.results.q4,"right");    // 退出前强制 flush
});
test("exam countdown follows the deadline instead of ticking down",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q1"},{id:"q2"}]};S={bankId:"b",list:B.questions,idx:0,mode:"exam",picked:[null,null],status:[null,null],showAnswer:false,exam:{remaining:120,total:120,sec:60,endAt:Date.now()+60000},recorded:false};');
 ev(rt,"tickExam()");assert.equal(ev(rt,"S.exam.remaining"),60);     // 按 endAt 算，不是 119
 ev(rt,"S.exam.endAt=Date.now()+20000;tickExam()");assert.equal(ev(rt,"S.exam.remaining"),20);
});
test("reading all banks is cached until the data changes",async()=>{
 const rt=makeRuntime();let calls=0;
 const inner=rt.ctx.fetch;rt.ctx.fetch=async(u)=>{calls++;return inner(u);};
 await ev(rt,"loadAllBanks().then(l=>{window.L1=l;return l.length})");
 const afterFirst=calls;
 await ev(rt,"loadAllBanks().then(l=>{window.L2=l;return l.length})");
 assert.equal(calls,afterFirst);            // 第二次读全库不再解析/请求
 assert.equal(ev(rt,"window.L1===window.L2"),true);
 await ev(rt,"invalidateAllBanks();loadAllBanks().then(l=>{window.L3=l;return l.length})");
 assert.equal(ev(rt,"window.L1===window.L3"),false);      // 题库/编辑变动后重新构建
});
test("localStorage keeps only the most recent bank payloads",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();bankCachePut("a",{bankId:"a",questions:[]});bankCachePut("b",{bankId:"b",questions:[]});bankCachePut("c",{bankId:"c",questions:[]});');
 assert.equal(ev(rt,"bankCacheIds().length"),3);                                   // 缓存编号一个不丢
 const payloads=Object.keys(rt.store).filter(k=>k.startsWith("quizstore_bank_v2:"));
 assert.equal(payloads.length,2);                                                  // 原文只留最近 2 个
 assert.deepEqual(Array.from(ev(rt,"bankLsIds()")),["c","b"]);
});
test("search index is cached and follows note edits",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q",type:"single",stem:"土壤分类",options:["甲"],answer:[0]}]};');
 assert.equal(ev(rt,"bankHays('b',B.questions,bs('b'))[0].includes('土壤')"),true);
 assert.equal(ev(rt,"bankHays('b',B.questions,bs('b'))[0].includes('黏土')"),false);
 ev(rt,'bs("b").notes.q="黏土判断";touchHayText();');
 assert.equal(ev(rt,"bankHays('b',B.questions,bs('b'))[0].includes('黏土')"),true);
});
test("drill answers only update mastery when the setting is on",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q",type:"single",stem:"s",options:["a","b"],answer:[0]}]};S={bankId:"b",list:B.questions.slice(),idx:0,mode:"wrong",picked:[null],status:[null],showAnswer:false,exam:null,drill:true,myAns:{}};q=B.questions[0]');
 ev(rt,"updateResult(q,false)");
 assert.equal(ev(rt,"bs('b').wrong.length"),0);          // 默认：连错题本都不写
 ev(rt,"DB.settings.drillSrs=true;updateResult(q,false)");
 assert.equal(ev(rt,"bs('b').wrong.includes('q')"),true);
 assert.equal(ev(rt,"bs('b').results.q"),undefined);    // 已做题数/正确率仍然不动
 assert.equal(ev(rt,"bs('b').doneAt.q"),undefined);
});
test("due counter matches the review schedule",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();var st=bs("b");st.wrong=["a","b","c"];st.srs={a:{lv:1,streak:1,next:Date.now()-1000},b:{lv:2,streak:2,next:Date.now()+864e5}};');
 assert.equal(ev(rt,"dueCount('b')"),2);   // a 到期，c 没有排期也算到期
});

// 同步码 v2：满进度从 35 万字符压到一万以内，换手机不用再拖着大段 base64 选不动
test("sync code packs progress compactly and round-trips",async()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();var st=bs("zwbh");for(var i=1;i<=200;i++){var q="zwbh-"+i;st.results[q]=i%3?"right":"wrong";st.doneAt[q]=Date.now()-i*36e5;if(i%4===0){st.wrong.push(q);st.wrongCnt[q]=1+i%3;st.srs[q]={lv:2,streak:1,next:Date.now()+i*864e5};}if(i%9===0)st.notes[q]="笔记"+i;st.picks[q]=[0,1];}st.lastPos.sequence="zwbh-7";st.fav=["zwbh-3"];st.myAns["zwbh-5"]="我自己写的";bs("b2").results["x-甲"]="wrong";bs("b2").wrong=["x-甲","77"];DB.runs=[{id:"r1",at:Date.now(),bankId:"zwbh",mode:"exam",done:5,right:4,total:5}];');
 const code=await ev(rt,"encodeSync(backupPayload())");
 assert.match(code,/^YQ2/);
 const back=await ev(rt,"decodeSync("+JSON.stringify(code)+")");
 assert.equal(back.version,2);
 assert.equal(back.banks.zwbh.results["zwbh-2"],"right");
 assert.equal(back.banks.zwbh.results["zwbh-3"],"wrong");
 assert.equal(back.banks.zwbh.results["zwbh-4"],"right");
 assert.equal(back.banks.zwbh.wrong.length,50);
 assert.equal(back.banks.zwbh.wrongCnt["zwbh-4"],1+4%3);
 assert.equal(back.banks.zwbh.srs["zwbh-4"].lv,2);
 assert.ok(Math.abs(back.banks.zwbh.srs["zwbh-4"].next-(Date.now()+4*864e5))<36e5,"复习排期只保留到分钟");
 assert.equal(back.banks.zwbh.notes["zwbh-9"],"笔记9");
 assert.equal(back.banks.zwbh.myAns["zwbh-5"],"我自己写的");
 assert.deepEqual(Array.from(back.banks.zwbh.picks["zwbh-4"]),[0,1]);
 assert.equal(back.banks.zwbh.lastPos.sequence,"zwbh-7");
 assert.equal(ev(rt,"dateKey("+back.banks.zwbh.doneAt["zwbh-9"]+")"),ev(rt,"dateKey(Date.now()-9*36e5)"),"按时区还原成同一天");
 assert.equal(back.banks.b2.results["x-甲"],"wrong");
 assert.deepEqual(Array.from(back.banks.b2.wrong),["x-甲","77"]);
 assert.equal(back.runs.length,1);
 const legacy=ev(rt,"btoa(unescape(encodeURIComponent(JSON.stringify(backupPayload()))))");
 assert.ok(code.length<legacy.length*0.4,"v2 "+code.length+" 应明显小于 v1 "+legacy.length);
});
test("sync code uses gzip when the browser supports it",async(t)=>{
 if(typeof CompressionStream==="undefined"||typeof DecompressionStream==="undefined"){t.skip("当前 Node 没有 CompressionStream");return;}
 const rt=makeRuntime();
 rt.ctx.CompressionStream=CompressionStream;rt.ctx.DecompressionStream=DecompressionStream;rt.ctx.Blob=Blob;rt.ctx.Response=Response;
 ev(rt,'DB=defaultDB();var st=bs("zwbh");for(var i=1;i<=300;i++){var q="zwbh-"+i;st.results[q]=i%3?"right":"wrong";st.doneAt[q]=Date.now()-i*6e4;}');
 const code=await ev(rt,"encodeSync(backupPayload())");
 assert.match(code,/^YQ2G-/);
 const back=await ev(rt,"decodeSync("+JSON.stringify(code)+")");
 assert.equal(back.banks.zwbh.results["zwbh-2"],"right");
 assert.equal(back.banks.zwbh.results["zwbh-3"],"wrong");
});
test("sync code rejects broken input and still reads legacy base64",async()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();bs("b").results.q="right";');
 const legacy=Buffer.from(JSON.stringify({banks:{b:{results:{q:"right"}},custom:[]}}),"utf8").toString("base64");
 const d=await ev(rt,"decodeSync("+JSON.stringify(legacy)+")");
 assert.equal(d.banks.b.results.q,"right");
 await assert.rejects(ev(rt,'decodeSync("YQ2-AQID")'),/同步码|版本/);
 await assert.rejects(ev(rt,'decodeSync("hello")'));
});
test("export file names are user editable and sanitized",()=>{
 const rt=makeRuntime();
 assert.equal(ev(rt,'sanitizeFileName("错题/报告*","错题报告",".txt")'),"错题报告.txt");
 assert.equal(ev(rt,'sanitizeFileName("   ","默认",".json")'),"默认.json");
 assert.equal(ev(rt,'sanitizeFileName("备份.JSON",".json")'),"备份.JSON");
 assert.equal(ev(rt,'sanitizeFileName("../课程笔记","导出",".txt")'),"课程笔记.txt");   // 去掉开头的点，避免变成路径
 assert.equal(ev(rt,'sanitizeFileName("a".repeat(200),"默认",".txt").length'),84);   // 名字截到 80 字符再加扩展名
 assert.match(fs.readFileSync(path.join(ROOT,"app.js"),"utf8"),/askFileName\("导出备份"/);
 assert.match(fs.readFileSync(path.join(ROOT,"app.js"),"utf8"),/askFileName\(\"导出全部题库\"/);
});
test("settings opens on a data backup card that also reaches sync",()=>{
 const html=fs.readFileSync(path.join(ROOT,"index.html"),"utf8");
 for(const id of ["btnBackupTop","btnRestoreTop","btnSyncTop"])assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(html,/数据备份与同步/);
 const app=fs.readFileSync(path.join(ROOT,"app.js"),"utf8");
 for(const id of ["btnBackupTop","btnRestoreTop","btnSyncTop"])assert.ok(app.includes('"#'+id+'"'),id+" 未在 app.js 里接线");
});

test("update notice blocks first open until acknowledged",async()=>{
 const rt=makeRuntime();
 const log=JSON.parse(fs.readFileSync(path.join(ROOT,"data","changelog.json"),"utf8")).entries;
 const top=log.slice().sort((a,b)=>(b.date+(b.time||"")).localeCompare(a.date+(a.time||"")))[0];
 rt.ctx.document.body.appendChild=function(x){this._last=x;};
 assert.equal(await ev(rt,"checkNotice()"),"shown");
 const html=rt.ctx.document.body._last.innerHTML;
 assert.ok(html.includes(top.title),"公告标题应是最新一条");
 assert.ok(top.notes.every(n=>html.includes(n.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])))),"公告应列出最新一条的全部要点");
 assert.match(html,/id="noticeOk"/);assert.match(html,/我知道了/);
 assert.match(html,/id="noticeAll"/);
 rt.store[ev(rt,'LS_NOTICE')]=ev(rt,"noticeKey("+JSON.stringify(top)+")");
 assert.equal(await ev(rt,"checkNotice()"),"seen","确认过同一条就不再弹");
 rt.store[ev(rt,'LS_NOTICE')]="2000-01-01 00:00";
 assert.equal(await ev(rt,"checkNotice()"),"shown","有新条目就再弹");
 rt.ctx.fetch=async()=>({ok:false,json:async()=>({})});
 assert.equal(await ev(rt,"checkNotice()"),"miss","没网时静默放行，不挡着刷题");
 assert.match(APP,/checkNotice\(\)\.then\(\(\)=>checkApkUpdate\(\)\)/, "init 里公告先于版本检查");
 assert.match(APP,/noticeOverlay"\)return true/, "返回键不该关掉公告");
});

test("exports go through the app shell bridge when the native shell is present",()=>{
 const rt=makeRuntime();
 ev(rt,'shellCalls=[];window.AppShell={saveText:function(n,t){shellCalls.push({name:n,text:t});return "下载/Yuhan/"+n;}};downloadText("错题报告.txt","题1");');
 assert.equal(ev(rt,"shellCalls.length"),1);
 assert.equal(ev(rt,"shellCalls[0].name"),"错题报告.txt");
 assert.equal(ev(rt,"shellCalls[0].text"),"题1");
 assert.equal(ev(rt,'exportMsg("错题报告.txt")'),"已保存到 下载/Yuhan/错题报告.txt");
 // 桥里写失败（返回空串）必须说清楚，不能假装导出成功
 ev(rt,'window.AppShell={saveText:function(){return "";}};downloadText("a.txt","x");');
 assert.match(ev(rt,'exportMsg("a.txt")'),/写不进下载目录/);
});
test("without the shell exports still fall back to a blob download",()=>{
 const rt=makeRuntime();
 assert.equal(ev(rt,'downloadText("备份.txt","x");exportMsg("备份.txt")'),"已导出 备份.txt");
 assert.match(fs.readFileSync(path.join(ROOT,"app.js"),"utf8"),/typeof api\.saveText==="function"/);
});
test("exam countdown turns the remaining backlog into a daily quota",()=>{
 const rt=makeRuntime();
 const d=new Date();d.setDate(d.getDate()+9);
 const iso=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
 ev(rt,'DB=defaultDB();DB.settings.examDate="'+iso+'";DB.banks.b={results:{q1:"right",q2:"wrong"},wrong:["q2","q3"]};');
 assert.ok(ev(rt,"examPlan().daysLeft")>0);
 assert.equal(ev(rt,"examPlan().remaining"),2);            // 不知道题库总量时只算错题
 assert.equal(ev(rt,"examPlan().known"),false);
 // 题库总量记下来之后，没做过的题也要算进去（10 - 已做 2 + 错题 2）
 ev(rt,'localStorage.setItem("quizstore_bankcounts",JSON.stringify({b:10}));');
 assert.equal(ev(rt,"examPlan().remaining"),10);
 assert.equal(ev(rt,"examPlan().known"),true);
 assert.equal(ev(rt,"examPlan().perDay"),ev(rt,"Math.ceil(examPlan().remaining/examPlan().daysLeft)"));
 ev(rt,'DB.settings.examDate="";');
 assert.equal(ev(rt,"examPlan()"),null);
 ev(rt,'DB.settings.examDate="明年";');
 assert.equal(ev(rt,"examPlan()"),null);                   // 格式不对不能当成考试日期
});
test("wrong answers can be tagged with a reason, and the tag clears on mastery",()=>{
 const rt=makeRuntime();
 ev(rt,'DB=defaultDB();B={bankId:"b",title:"b",questions:[{id:"q",type:"single",stem:"s",options:["a","b"],answer:[0]}]};S={bankId:"b",list:B.questions.slice(),idx:0,mode:"sequence",picked:[[1]],status:["wrong"],showAnswer:false,exam:null};bs("b").wrong=["q"];bs("b").wrongCnt={q:1};');
 const chips=ev(rt,'reasonChips(B.questions[0],bs("b"))');
 assert.match(chips,/概念没懂/);
 assert.match(chips,/data-r="concept"/);
 ev(rt,'bs("b").reason.q="concept"');
 assert.equal(ev(rt,'reasonLabel(bs("b").reason.q)'),"概念没懂");
 assert.match(ev(rt,'reasonChips(B.questions[0],bs("b"))'),/reason-chip on/);   // 已选的标签要亮着
 for(let i=0;i<3;i++)ev(rt,"updateResult(B.questions[0],true)");
 assert.equal(ev(rt,'bs("b").reason.q'),undefined);          // 掌握了就连错因一起清掉
});
test("paper export keeps stems and answers in separate halves",()=>{
 const rt=makeRuntime();
 ev(rt,'q={type:"multiple",options:["甲","乙","丙"],answer:[0,2]};');
 assert.equal(ev(rt,"paperAnswer(q)"),"A、C　甲；丙");
 ev(rt,'q={type:"fill",answer:"土壤三相"};');
 assert.equal(ev(rt,"paperAnswer(q)"),"土壤三相");
 const app=fs.readFileSync(path.join(ROOT,"app.js"),"utf8");
 assert.match(app,/async function exportPaper/);
 assert.match(app,/btnPaperWrong/);
 assert.match(app,/btnPaperAll/);
 const html=fs.readFileSync(path.join(ROOT,"index.html"),"utf8");
 assert.match(html,/id="btnPaperWrong"/);
 assert.match(html,/id="btnPaperAll"/);
 assert.match(html,/id="examDateInput"/);
});
test("stats heatmap covers four weeks and has dark-mode colours",()=>{
 const app=fs.readFileSync(path.join(ROOT,"app.js"),"utf8");
 assert.match(app,/HEAT_DAYS=28/);
 assert.match(app,/heat-c/);
 assert.doesNotMatch(app,/<h4 class="stat-h">近 7 天/);
 const css=fs.readFileSync(path.join(ROOT,"style.css"),"utf8");
 for(const sel of [".heat-grid",".heat-c4",".reason-chip",".reason-chip.on",".plan-box"])assert.ok(css.includes(sel),sel+" missing");
 for(const sel of ["body.dark .heat-c4","body.dark .reason-chip","body.dark .plan-line"])assert.ok(css.includes(sel),sel+" missing dark override");
});
