import * as P from "./platform.js";
/* ================= helpers ================= */
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const key = d => { const x=new Date(d); return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0"); };
const todayKey = () => key(new Date());
const parseKey = k => { const [y,m,d]=k.split("-").map(Number); return new Date(y,m-1,d); };
const addDays = (k,n) => { const d=parseKey(k); d.setDate(d.getDate()+n); return key(d); };
const addMonths = (k,n) => { const d=parseKey(k); const day=d.getDate(); d.setDate(1); d.setMonth(d.getMonth()+n); const dim=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(); d.setDate(Math.min(day,dim)); return key(d); };
const monthOf = k => k.slice(0,7);
const shiftMonth = (mk,n) => { const [y,m]=mk.split("-").map(Number); const d=new Date(y,m-1+n,1); return key(d).slice(0,7); };
const daysInMonth = mk => { const [y,m]=mk.split("-").map(Number); return new Date(y,m,0).getDate(); };
const uid = () => Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const num = v => { const n=parseFloat(v); return isFinite(n)?n:0; };
const fmtDay = k => parseKey(k).toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"});
const fmtShort = k => parseKey(k).toLocaleDateString("en-IN",{day:"numeric",month:"short"});
const fmtMonth = mk => { const [y,m]=mk.split("-").map(Number); return new Date(y,m-1,1).toLocaleDateString("en-IN",{month:"long",year:"numeric"}); };
const rs = n => (n<0?"−":"")+"₹"+Math.round(Math.abs(n)).toLocaleString("en-IN");
const n0 = n => Math.round(n).toLocaleString("en-IN");
const TAG_COLORS = ["#1F6B57","#2874B3","#B4501B","#8A4FB0","#B08A12","#C2416B","#3C8C8C","#6B7280"];
const MEALS = ["Breakfast","Lunch","Dinner","Snacks"];
const MODES = ["UPI","Cash","Card"];
const PRIOS = ["urgent","high","medium","low"];
const PRIO_LABEL = {urgent:"Urgent",high:"High",medium:"Medium",low:"Low"};
const CTYPES = ["Loan","EMI","Owed to someone","Owed to me","Commitment"];

const ACT_TYPES = ["Focus","Work","Family","Friends","Travel","Errand","Meal","Break","Personal"];
const DEFAULTS = {
  goals:{water:4, bottleMl:1000, waterV:2, sleepH:8, bedT:"23:00", wakeT:"07:00", kcal:2200, protein:120, steps:8000, weight:null},
  tags:[
    {id:"t-food",name:"Food",color:TAG_COLORS[0],limit:null},{id:"t-groc",name:"Groceries",color:TAG_COLORS[6],limit:null},
    {id:"t-travel",name:"Transport",color:TAG_COLORS[1],limit:null},{id:"t-bills",name:"Bills",color:TAG_COLORS[4],limit:null},
    {id:"t-rent",name:"Rent",color:TAG_COLORS[7],limit:null},{id:"t-shop",name:"Shopping",color:TAG_COLORS[3],limit:null},
    {id:"t-health",name:"Health",color:TAG_COLORS[5],limit:null},{id:"t-fun",name:"Fun",color:TAG_COLORS[2],limit:null},
    {id:"t-salary",name:"Salary",color:TAG_COLORS[0],limit:null}
  ],
  forLists:{Personal:["Home","Health","Family"], Professional:["Work"]},
  todoTags:["Calls","Errands"],
  exercises:[],
  habits:[{id:"h-food",name:"Good food"},{id:"h-nosmoke",name:"No smoking"},{id:"h-nodrink",name:"No drinking"},{id:"h-walk",name:"Walked"},{id:"h-gym",name:"Gym"}],
  schedTypes:["Meeting","Work","Personal","Gym","Travel","Focus"]
};

/* ================= state + store ================= */
const S = { settings: structuredClone(DEFAULTS), days:{}, money:{}, todos:{}, commitments:{}, schedule:{}, journal:{}, focus:{}, brain:{} };
let db = null, mode = "loading", downloads = null;
const LS_KEY = "abhios-local-v2";
const queue = {};

function settings(){ return S.settings; }
function mergeSettings(d){ const s = {...structuredClone(DEFAULTS), ...(d||{})}; s.goals = {...DEFAULTS.goals, ...(d&&d.goals||{})}; s.forLists = {...DEFAULTS.forLists, ...(d&&d.forLists||{})}; ACT_TYPES.forEach(t=>{ if(!s.schedTypes.includes(t)) s.schedTypes=[...s.schedTypes,t]; }); if(!(d&&d.goals&&d.goals.waterV===2)){ s.goals.water=4; s.goals.waterV=2; if(!(d&&d.goals&&d.goals.bottleMl)) s.goals.bottleMl=1000; } return s; }
const bml=()=>num(settings().goals.bottleMl)||1000;
const litres=n=>(n*bml()/1000).toFixed(2).replace(/\.?0+$/,"")+" L";
const bottleTxt=()=>`1 bottle = ${bml()>=1000?litres(1):bml()+" ml"}`;
function saveSettings(){ put("settings/main", S.settings, 300); render(); }

function day(k){ return S.days[k] || {date:k}; }
function mutDay(k, fn){ const d = structuredClone(day(k)); d.date=k; d.meals ||= []; d.gym ||= []; fn(d); S.days[k]=d; put("days/"+k, d); render(); }
function setDoc(coll, obj){ S[coll][obj.id] = obj; put(coll+"/"+obj.id, obj, 150); render(); }
function delDoc(coll, id){ const o = S[coll][id]; delete S[coll][id]; put(coll+"/"+id, null, 0); render(); return o; }


/* ================= offline copy + outbox =================
   A copy of your data lives on this device (IndexedDB). The app opens from it instantly and keeps working
   when the database is asleep or the network drops; changes made meanwhile wait in an outbox and sync later. */
const IDB = (()=>{ let p=null; const open=()=>p||(p=new Promise((res,rej)=>{ try{ const r=indexedDB.open("abhios",1); r.onupgradeneeded=()=>r.result.createObjectStore("kv"); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }catch(e){ rej(e); } }));
  const tx=(mode,fn)=>open().then(d=>new Promise((res,rej)=>{ const t=d.transaction("kv",mode), st=t.objectStore("kv"), r=fn(st); t.oncomplete=()=>res(r&&r.result); t.onerror=()=>rej(t.error); }));
  return { get:k=>tx("readonly",st=>st.get(k)).catch(()=>null), set:(k,v)=>tx("readwrite",st=>st.put(v,k)).catch(()=>{}), del:k=>tx("readwrite",st=>st.delete(k)).catch(()=>{}) }; })();
const COLLS=["days","money","todos","commitments","schedule","journal","focus","brain"];
let OFFLINE=false, OUTBOX={}, cacheTimer=null;
function saveCache(){ clearTimeout(cacheTimer); cacheTimer=setTimeout(()=>{ if(!SESSION) return; const snap={user:{id:SESSION.user.id,email:SESSION.user.email,user_metadata:SESSION.user.user_metadata||{}},at:Date.now(),settings:S.settings}; COLLS.forEach(c=>snap[c]=S[c]); IDB.set("snap",snap); }, 1500); }
async function loadCache(){ const snap=await IDB.get("snap"); if(!snap) return null; COLLS.forEach(c=>{ if(snap[c]) S[c]=snap[c]; }); if(snap.settings) S.settings=mergeSettings(snap.settings); return snap; }
async function loadOutbox(){ OUTBOX=(await IDB.get("outbox"))||{}; }
function saveOutbox(){ IDB.set("outbox",OUTBOX); }
function setOffline(on){ if(OFFLINE===on && !on) return; OFFLINE=on; const n=Object.keys(OUTBOX).length;
  setStatus(on?`Can't reach your database right now. You're seeing the copy saved on this device${n?`, and ${n} change${n===1?"":"s"} will sync when it's back`:""}.`:null); }
let outboxBusy=false;
async function flushOutbox(){
  if(outboxBusy||!db||!Object.keys(OUTBOX).length) return; outboxBusy=true;
  try{ for(const path of Object.keys(OUTBOX)){ const job=OUTBOX[path]; job.del?await db.doc(path).delete():await db.doc(path).set(job.data); delete OUTBOX[path]; saveOutbox(); }
    if(OFFLINE){ setOffline(false); } toast("Back online. Your changes are saved."); }
  catch(e){ setOffline(true); }
  outboxBusy=false;
}
setInterval(()=>{ if(mode!=="db") return; if(Object.keys(OUTBOX).length) flushOutbox(); else if(OFFLINE) probeOnline(); }, 20000);
addEventListener("online",()=>{ flushOutbox(); probeOnline(); });
async function probeOnline(){ try{ const r=await P.sb.from("docs").select("path").limit(1); if(r.error) throw r.error; if(OFFLINE){ setOffline(false); location.reload(); } }catch(e){} }

function put(path, data, delay=350){
  if (mode === "cache"){ OUTBOX[path]=data===null?{del:true}:{data:structuredClone(data)}; saveOutbox(); saveCache(); setOffline(true); return; }
  if (mode !== "db"){ saveLocal(); return; }
  const q = queue[path] || (queue[path] = {});
  q.next = data===null ? {del:true} : {data:structuredClone(data)};
  clearTimeout(q.timer); q.timer = setTimeout(()=>flush(path), delay);
}
async function flush(path){
  const q = queue[path]; if (!q || q.inflight || !q.next) return;
  const job = q.next; q.next = null; q.inflight = true;
  const run = () => job.del ? db.doc(path).delete() : db.doc(path).set(job.data);
  try { await run(); }
  catch(e){
    let ok=false;
    if (e && e.code==="unavailable"){ await new Promise(r=>setTimeout(r,700+Math.random()*700)); try{ await run(); ok=true; }catch(e2){} }
    if(!ok){ OUTBOX[path]=job.del?{del:true}:{data:job.data}; saveOutbox(); setOffline(true); }
  }
  q.inflight = false;
  if (q.next) flush(path); else delete queue[path];
}
function saveErr(e){
  if (e && e.code==="quota_exceeded") return "Storage is full. Delete some old entries and try again.";
  if (e && e.code==="invalid_argument") return "This view can't save. Open abhiOS signed in as its owner.";
  return "Couldn't save that change. Check your connection and try again.";
}
function saveLocal(){ try{ localStorage.setItem(LS_KEY, JSON.stringify({settings:S.settings,days:S.days,money:S.money,todos:S.todos,commitments:S.commitments,schedule:S.schedule,journal:S.journal})); }catch(e){} }
function loadLocal(){ try{ const j=JSON.parse(localStorage.getItem(LS_KEY)||"null"); if(j){ S.days=j.days||{}; S.money=j.money||{}; S.todos=j.todos||{}; S.commitments=j.commitments||{}; S.schedule=j.schedule||{}; S.journal=j.journal||{}; S.settings=mergeSettings(j.settings); } }catch(e){} }

function applyColl(name, snap){
  const target = S[name], prefix = name+"/";
  const keep = {};
  for (const id in target) if (queue[prefix+id] && queue[prefix+id].next && !queue[prefix+id].next.del) keep[id]=target[id];
  for (const k in target) delete target[k];
  snap.docs.forEach(d => { target[d.id] = d.data(); });
  Object.assign(target, keep);
  for (const p in queue) if (p.startsWith(prefix) && queue[p].next && queue[p].next.del) delete target[p.slice(prefix.length)];
}

let SESSION=null;
let BOOTED=false;
async function init(){
  if(BOOTED) return;
  let snap=null; try{ snap=await loadCache(); await loadOutbox(); }catch(e){}
  try{ SESSION = await Promise.race([P.getSession(), new Promise((_,rej)=>setTimeout(()=>rej(new Error("timeout")), snap?5000:15000))]); }catch(e){ SESSION=null; }
  if(!SESSION && snap && snap.user && P.hasStoredSession()){
    // signed in before, but the auth server can't be reached (database paused or offline): open the saved copy
    SESSION={user:snap.user}; BOOTED=true; $("#login").hidden=true; $("#app").hidden=false; mode="cache"; route(); setOffline(true);
    const retry=setInterval(async()=>{ try{ const s2=await P.getSession(); if(s2){ clearInterval(retry); location.reload(); } }catch(e){} }, 20000);
    return;
  }
  if(!SESSION){ showLogin(); return; }
  BOOTED=true;
  $("#login").hidden=true; $("#app").hidden=false;
  P.captureGoogleToken(SESSION);
  route();
  downloads = P.downloads;
  SAMPLE = P.makeSample();
  MCP = P.makeMcp();
  db = P.makeDb(SESSION.user.id);
  mode = "db";
  if(!snap) setStatus("Loading your data…");
  const need = 9; let got = 0;
  const slow = setTimeout(()=>{ if(snap) setOffline(true); else setStatus("Can't reach your data yet. If this keeps happening, your Supabase project may be paused: open supabase.com and press Restore."); }, snap?4000:10000);
  const fail = e => { clearTimeout(slow); console.error(e); if(snap) setOffline(true); else setStatus("Can't reach your database. If your Supabase project is paused, open supabase.com and press Restore, then reopen the app."); };
  const once = fn => { let seen=false; return s => { fn(s); if(!seen){ seen=true; if(++got>=need){ clearTimeout(slow); setStatus(null); OFFLINE=false; flushOutbox(); rollover(); setTimeout(()=>{ if(settings().gcalOn) syncGcal(false); }, 1500); } } render(); }; };
  db.doc("settings/main").onSnapshot(once(s => { if(!queue["settings/main"]) S.settings = mergeSettings(s.exists ? s.data() : null); }), fail);
  db.collection("days").orderBy("date","desc").limit(3000).onSnapshot(once(q => applyColl("days", q)), fail);
  db.collection("money").orderBy("date","desc").limit(5000).onSnapshot(once(q => applyColl("money", q)), fail);
  db.collection("todos").limit(5000).onSnapshot(once(q => applyColl("todos", q)), fail);
  db.collection("commitments").limit(500).onSnapshot(once(q => applyColl("commitments", q)), fail);
  db.collection("schedule").orderBy("date","desc").limit(5000).onSnapshot(once(q => applyColl("schedule", q)), fail);
  db.collection("journal").orderBy("date","desc").limit(5000).onSnapshot(once(q => applyColl("journal", q)), fail);
  db.collection("focus").orderBy("date","desc").limit(5000).onSnapshot(once(q => applyColl("focus", q)), fail);
  db.collection("brain").limit(5000).onSnapshot(once(q => applyColl("brain", q)), fail);
  if("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(()=>{});
}
function showLogin(){
  $("#app").hidden=true; const l=$("#login"); l.hidden=false;
  l.innerHTML=`<div class="login"><section class="card"><img class="logo" src="/icons/icon-192.png" alt=""><h1>abhiOS</h1><p class="muted mt0">Fitness, money, to-dos, schedule, journal and habits in one calm place.</p>
    <button class="gbtn" id="g-in"><svg viewBox="0 0 24 24"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"/></svg>Continue with Google</button>
    <p class="tiny muted mt0">Signing in with Google also lets abhiOS read your Google Calendar so meetings show up in Schedule. It never changes your calendar.</p></section></div>`;
  $("#g-in").onclick=()=>P.signInWithGoogle();
}
// Only react to a real sign-in from the login screen (supabase also fires SIGNED_IN when it restores a saved session).
P.sb.auth.onAuthStateChange((ev, s)=>{ if(s) SESSION=s;
  if(ev==="SIGNED_IN" && s && !BOOTED && !$("#login").hidden){ setTimeout(init, 0); }
  if(ev==="SIGNED_OUT"){ SESSION=null; showLogin(); } });

/* ---------- settings sheet ---------- */
async function settingsSheet(){
  const ps=await P.pushStatus().catch(()=>"unsupported");
  const standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone;
  const pushTxt={on:"On. You'll get to-do and meeting reminders on this device.",off:"Off on this device.",denied:"Blocked. Allow notifications for abhiOS in your phone or browser settings.",unsupported:standalone?"Not supported on this device.":"Add abhiOS to your home screen first, then turn this on (iPhone needs iOS 16.4 or later)."}[ps];
  sheet("Settings", `<div class="stack">
    <div class="set-row"><div class="grow"><strong>Account</strong><div class="small muted">${esc(SESSION.user.email||"")}</div></div><button class="btn ghost sm" id="st-out">Sign out</button></div>
    <div class="set-row"><div class="grow"><strong>Reminders</strong><div class="small muted">${esc(pushTxt)}</div></div>${ps==="on"?`<button class="btn ghost sm" id="st-ptest">Test</button><button class="btn ghost sm" id="st-poff">Turn off</button>`:ps==="off"?`<button class="btn sm" id="st-pon">Turn on</button>`:""}</div>
    <div class="set-row"><div class="grow"><strong>Telegram bot</strong><div class="small muted" id="st-tg-t">Checking…</div></div><div class="row" id="st-tg-b"></div></div>
    <div class="set-row"><div class="grow"><strong>Google Calendar</strong><div class="small muted" id="st-gc-t">${GC.state==="err"?`<span class="danger-t">${esc(GC.msg)}</span>`:settings().gcalOn?`Connected. Syncs when you open the app and every 30 minutes.${GC.at?` Last sync ${fmtTime(nowHMof(GC.at))}.`:""}`:"Not synced yet."}</div></div><div class="row"><button class="btn ghost sm" id="st-gc-sync">Sync now</button><button class="btn ghost sm" id="st-gc-re">Reconnect</button></div></div>
    <div class="set-row"><div class="grow"><strong>Your data</strong><div class="small muted">Download a full backup, or import one (for example from the old claude.ai version).</div></div><button class="btn ghost sm" id="st-exp">Export</button><label class="btn ghost sm" style="cursor:pointer">Import<input type="file" id="st-imp" accept="application/json,.json" hidden></label></div>
    <div class="set-row"><div class="grow"><strong>Install on your phone or iPad</strong><div class="small muted">iPhone/iPad: open in Safari, tap Share, then "Add to Home Screen". Android: Chrome menu, then "Install app". Laptop: the install icon in the address bar.</div></div></div>
  </div>`, (root,close)=>{
    $("#st-out",root).onclick=()=>P.signOut();
    $("#st-gc-re",root).onclick=()=>P.signInWithGoogle();
    $("#st-gc-sync",root).onclick=async e=>{ const b=e.currentTarget, t=$("#st-gc-t",root); busy(b,true,"…"); await syncGcal(true); busy(b,false);
      t.innerHTML=GC.state==="err"?`<span class="danger-t">${esc(GC.msg)}</span> Tap Reconnect to sign in to Google again.`:`${esc(GC.msg)}. Synced just now.`; };
    (async()=>{ const t=$("#st-tg-t",root), b=$("#st-tg-b",root); if(!t) return;
      const paint=r=>{ if(r.linked){ t.textContent=`Connected${r.name?` as ${r.name}`:""}. Chat with the bot to log things. Morning brief at 8 AM is ${r.brief?"on":"off"}.`;
          b.innerHTML=`<button class="btn ghost sm" id="tg-brief">${r.brief?"Brief off":"Brief on"}</button><button class="btn ghost sm" id="tg-off">Disconnect</button>`;
          $("#tg-brief",root).onclick=async()=>{ await P.telegram({action:"brief",on:!r.brief}); r.brief=!r.brief; paint(r); };
          $("#tg-off",root).onclick=async()=>{ await P.telegram({action:"unlink"}); toast("Telegram disconnected"); paint({linked:false}); };
        } else { t.textContent="Log things by chatting with your own Telegram bot, and get reminders there."; b.innerHTML=`<button class="btn sm" id="tg-on">Connect</button>`;
          $("#tg-on",root).onclick=async e=>{ const btn=e.currentTarget; busy(btn,true,"…"); try{ const r2=await P.telegram({}); location.href=r2.url; }catch(err){ busy(btn,false); toast(err&&err.message||"Couldn't connect Telegram"); } }; } };
      try{ paint(await P.telegram({action:"status"})); }catch(e){ t.textContent=e&&e.code==="not_configured"?"Not set up yet: add TELEGRAM_BOT_TOKEN in Vercel, redeploy, then come back here.":"Couldn't check right now."; }
    })();
    const on=$("#st-pon",root); if(on) on.onclick=async()=>{ busy(on,true,"…"); try{ await P.enablePush(); toast("Reminders are on"); close(); }catch(e){ busy(on,false); toast(e&&e.code==="denied"?"Notifications were blocked.":"Couldn't turn on reminders here."); } };
    const off=$("#st-poff",root); if(off) off.onclick=async()=>{ await P.disablePush(); toast("Reminders are off"); close(); };
    const tst=$("#st-ptest",root); if(tst) tst.onclick=async()=>{ try{ await P.testPush(); toast("Test sent"); }catch(e){ toast("Couldn't send a test."); } };
    $("#st-exp",root).onclick=async()=>{ const rows=await db.exportAll(); await P.downloads.save({filename:`abhiOS-backup-${todayKey()}.json`, data:JSON.stringify({app:"abhiOS",version:1,exported:new Date().toISOString(),rows},null,1)}); };
    $("#st-imp",root).onchange=async e=>{ const f=e.target.files[0]; if(!f) return; try{ const j=JSON.parse(await f.text()); const rows=Array.isArray(j)?j:j.rows; if(!Array.isArray(rows)||!rows.every(r=>r&&typeof r.path==="string"&&r.data&&typeof r.data==="object")) throw 0;
        if(!confirmImport(rows.length)) return; await db.importAll(rows); toast(`Imported ${rows.length} items`); close(); setTimeout(()=>location.reload(),600); }catch(err){ toast("That file isn't an abhiOS backup."); } };
  });
}
function confirmImport(n){ return window.confirm(`Import ${n} items? Items with the same date or id will be replaced.`); }
function setStatus(t){ const el=$("#status"); el.hidden=!t; if(t) el.textContent=t; }

/* old v1 settings may hold habits/currency; harmless. */

let toastTimer;
function toast(msg, undo){
  $$(".toast").forEach(t=>t.remove());
  const t=document.createElement("div"); t.className="toast"; t.setAttribute("role","status");
  const s=document.createElement("span"); s.textContent=msg; t.append(s);
  if (undo){ const b=document.createElement("button"); b.textContent="Undo"; b.onclick=()=>{ undo(); t.remove(); }; t.append(b); }
  document.body.append(t); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.remove(), 5000);
}

/* ================= sheet ================= */
function sheet(title, html, mount){
  const scrim=document.createElement("div"); scrim.className="scrim";
  scrim.innerHTML=`<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sheet-grab" aria-hidden="true"></div><div class="sheet-h"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>${html}</div>`;
  document.body.append(scrim);
  document.documentElement.classList.add("locked");
  let closed=false;
  const close=()=>{ if(closed) return; closed=true; document.removeEventListener("keydown",onKey); const done=()=>{ scrim.remove(); if(!$(".scrim")) document.documentElement.classList.remove("locked"); }; if(matchMedia("(prefers-reduced-motion:reduce)").matches) return done(); scrim.classList.add("out"); setTimeout(done,170); };
  const onKey=e=>{ if(e.key==="Escape") close(); };
  document.addEventListener("keydown",onKey);
  scrim.addEventListener("click",e=>{ if(e.target===scrim || e.target.closest("[data-close]")) close(); });
  const root=$(".sheet",scrim);
  mount && mount(root, close);
  const first=root.querySelector("input:not([type=checkbox]),select,textarea"); if(first && matchMedia("(min-width:760px)").matches) first.focus();
  return close;
}
function chipSelect(root, sel, multi, onChange){
  root.querySelector(sel).addEventListener("click",e=>{
    const b=e.target.closest("[data-v]"); if(!b) return;
    const wrap=b.parentElement;
    if(multi){ b.setAttribute("aria-pressed", b.getAttribute("aria-pressed")!=="true"); }
    else { $$("[data-v]",wrap).forEach(x=>x.setAttribute("aria-pressed", x===b)); }
    onChange && onChange(b.dataset.v);
  });
}
const picked = (root, sel) => $$(sel+" [aria-pressed=true]", root).map(b=>b.dataset.v);

/* ================= routing ================= */
const views = {}; let current = "today";
const sub = { fitness:"overview", money:"home", todos:"today", week:"week" };
function route(){
  let h=(location.hash||"").slice(1);
  if(h.startsWith("brain?")){ const add=new URLSearchParams(h.slice(6)).get("add"); if(add) BR.pending=add; h="brain"; try{ history.replaceState(null,"","#brain"); }catch(e){} }
  current = views[h] ? h : "today";
  $$("nav.tabs a").forEach(a=>{ if(a.dataset.tab===(current==="habits"||current==="week"?"today":current)) a.setAttribute("aria-current","page"); else a.removeAttribute("aria-current"); });
  render(); window.scrollTo(0,0);
  const v=$("#view"); v.classList.remove("enter"); void v.offsetWidth; v.classList.add("enter");
}
window.addEventListener("hashchange", route);
function render(){
  const a=document.activeElement, id=a&&a.id&&$("#view").contains(a)?a.id:null;
  let s0,s1,st=a?a.scrollTop:0; try{ s0=a.selectionStart; s1=a.selectionEnd; }catch(e){}
  try { $("#view").innerHTML = views[current].html(); views[current].after && views[current].after(); }
  catch(e){ console.error(e); }
  try{ animateBodies(); }catch(e){}
  if(mode==="db"||mode==="cache") saveCache();
  if (id){ const el=document.getElementById(id); if(el){ el.focus(); try{ if(s0!=null) el.setSelectionRange(s0,s1); }catch(e){} el.scrollTop=st; } }
}
function header(title, eyebrow, segs, active, extra=""){
  return `<div class="head"><div class="head-row"><div class="stack" style="gap:2px"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1></div>${extra}</div>
  ${segs?`<div class="seg" role="group" aria-label="${esc(title)} views">${segs.map(([v,l])=>`<button data-seg="${v}" aria-pressed="${v===active}">${l}</button>`).join("")}</div>`:""}</div>`;
}
document.addEventListener("click", e => {
  const b=e.target.closest("[data-seg]"); if(b && sub[current]!==undefined){ sub[current]=b.dataset.seg; render(); window.scrollTo(0,0); return; }
  const go=e.target.closest("[data-go]"); if(go){ const [tab,s]=go.dataset.go.split(":"); if(s) sub[tab]=s; if(location.hash==="#"+tab) render(); else location.hash=tab; return; }
});

/* ================= fitness data ================= */
const exName = id => (settings().exercises.find(x=>x.id===id)||{}).name || "Exercise";
function foodTotals(k){ return (day(k).meals||[]).reduce((a,m)=>({kcal:a.kcal+num(m.kcal),protein:a.protein+num(m.protein)}),{kcal:0,protein:0}); }
function exSessions(exId){ // [{date, sets}] newest first
  return Object.values(S.days).filter(d=>(d.gym||[]).some(g=>g.exId===exId)).sort((a,b)=>b.date.localeCompare(a.date))
    .map(d=>({date:d.date, sets:d.gym.filter(g=>g.exId===exId).flatMap(g=>g.sets||[])}));
}
function exPR(exId){ let best=null; exSessions(exId).forEach(s=>s.sets.forEach(st=>{ if(num(st.kg)>0 && (!best || num(st.kg)>num(best.kg) || (num(st.kg)===num(best.kg)&&num(st.reps)>num(best.reps)))) best={...st,date:s.date}; })); return best; }
function lastSession(exId, before){ return exSessions(exId).find(s=>s.date<before); }
const setsTxt = sets => (sets||[]).filter(s=>s.reps||s.kg).map(s=>`${num(s.reps)}×${num(s.kg)}kg`).join(", ");
function weights(){ return Object.values(S.days).filter(d=>num(d.weight)>0).sort((a,b)=>a.date.localeCompare(b.date)); }

/* ================= money data ================= */
const tagById = id => settings().tags.find(t=>t.id===id);
const monthEntries = mk => Object.values(S.money).filter(m=>(m.date||"").startsWith(mk));
function monthStats(mk){
  const es=monthEntries(mk); const spent=es.filter(e=>e.kind==="expense").reduce((a,e)=>a+num(e.amount),0);
  const recv=es.filter(e=>e.kind==="income").reduce((a,e)=>a+num(e.amount),0);
  const byTag={}; es.filter(e=>e.kind==="expense").forEach(e=>{ const ts=(e.tags&&e.tags.length)?e.tags:["_none"]; ts.forEach(t=>byTag[t]=(byTag[t]||0)+num(e.amount)); });
  const byDay={}; es.filter(e=>e.kind==="expense").forEach(e=>byDay[e.date]=(byDay[e.date]||0)+num(e.amount));
  return {es,spent,recv,byTag,byDay};
}
const spentOn = k => Object.values(S.money).filter(m=>m.kind==="expense"&&m.date===k).reduce((a,m)=>a+num(m.amount),0);
function tagLabel(id){ const t=tagById(id); return t?`<span class="tagdot"><i style="background:${esc(t.color)}"></i>${esc(t.name)}</span>`:`<span class="tagdot"><i style="background:var(--line)"></i>Untagged</span>`; }

/* ================= todo data ================= */
const isDoneToday = t => t.done && t.doneDay===todayKey();
const isHistory = t => t.done && t.doneDay!==todayKey();
function todoBucket(t){ const k=todayKey(); if(t.done) return t.doneDay===k?"done":"history"; if(!t.due) return "someday"; if(t.due<k) return "overdue"; if(t.due===k) return "today"; return "upcoming"; }
const prioRank = p => PRIOS.indexOf(p||"medium");
function nextDue(t){
  const base = t.due || todayKey(), r=t.repeat; if(!r) return null;
  if(r.freq==="daily") return addDays(base,1);
  if(r.freq==="weekly") return addDays(base,7);
  if(r.freq==="monthly") return addMonths(base,1);
  if(r.freq==="custom") return addDays(base,Math.max(1,num(r.every)||1));
  return null;
}
function completeTodo(id, done){
  const t=structuredClone(S.todos[id]); if(!t) return;
  t.done=done; t.doneAt=done?Date.now():null; t.doneDay=done?todayKey():null; if(done&&t.due&&t.due<todayKey()) t.wasBacklog=true;
  setDoc("todos", t);
  if(done && t.repeat && !t.spawned){
    const n=structuredClone(t); n.id=uid(); n.done=false; n.doneAt=null; n.doneDay=null; n.due=nextDue(t); n.createdAt=Date.now();
    n.checklist=(n.checklist||[]).map(c=>({...c,done:false}));
    t.spawned=n.id; setDoc("todos", t); setDoc("todos", n);
    toast(`Done. Next one is due ${fmtDay(n.due)}.`);
  }
}
function rollover(){ /* done items move to history automatically because doneDay < today; nothing to write */ }

/* ================= quick add ================= */
const ICONS = {
  water:'<svg viewBox="0 0 24 24"><path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/></svg>',
  meal:'<svg viewBox="0 0 24 24"><path d="M7 3v8a2 2 0 0 0 2 2v8M11 3v8M7 7h4M17 3c-2 2-2 6 0 8v10"/></svg>',
  gym:'<svg viewBox="0 0 24 24"><path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/></svg>',
  money:'<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg>',
  todo:'<svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg>',
  weight:'<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9h6M12 9v3"/></svg>',
  cal:'<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  book:'<svg viewBox="0 0 24 24"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M9 8h6"/></svg>',
  steps:'<svg viewBox="0 0 24 24"><path d="M8 4c2 0 3 2 3 5s-1 5-3 5-3-2-3-5 1-5 3-5zM16 10c2 0 3 2 3 5s-1 4-3 4-3-1-3-4 1-5 3-5z"/></svg>'
};
$("#fab").onclick = () => sheet("Log something", `<div class="qa">
  <button data-q="water">${ICONS.water}+1 water</button><button data-q="meal">${ICONS.meal}Meal</button><button data-q="gym">${ICONS.gym}Gym set</button>
  <button data-q="spend">${ICONS.money}Spent</button><button data-q="recv">${ICONS.money}Received</button><button data-q="todo">${ICONS.todo}To-do</button>
  <button data-q="weight">${ICONS.weight}Weight</button><button data-q="steps">${ICONS.steps}Steps</button><button data-q="blk">${ICONS.cal}Schedule</button>
  <button data-q="habits">${ICONS.todo}Habits</button><button data-q="journal">${ICONS.book}Journal</button><button data-q="week">${ICONS.cal}Reports</button></div>`, (root, close) => {
  root.onclick = e => { const b=e.target.closest("[data-q]"); if(!b) return; close();
    const q=b.dataset.q;
    if(q==="water"){ mutDay(todayKey(), d=>d.water=num(d.water)+1); toast("+1 bottle of water"); }
    if(q==="meal") mealSheet(todayKey());
    if(q==="gym") gymSheet(todayKey());
    if(q==="spend") moneySheet(null,"expense");
    if(q==="recv") moneySheet(null,"income");
    if(q==="todo") todoSheet(null);
    if(q==="weight") weightSheet();
    if(q==="steps") stepsSheet();
    if(q==="blk") blockSheet(null,{date:current==="schedule"?SC.date:todayKey()});
    if(q==="habits") location.hash="habits";
    if(q==="week"){ WK.start=null; location.hash="week"; }
    if(q==="journal"){ JN.date=todayKey(); if(location.hash==="#journal") render(); else location.hash="journal"; setTimeout(()=>{ const t=$("#jn-text"); if(t) t.focus(); },60); }
  };
});

/* ================= sheets: fitness ================= */
function mealSheet(k, meal){
  const h=new Date().getHours(); meal = meal || (h<11?"Breakfast":h<16?"Lunch":h<21?"Dinner":"Snacks");
  const seen=new Map(); Object.values(S.days).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,30).forEach(d=>(d.meals||[]).slice().reverse().forEach(m=>{ const n=(m.name||"").toLowerCase(); if(n&&!seen.has(n)) seen.set(n,m); }));
  const recent=[...seen.values()].slice(0,8);
  sheet("Add food", `<form class="form" id="mf" autocomplete="off">
    <div class="chips full" id="mf-meal">${MEALS.map(m=>`<button type="button" class="chip" data-v="${m}" aria-pressed="${m===meal}">${m}</button>`).join("")}</div>
    <label class="f full">What did you eat?<span class="row" style="flex-wrap:nowrap"><input type="text" id="mf-name" placeholder="2 rotis, dal, salad">${SAMPLE?`<button type="button" class="btn ghost sm" id="mf-est">✦ Estimate</button>`:""}</span></label>
    <div class="full tiny muted" id="mf-est-out" hidden></div>
    <label class="f">Calories (optional)<input type="number" inputmode="numeric" id="mf-kcal"></label>
    <label class="f">Protein g (optional)<input type="number" inputmode="numeric" id="mf-pro"></label>
    ${recent.length?`<div class="stack full"><span class="eyebrow">Had it before</span><div class="chips" id="mf-recent">${recent.map((m,i)=>`<button type="button" class="chip" data-r="${i}">${esc(m.name)}${m.kcal?` · ${esc(m.kcal)}`:""}</button>`).join("")}</div></div>`:""}
    <button class="btn full">Add to ${esc(fmtDay(k))}</button></form>`, (root, close) => {
    chipSelect(root,"#mf-meal",false,v=>meal=v);
    const eb=$("#mf-est",root); if(eb) eb.onclick=async()=>{ const nm=$("#mf-name",root).value; if(!nm.trim()){ $("#mf-name",root).focus(); return; }
      const r=await estimateFood(nm,eb); if(!r) return; $("#mf-kcal",root).value=Math.round(num(r.kcal))||""; $("#mf-pro",root).value=Math.round(num(r.protein))||"";
      const o=$("#mf-est-out",root); o.hidden=false; o.textContent="Estimate: "+(Array.isArray(r.items)?r.items.map(x=>`${x.qty?x.qty+" ":""}${x.name} ${Math.round(num(x.kcal))} kcal`).join(", "):"")+". Adjust if needed."; };
    const r=$("#mf-recent",root); if(r) r.onclick=e=>{ const b=e.target.closest("[data-r]"); if(!b) return; const m=recent[+b.dataset.r]; $("#mf-name",root).value=m.name; $("#mf-kcal",root).value=m.kcal||""; $("#mf-pro",root).value=m.protein||""; };
    $("#mf",root).onsubmit=e=>{ e.preventDefault(); const name=$("#mf-name",root).value.trim(); if(!name){ $("#mf-name",root).focus(); return; }
      mutDay(k, d=>d.meals.push({id:uid(),meal,name,kcal:num($("#mf-kcal",root).value),protein:num($("#mf-pro",root).value)})); close(); toast(`Added to ${meal}`); };
  });
}
function gymSheet(k, presetEx){
  const exs = settings().exercises;
  let exId = presetEx || (exs[0] && exs[0].id) || "";
  const html = `<div class="stack">
    <label class="f">Exercise<select id="gs-ex">${exs.map(x=>`<option value="${esc(x.id)}" ${x.id===exId?"selected":""}>${esc(x.name)}</option>`).join("")}<option value="__new">+ Add a new exercise…</option></select></label>
    <div id="gs-new" class="row" hidden style="flex-wrap:nowrap"><input type="text" id="gs-newname" placeholder="e.g. Bench press"><button type="button" class="btn ghost" id="gs-add">Add</button></div>
    <div id="gs-last" class="banner"></div>
    <table class="sets"><thead><tr><th>Set</th><th>Reps</th><th>kg</th><th></th></tr></thead><tbody id="gs-rows"></tbody></table>
    <button type="button" class="btn ghost sm" id="gs-more" style="align-self:flex-start">+ Add set</button>
    <button class="btn full" id="gs-save">Save to ${esc(fmtDay(k))}</button></div>`;
  sheet("Log gym", html, (root, close) => {
    let rows=[{reps:"",kg:""},{reps:"",kg:""},{reps:"",kg:""}];
    const draw=()=>{ $("#gs-rows",root).innerHTML = rows.map((r,i)=>`<tr><td>${i+1}</td><td><input type="number" inputmode="numeric" data-i="${i}" data-f="reps" value="${esc(r.reps)}" aria-label="Reps set ${i+1}"></td><td><input type="number" inputmode="decimal" step="0.5" data-i="${i}" data-f="kg" value="${esc(r.kg)}" aria-label="kg set ${i+1}"></td><td><button type="button" class="x" data-rm="${i}" aria-label="Remove set">×</button></td></tr>`).join(""); };
    const showLast=()=>{ const el=$("#gs-last",root); if(!exId){ el.textContent="Add your first exercise to start logging."; return; }
      const ls=lastSession(exId,k), pr=exPR(exId);
      const sg=suggestNext(exId,k);
      el.innerHTML = esc((ls?`Last time (${fmtShort(ls.date)}): ${setsTxt(ls.sets)}`:"First time logging this one.") + (pr?`  ·  Best: ${num(pr.kg)} kg × ${num(pr.reps)}`:"")) + (sg?`<span class="tip">💡 ${esc(sg.why)} <button type="button" class="link" id="gs-use">Use it</button></span>`:"");
      const ub=$("#gs-use",root); if(ub) ub.onclick=()=>{ rows=rows.map(r=>({reps:sg.reps,kg:sg.kg})); draw(); };
      if(ls && rows.every(r=>!r.reps&&!r.kg)){ rows = ls.sets.map(s=>({reps:s.reps,kg:s.kg})); if(!rows.length) rows=[{reps:"",kg:""}]; draw(); } };
    draw(); showLast();
    const sel=$("#gs-ex",root);
    if(!exs.length){ $("#gs-new",root).hidden=false; }
    sel.onchange=()=>{ if(sel.value==="__new"){ $("#gs-new",root).hidden=false; $("#gs-newname",root).focus(); } else { exId=sel.value; rows=[{reps:"",kg:""},{reps:"",kg:""},{reps:"",kg:""}]; draw(); showLast(); } };
    $("#gs-add",root).onclick=()=>{ const n=$("#gs-newname",root).value.trim(); if(!n) return; const ex={id:"x-"+uid(),name:n}; S.settings.exercises=[...settings().exercises,ex]; saveSettings();
      exId=ex.id; sel.insertAdjacentHTML("afterbegin",`<option value="${esc(ex.id)}">${esc(n)}</option>`); sel.value=ex.id; $("#gs-new",root).hidden=true; $("#gs-newname",root).value=""; showLast(); };
    $("#gs-rows",root).oninput=e=>{ const i=e.target.dataset.i; if(i!=null) rows[+i][e.target.dataset.f]=e.target.value; };
    $("#gs-rows",root).onclick=e=>{ const b=e.target.closest("[data-rm]"); if(!b) return; rows.splice(+b.dataset.rm,1); draw(); };
    $("#gs-more",root).onclick=()=>{ const l=rows[rows.length-1]||{}; rows.push({reps:l.reps||"",kg:l.kg||""}); draw(); };
    $("#gs-save",root).onclick=()=>{ if(!exId){ $("#gs-newname",root).focus(); return; }
      const sets=rows.filter(r=>num(r.reps)>0||num(r.kg)>0).map(r=>({reps:num(r.reps),kg:num(r.kg)})); if(!sets.length){ toast("Enter reps or kg for at least one set."); return; }
      const before=exPR(exId);
      mutDay(k, d=>{ const g=d.gym.find(x=>x.exId===exId); if(g) g.sets=[...(g.sets||[]),...sets]; else d.gym.push({id:uid(),exId,sets}); });
      close();
      const top=Math.max(...sets.map(s=>s.kg)); toast(before && top>num(before.kg) ? `New best on ${exName(exId)}: ${top} kg` : `${exName(exId)} logged`);
    };
  });
}
function weightSheet(){
  const k=todayKey(), cur=day(k).weight;
  sheet("Body weight", `<form class="stack" id="wf"><label class="f">Today's weight (kg)<input type="number" step="0.1" inputmode="decimal" id="wf-v" value="${cur?esc(cur):""}"></label><button class="btn full">Save</button></form>`, (root,close)=>{
    $("#wf",root).onsubmit=e=>{ e.preventDefault(); const v=num($("#wf-v",root).value); if(!v) return; mutDay(k,d=>d.weight=v); close(); toast("Weight saved"); };
  });
}
function stepsSheet(){
  const k=todayKey(), goal=settings().goals.steps;
  sheet("Steps today", `<div class="stack"><div class="row between"><div class="big" id="st-total"></div><span class="small muted">Goal ${n0(goal)}</span></div><div class="bar"><i id="st-bar"></i></div>
    <form class="row" id="sf" style="flex-wrap:nowrap" autocomplete="off"><input type="number" inputmode="numeric" id="sf-v" placeholder="Steps to add, e.g. 2000" aria-label="Steps to add"><button class="btn">Add</button></form>
    <div class="chips" id="st-quick">${[500,1000,2000,5000].map(n=>`<button type="button" class="chip" data-n="${n}">+${n0(n)}</button>`).join("")}</div>
    <div class="list" id="st-log"></div>
    <details><summary class="small muted" style="cursor:pointer">Set today's total instead</summary><form class="row" id="sf-set" style="flex-wrap:nowrap;margin-top:8px"><input type="number" inputmode="numeric" id="sf-tot" placeholder="Total steps" aria-label="Total steps"><button class="btn ghost">Set</button></form></details>
    <p class="tiny muted mt0">Each bit adds to today's total. A web page can't read your phone's step counter.</p></div>`, root=>{
    const draw=()=>{ const d=day(k), tot=num(d.steps); $("#st-total",root).innerHTML=`${n0(tot)}<small> steps</small>`; $("#st-bar",root).style.width=Math.min(100,goal?tot/goal*100:0)+"%";
      $("#st-log",root).innerHTML=(d.stepLog||[]).map((x,i)=>({...x,i})).reverse().map(x=>`<div class="item"><span class="grow">${x.set?"Set to "+n0(x.n):"+"+n0(x.n)}</span><span class="tiny muted">${esc(x.t||"")}</span><button type="button" class="x" data-strm="${x.i}" aria-label="Remove">×</button></div>`).join(""); };
    const add=n=>{ n=Math.round(num(n)); if(!n) return; mutDay(k,d=>{ d.steps=Math.max(0,num(d.steps)+n); d.stepLog=[...(d.stepLog||[]),{n,t:fmtTime(nowHM())}]; }); draw(); toast(`+${n0(n)} steps · ${n0(num(day(k).steps))} today`); };
    draw();
    $("#sf",root).onsubmit=e=>{ e.preventDefault(); add($("#sf-v",root).value); $("#sf-v",root).value=""; };
    $("#st-quick",root).onclick=e=>{ const b=e.target.closest("[data-n]"); if(b) add(b.dataset.n); };
    $("#sf-set",root).onsubmit=e=>{ e.preventDefault(); const v=Math.round(num($("#sf-tot",root).value)); mutDay(k,d=>{ d.steps=v; d.stepLog=[{n:v,t:fmtTime(nowHM()),set:true}]; }); $("#sf-tot",root).value=""; draw(); toast("Total set"); };
    $("#st-log",root).onclick=e=>{ const b=e.target.closest("[data-strm]"); if(!b) return; const i=+b.dataset.strm;
      mutDay(k,d=>{ const x=(d.stepLog||[])[i]; if(!x) return; d.steps=x.set?0:Math.max(0,num(d.steps)-num(x.n)); d.stepLog=d.stepLog.filter((_,j)=>j!==i); }); draw(); };
  });
}
function goalsSheet(){
  const g=settings().goals;
  sheet("Fitness goals", `<form class="form" id="gf">
    <label class="f">Water: bottles for a full body (one more is a bonus)<input type="number" id="g-water" value="${esc(g.water)}"></label>
    <label class="f">Bottle size (ml)<input type="number" id="g-bml" step="50" value="${esc(g.bottleMl||1000)}"></label>
    <label class="f">Steps<input type="number" id="g-steps" value="${esc(g.steps)}"></label>
    <label class="f">Calories (kcal)<input type="number" id="g-kcal" value="${esc(g.kcal)}"></label>
    <label class="f">Protein (g)<input type="number" id="g-pro" value="${esc(g.protein)}"></label>
    <label class="f full">Target weight (kg, optional)<input type="number" step="0.1" id="g-w" value="${g.weight?esc(g.weight):""}"></label>
    <button class="btn full">Save goals</button></form>`, (root,close)=>{
    $("#gf",root).onsubmit=e=>{ e.preventDefault(); S.settings.goals={waterV:2,water:Math.max(1,Math.round(num($("#g-water",root).value))||4),bottleMl:Math.max(100,Math.round(num($("#g-bml",root).value))||1000),steps:Math.round(num($("#g-steps",root).value))||0,kcal:num($("#g-kcal",root).value)||0,protein:num($("#g-pro",root).value)||0,weight:num($("#g-w",root).value)||null}; saveSettings(); close(); toast("Goals saved"); };
  });
}
function exerciseSheet(exId){
  const ex=settings().exercises.find(x=>x.id===exId); if(!ex) return;
  const ss=exSessions(exId), pr=exPR(exId);
  const vol=s=>s.sets.reduce((a,x)=>a+num(x.reps)*num(x.kg),0);
  sheet(ex.name, `<div class="stack">
    <div class="tiles" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div class="tile"><span class="eyebrow">Best</span><span class="v">${pr?`${num(pr.kg)}<small> kg × ${num(pr.reps)}</small>`:"–"}</span></div><div class="tile"><span class="eyebrow">Sessions</span><span class="v">${ss.length}</span></div><div class="tile"><span class="eyebrow">Last</span><span class="v" style="font-size:1rem">${ss[0]?esc(fmtShort(ss[0].date)):"–"}</span></div></div>
    <div class="stack" style="gap:6px"><span class="eyebrow">Progress</span>${liftChart(exId)}</div>
    ${(()=>{ const sg=suggestNext(exId,addDays(todayKey(),1)); return sg?`<p class="tip mt0">💡 Next time: ${esc(sg.why)}</p>`:""; })()}
    <div class="list">${ss.length?ss.map(s=>`<div class="item"><div class="grow"><strong>${esc(fmtDay(s.date))}</strong><div class="small muted">${esc(setsTxt(s.sets))}</div></div><span class="tiny muted">${n0(vol(s))} kg total</span></div>`).join(""):`<p class="empty">No sessions yet.</p>`}</div>
    <div class="row"><label class="f" style="flex:1">Rename<input type="text" id="ex-name" value="${esc(ex.name)}"></label></div>
    <div class="row"><button class="btn ghost" id="ex-ren">Save name</button>${ss.length?"":`<button class="btn danger" id="ex-del">Delete exercise</button>`}</div></div>`, (root,close)=>{
    $("#ex-ren",root).onclick=()=>{ const n=$("#ex-name",root).value.trim(); if(!n) return; S.settings.exercises=settings().exercises.map(x=>x.id===exId?{...x,name:n}:x); saveSettings(); close(); toast("Renamed"); };
    const d=$("#ex-del",root); if(d) d.onclick=()=>{ S.settings.exercises=settings().exercises.filter(x=>x.id!==exId); saveSettings(); close(); toast("Exercise deleted"); };
  });
}

/* ================= sheets: money ================= */
function moneySheet(id, kind){
  const ex = id ? S.money[id] : null;
  let k = ex ? ex.kind : (kind||"expense"), modeSel = ex ? ex.mode : "UPI";
  const tags=settings().tags, sel=new Set(ex?ex.tags||[]:[]);
  sheet(ex?"Edit entry":(k==="expense"?"Money spent":"Money received"), `<form class="form" id="mf2" autocomplete="off">
    <div class="seg full" id="m-kind"><button type="button" data-v="expense" aria-pressed="${k==="expense"}">Spent</button><button type="button" data-v="income" aria-pressed="${k==="income"}">Received</button></div>
    <label class="f">Amount (₹)<input type="number" step="0.01" inputmode="decimal" id="m-amt" value="${ex?esc(ex.amount):""}"></label>
    <label class="f">Date<input type="date" id="m-date" value="${esc(ex?ex.date:todayKey())}"></label>
    <div class="stack full"><span class="eyebrow">Tags (pick any)</span><div class="chips" id="m-tags">${tags.map(t=>`<button type="button" class="chip" data-v="${esc(t.id)}" aria-pressed="${sel.has(t.id)}"><span class="sw" style="background:${esc(t.color)}"></span>${esc(t.name)}</button>`).join("")}<button type="button" class="chip" id="m-newtag">+ New tag</button></div></div>
    <div class="stack full"><span class="eyebrow">Paid by</span><div class="chips" id="m-mode">${MODES.map(m=>`<button type="button" class="chip" data-v="${m}" aria-pressed="${m===modeSel}">${m}</button>`).join("")}</div></div>
    <label class="f full">Note<input type="text" id="m-note" value="${ex?esc(ex.note):""}" placeholder="Swiggy dinner"></label>
    <button class="btn full">${ex?"Save changes":"Save"}</button>
    ${ex?`<button type="button" class="btn danger full" id="m-del">Delete entry</button>`:""}</form>`, (root,close)=>{
    $("#m-kind",root).onclick=e=>{ const b=e.target.closest("[data-v]"); if(!b) return; k=b.dataset.v; $$("#m-kind button",root).forEach(x=>x.setAttribute("aria-pressed",x===b)); };
    chipSelect(root,"#m-tags",true); chipSelect(root,"#m-mode",false,v=>modeSel=v);
    $("#m-newtag",root).onclick=()=>{ const wrap=$("#m-newtag",root); if($("#m-nt",root)) return; wrap.insertAdjacentHTML("beforebegin",`<span class="row" style="flex-wrap:nowrap"><input type="text" id="m-nt" placeholder="Tag name" style="width:140px"><button type="button" class="btn sm" id="m-nt-ok">Add</button></span>`); $("#m-nt",root).focus();
      $("#m-nt-ok",root).onclick=()=>{ const n=$("#m-nt",root).value.trim(); if(!n) return; const t={id:"t-"+uid(),name:n,color:TAG_COLORS[settings().tags.length%TAG_COLORS.length],limit:null}; S.settings.tags=[...settings().tags,t]; saveSettings();
        $("#m-nt",root).parentElement.outerHTML=`<button type="button" class="chip" data-v="${esc(t.id)}" aria-pressed="true"><span class="sw" style="background:${esc(t.color)}"></span>${esc(t.name)}</button>`; }; };
    $("#mf2",root).onsubmit=e=>{ e.preventDefault(); const amount=num($("#m-amt",root).value); if(amount<=0){ $("#m-amt",root).focus(); return; }
      const obj={id:ex?ex.id:uid(),kind:k,amount,tags:picked(root,"#m-tags"),mode:modeSel,note:$("#m-note",root).value.trim(),date:$("#m-date",root).value||todayKey(),createdAt:ex?ex.createdAt:Date.now()};
      setDoc("money",obj); close(); toast(ex?"Entry updated":(k==="expense"?`Spent ${rs(amount)} saved`:`Received ${rs(amount)} saved`)); };
    const d=$("#m-del",root); if(d) d.onclick=()=>{ const o=delDoc("money",ex.id); close(); toast("Entry deleted",()=>setDoc("money",o)); };
  });
}
function tagsSheet(){
  const draw=root=>{ const tags=settings().tags;
    $("#tg-list",root).innerHTML = tags.map((t,i)=>`<div class="stack" style="border-top:1px solid var(--line);padding-top:10px" data-t="${esc(t.id)}">
      <div class="row" style="flex-wrap:nowrap"><input type="text" data-f="name" value="${esc(t.name)}" aria-label="Tag name"></div>
      <div class="row between"><div class="chips">${TAG_COLORS.map(c=>`<button type="button" class="chip" data-color="${c}" aria-label="Colour" aria-pressed="${c===t.color}" style="padding:4px"><span class="sw" style="background:${c};width:14px;height:14px"></span></button>`).join("")}</div>
      <div class="row"><select data-f="merge" aria-label="Merge into" style="width:auto"><option value="">Merge into…</option>${tags.filter(x=>x.id!==t.id).map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select><button type="button" class="x" data-del aria-label="Delete tag">×</button></div></div></div>`).join("");
  };
  sheet("Money tags", `<div class="stack"><p class="small muted mt0">Rename, recolour, merge one tag into another, or delete. Changes save straight away.</p><div id="tg-list" class="stack"></div>
    <form class="row" id="tg-add" style="flex-wrap:nowrap"><input type="text" id="tg-new" placeholder="New tag name"><button class="btn">Add</button></form></div>`, root=>{
    draw(root);
    const upd=(id,fn)=>{ S.settings.tags=settings().tags.map(t=>t.id===id?fn({...t}):t); saveSettings(); };
    $("#tg-list",root).addEventListener("change",e=>{ const w=e.target.closest("[data-t]"); if(!w) return; const id=w.dataset.t, f=e.target.dataset.f;
      if(f==="name"&&e.target.value.trim()) upd(id,t=>({...t,name:e.target.value.trim()}));
      if(f==="merge"&&e.target.value){ const into=e.target.value; const from=tagById(id), to=tagById(into);
        Object.values(S.money).filter(m=>(m.tags||[]).includes(id)).forEach(m=>{ const tg=[...new Set(m.tags.map(x=>x===id?into:x))]; setDoc("money",{...m,tags:tg}); });
        S.settings.tags=settings().tags.filter(t=>t.id!==id); saveSettings(); draw(root); toast(`Merged ${from.name} into ${to.name}`); } });
    $("#tg-list",root).addEventListener("click",e=>{ const w=e.target.closest("[data-t]"); if(!w) return; const id=w.dataset.t;
      const c=e.target.closest("[data-color]"); if(c){ upd(id,t=>({...t,color:c.dataset.color})); draw(root); return; }
      if(e.target.closest("[data-del]")){ const used=Object.values(S.money).filter(m=>(m.tags||[]).includes(id));
        used.forEach(m=>setDoc("money",{...m,tags:m.tags.filter(x=>x!==id)})); const old=tagById(id); S.settings.tags=settings().tags.filter(t=>t.id!==id); saveSettings(); draw(root);
        toast(`Deleted ${old.name}${used.length?`, removed from ${used.length} entries`:""}`); } });
    $("#tg-add",root).onsubmit=e=>{ e.preventDefault(); const n=$("#tg-new",root).value.trim(); if(!n) return; S.settings.tags=[...settings().tags,{id:"t-"+uid(),name:n,color:TAG_COLORS[settings().tags.length%TAG_COLORS.length],limit:null}]; saveSettings(); $("#tg-new",root).value=""; draw(root); };
  });
}
function commitSheet(id){
  const c=id?S.commitments[id]:null; let type=c?c.type:"Loan";
  sheet(c?"Edit commitment":"Add commitment", `<form class="form" id="cf" autocomplete="off">
    <label class="f full">Name<input type="text" id="c-name" value="${c?esc(c.name):""}" placeholder="Car loan, HDFC"></label>
    <div class="chips full" id="c-type">${CTYPES.map(t=>`<button type="button" class="chip" data-v="${t}" aria-pressed="${t===type}">${t}</button>`).join("")}</div>
    <label class="f">Total (₹)<input type="number" id="c-total" value="${c?esc(c.total):""}"></label>
    <label class="f">Still remaining (₹)<input type="number" id="c-rem" value="${c?esc(c.remaining):""}"></label>
    <label class="f">Monthly amount (₹)<input type="number" id="c-mon" value="${c&&c.monthly?esc(c.monthly):""}"></label>
    <label class="f">Next due date<input type="date" id="c-due" value="${c&&c.due?esc(c.due):""}"></label>
    <label class="f full">Notes<textarea id="c-notes">${c?esc(c.notes):""}</textarea></label>
    <p class="tiny muted full mt0">For reference only. This never changes your spending or reports.</p>
    <button class="btn full">${c?"Save changes":"Add"}</button>
    ${c?`<button type="button" class="btn ghost full" id="c-paid">Paid one instalment (−${rs(num(c.monthly))}, due date +1 month)</button><button type="button" class="btn danger full" id="c-del">Delete</button>`:""}</form>`, (root,close)=>{
    chipSelect(root,"#c-type",false,v=>type=v);
    $("#cf",root).onsubmit=e=>{ e.preventDefault(); const name=$("#c-name",root).value.trim(); if(!name){ $("#c-name",root).focus(); return; }
      const total=num($("#c-total",root).value); const remRaw=$("#c-rem",root).value;
      setDoc("commitments",{id:c?c.id:uid(),name,type,total,remaining:remRaw===""?total:num(remRaw),monthly:num($("#c-mon",root).value)||null,due:$("#c-due",root).value||null,notes:$("#c-notes",root).value.trim(),updatedAt:Date.now(),createdAt:c?c.createdAt:Date.now()}); close(); toast(c?"Updated":"Added"); };
    const p=$("#c-paid",root); if(p) p.onclick=()=>{ const n={...c,remaining:Math.max(0,num(c.remaining)-num(c.monthly)),due:c.due?addMonths(c.due,1):null,updatedAt:Date.now()}; setDoc("commitments",n); close(); toast(`${c.name}: ${rs(n.remaining)} left`); };
    const d=$("#c-del",root); if(d) d.onclick=()=>{ const o=delDoc("commitments",c.id); close(); toast("Deleted",()=>setDoc("commitments",o)); };
  });
}

/* ================= sheets: todos ================= */
function todoSheet(id, preset={}){
  const t = id ? structuredClone(S.todos[id]) : {type:preset.type||"Personal",for:"",tags:[],priority:preset.priority||"medium",due:preset.due===undefined?todayKey():preset.due,time:"",repeat:null,checklist:[],details:""};
  let type=t.type, prio=t.priority, rep=t.repeat?t.repeat.freq:"none", checklist=t.checklist||[];
  const forOpts = ty => (settings().forLists[ty]||[]).map(f=>`<option ${f===t.for?"selected":""}>${esc(f)}</option>`).join("");
  sheet(id?"Edit task":"New task", `<form class="form" id="tf" autocomplete="off">
    <label class="f full">Task<input type="text" id="t-title" value="${esc(t.title||"")}" placeholder="What needs doing?"></label>
    <div class="seg full" id="t-type"><button type="button" data-v="Personal" aria-pressed="${type==="Personal"}">Personal</button><button type="button" data-v="Professional" aria-pressed="${type==="Professional"}">Professional</button></div>
    <label class="f">For<select id="t-for"><option value="">Not set</option>${forOpts(type)}<option value="__new">+ Add new…</option></select></label>
    <label class="f">Priority<select id="t-prio">${PRIOS.map(p=>`<option value="${p}" ${p===prio?"selected":""}>${PRIO_LABEL[p]}</option>`).join("")}</select></label>
    <label class="f">Due date<input type="date" id="t-due" value="${esc(t.due||"")}"></label>
    <label class="f">Time / reminder<input type="time" id="t-time" value="${esc(t.time||"")}"></label>
    <label class="f">Repeats<select id="t-rep">${[["none","Doesn't repeat"],["daily","Every day"],["weekly","Every week"],["monthly","Every month"],["custom","Every N days"]].map(([v,l])=>`<option value="${v}" ${v===rep?"selected":""}>${l}</option>`).join("")}</select></label>
    <label class="f" id="t-every-w" ${rep==="custom"?"":"hidden"}>Every how many days?<input type="number" id="t-every" min="1" value="${esc(t.repeat&&t.repeat.every||3)}"></label>
    <div class="stack full"><span class="eyebrow">Tags</span><div class="chips" id="t-tags">${settings().todoTags.map(g=>`<button type="button" class="chip" data-v="${esc(g)}" aria-pressed="${(t.tags||[]).includes(g)}">${esc(g)}</button>`).join("")}<button type="button" class="chip" id="t-newtag">+ New tag</button></div></div>
    <label class="f full">Details<textarea id="t-details" placeholder="Notes, links, context">${esc(t.details||"")}</textarea></label>
    <div class="stack full"><span class="eyebrow">Checklist</span><div id="t-cl" class="stack"></div><div class="row" style="flex-wrap:nowrap"><input type="text" id="t-cl-new" placeholder="Add a step"><button type="button" class="btn ghost" id="t-cl-add">Add</button></div></div>
    <p class="tiny muted full mt0">The time shows on the task. Phone notifications need abhiOS installed as an app, which this page can't do yet.</p>
    <button class="btn full">${id?"Save changes":"Add task"}</button>
    ${id&&!t.done?`<button type="button" class="btn ghost full" id="t-focus">▶ Focus on this</button>`:""}
    ${id?`<button type="button" class="btn danger full" id="t-del">Delete task</button>`:""}</form>`, (root,close)=>{
    { const tf=$("#t-focus",root); if(tf) tf.onclick=()=>{ close(); FS.todoId=id; FS.label=t.title; FS.mode="timer"; location.hash="focus"; }; }
    $("#t-type",root).onclick=e=>{ const b=e.target.closest("[data-v]"); if(!b) return; type=b.dataset.v; $$("#t-type button",root).forEach(x=>x.setAttribute("aria-pressed",x===b)); t.for=""; $("#t-for",root).innerHTML=`<option value="">Not set</option>${forOpts(type)}<option value="__new">+ Add new…</option>`; };
    $("#t-for",root).onchange=e=>{ if(e.target.value!=="__new") return; e.target.value="";
      const lab=e.target.parentElement; if($("#t-for-new",root)) return; lab.insertAdjacentHTML("afterend",`<div class="row full" id="t-for-new" style="flex-wrap:nowrap"><input type="text" id="t-for-name" placeholder="e.g. Business name, Gym, Family"><button type="button" class="btn sm" id="t-for-ok">Add</button></div>`); $("#t-for-name",root).focus();
      $("#t-for-ok",root).onclick=()=>{ const v=$("#t-for-name",root).value.trim(); if(!v) return; const fl={...settings().forLists}; fl[type]=[...(fl[type]||[]),v]; S.settings.forLists=fl; saveSettings(); t.for=v; $("#t-for",root).innerHTML=`<option value="">Not set</option>${forOpts(type)}<option value="__new">+ Add new…</option>`; $("#t-for",root).value=v; $("#t-for-new",root).remove(); }; };
    $("#t-rep",root).onchange=e=>{ $("#t-every-w",root).hidden=e.target.value!=="custom"; };
    chipSelect(root,"#t-tags",true);
    $("#t-newtag",root).onclick=()=>{ if($("#t-nt",root)) return; $("#t-newtag",root).insertAdjacentHTML("beforebegin",`<span class="row" style="flex-wrap:nowrap"><input type="text" id="t-nt" placeholder="Tag" style="width:130px"><button type="button" class="btn sm" id="t-nt-ok">Add</button></span>`); $("#t-nt",root).focus();
      $("#t-nt-ok",root).onclick=()=>{ const v=$("#t-nt",root).value.trim(); if(!v) return; if(!settings().todoTags.includes(v)){ S.settings.todoTags=[...settings().todoTags,v]; saveSettings(); } $("#t-nt",root).parentElement.outerHTML=`<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="true">${esc(v)}</button>`; }; };
    const drawCl=()=>{ $("#t-cl",root).innerHTML=checklist.map((c,i)=>`<div class="row" style="flex-wrap:nowrap"><input type="checkbox" class="check" data-ci="${i}" ${c.done?"checked":""} aria-label="Step done"><span style="flex:1" class="${c.done?"done-text":""}">${esc(c.text)}</span><button type="button" class="x" data-crm="${i}" aria-label="Remove step">×</button></div>`).join(""); };
    drawCl();
    const addCl=()=>{ const v=$("#t-cl-new",root).value.trim(); if(!v) return; checklist.push({id:uid(),text:v,done:false}); $("#t-cl-new",root).value=""; drawCl(); $("#t-cl-new",root).focus(); };
    $("#t-cl-add",root).onclick=addCl; $("#t-cl-new",root).onkeydown=e=>{ if(e.key==="Enter"){ e.preventDefault(); addCl(); } };
    $("#t-cl",root).onclick=e=>{ const r=e.target.closest("[data-crm]"); if(r){ checklist.splice(+r.dataset.crm,1); drawCl(); } };
    $("#t-cl",root).onchange=e=>{ const c=e.target.closest("[data-ci]"); if(c){ checklist[+c.dataset.ci].done=c.checked; drawCl(); } };
    $("#tf",root).onsubmit=e=>{ e.preventDefault(); const title=$("#t-title",root).value.trim(); if(!title){ $("#t-title",root).focus(); return; }
      const r=$("#t-rep",root).value;
      const obj={...t,id:id||uid(),title,type,for:$("#t-for",root).value==="__new"?"":$("#t-for",root).value,priority:$("#t-prio",root).value,due:$("#t-due",root).value||null,time:$("#t-time",root).value||"",
        repeat:r==="none"?null:{freq:r,every:r==="custom"?Math.max(1,Math.round(num($("#t-every",root).value))||1):null},tags:picked(root,"#t-tags"),details:$("#t-details",root).value.trim(),checklist,
        done:!!t.done,createdAt:t.createdAt||Date.now()};
      setDoc("todos",obj); close(); toast(id?"Task updated":"Task added"); };
    const d=$("#t-del",root); if(d) d.onclick=()=>{ const o=delDoc("todos",id); close(); toast("Task deleted",()=>setDoc("todos",o)); };
  });
}
function forListsSheet(){
  const draw=root=>{ const fl=settings().forLists;
    $("#fl",root).innerHTML=["Personal","Professional"].map(ty=>`<div class="stack"><h3>${ty}</h3>${(fl[ty]||[]).map((f,i)=>`<div class="row" style="flex-wrap:nowrap"><input type="text" data-ty="${ty}" data-i="${i}" value="${esc(f)}" aria-label="${ty} item"><button type="button" class="x" data-ty="${ty}" data-rm="${i}" aria-label="Remove">×</button></div>`).join("")}
      <form class="row" data-add="${ty}" style="flex-wrap:nowrap"><input type="text" placeholder="Add to ${ty}" aria-label="Add to ${ty}"><button class="btn ghost">Add</button></form></div>`).join("")+
      `<div class="stack"><h3>Tags</h3>${settings().todoTags.map((g,i)=>`<div class="row" style="flex-wrap:nowrap"><input type="text" data-tag="${i}" value="${esc(g)}" aria-label="Tag"><button type="button" class="x" data-tagrm="${i}" aria-label="Remove tag">×</button></div>`).join("")}
      <form class="row" data-addtag style="flex-wrap:nowrap"><input type="text" placeholder="Add a tag" aria-label="Add a tag"><button class="btn ghost">Add</button></form></div>`;
  };
  sheet("For lists and tags", `<p class="small muted mt0">"For" says who or what a task is for. Renaming updates every task that uses it.</p><div id="fl" class="stack" style="gap:18px"></div>`, root=>{
    draw(root);
    const renameFor=(ty,oldV,newV)=>{ Object.values(S.todos).filter(t=>t.type===ty&&t.for===oldV).forEach(t=>setDoc("todos",{...t,for:newV})); };
    const renameTag=(oldV,newV)=>{ Object.values(S.todos).filter(t=>(t.tags||[]).includes(oldV)).forEach(t=>setDoc("todos",{...t,tags:[...new Set(t.tags.map(x=>x===oldV?newV:x).filter(Boolean))]})); };
    $("#fl",root).addEventListener("change",e=>{ const el=e.target;
      if(el.dataset.ty&&el.dataset.i!=null){ const v=el.value.trim(); if(!v) return; const fl={...settings().forLists}; const arr=[...fl[el.dataset.ty]]; const old=arr[+el.dataset.i]; arr[+el.dataset.i]=v; fl[el.dataset.ty]=arr; S.settings.forLists=fl; renameFor(el.dataset.ty,old,v); saveSettings(); }
      if(el.dataset.tag!=null){ const v=el.value.trim(); if(!v) return; const arr=[...settings().todoTags]; const old=arr[+el.dataset.tag]; arr[+el.dataset.tag]=v; S.settings.todoTags=arr; renameTag(old,v); saveSettings(); } });
    $("#fl",root).addEventListener("click",e=>{ const r=e.target.closest("[data-rm]"); if(r){ const fl={...settings().forLists}; fl[r.dataset.ty]=fl[r.dataset.ty].filter((_,i)=>i!==+r.dataset.rm); S.settings.forLists=fl; saveSettings(); draw(root); }
      const g=e.target.closest("[data-tagrm]"); if(g){ const old=settings().todoTags[+g.dataset.tagrm]; S.settings.todoTags=settings().todoTags.filter((_,i)=>i!==+g.dataset.tagrm); renameTag(old,""); saveSettings(); draw(root); } });
    $("#fl",root).addEventListener("submit",e=>{ e.preventDefault(); const f=e.target; const v=$("input",f).value.trim(); if(!v) return;
      if(f.dataset.add){ const fl={...settings().forLists}; fl[f.dataset.add]=[...(fl[f.dataset.add]||[]),v]; S.settings.forLists=fl; }
      else if(f.hasAttribute("data-addtag") && !settings().todoTags.includes(v)) S.settings.todoTags=[...settings().todoTags,v];
      saveSettings(); draw(root); });
  });
}

/* ================= shared fragments ================= */
function ring(pct, value, label, size=148, color){
  const r=52, c=2*Math.PI*r, p=Math.max(0,Math.min(100,pct||0));
  let ticks=""; for(let a=0;a<60;a++){ const t=a/60*2*Math.PI, x1=70+66*Math.cos(t), y1=70+66*Math.sin(t), x2=70+62*Math.cos(t), y2=70+62*Math.sin(t); ticks+=`<line class="tk" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke-width="1.2"/>`; }
  return `<svg class="ring" viewBox="0 0 140 140" width="${size}" height="${size}" role="img" aria-label="${esc(label)}: ${esc(value)}">${ticks}
    <circle class="trk" cx="70" cy="70" r="${r}" fill="none" stroke-width="10"/>
    ${p>0?`<circle class="val" cx="70" cy="70" r="${r}" fill="none" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(c*p/100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 70 70)" ${color?`style="stroke:${color}"`:""}/>`:""}
    <text class="rv" x="70" y="74" text-anchor="middle">${esc(value)}</text><text class="rl" x="70" y="92" text-anchor="middle">${esc(label)}</text></svg>`;
}
const WB_LAST = {};
const BODY_PATH = "M42 36h16l3 6q14 2 18 12l8 44q1 6-5 6q-4 0-5-5l-8-36v40l4 70q0 7-7 7q-6 0-7-6l-6-58h-6l-6 58q-1 6-7 6q-7 0-7-7l4-70v-40l-8 36q-1 5-5 5q-6 0-5-6l8-44q4-10 18-12z";
function waterLevelY(w,g){ const f=Math.min(w,g)/g; return Math.round(184 - f*182); }
function waterStage(w,g){
  if(w>g) return ["Bonus bottle", "Above and beyond. Your body is full and then some."];
  if(w===g) return ["Fully hydrated", "Your whole body is full. One more is a bonus."];
  if(w===0) return ["Running dry", `Start with a bottle. ${g} fill you up.`];
  const left=g-w; return [w/g>=.5?(left===1?"Almost there":"Half way up"):"Filling up", `${left} more bottle${left===1?"":"s"} to a full body.`];
}
function bodySvg(k,w,g){
  const to=waterLevelY(w,g), from=WB_LAST[k]!=null?WB_LAST[k]:184, id="wb-"+k;
  const wave="M0 0q12.5-6 25 0t25 0t25 0t25 0t25 0t25 0t25 0t25 0V220H0z";
  return `<svg class="wbody ${w>g?"bonus":""} ${w>=g?"full":""}" viewBox="0 0 100 190" role="img" aria-label="Body ${Math.round(Math.min(w,g)/g*100)}% full of water">
    <defs><clipPath id="${id}"><circle cx="50" cy="19" r="14"/><path d="${BODY_PATH}"/></clipPath></defs>
    <g clip-path="url(#${id})"><rect width="100" height="190" class="wb-bg"/>
      <g class="wb-water" data-k="${k}" data-to="${to}" style="transform:translateY(${from}px)">
        <path class="wb-w2" d="${wave}"/><path class="wb-w1" d="${wave}"/></g></g>
    <circle cx="50" cy="19" r="14" class="wb-line"/><path d="${BODY_PATH}" class="wb-line"/>
    ${w>g?`<g class="wb-spark"><path d="M84 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/><path d="M14 40l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z"/></g>`:""}
  </svg>`;
}
function animateBodies(){
  $$(".wb-water").forEach(el=>{ const k=el.dataset.k, to=+el.dataset.to; WB_LAST[k]=to; requestAnimationFrame(()=>requestAnimationFrame(()=>{ el.style.transform=`translateY(${to}px)`; })); });
}
function waterBlock(k){
  const w=num(day(k).water), g=settings().goals.water||4, slots=Math.max(g+1,w); let h="";
  for(let i=0;i<slots;i++) h+=`<button class="glass bottle ${i<w?"on":""} ${i>=g?"bonus":""}" data-glass="${i}" aria-label="Bottle ${i+1}${i>=g?" (bonus)":""}${i<w?", drunk":""}"><svg viewBox="0 0 24 40" aria-hidden="true"><rect x="9" y="1" width="6" height="4" rx="1"/><path d="M9 5h6v3l3 4v24a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V12l3-4z"/></svg></button>`;
  const [t1,t2]=waterStage(w,g);
  return `<div class="wblock">${bodySvg(k,w,g)}
    <div class="stack wb-side">
      <div><div class="wb-num"><strong>${w}</strong><span>/ ${g}</span>${w>g?`<em>+bonus</em>`:""}</div><div class="wb-t">${t1}</div><div class="small muted">${t2}</div></div>
      <div class="glasses" data-day="${k}">${h}</div>
      <div class="row" style="flex-wrap:nowrap"><button class="btn ghost sm" data-water="-1" aria-label="Remove a bottle">−1</button><button class="btn sm grow" data-water="1" style="background:var(--water)">+1 bottle</button></div>
      <span class="tiny muted">${litres(w)} today · ${bottleTxt()}</span>
    </div></div>`;
}
document.addEventListener("click", e => {
  const g=e.target.closest("[data-glass]"); if(g){ const k=g.parentElement.dataset.day, i=+g.dataset.glass; mutDay(k,d=>d.water=num(d.water)===i+1?i:i+1); return; }
  const w=e.target.closest("[data-water]"); if(w){ mutDay(todayKey(),d=>d.water=Math.max(0,num(d.water)+num(w.dataset.water))); return; }
  const a=e.target.closest("[data-act]"); if(!a) return;
  const [act,arg]=a.dataset.act.split(":");
  ({ meal:()=>mealSheet(todayKey(),arg), gym:()=>gymSheet(todayKey(),arg||undefined), weight:weightSheet, steps:stepsSheet, goals:goalsSheet, ex:()=>exerciseSheet(arg),
     spend:()=>moneySheet(null,"expense"), recv:()=>moneySheet(null,"income"), money:()=>moneySheet(arg), tags:tagsSheet, commit:()=>commitSheet(arg||null),
     water:()=>{ mutDay(todayKey(),d=>d.water=num(d.water)+1); toast("+1 bottle of water"); }, review:reviewSheet, settings:settingsSheet, gsync:()=>syncGcal(true), todo:()=>todoSheet(arg||null), blk:()=>blockSheet(arg||null), newtodo:()=>todoSheet(null,{due:sub.todos==="someday"?null:sub.todos==="upcoming"?addDays(todayKey(),1):todayKey()}), forlists:forListsSheet,
     delmeal:()=>{ const [k,id]=arg.split("|"); const m=(day(k).meals||[]).find(x=>x.id===id); mutDay(k,d=>d.meals=d.meals.filter(x=>x.id!==id)); toast("Removed",()=>mutDay(k,d=>d.meals.push(m))); },
     delgym:()=>{ const [k,id]=arg.split("|"); const g2=(day(k).gym||[]).find(x=>x.id===id); mutDay(k,d=>d.gym=d.gym.filter(x=>x.id!==id)); toast("Removed",()=>mutDay(k,d=>d.gym.push(g2))); },
     csv:exportCsv }[act]||(()=>{}))();
});
document.addEventListener("change", e => { const c=e.target.closest("input[data-todo]"); if(!c) return; const id=c.dataset.todo, on=c.checked; if(on&&S.todos[id]) popPts(c,tPts(S.todos[id])); setTimeout(()=>{ vt(()=>completeTodo(id,on)); if(on) afterTick(); }, on?260:0); });

function todoRow(t, opts={}){
  const k=todayKey(); let due="";
  if(!t.done && t.due){ if(t.due<k) due=`<span class="pill late">${esc(fmtShort(t.due))}</span>`; else if(t.due!==k) due=`<span class="pill">${esc(fmtShort(t.due))}</span>`; }
  const cl=(t.checklist||[]); const clTxt=cl.length?`<span class="tiny muted">${cl.filter(c=>c.done).length}/${cl.length} steps</span>`:"";
  const meta=[t.type==="Professional"?`<span class="pill acc">Pro</span>`:"", t.for?`<span class="tiny muted">${esc(t.for)}</span>`:"", ...(t.tags||[]).map(g=>`<span class="tiny muted">#${esc(g)}</span>`), t.time?`<span class="tiny muted">⏰ ${esc(t.time)}</span>`:"", t.repeat?`<span class="tiny muted">↻ ${esc(t.repeat.freq==="custom"?`every ${t.repeat.every} days`:t.repeat.freq)}</span>`:"", clTxt, opts.history&&t.doneDay?`<span class="tiny muted">done ${esc(fmtShort(t.doneDay))}</span>`:""].filter(Boolean).join(" ");
  return `<div class="item"><span class="prio ${esc(t.priority||"medium")}" title="${PRIO_LABEL[t.priority||"medium"]}"></span><input type="checkbox" class="check" data-todo="${esc(t.id)}" ${t.done?"checked":""} aria-label="Done: ${esc(t.title)}">
    <div class="grow" data-act="todo:${esc(t.id)}" style="cursor:pointer"><strong class="${t.done?"done-text":""}" style="font-weight:600">${esc(t.title)}</strong>${meta?`<div class="row" style="gap:6px;margin-top:2px">${meta}</div>`:""}</div>
    ${t.priority==="urgent"&&!t.done?`<span class="pill urgent">Urgent</span>`:t.priority==="high"&&!t.done?`<span class="pill high">High</span>`:""}${due}</div>`;
}

/* ================= TODAY ================= */
function firstName(){ const m=(SESSION&&SESSION.user&&SESSION.user.user_metadata)||{}; return (m.full_name||m.name||"Abhishek").split(" ")[0]; }
function upNext(){
  const k=todayKey(), now=nowHM(), bl=blocksOn(k), open=bl.filter(b=>!b.done && (!b.start || (b.end?b.end>now:b.start>=now)));
  const tm=blocksOn(addDays(k,1)).length;
  return `<section class="card night"><div class="card-h"><h2>Up next</h2><div class="row"><button class="link" data-go="schedule" data-scd="${k}">Schedule</button><button class="btn sm" data-act="blk">+ Add</button></div></div>
    ${open.length?`<div class="list">${open.slice(0,3).map(blockRow).join("")}</div>${open.length>3?`<span class="tiny muted">+${open.length-3} more today</span>`:""}`:`<p class="empty">${bl.length?"Everything planned for today is done.":"Nothing planned for the rest of today."}</p>`}
    ${tm?`<span class="tiny muted">Tomorrow: ${tm} planned</span>`:""}</section>`;
}
const minsBetween = (a,b) => { const [h1,m1]=a.split(":").map(Number), [h2,m2]=b.split(":").map(Number); return (h2*60+m2)-(h1*60+m1); };
const inMins = m => m<=0?"now":m<60?`in ${m} min`:`in ${Math.floor(m/60)} h${m%60?` ${m%60} min`:""}`;
function nowNext(k){
  const now=nowHM(), bl=blocksOn(k).filter(b=>!b.done&&b.start);
  const cur=bl.find(b=>b.start<=now&&b.end&&b.end>now), next=bl.find(b=>b.start>now), a=fActive();
  const line=(lab,b,extra)=>`<div class="nn-item"><span class="eyebrow">${lab}</span><strong>${esc(b.title)}</strong><span class="small nn-sub">${esc(fmtTime(b.start))}${b.end?` – ${esc(fmtTime(b.end))}`:""}${extra?` · ${extra}`:""}</span></div>`;
  const focusBit=a?`<button class="btn sm" data-go="focus">${a.phase==="break"?"On a break":a.pausedAt?"Focus paused":"Focusing"} · <span id="fcard-time">${a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a))}</span></button>`
    :`<button class="btn sm" data-fstart>▶ Focus ${fset().len} min</button>`;
  const gap=next&&!cur?minsBetween(now,next.start):null;
  return `<section class="card night nn"><div class="nn-row">
    ${cur?line("Now",cur,`ends ${inMins(minsBetween(now,cur.end))}`):`<div class="nn-item"><span class="eyebrow">Now</span><strong>${a&&a.phase==="focus"?esc(a.label||"Focus session"):"Free time"}</strong><span class="small nn-sub">${gap!=null?`${inMins(gap).replace("in ","")} until your next thing`:"Nothing else planned today"}</span></div>`}
    ${next?line("Next",next,inMins(minsBetween(now,next.start))):`<div class="nn-item"><span class="eyebrow">Next</span><strong>Nothing scheduled</strong><span class="small nn-sub">Add a block or a meeting</span></div>`}
    <div class="nn-act">${focusBit}<button class="btn ghost sm" data-act="blk">+ Add</button></div></div></section>`;
}
function topTasks(k){
  const open=Object.values(S.todos).filter(t=>!t.done);
  const urgent=open.filter(t=>t.priority==="urgent").sort((a,b)=>(a.due||"9").localeCompare(b.due||"9"));
  const due=open.filter(t=>t.priority!=="urgent"&&t.due===k).sort((a,b)=>prioRank(a.priority)-prioRank(b.priority)||a.due.localeCompare(b.due)||(a.time||"99").localeCompare(b.time||"99"));
  return [...urgent,...due];
}
function morningCard(k){
  const d=day(k), hr=new Date().getHours(), ckDone=d.mood&&(d.sleep||slActive()), plan=d.plan;
  if(hr>=12 || (ckDone && (plan||!SAMPLE))) return "";
  return `<section class="card sky span-all"><div class="card-h"><h2>Good start</h2><span class="tiny muted">Shows until you've done it</span></div>
    ${ckDone?"":`${d.sleep||slActive()?"":`<div class="stack" style="gap:6px"><span class="eyebrow">Forgot to tap the sleep button? Add last night</span>${sleepForm(k)}</div>`}
    <div class="stack" style="gap:6px"><span class="eyebrow">Mood</span><div class="moods">${MOODS.map(([v,e,l])=>`<button data-mood="${v}" aria-pressed="${String(d.mood)===v}" aria-label="${l}"><span>${e}</span><small>${l}</small></button>`).join("")}</div></div>`}
    ${SAMPLE&&!plan?`<div class="row between" style="border-top:1px solid var(--line);padding-top:12px"><span class="small">Get your top 3 for today from your tasks, meetings and habits.</span><button class="btn sm" id="plan-btn">Plan my day</button></div>`:""}</section>`;
}
function eveningCard(k){
  const d=day(k), hr=new Date().getHours(); if(hr<19) return "";
  const jw=words(jText(k)), rv=d.review;
  if(rv && jw) return "";
  return `<section class="card butter span-all"><div class="card-h"><h2>Wind down</h2><span class="tiny muted">Evening</span></div>
    <div class="row between"><span class="small">${rv?"Day reviewed ✓":"How did today go? A 1-minute review."}</span><button class="btn sm" data-act="review">${rv?"Edit review":"Review my day"}</button></div>
    <div class="row between" style="border-top:1px solid var(--line);padding-top:12px"><span class="small">${jw?`Journal: ${jw} words today ✓`:"Nothing in today's journal yet."}</span><button class="btn ghost sm" data-go="journal">${jw?"Open journal":"Write today's journal"}</button></div></section>`;
}
function doneLine(k){
  const d=day(k), bits=[];
  if(d.sleep||d.mood) bits.push(`<button class="mini-b" data-ckedit>${d.sleep?`Slept ${fmtDur(sleepMins(d))}`:""}${d.sleep&&d.mood?" · ":""}${d.mood?MOODS[Math.max(1,Math.min(5,num(d.mood)))-1][1]:""}</button>`);
  if(d.plan) bits.push(`<details class="mini-d"><summary class="mini-b">Today's plan</summary><div class="plan small">${esc(d.plan.text)}</div></details>`);
  if(d.review) bits.push(`<button class="mini-b" data-act="review">Reviewed ✓</button>`);
  return bits.length?`<div class="mini">${bits.join("")}</div>`:"";
}
function scoreMini(k){
  const sc=dayScore(k)||{score:0,v:{}}, y=dayScore(addDays(k,-1));
  const low=Object.keys(SCORE_W).filter(p=>(sc.v[p]||0)<0.5).map(p=>SCORE_LABEL[p]).slice(0,3);
  return `<section class="card"><div class="card-h"><h2>Life score</h2><button class="link" data-go="week">Reports</button></div>
    <div class="row" style="flex-wrap:nowrap;gap:14px;align-items:center">${ring(sc.score, String(sc.score), "of 100", 96, scoreColor(sc.score))}
    <div class="stack" style="gap:4px;min-width:0"><span class="small">${y?`Yesterday ${y.score}`:"Builds as you log your day."}</span>${low.length?`<span class="tiny muted">Room to grow: ${esc(low.join(", "))}</span>`:`<span class="tiny muted">Strong day so far.</span>`}</div></div></section>`;
}
views.today = { html(){
  const k=todayKey(), d=day(k), g=settings().goals, fs=fset();
  const hr=new Date().getHours(), greet=hr<5?"Late night":hr<12?"Good morning":hr<17?"Good afternoon":"Good evening";
  const tasks=topTasks(k), top=tasks.slice(0,3), more=tasks.slice(3);
  const doneToday=Object.values(S.todos).filter(isDoneToday);
  const now=nowHM(), meetings=blocksOn(k).filter(b=>!b.done&&(b.type==="Meeting"||b.source==="gcal")&&(!b.end||b.end>now)).length;
  const fsess=sessionsOn(k).length, hs=settings().habits, hDone=hs.filter(h=>habitDone(k,h.id)).length;
  const summary=[`${meetings} ${meetings===1?"meeting":"meetings"} left`, `${tasks.length} ${tasks.length===1?"task":"tasks"} due`, `${fsess} of ${fs.goal} focus`].join(" · ");
  const stat=(n,unit,label,attr,pct)=>`<button ${attr}><span class="n">${n}${unit?`<small> ${unit}</small>`:""}</span><span class="l">${label}</span><span class="bar"><i style="width:${Math.max(0,Math.min(100,pct||0))}%"></i></span></button>`;
  const bl=blocksOn(k);
  return `<div class="head static"><span class="eyebrow">${esc(new Date().toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"}))}</span><div class="row between" style="flex-wrap:nowrap;align-items:flex-end"><h1 class="hello">${greet}, ${esc(firstName())}</h1><button class="icon-btn phone-only" data-act="settings" aria-label="Settings">⚙</button></div><span class="small muted">${summary}</span></div>
  ${cmdBar()}
  ${slActive()?sleepButton(true):(new Date().getHours()>=20||new Date().getHours()<4)?sleepButton(false):""}
  ${actCard()}
  ${nowNext(k)}
  <div class="hero hero4">
    ${stat(n0(num(d.steps)),"","Steps · goal "+n0(g.steps),'data-act="steps"',g.steps?num(d.steps)/g.steps*100:0)}
    ${stat(num(d.water),"/ "+g.water,"Water · tap to add",'data-act="water"',num(d.water)/(g.water||8)*100)}
    ${stat(fsess,"/ "+fs.goal,"Focus · "+fmtMins(focusMinsOn(k)),'data-go="focus"',fsess/fs.goal*100)}
    ${stat(hDone,"/ "+hs.length,"Habits done",'data-go="habits"',hs.length?hDone/hs.length*100:0)}
  </div>
  ${slActive()||new Date().getHours()>=20||new Date().getHours()<4?"":sleepButton(false)}
  ${doneLine(k)}
  <div class="grid g3 tgrid">
  ${morningCard(k)}
  ${eveningCard(k)}
  <section class="card"><div class="card-h"><h2>Top ${Math.min(3,tasks.length)||3} for today</h2><button class="btn sm" data-act="newtodo">+ Task</button></div>
    ${top.length?`<div class="list">${top.map(t=>todoRow(t)).join("")}</div>`:`<p class="empty">Nothing urgent or due. Nice.</p>`}
    ${more.length?`<details class="more"><summary>+ ${more.length} more due</summary><div class="list">${more.map(t=>todoRow(t)).join("")}</div></details>`:""}
    ${doneToday.length?`<span class="tiny muted">${doneToday.length} done today ✓</span>`:""}</section>
  <section class="card sky"><div class="card-h"><h2>Water</h2><button class="link" data-go="fitness">Fitness</button></div>${waterBlock(k)}</section>
  <section class="card"><div class="card-h"><h2>Today's timeline</h2><div class="row"><button class="link" data-go="schedule" data-scd="${k}">Schedule</button></div></div>
    ${bl.length?`<div class="list">${bl.map(blockRow).join("")}</div>`:`<p class="empty">Nothing planned yet. Add a block, sync your calendar, or start a focus session.</p>`}</section>
  <section class="card mint"><div class="card-h"><h2>Habits</h2><button class="link" data-go="habits">Streaks and edit</button></div>${habitsBlock(k)}</section>
  <section class="card peach"><div class="card-h"><h2>Money</h2><button class="link" data-go="money">Open Money</button></div>
    <div class="row between"><div><div class="eyebrow">Spent today</div><div class="big" style="color:var(--spend)">${rs(spentOn(k))}</div><span class="tiny muted">${rs(monthStats(monthOf(k)).spent)} this month</span></div>
    <button class="btn sm" data-act="spend" style="background:var(--spend)">− Spent</button></div></section>
  ${scoreMini(k)}
  </div>`;
}};
let lastTouch=0; ["touchstart","touchmove","scroll","wheel"].forEach(ev=>addEventListener(ev,()=>{ lastTouch=Date.now(); },{passive:true}));
setInterval(()=>{ if(current==="today" && document.visibilityState==="visible" && Date.now()-lastTouch>4000 && !$(".scrim") && !/INPUT|TEXTAREA/.test((document.activeElement||{}).tagName||"")) render(); }, 60000);

/* ================= FITNESS ================= */
views.fitness = { html(){
  const s=sub.fitness, segs=[["overview","Today"],["gym","Gym"],["food","Food"],["body","Weight"],["sleep","Sleep"]];
  const k=todayKey(), d=day(k), g=settings().goals, ft=foodTotals(k);
  let body="";
  if(s==="overview"){
    const row=(label,v,goal,unit,cls,act)=>`<button class="item tap" data-act="${act}" style="background:none;border-left:0;border-right:0;border-bottom:0;width:100%;text-align:left;font:inherit;color:inherit"><div class="grow"><div class="row between"><strong>${label}</strong><span><span class="num">${v}</span> <span class="small muted">${goal?`/ ${goal} ${unit}`:unit}</span></span></div>${goal?`<div class="bar ${cls}" style="margin-top:6px"><i style="width:${Math.min(100,num(String(v).replace(/,/g,""))/num(String(goal).replace(/,/g,""))*100)}%"></i></div>`:""}</div></button>`;
    body=`<div class="grid">
      <section class="card"><div class="card-h"><h2>Today's numbers</h2><button class="link" data-act="goals">Edit goals</button></div><div class="list">
        ${row("Calories",n0(ft.kcal),n0(g.kcal),"kcal",ft.kcal>g.kcal?"over":"","meal")}
        ${row("Protein",n0(ft.protein),n0(g.protein),"g","","meal")}
        ${row("Steps",n0(num(d.steps)),n0(g.steps),"","","steps")}
        ${row("Weight",d.weight?num(d.weight):"–","",d.weight?"kg"+(g.weight?` · target ${g.weight} kg`:""):"not logged","","weight")}
        ${row("Gym",(d.gym||[]).length,"",(d.gym||[]).length===1?"exercise":"exercises","","gym")}
      </div></section>
      <section class="card"><div class="card-h"><h2>Water</h2></div>${waterBlock(k)}</section>
      <section class="card span2"><div class="card-h"><h2>Last 7 days</h2></div><div class="scroll-x"><table class="plain"><thead><tr><th>Day</th><th class="r">kcal</th><th class="r">Protein</th><th class="r">Water</th><th class="r">Steps</th><th class="r">Gym</th><th class="r">kg</th></tr></thead><tbody>
      ${[0,1,2,3,4,5,6].map(i=>{ const dk=addDays(k,-i), dd=day(dk), f=foodTotals(dk); return `<tr><td>${esc(i?fmtDay(dk):"Today")}</td><td class="r">${f.kcal?n0(f.kcal):"–"}</td><td class="r">${f.protein?n0(f.protein)+" g":"–"}</td><td class="r">${num(dd.water)||"–"}</td><td class="r">${dd.steps?n0(dd.steps):"–"}</td><td class="r">${(dd.gym||[]).length?"✓ "+(dd.gym||[]).length:"–"}</td><td class="r">${dd.weight||"–"}</td></tr>`; }).join("")}
      </tbody></table></div></section></div>`;
  }
  if(s==="gym"){
    const today=d.gym||[]; const exs=settings().exercises;
    body=`<div class="grid">
      <section class="card span2"><div class="card-h"><h2>Today's workout</h2><button class="btn sm" data-act="gym">+ Log exercise</button></div>
      ${today.length?`<div class="list">${today.map(x=>{ const ls=lastSession(x.exId,k); const pr=exPR(x.exId); const top=Math.max(0,...(x.sets||[]).map(s2=>num(s2.kg)));
        return `<div class="item"><div class="grow" data-act="ex:${esc(x.exId)}" style="cursor:pointer"><strong>${esc(exName(x.exId))}</strong> ${pr&&top>=num(pr.kg)&&top>0&&pr.date===k?`<span class="pill good">Best</span>`:""}<div class="small">${esc(setsTxt(x.sets))}</div>${ls?`<div class="tiny muted">Last time ${esc(fmtShort(ls.date))}: ${esc(setsTxt(ls.sets))}</div>`:""}</div><button class="btn ghost sm" data-act="gym:${esc(x.exId)}">+ Sets</button><button class="x" data-act="delgym:${k}|${esc(x.id)}" aria-label="Remove">×</button></div>`; }).join("")}</div>`:`<p class="empty">Nothing logged yet. Tap Log exercise, pick or add one, and enter reps and kg for each set.</p>`}</section>
      <section class="card span2"><div class="card-h"><h2>Your exercises</h2><span class="tiny muted">Tap for history and bests</span></div>
      ${exs.length?`<div class="scroll-x"><table class="plain"><thead><tr><th>Exercise</th><th class="r">Best</th><th>Last session</th></tr></thead><tbody>${exs.map(x=>{ const ss=exSessions(x.id), pr=exPR(x.id); return `<tr data-act="ex:${esc(x.id)}" style="cursor:pointer"><td><strong>${esc(x.name)}</strong></td><td class="r">${pr?`${num(pr.kg)} kg × ${num(pr.reps)}`:"–"}</td><td>${ss[0]?`${esc(fmtShort(ss[0].date))}: ${esc(setsTxt(ss[0].sets))}`:"–"}</td></tr>`; }).join("")}</tbody></table></div>`:`<p class="empty">Exercises you add show up here with your best set and history.</p>`}</section></div>`;
  }
  if(s==="food"){
    const meals=d.meals||[];
    body=`<section class="card"><div class="card-h"><h2>Today</h2><button class="link" data-act="goals">Edit goals</button></div>
      <div class="stack"><div class="row between small"><span>Calories</span><span><strong>${n0(ft.kcal)}</strong> / ${n0(g.kcal)} kcal</span></div><div class="bar ${ft.kcal>g.kcal?"over":""}"><i style="width:${g.kcal?Math.min(100,ft.kcal/g.kcal*100):0}%"></i></div>
      <div class="row between small"><span>Protein</span><span><strong>${n0(ft.protein)}</strong> / ${n0(g.protein)} g</span></div><div class="bar"><i style="width:${g.protein?Math.min(100,ft.protein/g.protein*100):0}%"></i></div></div></section>
      <div class="grid">${MEALS.map(m=>{ const ms=meals.filter(x=>x.meal===m); const kc=ms.reduce((a,x)=>a+num(x.kcal),0);
        return `<section class="card"><div class="card-h"><h3>${m}</h3><div class="row"><span class="tiny muted">${kc?n0(kc)+" kcal":""}</span><button class="btn ghost sm" data-act="meal:${m}">+ Add</button></div></div>
        ${ms.length?`<div class="list">${ms.map(x=>`<div class="item"><span class="grow">${esc(x.name)}</span><span class="tiny muted">${x.kcal?n0(x.kcal)+" kcal":""}${x.protein?" · "+n0(x.protein)+" g":""}</span><button class="x" data-act="delmeal:${k}|${esc(x.id)}" aria-label="Remove ${esc(x.name)}">×</button></div>`).join("")}</div>`:`<p class="empty">Nothing yet.</p>`}</section>`; }).join("")}
      <section class="card span2"><div class="card-h"><h2>Water</h2></div>${waterBlock(k)}</section></div>`;
  }
  if(s==="sleep") body=sleepView();
  if(s==="body"){
    const ws=weights(), last=ws[ws.length-1], first30=ws.filter(w=>w.date>=addDays(k,-30));
    const delta=first30.length>1?num(last.weight)-num(first30[0].weight):null;
    let chart=`<p class="empty">Log your weight on two different days to see the trend.</p>`;
    const pts=ws.filter(w=>w.date>=addDays(k,-90));
    if(pts.length>=2){
      const W=640,H=200,P=36, vs=pts.map(w=>num(w.weight)).concat(settings().goals.weight?[num(settings().goals.weight)]:[]);
      const lo=Math.floor(Math.min(...vs)-0.5), hi=Math.ceil(Math.max(...vs)+0.5);
      const t0=parseKey(pts[0].date).getTime(), t1=parseKey(pts[pts.length-1].date).getTime();
      const X=dk=>P+(parseKey(dk).getTime()-t0)/Math.max(1,t1-t0)*(W-P-12), Y=v=>12+(hi-v)/(hi-lo)*(H-36);
      const path=pts.map((w,i)=>(i?"L":"M")+X(w.date).toFixed(1)+" "+Y(num(w.weight)).toFixed(1)).join(" ");
      const ticks=[lo,(lo+hi)/2,hi];
      chart=`<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Weight over the last 90 days">${ticks.map(t=>`<line x1="${P}" x2="${W-12}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="${P-6}" y="${Y(t)+3}" text-anchor="end">${t.toFixed(1)}</text>`).join("")}
        ${settings().goals.weight?`<line x1="${P}" x2="${W-12}" y1="${Y(num(settings().goals.weight))}" y2="${Y(num(settings().goals.weight))}" stroke="var(--good)" stroke-dasharray="4 4"/><text x="${W-14}" y="${Y(num(settings().goals.weight))-5}" text-anchor="end">target ${num(settings().goals.weight)}</text>`:""}
        <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round"/><circle cx="${X(last.date)}" cy="${Y(num(last.weight))}" r="4.5" fill="var(--accent)"/>
        <text x="${P}" y="${H-6}">${esc(fmtShort(pts[0].date))}</text><text x="${W-12}" y="${H-6}" text-anchor="end">${esc(fmtShort(last.date))}</text></svg>`;
    }
    body=`<div class="tiles"><button class="tile" data-act="weight"><span class="eyebrow">Today</span><span class="v">${d.weight?num(d.weight)+"<small> kg</small>":"<small>Tap to log</small>"}</span></button>
      <div class="tile"><span class="eyebrow">30-day change</span><span class="v">${delta==null?"–":(delta>0?"+":"")+delta.toFixed(1)+"<small> kg</small>"}</span></div>
      <button class="tile" data-act="goals"><span class="eyebrow">Target</span><span class="v">${settings().goals.weight?num(settings().goals.weight)+"<small> kg</small>":"<small>Set target</small>"}</span></button>
      <div class="tile"><span class="eyebrow">To go</span><span class="v">${settings().goals.weight&&last?(num(last.weight)-num(settings().goals.weight)).toFixed(1)+"<small> kg</small>":"–"}</span></div></div>
      <section class="card"><div class="card-h"><h2>Trend, last 90 days</h2><button class="btn sm" data-act="weight">Log weight</button></div>${chart}</section>
      <section class="card"><h2>Log</h2><div class="list">${ws.slice().reverse().slice(0,30).map(w=>`<div class="item"><span class="grow">${esc(fmtDay(w.date))}</span><span class="amt">${num(w.weight)} kg</span></div>`).join("")||`<p class="empty">No entries yet.</p>`}</div></section>`;
  }
  return header("Fitness","Gym · food · water · sleep · weight",segs,s,`<button class="icon-btn" data-act="goals">Goals</button>`)+`<div class="stack" style="gap:14px">${body}</div>`;
}};

/* ================= MONEY ================= */
const MS = { month: monthOf(todayKey()), tag:"", from:"", to:"", calDay:null };
views.money = { html(){
  const s=sub.money, segs=[["home","Home"],["calendar","Daily"],["report","Report"],["commit","Commitments"]];
  let body="";
  const monthNav=`<div class="row between"><button class="icon-btn" data-mnav="-1" aria-label="Previous month">‹</button><h2>${esc(fmtMonth(MS.month))}</h2><button class="icon-btn" data-mnav="1" aria-label="Next month">›</button></div>`;
  if(s==="home"){
    const mk=monthOf(todayKey()), st=monthStats(mk), k=todayKey(), el=new Date().getDate();
    let list=Object.values(S.money).sort((a,c)=>c.date.localeCompare(a.date)||(c.createdAt||0)-(a.createdAt||0));
    if(MS.tag) list=list.filter(m=>MS.tag==="_none"?!(m.tags||[]).length:(m.tags||[]).includes(MS.tag));
    if(MS.from) list=list.filter(m=>m.date>=MS.from); if(MS.to) list=list.filter(m=>m.date<=MS.to);
    body=`<section class="card"><div class="card-h"><span class="eyebrow">${esc(fmtMonth(mk))}</span></div>
      <div class="kv"><dt>Received</dt><dd style="color:var(--good)">${rs(st.recv)}</dd><dt>Spent</dt><dd style="color:var(--spend)">${rs(st.spent)}</dd><dt>Left (received − spent)</dt><dd>${rs(st.recv-st.spent)}</dd></div></section>
      <div class="tiles"><div class="tile"><span class="eyebrow">Spent today</span><span class="v" style="color:var(--spend)">${rs(spentOn(k))}</span></div><div class="tile"><span class="eyebrow">Daily average</span><span class="v">${rs(st.spent/el)}</span></div>
        <button class="tile" data-act="spend"><span class="eyebrow">Log</span><span class="v" style="color:var(--spend)">− Spent</span></button><button class="tile" data-act="recv"><span class="eyebrow">Log</span><span class="v" style="color:var(--good)">+ Received</span></button></div>
      <section class="card"><div class="card-h"><h2>Entries</h2><button class="link" data-act="tags">Manage tags</button></div>
        <div class="form"><label class="f full">Tag<select id="mf-tag"><option value="">All tags</option>${settings().tags.map(t=>`<option value="${esc(t.id)}" ${MS.tag===t.id?"selected":""}>${esc(t.name)}</option>`).join("")}<option value="_none" ${MS.tag==="_none"?"selected":""}>Untagged</option></select></label>
        <label class="f">From<input type="date" id="mf-from" value="${esc(MS.from)}"></label><label class="f">To<input type="date" id="mf-to" value="${esc(MS.to)}"></label></div>
        <div class="list">${list.slice(0,60).map(moneyRow).join("")||`<p class="empty">No entries${MS.tag||MS.from||MS.to?" match these filters":" yet. Tap + Spent or + Received to log one"}.</p>`}</div>
        ${list.length>60?`<p class="tiny muted mt0">Showing the latest 60 of ${list.length}. Narrow the dates to see older ones.</p>`:""}</section>`;
  }
  if(s==="calendar"){
    const mk=MS.month, st=monthStats(mk), dim=daysInMonth(mk), [y,m]=mk.split("-").map(Number); const first=(new Date(y,m-1,1).getDay()+6)%7;
    const max=Math.max(1,...Object.values(st.byDay)); const k=todayKey();
    let cells=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d=>`<div class="dow">${d}</div>`).join("")+Array(first).fill(`<div class="blank"></div>`).join("");
    for(let i=1;i<=dim;i++){ const dk=`${mk}-${String(i).padStart(2,"0")}`, v=st.byDay[dk]||0; cells+=`<button data-calday="${dk}" class="${dk===k?"today":""} ${dk===MS.calDay?"sel":""}" style="${v?`background:color-mix(in srgb, var(--spend) ${Math.round(8+v/max*30)}%, var(--surface))`:""}" aria-label="${esc(fmtDay(dk))}: ${rs(v)}"><span class="d">${i}</span><span class="s">${v?rs(v):""}</span></button>`; }
    const W=640,H=150,P=8,bw=(W-P*2)/dim;
    let bars=`<svg viewBox="0 0 ${W} ${H+16}" width="100%" role="img" aria-label="Spend per day">`;
    for(let i=1;i<=dim;i++){ const dk=`${mk}-${String(i).padStart(2,"0")}`, v=st.byDay[dk]||0, h=v/max*(H-10); bars+=`<rect x="${(P+(i-1)*bw+1).toFixed(1)}" y="${(H-h).toFixed(1)}" width="${(bw-2).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${dk===MS.calDay?"var(--accent)":"var(--spend)"}" opacity="${v?1:0}"/>`; if(i===1||i%5===0) bars+=`<text x="${(P+(i-0.5)*bw).toFixed(1)}" y="${H+13}" text-anchor="middle">${i}</text>`; }
    bars+=`<line x1="${P}" x2="${W-P}" y1="${H}" y2="${H}" stroke="var(--line)"/></svg>`;
    const sel=MS.calDay&&MS.calDay.startsWith(mk)?MS.calDay:null; const dayList=sel?Object.values(S.money).filter(x=>x.date===sel).sort((a,c)=>(c.createdAt||0)-(a.createdAt||0)):[];
    body=`${monthNav}<section class="card"><div class="cal">${cells}</div></section>
      <section class="card"><div class="card-h"><h2>Spend per day</h2><span class="small muted">Biggest day ${rs(max===1&&!Object.keys(st.byDay).length?0:max)}</span></div>${bars}</section>
      <section class="card"><h2>${sel?esc(fmtDay(sel)):"Tap a day"}</h2>${sel?(dayList.length?`<div class="list">${dayList.map(moneyRow).join("")}</div>`:`<p class="empty">Nothing logged that day.</p>`):`<p class="empty">Tap a day in the calendar to see its entries.</p>`}</section>`;
  }
  if(s==="report"){
    const mk=MS.month, st=monthStats(mk), prev=monthStats(shiftMonth(mk,-1));
    const save=st.recv-st.spent, pct=st.recv?save/st.recv*100:null;
    const tags=Object.entries(st.byTag).sort((a,c)=>c[1]-a[1]); const top=tags[0]?tags[0][1]:1;
    const allTags=[...new Set([...Object.keys(st.byTag),...Object.keys(prev.byTag)])];
    const topExp=st.es.filter(e=>e.kind==="expense").sort((a,c)=>num(c.amount)-num(a.amount)).slice(0,5);
    const topDays=Object.entries(st.byDay).sort((a,c)=>c[1]-a[1]).slice(0,5);
    const months=[...new Set(Object.values(S.money).map(m=>monthOf(m.date)))].sort().reverse().slice(0,12);
    const chg=(a,b2)=>{ if(!b2) return a?`<span class="up">new</span>`:"–"; const p=(a-b2)/b2*100; return `<span class="${p>0?"up":"down"}">${p>0?"▲":"▼"} ${Math.abs(p).toFixed(0)}%</span>`; };
    body=`${monthNav}<div class="tiles"><div class="tile"><span class="eyebrow">Received</span><span class="v" style="color:var(--good)">${rs(st.recv)}</span></div><div class="tile"><span class="eyebrow">Spent</span><span class="v" style="color:var(--spend)">${rs(st.spent)}</span><span class="tiny muted">${chg(st.spent,prev.spent)} vs last month</span></div>
      <div class="tile"><span class="eyebrow">Saved</span><span class="v">${rs(save)}</span><span class="tiny muted">${pct==null?"no income logged":pct.toFixed(0)+"% of income"}</span></div><div class="tile"><span class="eyebrow">Entries</span><span class="v">${st.es.length}</span></div></div>
      <div class="grid">
      <section class="card"><h2>Spent by tag</h2>${tags.length?tags.map(([id,v])=>`<div class="stack" style="gap:4px"><div class="row between small">${tagLabel(id==="_none"?null:id)}<span class="amt">${rs(v)} <span class="tiny muted">${(v/st.spent*100).toFixed(0)}%</span></span></div><div class="bar"><i style="width:${v/top*100}%;background:${esc((tagById(id)||{}).color||"var(--line)")}"></i></div></div>`).join(""):`<p class="empty">No spending this month.</p>`}
        <p class="tiny muted mt0">An entry with two tags counts in both, so tags can add up to more than the total.</p></section>
      <section class="card"><h2>Compared with ${esc(fmtMonth(shiftMonth(mk,-1)))}</h2>${allTags.length?`<div class="scroll-x"><table class="plain"><thead><tr><th>Tag</th><th class="r">Last</th><th class="r">This</th><th class="r">Change</th></tr></thead><tbody>${allTags.sort((a,c)=>(st.byTag[c]||0)-(st.byTag[a]||0)).map(id=>`<tr><td>${id==="_none"?"Untagged":esc((tagById(id)||{}).name||"Deleted tag")}</td><td class="r">${rs(prev.byTag[id]||0)}</td><td class="r">${rs(st.byTag[id]||0)}</td><td class="r">${chg(st.byTag[id]||0,prev.byTag[id]||0)}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty">Nothing to compare yet.</p>`}</section>
      <section class="card"><h2>Biggest expenses</h2><div class="list">${topExp.map(moneyRow).join("")||`<p class="empty">None yet.</p>`}</div></section>
      <section class="card"><h2>Highest-spend days</h2><div class="list">${topDays.map(([dk,v])=>`<div class="item tap" data-calgo="${dk}"><span class="grow"><strong>${esc(fmtDay(dk))}</strong></span><span class="amt">${rs(v)}</span></div>`).join("")||`<p class="empty">None yet.</p>`}</div></section>
      <section class="card span2"><div class="card-h"><h2>Past months</h2><button class="btn ghost sm" data-act="csv">Export CSV</button></div>${months.length?`<div class="scroll-x"><table class="plain"><thead><tr><th>Month</th><th class="r">Received</th><th class="r">Spent</th><th class="r">Saved</th></tr></thead><tbody>${months.map(m2=>{ const x=monthStats(m2); return `<tr data-month="${m2}" style="cursor:pointer"><td>${esc(fmtMonth(m2))}</td><td class="r">${rs(x.recv)}</td><td class="r">${rs(x.spent)}</td><td class="r">${rs(x.recv-x.spent)}</td></tr>`; }).join("")}</tbody></table></div>`:`<p class="empty">Months appear here once you log entries.</p>`}</section></div>`;
  }
  if(s==="commit"){
    const cs=Object.values(S.commitments).sort((a,c)=>(a.due||"9").localeCompare(c.due||"9"));
    const owe=cs.filter(c=>c.type!=="Owed to me").reduce((a,c)=>a+num(c.remaining),0), owed=cs.filter(c=>c.type==="Owed to me").reduce((a,c)=>a+num(c.remaining),0);
    const mk=monthOf(todayKey()); const dueM=cs.filter(c=>c.due&&monthOf(c.due)<=mk&&num(c.remaining)>0&&c.type!=="Owed to me").reduce((a,c)=>a+num(c.monthly||0),0);
    body=`<div class="banner">For your reference only. Nothing here changes your spending or reports.</div>
      <div class="tiles" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div class="tile"><span class="eyebrow">You owe</span><span class="v" style="color:var(--spend)">${rs(owe)}</span></div><div class="tile"><span class="eyebrow">Owed to you</span><span class="v" style="color:var(--good)">${rs(owed)}</span></div><div class="tile"><span class="eyebrow">Due this month</span><span class="v">${rs(dueM)}</span></div></div>
      <section class="card"><div class="card-h"><h2>Commitments and loans</h2><button class="btn sm" data-act="commit">+ Add</button></div>
      ${cs.length?`<div class="list">${cs.map(c=>{ const paid=num(c.total)?(1-num(c.remaining)/num(c.total))*100:0; const late=c.due&&c.due<todayKey()&&num(c.remaining)>0;
        return `<div class="item tap" data-act="commit:${esc(c.id)}"><div class="grow"><div class="row between"><strong>${esc(c.name)}</strong><span class="amt">${rs(num(c.remaining))} <span class="tiny muted">of ${rs(num(c.total))}</span></span></div>
        <div class="row" style="gap:6px;margin:3px 0 6px"><span class="pill ${c.type==="Owed to me"?"good":"acc"}">${esc(c.type)}</span>${c.monthly?`<span class="tiny muted">${rs(c.monthly)}/month</span>`:""}${c.due?`<span class="pill ${late?"late":""}">due ${esc(fmtShort(c.due))}</span>`:""}</div>
        <div class="bar"><i style="width:${Math.max(0,Math.min(100,paid))}%"></i></div>${c.notes?`<div class="tiny muted" style="margin-top:4px">${esc(c.notes)}</div>`:""}</div></div>`; }).join("")}</div>`:`<p class="empty">Add loans, EMIs, money you owe or are owed, and other commitments to keep track of them here.</p>`}</section>`;
  }
  return header("Money","₹ in and out",segs,s,`<button class="icon-btn" data-act="tags">Tags</button>`)+`<div class="stack" style="gap:14px">${body}</div>`;
},
after(){
  const t=$("#mf-tag"); if(t) t.onchange=()=>{ MS.tag=t.value; render(); };
  const f=$("#mf-from"); if(f) f.onchange=()=>{ MS.from=f.value; render(); };
  const to=$("#mf-to"); if(to) to.onchange=()=>{ MS.to=to.value; render(); };
}};
function moneyRow(m){
  const inc=m.kind==="income";
  return `<div class="item tap" data-act="money:${esc(m.id)}"><div class="grow"><div class="row" style="gap:8px">${(m.tags||[]).length?m.tags.map(tagLabel).join(""):tagLabel(null)}</div><div class="small">${m.note?esc(m.note):`<span class="muted">${inc?"Received":"Spent"}</span>`}</div><div class="tiny muted">${esc(fmtDay(m.date))}${m.mode?" · "+esc(m.mode):""}</div></div><span class="amt" style="color:${inc?"var(--good)":"var(--ink)"}">${inc?"+":"−"}${rs(num(m.amount))}</span></div>`;
}
document.addEventListener("click",e=>{
  const n=e.target.closest("[data-mnav]"); if(n){ MS.month=shiftMonth(MS.month,+n.dataset.mnav); render(); return; }
  const c=e.target.closest("[data-calday]"); if(c){ MS.calDay=c.dataset.calday; render(); return; }
  const g=e.target.closest("[data-calgo]"); if(g){ MS.calDay=g.dataset.calgo; sub.money="calendar"; render(); return; }
  const m=e.target.closest("[data-month]"); if(m){ MS.month=m.dataset.month; window.scrollTo(0,0); render(); return; }
});
async function exportCsv(){
  const rows=[["Date","Type","Amount (INR)","Tags","Mode","Note"]].concat(Object.values(S.money).sort((a,c)=>a.date.localeCompare(c.date)).map(m=>[m.date,m.kind==="income"?"Received":"Spent",num(m.amount),(m.tags||[]).map(id=>(tagById(id)||{}).name||"").filter(Boolean).join("; "),m.mode||"",m.note||""]));
  const csv=rows.map(r=>r.map(v=>{ const s=String(v); return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s; }).join(",")).join("\n");
  try{ await downloads.save({filename:`abhiOS-money-${todayKey()}.csv`, data:csv}); }catch(e){ toast("Export was cancelled."); }
}

/* ================= TODOS ================= */

/* ---- gamified to-dos ---- */
const PTS={urgent:30, high:20, medium:10, low:5};
const tPts = t => PTS[t.priority||"medium"]||10;
const doneOn = k => Object.values(S.todos).filter(t=>t.done&&t.doneDay===k);
const ptsOn = k => doneOn(k).reduce((a,t)=>a+tPts(t),0);
const xpGoal = () => num(settings().todoXpGoal)||60;
function levelOf(xp){ let lv=1, need=100, acc=0; while(xp>=acc+need){ acc+=need; lv++; need=100+(lv-1)*50; } return {lv, into:xp-acc, need}; }
function todoStreak(){ let k=todayKey(), n=0; if(doneOn(k).length<3) k=addDays(k,-1); while(doneOn(k).length>=3){ n++; k=addDays(k,-1); } return n; }
function todayLists(){
  const k=todayKey(), all=Object.values(S.todos);
  const open=all.filter(t=>!t.done&&(t.due===k||(t.priority==="urgent"&&(!t.due||t.due<k))))
    .sort((a,b)=>prioRank(a.priority)-prioRank(b.priority)||(a.time||"99").localeCompare(b.time||"99")||(a.createdAt||0)-(b.createdAt||0));
  const done=all.filter(t=>t.done&&t.doneDay===k).sort((a,b)=>(a.doneAt||0)-(b.doneAt||0));
  return {open, done};
}
const backlogList = () => Object.values(S.todos).filter(t=>!t.done&&t.due&&t.due<todayKey()&&t.priority!=="urgent").sort((a,b)=>b.due.localeCompare(a.due)||prioRank(a.priority)-prioRank(b.priority));
function todoBadges(){
  const k=todayKey(), d=doneOn(k), {open}=todayLists(), wk=addDays(k,-6);
  const busted=Object.values(S.todos).filter(t=>t.done&&t.wasBacklog&&t.doneDay>=wk).length;
  return [["🌅","Early bird", d.some(t=>t.doneAt&&new Date(t.doneAt).getHours()<10), "A task done before 10 AM"],
          ["🧹","Backlog buster", busted>=5, `${Math.min(busted,5)}/5 backlog tasks cleared this week`],
          ["🎯","Zero day", !open.length&&d.length>0, "Clear everything on today's list"]];
}
function vt(fn){ if(document.startViewTransition && !matchMedia("(prefers-reduced-motion:reduce)").matches) document.startViewTransition(fn); else fn(); }
function popPts(el,n){ try{ const r=el.getBoundingClientRect(), p=document.createElement("div"); p.className="ptspop"; p.textContent="+"+n; p.style.left=(r.left+r.width/2)+"px"; p.style.top=(r.top-6)+"px"; document.body.append(p); setTimeout(()=>p.remove(),950); }catch(e){} }
function celebrate(){ const c=document.createElement("div"); c.className="confetti"; const cols=["#145F57","#F2B33D","#E8704A","#6AB3E6","#7BD4A8","#C58BE0"];
  for(let i=0;i<46;i++){ const b=document.createElement("i"); b.style.left=Math.random()*100+"%"; b.style.background=cols[i%cols.length]; b.style.setProperty("--dx",(Math.random()*160-80)+"px"); b.style.setProperty("--r",(Math.random()*720-360)+"deg"); b.style.animationDelay=(Math.random()*.25)+"s"; c.append(b); }
  document.body.append(c); setTimeout(()=>c.remove(),2000); }
function afterTick(){ const k=todayKey(), {open,done}=todayLists(); let seen=false; try{ seen=localStorage.getItem("abhios-cleared")===k; }catch(e){}
  if(!open.length && done.length && !seen){ try{ localStorage.setItem("abhios-cleared",k); }catch(e){} celebrate(); toast(`Day cleared 🎉 ${ptsOn(k)} points today`); } }
function tickTodo(id, btn){
  const t=S.todos[id]; if(!t) return;
  if(t.done){ vt(()=>completeTodo(id,false)); return; }
  const row=btn&&btn.closest(".titem"); if(row) row.classList.add("ticking"); if(btn) popPts(btn,tPts(t));
  setTimeout(()=>{ vt(()=>completeTodo(id,true)); afterTick(); }, 330);
}
function moveTodo(id, where){
  const t=structuredClone(S.todos[id]); if(!t) return; const prev=structuredClone(t), k=todayKey();
  t.due = where==="today"?k : where==="tomorrow"?addDays(k,1) : null;
  vt(()=>setDoc("todos",t));
  toast(where==="today"?"Moved to today":where==="tomorrow"?"Pushed to tomorrow":"Moved to Someday", ()=>vt(()=>setDoc("todos",prev)));
}
function todoMeta(t, extra=""){
  const k=todayKey(), cl=t.checklist||[];
  const bits=[t.type==="Professional"?`<span class="pill acc">Pro</span>`:"", t.for?`<span class="tiny muted">${esc(t.for)}</span>`:"", ...(t.tags||[]).map(g=>`<span class="tiny muted">#${esc(g)}</span>`),
    t.time&&!t.done?`<span class="tiny muted">⏰ ${esc(fmtTime(t.time))}</span>`:"", t.repeat?`<span class="tiny muted">↻ ${esc(t.repeat.freq==="custom"?`every ${t.repeat.every} days`:t.repeat.freq)}</span>`:"",
    cl.length?`<span class="tiny muted">${cl.filter(c=>c.done).length}/${cl.length} steps</span>`:"", !t.done&&t.due&&t.due<k?`<span class="pill late">${esc(dayLabel(t.due))}</span>`:"", !t.done&&t.due&&t.due>addDays(k,0)&&extra!=="date"?`<span class="tiny muted">${esc(dayLabel(t.due))}</span>`:"", extra&&extra!=="date"?extra:""].filter(Boolean).join(" ");
  return bits?`<div class="tmeta">${bits}</div>`:"";
}
function tItem(t, mode="today"){
  const p=t.priority||"medium";
  return `<div class="titem p-${p} ${t.done?"is-done":""}" data-tid="${esc(t.id)}" style="view-transition-name:tt-${esc(t.id)}">
    <div class="tswipe" aria-hidden="true"><span class="sw-l">✓ ${t.done?"Undo":"Done"}</span><span class="sw-r">${mode==="today"?"Tomorrow →":"Today →"}</span></div>
    <div class="tbody"><button class="tcheck" data-tcheck="${esc(t.id)}" aria-pressed="${!!t.done}" aria-label="${t.done?"Undo":"Finish"}: ${esc(t.title)}"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
      <div class="grow" data-act="todo:${esc(t.id)}"><span class="ttl">${esc(t.title)}</span>${todoMeta(t, mode==="upcoming"?"date":"")}</div>
      <span class="tpts">${p==="urgent"&&!t.done?"Urgent · ":""}+${tPts(t)}</span>
      ${mode==="backlog"?`<div class="tacts"><button class="btn sm" data-tmove="${esc(t.id)}|today">→ Today</button><button class="btn ghost sm" data-tmove="${esc(t.id)}|someday">Someday</button><button class="btn ghost sm danger-t" data-tdel="${esc(t.id)}" aria-label="Delete">✕</button></div>`:""}
    </div></div>`;
}
function gameCard(){
  const k=todayKey(), pts=ptsOn(k), goal=xpGoal(), L=levelOf(Object.values(S.todos).filter(t=>t.done).reduce((a,t)=>a+tPts(t),0)), st=todoStreak();
  return `<section class="card tgame"><div class="tg-top"><div class="tg-lv" title="Level"><small>LEVEL</small>${L.lv}</div>
      <div class="grow" style="min-width:0"><div class="row between"><strong>${pts} <span class="muted" style="font-weight:600">/ ${goal} pts today</span></strong><span class="small">${st?`🔥 ${st} day${st===1?"":"s"}`:`<span class="muted">Streak: 3 tasks a day</span>`}</span></div>
        <div class="tg-bar"><i style="width:${Math.min(100,pts/goal*100)}%"></i></div>
        <div class="tiny muted" style="margin-top:4px">${L.need-L.into} pts to level ${L.lv+1}</div></div></div>
    <div class="tg-badges">${todoBadges().map(([e,n,on,why])=>`<span class="tbadge ${on?"on":""}" title="${esc(why)}">${e} ${n}</span>`).join("")}</div></section>`;
}
const TF = { type:"", for:"", tag:"", prio:"", sort:"priority", group:"none", q:"", open:false };
views.todos = { html(){
  if(!["today","backlog","upcoming","someday","history"].includes(sub.todos)) sub.todos="today";
  const s=sub.todos, all=Object.values(S.todos), k=todayKey(), {open,done}=todayLists(), back=backlogList();
  const segs=[["today",`Today${open.length?" "+open.length:""}`],["backlog",`Backlog${back.length?` <b class="segbadge">${back.length}</b>`:""}`],["upcoming","Upcoming"],["someday","Someday"],["history","History"]];
  let body="";
  if(s==="today"){
    body=`${gameCard()}
    <form class="tq" id="tq" autocomplete="off"><span class="tq-plus">+</span><input type="text" id="tq-in" placeholder="Add to today… (end with ! for high, !! for urgent)" aria-label="Add a task for today"><button class="btn sm">Add</button></form>
    <section class="card">${open.length?`<div class="list">${open.map(t=>tItem(t,"today")).join("")}</div>`:done.length?`<div class="cleared"><div style="font-size:1.8rem">🎉</div><strong>Day cleared</strong><span class="small muted">Everything on today's list is done. ${ptsOn(k)} points earned.</span></div>`:`<p class="empty">A fresh list. Type above to add your first task for today.</p>`}
      ${done.length?`<div class="tdiv">Done today · ${done.length}</div><div class="list">${done.map(t=>tItem(t,"today")).join("")}</div><span class="tiny muted">Done tasks stay here today and move to History tomorrow.</span>`:""}
      ${back.length?`<button class="tback" data-seg="backlog">📥 ${back.length} unfinished task${back.length===1?"":"s"} waiting in Backlog <span>→</span></button>`:""}</section>
    <p class="tiny muted swipe-hint">On your phone, swipe a task right to finish it or left to push it to tomorrow.</p>`;
  } else if(s==="backlog"){
    const g=[["Yesterday",t=>t.due===addDays(k,-1)],["This week",t=>t.due<addDays(k,-1)&&t.due>=addDays(k,-7)],["Older",t=>t.due<addDays(k,-7)]];
    body=back.length?`<section class="card"><div class="card-h"><h2>Unfinished from earlier days</h2><button class="btn sm" data-tall="today">All → Today</button></div>
      ${g.map(([n,f])=>{ const ts=back.filter(f); return ts.length?`<div class="tdiv">${n} · ${ts.length}</div><div class="list">${ts.map(t=>tItem(t,"backlog")).join("")}</div>`:""; }).join("")}</section>`
      :`<section class="card"><div class="cleared"><div style="font-size:1.8rem">🧹</div><strong>Backlog is empty</strong><span class="small muted">Anything you don't finish on a day lands here the next morning.</span></div></section>`;
  } else if(s==="upcoming"){
    const ts=all.filter(t=>!t.done&&t.due&&t.due>k).sort((a,b)=>a.due.localeCompare(b.due)||prioRank(a.priority)-prioRank(b.priority));
    const days=[...new Set(ts.map(t=>t.due))];
    body=`<section class="card">${ts.length?days.map(d=>`<div class="tdiv">${esc(dayLabel(d))}</div><div class="list">${ts.filter(t=>t.due===d).map(t=>tItem(t,"upcoming")).join("")}</div>`).join(""):`<p class="empty">Nothing planned for later. Add a task with a future date.</p>`}</section>`;
  } else if(s==="someday"){
    const ts=all.filter(t=>!t.done&&!t.due&&t.priority!=="urgent").sort((a,b)=>prioRank(a.priority)-prioRank(b.priority)||(b.createdAt||0)-(a.createdAt||0));
    body=`<section class="card">${ts.length?`<div class="list">${ts.map(t=>tItem(t,"someday")).join("")}</div>`:`<p class="empty">Ideas and tasks with no date live here.</p>`}</section>`;
  } else {
    let ts=all.filter(t=>t.done&&t.doneDay&&t.doneDay<k).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
    if(TF.q){ const q=TF.q.toLowerCase(); ts=ts.filter(t=>(t.title+" "+(t.details||"")+" "+(t.for||"")+" "+(t.tags||[]).join(" ")).toLowerCase().includes(q)); }
    const days=[...new Set(ts.map(t=>t.doneDay))].slice(0,60);
    body=`<input type="search" id="tf-q" placeholder="Search finished tasks" value="${esc(TF.q)}" aria-label="Search history">
      <section class="card">${days.length?days.map(d=>{ const x=ts.filter(t=>t.doneDay===d); return `<div class="tdiv">${esc(dayLabel(d))} · ${x.length} done · ${x.reduce((a,t)=>a+tPts(t),0)} pts</div><div class="list">${x.map(t=>tItem(t,"history")).join("")}</div>`; }).join(""):`<p class="empty">${TF.q?"No finished tasks match that search.":"Tasks you finish move here the next day and stay forever."}</p>`}</section>`;
  }
  return header("To-dos","Personal and professional",segs,s,`<div class="row"><button class="icon-btn" data-act="forlists">Lists</button><button class="btn sm" data-act="newtodo">+ Task</button></div>`)+`<div class="stack" style="gap:14px">${body}</div>`;
},
after(){
  const q=$("#tf-q"); if(q) q.oninput=()=>{ TF.q=q.value; render(); };
  const f=$("#tq"); if(f) f.onsubmit=e=>{ e.preventDefault(); const inp=$("#tq-in"); let v=inp.value.trim(); if(!v) return;
    let pr="medium"; if(/!!\s*$/.test(v)){ pr="urgent"; v=v.replace(/!!\s*$/,""); } else if(/!\s*$/.test(v)){ pr="high"; v=v.replace(/!\s*$/,""); }
    const t={id:uid(), title:v.trim(), type:/@work\b/i.test(v)?"Professional":"Personal", for:"", tags:[], priority:pr, due:todayKey(), time:"", repeat:null, checklist:[], details:"", done:false, doneAt:null, doneDay:null, createdAt:Date.now()};
    t.title=t.title.replace(/\s*@work\b/i,"").trim(); vt(()=>setDoc("todos",t)); const ni=$("#tq-in"); if(ni){ ni.value=""; ni.focus(); } };
}};
document.addEventListener("click", e=>{
  if(Date.now()<SWIPE_BLOCK){ if(e.target.closest(".titem")){ e.preventDefault(); e.stopPropagation(); return; } }
  const c=e.target.closest("[data-tcheck]"); if(c){ e.stopPropagation(); tickTodo(c.dataset.tcheck,c); return; }
  const m=e.target.closest("[data-tmove]"); if(m){ e.stopPropagation(); const [id,w]=m.dataset.tmove.split("|"); moveTodo(id,w); return; }
  const dl=e.target.closest("[data-tdel]"); if(dl){ e.stopPropagation(); const o=S.todos[dl.dataset.tdel]; vt(()=>delDoc("todos",dl.dataset.tdel)); toast("Deleted",()=>vt(()=>setDoc("todos",o))); return; }
  const al=e.target.closest("[data-tall]"); if(al){ e.stopPropagation(); const ids=backlogList().map(t=>t.id), prev=ids.map(id=>structuredClone(S.todos[id]));
    vt(()=>{ ids.forEach(id=>{ const t=structuredClone(S.todos[id]); t.due=todayKey(); S.todos[id]=t; put("todos/"+id,t,150); }); sub.todos="today"; render(); });
    toast(`${ids.length} moved to today`,()=>vt(()=>{ prev.forEach(t=>{ S.todos[t.id]=t; put("todos/"+t.id,t,150); }); render(); })); return; }
}, true);
/* swipe on phone: right = finish, left = tomorrow (today) / today (backlog, someday, upcoming) */
let SW=null, SWIPE_BLOCK=0;
document.addEventListener("touchstart", e=>{ const it=e.target.closest(".titem"); if(!it||e.touches.length>1){ SW=null; return; } const p=e.touches[0]; SW={it,x:p.clientX,y:p.clientY,dx:0,on:false,dead:false}; }, {passive:true});
document.addEventListener("touchmove", e=>{ if(!SW||SW.dead) return; const p=e.touches[0], dx=p.clientX-SW.x, dy=p.clientY-SW.y;
  if(!SW.on){ if(Math.abs(dy)>10&&Math.abs(dy)>Math.abs(dx)){ SW.dead=true; return; } if(Math.abs(dx)>12&&Math.abs(dx)>Math.abs(dy)*1.4){ SW.on=true; SW.it.classList.add("dragging"); } else return; }
  e.preventDefault(); SW.dx=dx; const b=$(".tbody",SW.it); b.style.transform=`translateX(${dx>0?Math.min(dx,140):Math.max(dx,-140)}px)`;
  SW.it.classList.toggle("sw-right",dx>0); SW.it.classList.toggle("sw-left",dx<0); SW.it.classList.toggle("sw-go",Math.abs(dx)>80);
}, {passive:false});
document.addEventListener("touchend", ()=>{ if(!SW) return; const {it,dx,on}=SW; SW=null; if(!on) return; SWIPE_BLOCK=Date.now()+350;
  const b=$(".tbody",it); it.classList.remove("dragging"); b.style.transform="";
  setTimeout(()=>it.classList.remove("sw-right","sw-left","sw-go"),250);
  const id=it.dataset.tid, t=S.todos[id]; if(!t) return;
  if(dx>80) tickTodo(id,$(".tcheck",it));
  else if(dx<-80 && !t.done) moveTodo(id, t.due===todayKey()?"tomorrow":"today");
}, {passive:true});

/* ================= SCHEDULE ================= */
const SC = { date: todayKey() };
const nowHM = () => { const d=new Date(); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
const fmtTime = t => { if(!t) return ""; const [h,m]=t.split(":").map(Number); return new Date(2000,0,1,h,m).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit"}); };
function blocksOn(k){ return Object.values(S.schedule).filter(b=>b.date===k).sort((a,b)=>(a.start||"99").localeCompare(b.start||"99")||(a.createdAt||0)-(b.createdAt||0)); }
function typeColor(t){ const i=settings().schedTypes.indexOf(t); return TAG_COLORS[(i<0?7:i)%TAG_COLORS.length]; }
function dayLabel(k){ const t=todayKey(); return k===t?"Today":k===addDays(t,1)?"Tomorrow":k===addDays(t,-1)?"Yesterday":fmtDay(k); }
function blockRow(b){
  const live = b.date===todayKey() && !b.done && b.start && b.start<=nowHM() && b.end && b.end>nowHM();
  const c = b.type ? typeColor(b.type) : "#8A9794";
  return `<div class="tl"><span class="t">${b.start?esc(fmtTime(b.start)):"Any time"}</span><div class="b" style="--c:${esc(c)}"><input type="checkbox" class="check" data-blk="${esc(b.id)}" ${b.done?"checked":""} aria-label="Done: ${esc(b.title)}">
   <div class="grow" data-act="blk:${esc(b.id)}" style="cursor:pointer"><strong class="${b.done?"done-text":""}" style="font-weight:600">${esc(b.title)}</strong>
   <div class="row" style="gap:6px">${b.end?`<span class="tiny muted">${esc(fmtTime(b.start))} – ${esc(fmtTime(b.end))}</span>`:""}${b.source==="gcal"?`<span class="tiny muted">Google Calendar</span>`:b.type?`<span class="tiny muted">${esc(b.type)}</span>`:""}${live?`<span class="pill good">Now</span>`:""}</div>
   ${b.notes?`<div class="tiny muted">${esc(b.notes.slice(0,140))}</div>`:""}</div></div></div>`;
}
function blockSheet(id, preset={}){
  const b = id ? S.schedule[id] : null; if(id && !b) return;
  const o = b ? {...b} : {date:preset.date||SC.date||todayKey(), start:preset.start||"", end:"", title:"", type:settings().schedTypes[0]||"", notes:"", done:false};
  sheet(b?"Edit block":"Add to schedule", `<form class="form" id="bk" autocomplete="off">
    <label class="f full">What<input type="text" id="bk-title" value="${esc(o.title)}" placeholder="e.g. Client call, Deep work, Gym" required></label>
    <label class="f full">Date<input type="date" id="bk-date" value="${esc(o.date)}"></label>
    <label class="f">Start<input type="time" id="bk-start" value="${esc(o.start)}"></label>
    <label class="f">End<input type="time" id="bk-end" value="${esc(o.end)}"></label>
    <div class="stack full"><span class="eyebrow">Type</span><div class="chips" id="bk-type">${settings().schedTypes.map(t=>`<button type="button" class="chip" data-v="${esc(t)}" aria-pressed="${t===o.type}"><span class="sw" style="background:${esc(typeColor(t))}"></span>${esc(t)}</button>`).join("")}<button type="button" class="chip" id="bk-newtype">+ New type</button></div></div>
    <label class="f full">Notes<textarea id="bk-notes" placeholder="Agenda, people, links, what happened">${esc(o.notes)}</textarea></label>
    ${o.source==="gcal"?`<p class="tip full mt0">From Google Calendar. Edits here stay in abhiOS, and the next sync updates the time and title from your calendar.</p>`:""}
    <label class="row full small"><input type="checkbox" class="check" id="bk-done" ${o.done?"checked":""}> Done (tick to log something you already did)</label>
    <button class="btn full">${b?"Save changes":"Add"}</button>
    ${b?`<button type="button" class="btn ghost full" id="bk-copy">Copy to the next day</button><button type="button" class="btn danger full" id="bk-del">Delete</button>`:""}</form>`, (root,close)=>{
    chipSelect(root,"#bk-type",false);
    $("#bk-newtype",root).onclick=()=>{ if($("#bk-nt",root)) return; $("#bk-newtype",root).insertAdjacentHTML("beforebegin",`<span class="row" style="flex-wrap:nowrap"><input type="text" id="bk-nt" placeholder="Type" style="width:130px"><button type="button" class="btn sm" id="bk-nt-ok">Add</button></span>`); $("#bk-nt",root).focus();
      $("#bk-nt-ok",root).onclick=()=>{ const v=$("#bk-nt",root).value.trim(); if(!v) return; if(!settings().schedTypes.includes(v)){ S.settings.schedTypes=[...settings().schedTypes,v]; saveSettings(); }
        $$("#bk-type [data-v]",root).forEach(x=>x.setAttribute("aria-pressed","false"));
        $("#bk-nt",root).parentElement.outerHTML=`<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="true"><span class="sw" style="background:${esc(typeColor(v))}"></span>${esc(v)}</button>`; }; };
    const read=()=>({...o, id:o.id||uid(), title:$("#bk-title",root).value.trim(), date:$("#bk-date",root).value||todayKey(), start:$("#bk-start",root).value||"", end:$("#bk-end",root).value||"",
      type:picked(root,"#bk-type")[0]||"", notes:$("#bk-notes",root).value.trim(), done:$("#bk-done",root).checked, createdAt:o.createdAt||Date.now()});
    $("#bk",root).onsubmit=e=>{ e.preventDefault(); const n=read(); if(!n.title){ $("#bk-title",root).focus(); return; } setDoc("schedule",n); close(); toast(b?"Saved":`Added to ${dayLabel(n.date)}`); };
    if(b){
      $("#bk-copy",root).onclick=()=>{ const n=read(); const c={...n,id:uid(),date:addDays(n.date,1),done:false,createdAt:Date.now()}; setDoc("schedule",c); close(); toast(`Copied to ${dayLabel(c.date)}`); };
      $("#bk-del",root).onclick=()=>{ const old=delDoc("schedule",b.id); close(); toast("Deleted",()=>setDoc("schedule",old)); };
    }
  });
}
const blkMins = b => { const a=toMin(b.start), z=toMin(b.end); if(a==null||z==null) return 0; return (z-a+1440)%1440; };
function pastDays(){
  const t=todayKey();
  const cards=[1,2,3].map(i=>{ const k=addDays(t,-i), bl=blocksOn(k), done=bl.filter(b=>b.done).length, byType={};
    bl.forEach(b=>{ const m=blkMins(b); if(m) byType[b.type||"Other"]=(byType[b.type||"Other"]||0)+m; });
    const tot=Object.values(byType).reduce((a,m)=>a+m,0), types=Object.entries(byType).sort((a,b)=>b[1]-a[1]);
    const fm=focusMinsOn(k), td=Object.values(S.todos).filter(x=>x.done&&x.doneDay===k).length;
    return `<section class="card pday"><div class="card-h"><div class="stack" style="gap:0"><h2>${esc(dayLabel(k))}</h2><span class="tiny muted">${esc(parseKey(k).toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"short"}))}</span></div><button class="btn ghost sm" data-scd="${k}">Open</button></div>
      ${tot?`<div class="tbar" aria-label="Time by type">${types.map(([ty,m])=>`<i style="flex:${m};background:${esc(typeColor(ty))}" title="${esc(ty)} ${fmtMins(m)}"></i>`).join("")}</div>
      <div class="row tiny" style="gap:4px 12px">${types.map(([ty,m])=>`<span class="tagdot"><i style="background:${esc(typeColor(ty))}"></i>${esc(ty)} ${fmtMins(m)}</span>`).join("")}</div>`:""}
      <div class="row tiny muted" style="gap:4px 12px"><span>${bl.length?`${done}/${bl.length} blocks done`:"Nothing logged"}</span>${fm?`<span>Focus ${fmtMins(fm)}</span>`:""}${td?`<span>${td} ${td===1?"task":"tasks"} done</span>`:""}</div>
      ${bl.length?`<div class="plist">${bl.map(b=>`<div class="pl" data-act="blk:${esc(b.id)}"><span class="t">${b.start?esc(fmtTime(b.start)):"–"}</span><i style="background:${esc(b.type?typeColor(b.type):"#8A9794")}"></i><span class="grow ${b.done?"":"muted"}">${esc(b.title)}</span>${b.end&&blkMins(b)?`<span class="tiny muted">${fmtMins(blkMins(b))}</span>`:""}</div>`).join("")}</div>`:`<button class="btn ghost sm" data-scd="${k}">Log what you did</button>`}</section>`; }).join("");
  return `<div class="card-h" style="margin:22px 2px 10px"><h2>Last 3 days</h2><span class="tiny muted">What you actually did</span></div><div class="past3">${cards}</div>`;
}
/* ================= ACTIVITY TRACKER: log everything you do ================= */
const actActive = () => { const a=settings().actActive; return a&&a.startedAt?a:null; };
const ACT_CHIPS = [["Work","💼"],["Family","👨‍👩‍👦"],["Friends","🍻"],["Travel","🚗"],["Errand","🛒"],["Meal","🍽"],["Break","☕"],["Personal","🙂"]];
const actEmoji = t => (ACT_CHIPS.find(c=>c[0]===t)||[0,"⏱"])[1];
function guessType(txt){ const l=String(txt||"").toLowerCase();
  if(/\b(mom|mum|mother|dad|father|papa|mummy|wife|husband|son|daughter|kids?|family|parents?|sister|brother|grand(ma|pa|mother|father)|uncle|aunt)\b/.test(l)) return "Family";
  if(/\b(friends?|frnds?|buddies|party|hangout|hung out|went out|movie)\b/.test(l)) return "Friends";
  if(/\b(lunch|dinner|breakfast|ate|eating|meal|snack)\b/.test(l)) return "Meal";
  if(/\b(grocer|bank|shop|market|pharmacy|errand|bill|post office|atm|laundry|repair)\w*/.test(l)) return "Errand";
  if(/\b(drive|driving|drove|commute|travel|flight|train|cab|uber|metro|drop|dropped|pick|picked)\w*/.test(l)) return "Travel";
  if(/\b(gym|workout|run|running|yoga|walk)\b/.test(l)) return "Gym";
  if(/\b(break|rest|nap|chill|tea|coffee)\b/.test(l)) return "Break";
  if(/\b(work|client|office|deck|email|meeting|call|project|report|code|coding|review)\w*/.test(l)) return "Work";
  return "Personal"; }
function saveAct(a, end){ const mins=Math.round((end-a.startedAt)/60000); if(mins<1) return null;
  const b={id:"act-"+uid(), date:key(new Date(a.startedAt)), start:hmOf(a.startedAt), end:hmOf(end), title:a.title||a.type||"Activity", type:a.type||guessType(a.title), notes:"", done:true, source:"act", createdAt:Date.now()};
  setDoc("schedule", b); return {b, mins}; }
function startAct(title, type){ title=String(title||"").trim(); type=type||guessType(title); const prev=actActive(), now=Date.now();
  let msg=""; if(prev){ const r=saveAct(prev, now); if(r) msg=`Saved ${prev.title||prev.type} (${fmtMins(r.mins)}). `; }
  S.settings.actActive={title:title||type, type, startedAt:now}; saveSettings(); toast(`${msg}Now: ${title||type} ${actEmoji(type)}`); }
function stopAct(){ const a=actActive(); if(!a) return; S.settings.actActive=null; saveSettings(); const r=saveAct(a, Date.now());
  if(!r){ toast("Under a minute, so it wasn't saved"); return; } toast(`Saved: ${a.title} · ${fmtMins(r.mins)}`, ()=>{ delDoc("schedule", r.b.id); S.settings.actActive=a; saveSettings(); }); }
function actCard(inSched){
  const a=actActive();
  if(a){ const m=Math.round((Date.now()-a.startedAt)/60000);
    return `<section class="card actnow ${inSched?"flat":""}"><div class="row between" style="flex-wrap:nowrap;gap:12px"><div style="min-width:0"><div class="eyebrow">Doing now · since ${esc(fmtTime(hmOf(a.startedAt)))}</div><div class="act-t">${actEmoji(a.type)} ${esc(a.title)}</div><div class="big" id="act-el">${fmtMins(m)}</div></div>
      <button class="btn" data-actstop>Stop</button></div>
      <div class="chips act-chips"><span class="tiny muted">Switch to</span>${ACT_CHIPS.filter(c=>c[0]!==a.type).slice(0,5).map(([t,e])=>`<button type="button" class="chip" data-actgo="${t}">${e} ${t}</button>`).join("")}</div></section>`; }
  return `<section class="card actcard ${inSched?"flat":""}"><form class="row act-f" data-actform autocomplete="off" style="flex-wrap:nowrap"><input type="text" name="t" placeholder="What are you doing now?" aria-label="What are you doing now"><button class="btn">Start</button></form>
    <div class="chips act-chips">${ACT_CHIPS.map(([t,e])=>`<button type="button" class="chip" data-actgo="${t}">${e} ${t}</button>`).join("")}</div>
    ${inSched?"":`<button type="button" class="link tiny" data-actlog="${todayKey()}" style="align-self:flex-start">+ Log something you already did</button>`}</section>`;
}
function gapRow(k, a, b, gap){ return `<button class="gaprow" data-actlog="${k}" data-from="${a}" data-to="${b}"><span>${fmtMins(gap)} untracked · ${esc(fmtTime(a))} – ${esc(fmtTime(b))}</span><strong>+ Fill</strong></button>`; }
function logSheet(k, from, to){
  const nowT=nowHM(), isToday=k===todayKey(), end=to||(isToday?nowT:"18:00"), start=from||fromMin(toMin(end)-30);
  sheet("Log what you did", `<form class="form" id="al" autocomplete="off">
    <label class="f full">What<input type="text" id="al-t" placeholder="e.g. Dropped dad, Went out with friends" required></label>
    <div class="stack full"><span class="eyebrow">Category</span><div class="chips" id="al-type">${ACT_CHIPS.map(([t,e])=>`<button type="button" class="chip" data-v="${t}" aria-pressed="false">${e} ${t}</button>`).join("")}</div></div>
    <label class="f full">Date<input type="date" id="al-d" value="${esc(k)}"></label>
    <label class="f">From<input type="time" id="al-a" value="${esc(start)}"></label>
    <label class="f">To<input type="time" id="al-b" value="${esc(end)}"></label>
    ${isToday&&!from?`<div class="chips full" id="al-q"><span class="tiny muted">Ended just now, took</span>${[15,30,45,60,90,120].map(m=>`<button type="button" class="chip" data-m="${m}">${fmtMins(m)}</button>`).join("")}</div>`:""}
    <p class="tiny muted full mt0" id="al-dur"></p>
    <button class="btn full">Save</button></form>`, (root,close)=>{
    chipSelect(root,"#al-type",false); let typed=false;
    $$("#al-type [data-v]",root).forEach(b=>b.addEventListener("click",()=>typed=true));
    const dur=()=>{ const a=$("#al-a",root).value, b=$("#al-b",root).value; $("#al-dur",root).textContent=a&&b?`Takes ${fmtMins((toMin(b)-toMin(a)+1440)%1440)}`:""; }; dur();
    root.addEventListener("input",e=>{ if(e.target.id==="al-t"&&!typed){ const g=guessType(e.target.value); $$("#al-type [data-v]",root).forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.v===g&&!!e.target.value.trim()))); } dur(); });
    const q=$("#al-q",root); if(q) q.onclick=e=>{ const c=e.target.closest("[data-m]"); if(!c) return; const n=nowHM(); $("#al-b",root).value=n; $("#al-a",root).value=fromMin(toMin(n)-+c.dataset.m); dur(); };
    $("#al",root).onsubmit=e=>{ e.preventDefault(); const title=$("#al-t",root).value.trim(); if(!title){ $("#al-t",root).focus(); return; }
      const a=$("#al-a",root).value, b=$("#al-b",root).value, d=$("#al-d",root).value||k;
      const type=picked(root,"#al-type")[0]||guessType(title);
      setDoc("schedule",{id:"act-"+uid(), date:d, start:a, end:b, title, type, notes:"", done:true, source:"act", createdAt:Date.now()}); close(); toast(`Logged: ${title}${a&&b?" · "+fmtMins((toMin(b)-toMin(a)+1440)%1440):""}`); };
    setTimeout(()=>{ const x=$("#al-t",root); if(x) x.focus(); },60);
  });
}
document.addEventListener("submit", e=>{ const f=e.target.closest("[data-actform]"); if(!f) return; e.preventDefault(); const v=f.elements.t.value.trim(); if(!v){ f.elements.t.focus(); return; } startAct(v); });
document.addEventListener("click", e=>{
  const g=e.target.closest("[data-actgo]"); if(g){ const card=g.closest(".card"), f=card&&$("[data-actform]", card); const v=f&&f.elements.t.value.trim(); startAct(v||g.dataset.actgo, g.dataset.actgo); return; }
  if(e.target.closest("[data-actstop]")) return stopAct();
  const l=e.target.closest("[data-actlog]"); if(l){ logSheet(l.dataset.actlog, l.dataset.from, l.dataset.to); return; }
});
setInterval(()=>{ const el=$("#act-el"), a=actActive(); if(el&&a) el.textContent=fmtMins(Math.round((Date.now()-a.startedAt)/60000)); }, 30000);

views.schedule = { html(){
  const k=SC.date, t=todayKey(), bl=blocksOn(k), done=bl.filter(b=>b.done).length;
  const d0=parseKey(k), mon=addDays(k,-((d0.getDay()+6)%7));
  const strip=[0,1,2,3,4,5,6].map(i=>{ const dk=addDays(mon,i), n=blocksOn(dk).length, dd=parseKey(dk);
    return `<button class="${dk===k?"sel":""} ${dk===t?"today":""}" data-scd="${dk}" aria-label="${esc(fmtDay(dk))}, ${n} planned"><span class="tiny muted">${dd.toLocaleDateString("en-IN",{weekday:"short"})}</span><span class="d">${dd.getDate()}</span><span class="dots">${n?"•".repeat(Math.min(n,4)):"&nbsp;"}</span></button>`; }).join("");
  let list="";
  if(bl.length){
    const now=nowHM(); let placed=k!==t;
    let lastEnd=null;
    bl.forEach(b=>{ if(k<=t && lastEnd && b.start && (k<t||b.start<=now)){ const gap=toMin(b.start)-toMin(lastEnd); if(gap>=45) list+=gapRow(k,lastEnd,b.start,gap); }
      if(!placed && b.start && b.start>now){ list+=`<div class="nowline"><span>Now · ${esc(fmtTime(now))}</span></div>`; placed=true; } list+=blockRow(b);
      if(b.end && (!lastEnd || b.end>lastEnd)) lastEnd=b.end; else if(b.start && !b.end && (!lastEnd || b.start>lastEnd)) lastEnd=b.start; });
    if(!placed) list+=`<div class="nowline"><span>Now · ${esc(fmtTime(now))}</span></div>`;
  }
  return header("Schedule", k===t?"Plan today, log what you did":k>t?"Planning ahead":"Looking back", null, null, `<button class="btn sm" data-act="blk">+ Add</button>`)+`
  <div class="grid sched">
  <section class="card" style="align-self:start"><div class="row between" style="flex-wrap:nowrap"><button class="icon-btn" data-sc="-1" aria-label="Previous day">‹</button>
    <div class="stack" style="gap:0;align-items:center;text-align:center"><h2>${esc(dayLabel(k))}</h2><span class="tiny muted">${esc(parseKey(k).toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"}))}</span></div>
    <button class="icon-btn" data-sc="1" aria-label="Next day">›</button></div>
    <div class="week">${strip}</div>
    <div class="row between"><input type="date" id="sc-date" value="${esc(k)}" aria-label="Go to date" style="width:auto">${k!==t?`<button class="btn ghost sm" data-scd="${t}">Back to today</button>`:`<button class="btn ghost sm" data-scd="${addDays(t,1)}">Plan tomorrow</button>`}</div></section>
  <section class="card"><div class="card-h"><h2>${bl.length?`${bl.length} ${bl.length===1?"block":"blocks"} · ${done} done`:"Nothing here yet"}</h2></div>
    ${k===t?actCard(true):""}
    <button class="btn ghost sm full" data-actlog="${k}">+ Log something you did</button>
    ${gcalBar()}
    <form class="stack" id="scq" autocomplete="off"><input type="text" id="scq-title" placeholder="Quick add: meeting, task, what you did"><div class="row" style="flex-wrap:nowrap"><input type="time" id="scq-t" aria-label="Start time (optional)" style="flex:1"><button class="btn">Add</button></div></form>
    ${bl.length?`<div class="list">${list}</div>`:`<p class="empty">${k<t?"Log what you did on this day.":"Plan meetings, work blocks, gym or anything else. Tick each one when it's done."}</p>`}</section>
  </div>
  ${pastDays()}`;
}, after(){
  const di=$("#sc-date"); if(di) di.onchange=()=>{ if(di.value){ SC.date=di.value; render(); } };
  const f=$("#scq"); if(f) f.onsubmit=e=>{ e.preventDefault(); const title=$("#scq-title").value.trim(); if(!title){ $("#scq-title").focus(); return; }
    const start=$("#scq-t").value||""; setDoc("schedule",{id:uid(),date:SC.date,start,end:"",title,type:"",notes:"",done:SC.date<todayKey(),createdAt:Date.now()}); toast("Added"); setTimeout(()=>{ const x=$("#scq-title"); if(x){ x.value=""; x.focus(); } },0); };
}};

/* ================= BRAIN: links, ideas and notes you don't want to lose ================= */
const BR = { view:"todo", cat:"", q:"", ask:null, asking:false, pending:null };
const BR_TYPES = { Article:["📄","#E8F1FB"], Podcast:["🎧","#F3E9FB"], Video:["▶️","#FDECEA"], GitHub:["💻","#ECEFF1"], Doc:["📁","#FFF4DA"], Tool:["🛠","#E6F5EF"], Post:["💬","#E9F4FD"], Other:["🔗","#EEF1F0"], Idea:["💡","#FFF6CF"] };
const PRIO = [["hot","🔥 Must check"],["soon","Soon"],["someday","Someday"]];
const brCats = () => settings().brainCats || ["Work","Business ideas","Learning","Tech","Personal","Money"];
const brItems = () => Object.values(S.brain||{});
const brAgo = t => { const d=Math.floor((Date.now()-t)/864e5); return d<=0?"today":d===1?"yesterday":d<7?`${d}d ago`:d<60?`${Math.floor(d/7)}w ago`:fmtShort(key(new Date(t))); };
const brIcon = it => { const [e,bg]=BR_TYPES[it.type]||BR_TYPES[it.kind==="idea"?"Idea":"Other"]; return `<span class="bico" style="background:${bg}">${e}</span>`; };
const brRank = it => (it.prio==="hot"?0:it.prio==="soon"?1:2);
function brList(){
  let xs=brItems();
  if(BR.ask) { const ids=BR.ask.ids||[]; return ids.map(id=>S.brain[id]).filter(Boolean); }
  if(BR.view==="todo") xs=xs.filter(x=>!x.done&&x.kind!=="idea"); else if(BR.view==="ideas") xs=xs.filter(x=>x.kind==="idea"&&!x.done); else if(BR.view==="done") xs=xs.filter(x=>x.done);
  if(BR.cat) xs=xs.filter(x=>x.cat===BR.cat);
  const q=BR.q.trim().toLowerCase(); if(q) xs=xs.filter(x=>[x.title,x.summary,x.note,x.url,x.domain,x.cat,x.type,...(x.tags||[])].join(" ").toLowerCase().includes(q));
  return xs.sort((a,b)=>BR.view==="done"?(b.doneAt||0)-(a.doneAt||0):(brRank(a)-brRank(b))||(b.createdAt-a.createdAt));
}
function brRow(it){
  const meta=[it.domain, it.cat, it.kind==="idea"||it.reading?"":it.type, brAgo(it.createdAt)].filter(Boolean).map(esc).join(" · ");
  return `<div class="bitem ${it.done?"isdone":""}" data-bopen="${esc(it.id)}">${brIcon(it)}
    <div class="grow"><div class="bt">${it.prio==="hot"?`<span class="bhot">🔥</span>`:""}${esc(it.title||it.url||"Untitled")}</div>
    ${it.reading?`<div class="bs shimmer">Reading the link…</div>`:it.summary?`<div class="bs">${esc(it.summary)}</div>`:""}
    <div class="bm">${meta}${(it.tags||[]).length?` <span class="btags">${it.tags.map(t=>"#"+esc(t)).join(" ")}</span>`:""}</div></div>
    <button class="bcheck ${it.done?"on":""}" data-bdone="${esc(it.id)}" aria-label="${it.done?"Mark not done":"Mark done"}">${it.done?"✓":""}</button></div>`;
}
views.brain = { html(){
  const all=brItems(), xs=brList(), cats=brCats();
  const cnt={todo:all.filter(x=>!x.done&&x.kind!=="idea").length, ideas:all.filter(x=>x.kind==="idea"&&!x.done).length, done:all.filter(x=>x.done).length, all:all.length};
  const hot=all.filter(x=>!x.done&&x.prio==="hot").length;
  return header("Brain", "Ideas, links and notes", null, null, `<button class="btn ghost sm" data-bcats>Categories</button>`)+`
  <div class="brain">
  <form class="bcap" id="bq" autocomplete="off"><textarea id="bq-t" rows="1" placeholder="Paste a link or an idea…" aria-label="Paste a link or write an idea"></textarea><button class="btn">Save</button></form>
  <div class="bsearch"><input type="search" id="br-q" value="${esc(BR.q)}" placeholder="${SAMPLE?"Search, or describe what you need":"Search your Brain"}" aria-label="Search">${SAMPLE?`<button class="btn ghost sm" id="br-ask" ${BR.asking?"disabled":""}>${BR.asking?"Asking…":"Ask"}</button>`:""}</div>
  ${BR.ask?`<div class="bask"><span class="grow small">${esc(BR.ask.answer||"Here's what I found.")}</span><button class="link tiny" data-bclear>Clear</button></div>`:`
  <div class="seg bseg" role="group" aria-label="Brain views">${[["todo","To check",cnt.todo],["ideas","Ideas",cnt.ideas],["done","Done",cnt.done],["all","All",cnt.all]].map(([v,l,n])=>`<button data-bview="${v}" aria-pressed="${BR.view===v}">${l}${n?` <span class="bn">${n}</span>`:""}</button>`).join("")}</div>
  <div class="bcats">${["",...cats].map(c=>`<button class="bchip" data-bcat="${esc(c)}" aria-pressed="${BR.cat===c}">${c?esc(c):"All"}</button>`).join("")}</div>`}
  ${xs.length?`<div class="blist">${xs.slice(0,300).map(brRow).join("")}</div>`
    :`<div class="bempty"><div style="font-size:2rem">🧠</div><p class="small muted">${all.length?(BR.q?"Nothing matches that.":"Nothing here."):"Save your first link or idea above. You can also paste links to the Telegram bot, or share from any app on your iPhone."}</p></div>`}
  ${hot&&BR.view!=="todo"&&!BR.ask?`<p class="tiny muted" style="text-align:center">${hot} marked 🔥 must check</p>`:""}
  </div>`;
}, after(){
  const ta=$("#bq-t"); if(ta){ const grow=()=>{ ta.style.height="auto"; ta.style.height=Math.min(160,ta.scrollHeight)+"px"; }; ta.oninput=grow;
    ta.onkeydown=e=>{ if(e.key==="Enter"&&!e.shiftKey&&!matchMedia("(pointer:coarse)").matches){ e.preventDefault(); $("#bq").requestSubmit(); } }; }
  const f=$("#bq"); if(f) f.onsubmit=e=>{ e.preventDefault(); const v=ta.value.trim(); if(!v){ ta.focus(); return; } brSave(v); ta.value=""; ta.style.height="auto"; };
  const q=$("#br-q"); if(q){ q.oninput=()=>{ BR.q=q.value; if(BR.ask) BR.ask=null; const pos=q.selectionStart; render(); const n=$("#br-q"); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(e){} } };
    q.onkeydown=e=>{ if(e.key==="Enter"&&SAMPLE&&q.value.trim().split(/\s+/).length>=3){ e.preventDefault(); brAsk(q.value); } }; }
  const ab=$("#br-ask"); if(ab) ab.onclick=()=>{ const v=($("#br-q")||{}).value||""; if(!v.trim()){ toast("Type what you're looking for first"); $("#br-q").focus(); return; } brAsk(v); };
  if(BR.pending){ const v=BR.pending; BR.pending=null; brSave(v); }
}};
function brSave(v){
  const m=v.match(/https?:\/\/[^\s<>"']+/i), url=m?m[0].replace(/[).,]+$/,""):"", note=m?v.replace(m[0],"").trim():"";
  if(url){ const dup=brItems().find(x=>x.url===url); if(dup){ toast("Already in your Brain"); brSheet(dup.id); return; } }
  let domain=""; try{ domain=url?new URL(url).hostname.replace(/^www\./,""):""; }catch(e){}
  const it={id:uid(), kind:url?"link":"idea", url, domain, title:url?domain:v.split("\n")[0].slice(0,120), summary:"", note:url?note:(v.length>120||v.includes("\n")?v:""), type:url?"Other":"Idea",
    cat:BR.cat||"", tags:[], prio:"soon", done:false, reading:!!url, createdAt:Date.now()};
  if(BR.view==="done"||(url&&BR.view==="ideas")||(!url&&BR.view==="todo")) BR.view=url?"todo":"ideas";
  setDoc("brain", it); toast(url?"Saved. Reading the link…":"Idea saved");
  P.brain({url:url||null, text:url?note:v, cats:brCats()}).then(r=>{ const cur=S.brain[it.id]; if(!cur) return;
    const n={...cur, reading:false, type:r.type||cur.type, summary:cur.summary||r.summary||"", tags:(cur.tags||[]).length?cur.tags:(r.tags||[]), cat:cur.cat||r.cat||""};
    if(url){ n.title=cur.title===domain?(r.title||domain):cur.title; n.domain=r.domain||domain; n.url=r.url||url; }
    else if(v.length>80 && r.title) n.title=r.title;
    setDoc("brain", n); }).catch(()=>{ const cur=S.brain[it.id]; if(cur) setDoc("brain",{...cur, reading:false}); });
}
async function brAsk(q){
  BR.asking=true; render();
  const items=brItems().slice().sort((a,b)=>b.createdAt-a.createdAt).slice(0,500).map(x=>({id:x.id, t:x.title, s:(x.summary||"").slice(0,140), n:(x.note||"").slice(0,140), type:x.kind==="idea"?"Idea":x.type, cat:x.cat, tags:x.tags, saved:key(new Date(x.createdAt)), done:!!x.done, url:x.domain}));
  try{ const r=await SAMPLE.json(`Today is ${todayKey()}. Abhishek is looking for something in his saved links and ideas. His question: ${JSON.stringify(q)}
Saved items: ${JSON.stringify(items)}
Return {"ids": up to 8 item ids that best match, best first, "answer": one short friendly line about what you found (or that nothing matches)}.`, {modelTier:"quick"});
    BR.ask={ids:Array.isArray(r&&r.ids)?r.ids.map(String):[], answer:String(r&&r.answer||"")}; }
  catch(e){ const m=aiErr(e); if(m) toast(m); else toast("Couldn't search with Claude. Try again."); }
  BR.asking=false; render();
}
function brSheet(id){
  const it=S.brain[id]; if(!it) return; const cats=brCats();
  sheet(it.kind==="idea"?"Idea":"Saved link", `<form class="form" id="bs" autocomplete="off">
    ${it.url?`<a class="blink full" href="${esc(it.url)}" target="_blank" rel="noopener">${brIcon(it)}<span class="grow"><strong>Open ${esc(it.type==="Podcast"?"podcast":it.type==="Video"?"video":"link")}</strong><span class="tiny muted">${esc(it.domain||it.url)}</span></span><span>↗</span></a>`:""}
    <label class="f full">Title<input type="text" id="bs-title" value="${esc(it.title)}"></label>
    ${it.summary?`<p class="small muted full mt0">${esc(it.summary)}</p>`:""}
    <label class="f full">${it.kind==="idea"?"Details":"Your note"}<textarea id="bs-note" placeholder="${it.kind==="idea"?"Flesh out the idea…":"Why you saved it, what to look for…"}">${esc(it.note||"")}</textarea></label>
    <div class="stack full"><span class="eyebrow">Priority</span><div class="seg" id="bs-prio">${PRIO.map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${(it.prio||"soon")===v}">${l}</button>`).join("")}</div></div>
    <div class="stack full"><span class="eyebrow">Category</span><div class="chips" id="bs-cat">${cats.map(c=>`<button type="button" class="chip" data-v="${esc(c)}" aria-pressed="${it.cat===c}">${esc(c)}</button>`).join("")}<button type="button" class="chip" id="bs-newcat">+ New</button></div></div>
    <label class="f full">Tags<input type="text" id="bs-tags" value="${esc((it.tags||[]).join(", "))}" placeholder="pricing, ai, marketing"></label>
    <button class="btn full">Save</button>
    <div class="row full" style="gap:8px"><button type="button" class="btn ghost sm" id="bs-done">${it.done?"Mark not done":it.kind==="idea"?"Mark as done":"Mark as read"}</button><button type="button" class="btn ghost sm" id="bs-todo">Make it a to-do</button><button type="button" class="btn danger sm" id="bs-del">Delete</button></div>
    <p class="tiny muted full mt0">Saved ${esc(brAgo(it.createdAt))}${it.doneAt&&it.done?` · done ${esc(brAgo(it.doneAt))}`:""}</p></form>`, (root,close)=>{
    chipSelect(root,"#bs-cat",false);
    $$("#bs-prio [data-v]",root).forEach(b=>b.onclick=()=>$$("#bs-prio [data-v]",root).forEach(x=>x.setAttribute("aria-pressed",String(x===b))));
    $("#bs-newcat",root).onclick=()=>{ if($("#bs-nc",root)) return; $("#bs-newcat",root).insertAdjacentHTML("beforebegin",`<span class="row" style="flex-wrap:nowrap"><input type="text" id="bs-nc" placeholder="Category" style="width:140px"><button type="button" class="btn sm" id="bs-nc-ok">Add</button></span>`); $("#bs-nc",root).focus();
      $("#bs-nc-ok",root).onclick=()=>{ const v=$("#bs-nc",root).value.trim(); if(!v) return; if(!brCats().includes(v)){ S.settings.brainCats=[...brCats(),v]; put("settings/main",S.settings,300); }
        $$("#bs-cat [data-v]",root).forEach(x=>x.setAttribute("aria-pressed","false")); $("#bs-nc",root).parentElement.outerHTML=`<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="true">${esc(v)}</button>`; }; };
    const read=()=>({...S.brain[id], title:$("#bs-title",root).value.trim()||it.title, note:$("#bs-note",root).value.trim(), prio:(($("#bs-prio [aria-pressed=true]",root)||{}).dataset||{}).v||"soon",
      cat:picked(root,"#bs-cat")[0]||"", tags:$("#bs-tags",root).value.split(",").map(x=>x.trim().replace(/^#/,"").toLowerCase()).filter(Boolean).slice(0,8)});
    $("#bs",root).onsubmit=e=>{ e.preventDefault(); setDoc("brain",read()); close(); toast("Saved"); };
    $("#bs-done",root).onclick=()=>{ const n=read(); n.done=!n.done; n.doneAt=n.done?Date.now():null; setDoc("brain",n); close(); toast(n.done?"Done ✓":"Moved back"); };
    $("#bs-todo",root).onclick=()=>{ const n=read(); const t={id:uid(), title:(n.kind==="idea"?"":"Check: ")+n.title, type:n.cat==="Work"||n.cat==="Business ideas"?"Professional":"Personal", for:"", priority:n.prio==="hot"?"high":"medium", due:todayKey(), time:"", repeat:null, tags:[], details:[n.url,n.note].filter(Boolean).join("\n"), checklist:[], done:false, doneAt:null, doneDay:null, createdAt:Date.now()};
      setDoc("brain",n); setDoc("todos",t); close(); toast("Added to today's to-dos"); };
    $("#bs-del",root).onclick=()=>{ const old=delDoc("brain",id); close(); toast("Deleted",()=>setDoc("brain",old)); };
  });
}
function brCatsSheet(){
  const draw=()=>brCats().map((c,i)=>`<div class="row" style="flex-wrap:nowrap"><input type="text" data-bci="${i}" value="${esc(c)}" aria-label="Category name"><span class="tiny muted" style="flex:none;min-width:22px;text-align:right">${brItems().filter(x=>x.cat===c).length}</span><button type="button" class="x" data-bcrm="${i}" aria-label="Remove ${esc(c)}">×</button></div>`).join("");
  sheet("Brain categories", `<div class="stack"><p class="small muted mt0">Rename by typing. Removing a category keeps its items, they just become uncategorised.</p><div class="stack" id="bc-list">${draw()}</div>
    <form class="row" id="bc-add" style="flex-wrap:nowrap"><input type="text" id="bc-new" placeholder="New category"><button class="btn">Add</button></form></div>`, (root)=>{
    const redraw=()=>{ $("#bc-list",root).innerHTML=draw(); };
    $("#bc-add",root).onsubmit=e=>{ e.preventDefault(); const v=$("#bc-new",root).value.trim(); if(!v||brCats().includes(v)) return; S.settings.brainCats=[...brCats(),v]; put("settings/main",S.settings,300); $("#bc-new",root).value=""; redraw(); };
    root.addEventListener("change",e=>{ const i=e.target.dataset&&e.target.dataset.bci; if(i==null) return; const old=brCats()[+i], v=e.target.value.trim(); if(!v||v===old||brCats().includes(v)){ e.target.value=old; return; }
      const cs=[...brCats()]; cs[+i]=v; S.settings.brainCats=cs; put("settings/main",S.settings,300); brItems().filter(x=>x.cat===old).forEach(x=>setDoc("brain",{...x,cat:v})); if(BR.cat===old) BR.cat=v; toast(`Renamed to ${v}`); });
    root.addEventListener("click",e=>{ const r=e.target.closest("[data-bcrm]"); if(!r) return; const c=brCats()[+r.dataset.bcrm];
      S.settings.brainCats=brCats().filter(x=>x!==c); put("settings/main",S.settings,300); brItems().filter(x=>x.cat===c).forEach(x=>setDoc("brain",{...x,cat:""})); if(BR.cat===c) BR.cat=""; redraw(); render(); });
  });
}
document.addEventListener("click", e=>{
  const d=e.target.closest("[data-bdone]"); if(d){ e.stopPropagation(); const it=S.brain[d.dataset.bdone]; if(!it) return; const n={...it, done:!it.done, doneAt:!it.done?Date.now():null}; setDoc("brain",n); toast(n.done?"Done ✓":"Moved back",()=>setDoc("brain",it)); return; }
  const o=e.target.closest("[data-bopen]"); if(o){ brSheet(o.dataset.bopen); return; }
  const v=e.target.closest("[data-bview]"); if(v){ BR.view=v.dataset.bview; render(); return; }
  const c=e.target.closest("[data-bcat]"); if(c){ BR.cat=BR.cat===c.dataset.bcat?"":c.dataset.bcat; render(); return; }
  if(e.target.closest("[data-bclear]")){ BR.ask=null; BR.q=""; render(); return; }
  if(e.target.closest("[data-bcats]")){ brCatsSheet(); return; }
});

/* ================= JOURNAL ================= */
const JN = { date: todayKey(), q:"" };
const jText = k => (S.journal[k]&&S.journal[k].text)||"";
const words = s => (s.trim().match(/\S+/g)||[]).length;
views.journal = { html(){
  const k=JN.date, t=todayKey(), txt=jText(k);
  const recent=[1,2,3].map(i=>addDays(t,-i));
  const q=JN.q.trim().toLowerCase();
  const all=Object.values(S.journal).filter(e=>(e.text||"").trim()).sort((a,b)=>b.date.localeCompare(a.date));
  const found=q?all.filter(e=>e.text.toLowerCase().includes(q)||fmtDay(e.date).toLowerCase().includes(q)):all;
  const excerpt=(s,n)=>{ s=(s||"").trim(); return s.length>n?s.slice(0,n).trimEnd()+"…":s; };
  return header("Journal", k===t?"Today's page":fmtDay(k), null, null, k!==t?`<button class="btn sm" data-jd="${t}">Today</button>`:"")+`
  <div class="stack" style="gap:14px">
  <section class="card"><div class="row between" style="flex-wrap:nowrap"><button class="icon-btn" data-jd="${addDays(k,-1)}" aria-label="Previous day">‹</button>
    <div class="stack" style="gap:0;align-items:center;text-align:center"><h2>${esc(dayLabel(k))}</h2><span class="tiny muted">${esc(parseKey(k).toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric"}))}</span></div>
    <button class="icon-btn" data-jd="${addDays(k,1)}" aria-label="Next day" ${k>=t?"disabled style=\"opacity:.35\"":""}>›</button></div>
    <textarea id="jn-text" class="journal" placeholder="Write anything. Thoughts, things to remember, how the day went.">${esc(txt)}</textarea>
    <div class="row between tiny muted"><span id="jn-meta">${words(txt)} words</span><span>Saves as you type</span></div></section>
  <section class="stack"><div class="card-h"><h2>Last 3 days</h2></div><div class="grid3">${recent.map(dk=>{ const s=jText(dk);
    return `<button class="card jcard ${dk===k?"sel":""}" data-jd="${dk}"><span class="eyebrow">${esc(dayLabel(dk))} · ${esc(fmtShort(dk))}</span><span class="small ${s?"":"muted"}">${s?esc(excerpt(s,200)):"Nothing written."}</span></button>`; }).join("")}</div></section>
  <section class="card"><div class="card-h"><h2>Past entries</h2><span class="tiny muted">${all.length} ${all.length===1?"day":"days"} written</span></div>
    <div class="row" style="flex-wrap:nowrap"><input type="search" id="jn-q" value="${esc(JN.q)}" placeholder="Search your journal"><input type="date" id="jn-go" aria-label="Open a date" max="${t}" style="width:auto;flex:none"></div>
    <div class="list">${found.slice(0,80).map(e=>`<div class="item tap" data-jd="${esc(e.date)}"><div class="grow"><strong style="font-weight:600">${esc(fmtDay(e.date))}${e.date.slice(0,4)!==t.slice(0,4)?" "+esc(e.date.slice(0,4)):""}</strong><div class="small muted">${esc(excerpt(e.text,160))}</div></div><span class="tiny muted">${words(e.text)} w</span></div>`).join("")||`<p class="empty">${q?"No entries match that search.":"Your past entries will be listed here."}</p>`}</div></section>
  </div>`;
}, after(){
  const ta=$("#jn-text"); if(ta) ta.oninput=()=>{ const k=JN.date, v=ta.value;
    if(v.trim()){ S.journal[k]={date:k,text:v,updatedAt:Date.now()}; put("journal/"+k,S.journal[k],800); } else { delete S.journal[k]; put("journal/"+k,null,800); }
    const m=$("#jn-meta"); if(m) m.textContent=`${words(v)} words`; };
  const q=$("#jn-q"); if(q) q.oninput=()=>{ JN.q=q.value; render(); };
  const g=$("#jn-go"); if(g) g.onchange=()=>{ if(g.value){ JN.date=g.value; render(); window.scrollTo(0,0); } };
}};

/* ================= HABITS ================= */
const HB = { month: monthOf(todayKey()), habit:"" };
const habitDone = (k,id) => !!((S.days[k]||{}).habits||{})[id];
function toggleHabit(k,id){ mutDay(k,d=>{ d.habits={...(d.habits||{})}; if(d.habits[id]) delete d.habits[id]; else d.habits[id]=true; }); }
function streak(id){ let k=todayKey(); if(!habitDone(k,id)) k=addDays(k,-1); let n=0; while(habitDone(k,id)){ n++; k=addDays(k,-1); } return n; }
function bestStreak(id){ const ks=Object.keys(S.days).filter(k=>habitDone(k,id)).sort(); let best=0,cur=0,prev=null; ks.forEach(k=>{ cur=prev&&addDays(prev,1)===k?cur+1:1; best=Math.max(best,cur); prev=k; }); return best; }
function habitsBlock(k){
  const hs=settings().habits; if(!hs.length) return `<p class="empty">No habits yet. Add the ones you want to track.</p>`;
  return `<div class="habits">${hs.map(h=>{ const on=habitDone(k,h.id), s=streak(h.id); return `<button class="habit" data-habit="${esc(h.id)}" data-hday="${k}" aria-pressed="${on}"><span class="tick"></span><span class="grow">${esc(h.name)}</span>${s>1?`<span class="tiny">${s}d</span>`:""}</button>`; }).join("")}</div>`;
}
views.habits = { html(){
  const t=todayKey(), hs=settings().habits, y=addDays(t,-1);
  const doneT=hs.filter(h=>habitDone(t,h.id)).length;
  if(!hs.find(h=>h.id===HB.habit)) HB.habit=hs[0]?hs[0].id:"";
  const mk=HB.month, first=parseKey(mk+"-01"), pad=(first.getDay()+6)%7, dim=daysInMonth(mk);
  let cal=["M","T","W","T","F","S","S"].map(x=>`<span class="dow">${x}</span>`).join("")+"<span class='blank'></span>".repeat(pad); let cnt=0;
  for(let i=1;i<=dim;i++){ const dk=mk+"-"+String(i).padStart(2,"0"), on=HB.habit&&habitDone(dk,HB.habit); if(on) cnt++;
    cal+=`<button class="${dk===t?"today":""} ${on?"hit":""}" ${dk>t?"disabled":""} data-habit="${esc(HB.habit)}" data-hday="${dk}" aria-pressed="${!!on}" aria-label="${esc(fmtDay(dk))}"><span class="d">${i}</span></button>`; }
  const last14=[...Array(14)].map((_,i)=>addDays(t,i-13));
  return header("Habits", `${doneT} of ${hs.length} done today`, null, null, `<button class="icon-btn" data-go="today">‹ Today</button>`)+`
  <div class="stack" style="gap:14px"><div class="grid">
  <section class="card"><div class="card-h"><h2>Today</h2><span class="small muted">${doneT}/${hs.length}</span></div>${habitsBlock(t)}</section>
  <section class="card"><div class="card-h"><h2>Yesterday</h2><span class="tiny muted">Forgot to tick? Do it here.</span></div>${habitsBlock(y)}</section>
  <section class="card span2"><div class="card-h"><h2>Streaks</h2><span class="tiny muted">Last 14 days</span></div>${hs.length?`<div class="scroll-x"><table class="plain"><thead><tr><th>Habit</th><th class="r">Now</th><th class="r">Best</th><th>Last 14 days</th></tr></thead><tbody>
    ${hs.map(h=>`<tr><td><strong>${esc(h.name)}</strong></td><td class="r">${streak(h.id)}d</td><td class="r">${bestStreak(h.id)}d</td><td><span class="strip">${last14.map(dk=>`<i class="${habitDone(dk,h.id)?"on":""}" title="${esc(fmtShort(dk))}"></i>`).join("")}</span></td></tr>`).join("")}</tbody></table></div>`:`<p class="empty">Add a habit to see streaks.</p>`}</section>
  <section class="card span2"><div class="card-h"><h2>Month view</h2><select id="hb-sel" style="width:auto">${hs.map(h=>`<option value="${esc(h.id)}" ${h.id===HB.habit?"selected":""}>${esc(h.name)}</option>`).join("")}</select></div>
    <div class="row between"><button class="icon-btn" data-hbm="-1" aria-label="Previous month">‹</button><strong>${esc(fmtMonth(mk))} · ${cnt} ${cnt===1?"day":"days"}</strong><button class="icon-btn" data-hbm="1" aria-label="Next month" ${mk>=monthOf(t)?"disabled style=\"opacity:.35\"":""}>›</button></div>
    <div class="cal hcal">${cal}</div><p class="tiny muted mt0">Tap a past day to tick or untick it.</p></section>
  <section class="card span2"><div class="card-h"><h2>Edit habits</h2><span class="tiny muted">Rename by typing. Changes save straight away.</span></div>
    <div class="stack" id="hb-list">${hs.map(h=>`<div class="row" style="flex-wrap:nowrap"><input type="text" data-hren="${esc(h.id)}" value="${esc(h.name)}" aria-label="Habit name"><button class="x" data-hdel="${esc(h.id)}" aria-label="Delete ${esc(h.name)}">×</button></div>`).join("")}</div>
    <form class="row" id="hb-add" style="flex-wrap:nowrap" autocomplete="off"><input type="text" id="hb-new" placeholder="New habit, e.g. Read 20 min, Slept by 11"><button class="btn">Add</button></form></section>
  </div></div>`;
}, after(){
  const s=$("#hb-sel"); if(s) s.onchange=()=>{ HB.habit=s.value; render(); };
  $$("[data-hren]").forEach(i=>i.onchange=()=>{ const v=i.value.trim(); if(!v) return; S.settings.habits=settings().habits.map(h=>h.id===i.dataset.hren?{...h,name:v}:h); saveSettings(); });
  const f=$("#hb-add"); if(f) f.onsubmit=e=>{ e.preventDefault(); const v=$("#hb-new").value.trim(); if(!v) return; S.settings.habits=[...settings().habits,{id:"h-"+uid(),name:v}]; saveSettings(); toast(`Added ${v}`); };
}};
document.addEventListener("click", e => {
  const h=e.target.closest("[data-habit]"); if(h){ if(h.dataset.habit) toggleHabit(h.dataset.hday,h.dataset.habit); return; }
  const hd=e.target.closest("[data-hdel]"); if(hd){ const id=hd.dataset.hdel, all=settings().habits, i=all.findIndex(x=>x.id===id), old=all[i]; S.settings.habits=all.filter(x=>x.id!==id); saveSettings();
    toast(`Deleted ${old.name}`,()=>{ const a=[...settings().habits]; a.splice(i,0,old); S.settings.habits=a; saveSettings(); }); return; }
  const hm=e.target.closest("[data-hbm]"); if(hm){ HB.month=shiftMonth(HB.month,+hm.dataset.hbm); render(); return; }
  const sc=e.target.closest("[data-sc]"); if(sc){ SC.date=addDays(SC.date,+sc.dataset.sc); render(); return; }
  const scd=e.target.closest("[data-scd]"); if(scd){ SC.date=scd.dataset.scd; render(); return; }
  const jd=e.target.closest("[data-jd]"); if(jd){ if(jd.disabled) return; JN.date=jd.dataset.jd>todayKey()?todayKey():jd.dataset.jd; render(); window.scrollTo(0,0); return; }
});
document.addEventListener("change", e => { const c=e.target.closest("input[data-blk]"); if(c){ const b=S.schedule[c.dataset.blk]; if(b) setDoc("schedule",{...b,done:c.checked}); } });

/* ================= CLAUDE HELPERS ================= */
let SAMPLE = null;
function aiErr(e){ const c=e&&e.code; if(c==="not_configured"||c==="not_allowed"){ SAMPLE=null; render(); return c==="not_configured"?"Claude features need the ANTHROPIC_API_KEY setting on the server.":"Claude features are switched off for this account."; }
  return ({not_granted:"Claude isn't allowed on this page, so the smart features are off.",sampling_disabled:"Claude isn't available on this account.",rate_limited:"Too many requests just now. Try again in a minute.",
    invalid_json:"Claude's answer came back garbled. Try again.",refused:"Claude couldn't help with that one.",session_expired:"Sign in to Claude again, then retry.",cancelled:""}[c] ?? "Couldn't reach Claude. Try again."); }
const busy=(btn,on,label)=>{ if(!btn) return; if(on){ btn.dataset.l=btn.innerHTML; btn.disabled=true; btn.innerHTML=`<span class="spin"></span>${label||"Thinking…"}`; } else { btn.disabled=false; if(btn.dataset.l) btn.innerHTML=btn.dataset.l; } };

/* ================= LIFE SCORE ================= */
const SCORE_W = {water:15, steps:10, food:15, habits:15, gym:10, todos:15, sleep:10, focus:10};
const SCORE_LABEL = {water:"Water", steps:"Steps", food:"Food", habits:"Habits", gym:"Gym", todos:"To-dos", sleep:"Sleep", focus:"Focus"};
function sleepVal(h){ h=num(h); if(!h) return 0; if(h>=7&&h<=9) return 1; if(h>9) return .8; if(h>=6) return .7; if(h>=5) return .4; return .2; }
function todoVal(k){ const all=Object.values(S.todos);
  const done=all.filter(t=>t.done&&t.doneDay===k).length;
  const open=all.filter(t=>t.due&&t.due<=k&&(!t.done||(t.doneDay&&t.doneDay>k))&&(k===todayKey()||t.due===k)).length;
  return (done+open)?done/(done+open):1; }
function dayScore(k){
  const d=S.days[k]||(sessionsOn(k).length?{date:k}:null); if(!d) return null; const g=settings().goals, hs=settings().habits, ft=foodTotals(k);
  const r=ft.kcal/(g.kcal||2200), kv=!ft.kcal?0:r<=1?r:Math.max(0,1-(r-1)*2);
  const v={ water:Math.min(1,num(d.water)/(g.water||8)), steps:Math.min(1,num(d.steps)/(g.steps||8000)),
    food:ft.kcal?kv*.6+Math.min(1,ft.protein/(g.protein||120))*.4:0,
    habits:hs.length?hs.filter(h=>habitDone(k,h.id)).length/hs.length:0,
    gym:(d.gym||[]).length||habitDone(k,"h-gym")?1:0, todos:todoVal(k), sleep:sleepVal(d.sleep), focus:focusVal(k) };
  let score=0; for(const p in SCORE_W) score+=SCORE_W[p]*Math.max(0,Math.min(1,v[p]));
  return {score:Math.round(score), v};
}
function scoreColor(s){ return s==null?"var(--sunk)":s>=75?"var(--good)":s>=50?"var(--accent)":s>=30?"var(--warn)":"var(--bad)"; }
function scoreCard(k){
  const sc=dayScore(k)||{score:0,v:{}}, y=dayScore(addDays(k,-1));
  const parts=Object.keys(SCORE_W).map(p=>`<div class="sp"><span class="tiny">${SCORE_LABEL[p]}</span><span class="bar"><i style="width:${Math.round((sc.v[p]||0)*100)}%"></i></span></div>`).join("");
  return `<section class="card"><div class="card-h"><h2>Life score</h2><button class="link" data-go="week">Reports</button></div>
    <div class="row" style="flex-wrap:nowrap;gap:16px;align-items:center">${ring(sc.score, String(sc.score), "of 100", 128, scoreColor(sc.score))}
    <div class="stack" style="gap:6px;flex:1;min-width:0">${parts}</div></div>
    <span class="tiny muted">${y?`Yesterday ${y.score}. `:""}Water, steps, food, habits, gym, to-dos, sleep and focus all count.</span></section>`;
}
function yearHeat(){
  const t=todayKey(), start=addDays(t,-363-((parseKey(t).getDay()+6)%7)); let cells="", months="";
  for(let w=0;w<53;w++){ for(let i=0;i<7;i++){ const k=addDays(start,w*7+i); if(k>t){ cells+=`<i class="e"></i>`; continue; } const s=dayScore(k);
      cells+=`<i style="background:${s?`color-mix(in srgb,${scoreColor(s.score)} ${25+s.score*.75}%,var(--sunk))`:"var(--sunk)"}" title="${esc(fmtDay(k))}: ${s?s.score:"no data"}"></i>`; }
    const k0=addDays(start,w*7); if(parseKey(k0).getDate()<=7) months+=`<span style="grid-column:${w+1}">${parseKey(k0).toLocaleDateString("en-IN",{month:"short"})}</span>`; }
  return `<div class="scroll-x"><div class="heat-m">${months}</div><div class="heat">${cells}</div></div>
    <div class="row tiny muted" style="gap:10px"><span>Low</span><span class="row" style="gap:3px">${[10,40,60,90].map(s=>`<i class="hk" style="background:color-mix(in srgb,${scoreColor(s)} ${25+s*.75}%,var(--sunk))"></i>`).join("")}</span><span>High</span></div>`;
}

/* ================= CHECK-IN: SLEEP + MOOD ================= */
const MOODS=[["1","😞","Rough"],["2","🙁","Low"],["3","😐","Okay"],["4","🙂","Good"],["5","😄","Great"]];
function checkinCard(k){
  const d=day(k);
  return `<section class="card sky"><div class="card-h"><h2>Morning check-in</h2><span class="tiny muted">${d.sleep&&d.mood?"Done":"Two taps"}</span></div>
    <div class="stack" style="gap:6px"><span class="eyebrow">Sleep last night</span>${sleepForm(k)}</div>
    <div class="stack" style="gap:6px"><span class="eyebrow">Mood</span><div class="moods">${MOODS.map(([v,e,l])=>`<button data-mood="${v}" aria-pressed="${String(d.mood)===v}" aria-label="${l}"><span>${e}</span><small>${l}</small></button>`).join("")}</div></div></section>`;
}

/* ================= DAILY PLAN + NIGHT REVIEW ================= */
function dayContext(k){
  const d=day(k), sc=dayScore(k), hs=settings().habits;
  const open=Object.values(S.todos).filter(t=>!t.done&&(!t.due||t.due<=addDays(k,1))).sort((a,b)=>prioRank(a.priority)-prioRank(b.priority)).slice(0,15)
    .map(t=>`- [${PRIO_LABEL[t.priority||"medium"]}] ${t.title}${t.due?` (due ${t.due}${t.time?" "+t.time:""})`:""}${t.type==="Professional"?" · work":""}`).join("\n")||"none";
  const bl=blocksOn(k).map(b=>`- ${b.start||"any time"}${b.end?"–"+b.end:""} ${b.title}${b.type?` (${b.type})`:""}${b.done?" ✓":""}`).join("\n")||"none";
  const ft=foodTotals(k), g=settings().goals;
  return `Date: ${fmtDay(k)} ${k}. Time now: ${fmtTime(nowHM())}.
Schedule:\n${bl}
Open to-dos:\n${open}
Habits: ${hs.map(h=>`${h.name}${habitDone(k,h.id)?" ✓":""}`).join(", ")||"none"}
Food: ${n0(ft.kcal)}/${g.kcal} kcal, ${n0(ft.protein)}/${g.protein} g protein. Water ${num(d.water)}/${g.water} bottles (${bml()} ml each). Steps ${n0(num(d.steps))}/${g.steps}. Gym: ${(d.gym||[]).map(x=>exName(x.exId)).join(", ")||"none"}.
Sleep: ${d.sleep?d.sleep+" h":"not logged"}. Mood: ${d.mood?MOODS[d.mood-1][2]:"not logged"}. Spent today: ${rs(spentOn(k))}. Life score: ${sc?sc.score:"n/a"}/100.`;
}
function planCard(k){
  const d=day(k), hr=new Date().getHours();
  const rv=d.review;
  return `<section class="card"><div class="card-h"><h2>${hr<16?"Plan for today":"Your day"}</h2>${SAMPLE?`<button class="btn sm" id="plan-btn">${d.plan?"Redo plan":"Plan my day"}</button>`:""}</div>
    ${d.plan?`<div class="plan">${esc(d.plan.text)}</div>`:`<p class="empty">${SAMPLE?"Get your top 3 for today from your tasks, meetings and habits.":"Claude features aren't set up yet."}</p>`}
    <div class="row between" style="border-top:1px solid var(--line);padding-top:12px"><span class="small ${rv?"":"muted"}">${rv?"Evening review saved to your journal ✓":"End the day with a 1-minute review."}</span><button class="btn ghost sm" data-act="review">${rv?"Edit review":"Review my day"}</button></div></section>`;
}
async function makePlan(btn){
  if(!SAMPLE) return; const k=todayKey(); busy(btn,true,"Planning…");
  try{ const {text}=await SAMPLE(`You are a calm, practical personal assistant for Abhishek. Using his data below, write today's plan.
Format exactly, plain text, no markdown symbols:
Top 3:
1. ...
2. ...
3. ...
Also: one short line on habits or health to protect today.
Keep it under 80 words. Be specific to his tasks and meetings; respect times already booked.

${dayContext(k)}`,{modelTier:"quick",cache:false});
    mutDay(k,d=>d.plan={text:text.trim(),at:Date.now()}); toast("Plan ready"); }
  catch(e){ busy(btn,false); const m=aiErr(e); if(m) toast(m); }
}
function reviewSheet(){
  const k=todayKey(), rv=day(k).review||{};
  sheet("Review my day", `<form class="stack" id="rv" autocomplete="off">
    <label class="f">What went well?<textarea id="rv-well" placeholder="Small wins count">${esc(rv.well||"")}</textarea></label>
    <label class="f">What didn't go well?<textarea id="rv-bad" placeholder="Be honest, no judgement">${esc(rv.bad||"")}</textarea></label>
    <label class="f">One thing for tomorrow<input type="text" id="rv-next" value="${esc(rv.next||"")}"></label>
    <p class="tiny muted mt0">${SAMPLE?"Claude turns this into a short entry in today's journal, along with your numbers.":"This is added to today's journal."}</p>
    <button class="btn full" id="rv-save">Save to journal</button></form>`, (root,close)=>{
    $("#rv",root).onsubmit=async e=>{ e.preventDefault();
      const r={well:$("#rv-well",root).value.trim(),bad:$("#rv-bad",root).value.trim(),next:$("#rv-next",root).value.trim(),at:Date.now()};
      if(!r.well&&!r.bad&&!r.next){ $("#rv-well",root).focus(); return; }
      let entry=`Went well: ${r.well||"–"}\nDidn't go well: ${r.bad||"–"}\nTomorrow: ${r.next||"–"}`;
      if(SAMPLE){ busy($("#rv-save",root),true,"Writing…");
        try{ const {text}=await SAMPLE(`Write Abhishek's evening journal entry in first person ("I"), 60-110 words, warm but honest, plain text, no headings or lists. Use his answers and mention 1-2 numbers from the day that matter. End with his one thing for tomorrow.

His answers:
${entry}

Day data:
${dayContext(k)}`,{modelTier:"quick",cache:false}); entry=text.trim(); }
        catch(e2){ const m=aiErr(e2); if(m) toast(m+" Saved your answers as they are."); } }
      mutDay(k,d=>d.review=r);
      const prev=jText(k).replace(/\n*— Evening review —[\s\S]*$/,"");
      S.journal[k]={date:k,text:(prev?prev.trimEnd()+"\n\n":"")+"— Evening review —\n"+entry,updatedAt:Date.now()}; put("journal/"+k,S.journal[k],100);
      close(); toast("Saved to today's journal"); render(); };
  });
}

/* ================= REPORTS (week + month) ================= */
const WK = { start: null, month: null };
const weekStart = k => addDays(k,-((parseKey(k).getDay()+6)%7));
function periodStats(from,to){
  const t=todayKey(), last=to<t?to:t, all=[], ks=[];
  for(let k=from;k<=to;k=addDays(k,1)){ all.push(k); if(k<=last) ks.push(k); }
  const inR = k => k && k>=from && k<=to, avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0, hs=settings().habits, g=settings().goals;
  const scores=ks.map(k=>dayScore(k)), got=ks.map((k,i)=>({k,s:scores[i]})).filter(x=>x.s);
  const best=got.length?got.reduce((a,b)=>b.s.score>a.s.score?b:a):null, worst=got.length?got.reduce((a,b)=>b.s.score<a.s.score?b:a):null;
  const sl=ks.map(k=>({k,m:sleepMins(day(k))})).filter(x=>x.m), bedK=ks.filter(k=>day(k).bed), wakeK=ks.filter(k=>day(k).wake);
  const md=ks.map(k=>num(day(k).mood)).filter(Boolean), napsAll=ks.flatMap(k=>napsOf(day(k)));
  const wat=ks.map(k=>num(day(k).water)), stp=ks.map(k=>num(day(k).steps)).filter(Boolean);
  const food=ks.map(k=>foodTotals(k)).filter(f=>f.kcal);
  const wts=weights().filter(w=>inR(w.date));
  const money=Object.values(S.money).filter(m=>inR(m.date)), ex=money.filter(m=>m.kind==="expense");
  const spent=ex.reduce((a,m)=>a+num(m.amount),0), recv=money.filter(m=>m.kind==="income").reduce((a,m)=>a+num(m.amount),0);
  const pfrom=addDays(from,-all.length), prevSpent=Object.values(S.money).filter(m=>m.kind==="expense"&&m.date>=pfrom&&m.date<from).reduce((a,m)=>a+num(m.amount),0);
  const byTag={}; ex.forEach(m=>{ const ts=(m.tags||[]).length?m.tags:["_none"]; ts.forEach(x=>byTag[x]=(byTag[x]||0)+num(m.amount)); });
  const bigSpend=ex.slice().sort((a,b)=>num(b.amount)-num(a.amount))[0]||null;
  const gymDays=ks.filter(k=>(day(k).gym||[]).length||habitDone(k,"h-gym")).length;
  const prs=[]; settings().exercises.forEach(x=>{ const pr=exPR(x.id); if(pr&&inR(pr.date)) prs.push(`${x.name} ${num(pr.kg)} kg × ${num(pr.reps)}`); });
  const done=Object.values(S.todos).filter(x=>x.done&&inR(x.doneDay));
  const overdue=Object.values(S.todos).filter(x=>!x.done&&x.due&&x.due<t).length;
  const habit=hs.map(h=>({id:h.id,name:h.name,n:ks.filter(k=>habitDone(k,h.id)).length}));
  const fs=ks.flatMap(k=>sessionsOn(k)), byLabel={}; fs.forEach(f=>{ const l=(f.label||"").trim()||"No label"; byLabel[l]=(byLabel[l]||0)+num(f.mins); });
  const bl=Object.values(S.schedule).filter(b=>inR(b.date)&&b.date<=last), byType={}; bl.forEach(b=>{ const m=blkMins(b); if(m) byType[b.type||"Other"]=(byType[b.type||"Other"]||0)+m; });
  const jn=ks.map(k=>jText(k)).filter(x=>x.trim());
  const brs=brItems().filter(x=>inR(key(new Date(x.createdAt)))), brd=brItems().filter(x=>x.done&&x.doneAt&&inR(key(new Date(x.doneAt))));
  return {from, to, all, ks, scores, days:ks.length, avgScore:Math.round(avg(got.map(x=>x.s.score))), best, worst,
    sleep:avg(sl.map(x=>x.m))/60, sleepNights:sl.length, longest:sl.length?sl.reduce((a,b)=>b.m>a.m?b:a):null, shortest:sl.length?sl.reduce((a,b)=>b.m<a.m?b:a):null,
    bed:bedK.length?fromMin(avg(bedK.map(k=>off20(day(k).bed)))+1200):null, wake:wakeK.length?fromMin(avg(wakeK.map(k=>off20(day(k).wake)))+1200):null,
    mood:avg(md), moodDays:md.length, naps:napsAll.length, napMins:napsAll.reduce((a,n)=>a+num(n.mins),0), water:avg(wat), waterFull:wat.filter(w=>w>=(g.water||4)).length, steps:avg(stp), stepDays:stp.length,
    kcal:avg(food.map(f=>f.kcal)), protein:avg(food.map(f=>f.protein)), foodDays:food.length,
    wStart:wts[0]||null, wEnd:wts[wts.length-1]||null,
    spent, recv, prevSpent, byTag, bigSpend, entries:money.length, gymDays, prs,
    tasksDone:done.length, points:done.reduce((a,x)=>a+tPts(x),0), fromBacklog:done.filter(x=>x.wasBacklog).length,
    proDone:done.filter(x=>x.type==="Professional").length, overdue, habit,
    focusMins:fs.reduce((a,f)=>a+num(f.mins),0), focusSessions:fs.length, byLabel,
    blocks:bl.length, blocksDone:bl.filter(b=>b.done).length, meetings:bl.filter(b=>b.type==="Meeting").length, byType,
    brainSaved:brs.length, brainIdeas:brs.filter(x=>x.kind==="idea").length, brainDone:brd.length,
    journalDays:jn.length, journalWords:jn.reduce((a,x)=>a+words(x),0)};
}
function weekStats(ws){ return periodStats(ws, addDays(ws,6)); }
function rpRange(){
  const t=todayKey(); if(!WK.start) WK.start=weekStart(t); if(!WK.month) WK.month=monthOf(t);
  if(sub.week==="month"){ const from=WK.month+"-01"; return {isM:true, from, to:addDays(shiftMonth(WK.month,1)+"-01",-1), key:WK.month, cur:WK.month===monthOf(t),
    label:fmtMonth(WK.month), notesKey:"monthNotes"}; }
  const ws=WK.start; return {isM:false, from:ws, to:addDays(ws,6), key:ws, cur:ws===weekStart(t), label:ws===weekStart(t)?"This week":fmtShort(ws)+" – "+fmtShort(addDays(ws,6)), notesKey:"weekNotes"};
}
const pct = (a,b) => b?`${a>=b?"+":"−"}${Math.abs(Math.round((a/b-1)*100))}%`:"";
function rpSlipsWins(st, r){
  const slipped=[], wins=[], g=settings().goals, half=Math.ceil(st.days/2);
  st.habit.filter(h=>h.n<half).forEach(h=>slipped.push(`${h.name}: ${h.n} of ${st.days} ${st.days===1?"day":"days"}`));
  st.habit.filter(h=>st.days>=3&&h.n>=Math.ceil(st.days*.8)).forEach(h=>wins.push(`${h.name}: ${h.n} of ${st.days} ${st.days===1?"day":"days"}`));
  if(st.sleep&&st.sleep<6.5) slipped.push(`Sleep averaged ${fmtDur(Math.round(st.sleep*60))}`); else if(st.sleep>=7) wins.push(`Sleep averaged ${fmtDur(Math.round(st.sleep*60))}`);
  if(st.overdue) slipped.push(`${st.overdue} overdue ${st.overdue===1?"task":"tasks"} right now`);
  if(st.prevSpent&&st.spent>st.prevSpent*1.25) slipped.push(`Spending up ${pct(st.spent,st.prevSpent)} on last ${r.isM?"month":"week"}`);
  if(st.prevSpent&&st.spent<st.prevSpent*.85) wins.push(`Spending down ${pct(st.spent,st.prevSpent).slice(1)} on last ${r.isM?"month":"week"}`);
  if(st.days&&st.waterFull>=Math.ceil(st.days*.7)) wins.push(`Full body of water on ${st.waterFull} days`); else if(st.days>=3&&st.waterFull<half) slipped.push(`Water goal hit on only ${st.waterFull} of ${st.days} ${st.days===1?"day":"days"}`);
  if(st.stepDays&&st.steps<(g.steps||8000)*.6) slipped.push(`Steps averaged ${n0(st.steps)}`);
  if(st.prs.length) wins.push(`${st.prs.length} new gym ${st.prs.length===1?"best":"bests"}`);
  if(st.tasksDone) wins.push(`${st.tasksDone} tasks done, ${st.points} pts${st.fromBacklog?`, ${st.fromBacklog} cleared from backlog`:""}`);
  if(st.focusMins>=120) wins.push(`${fmtMins(st.focusMins)} of focused work`);
  if(st.best&&st.best.s.score>=60) wins.push(`Best day: ${fmtDay(st.best.k)} (${st.best.s.score})`);
  return {slipped, wins};
}
views.week = { html(){
  const t=todayKey(), r=rpRange(), st=periodStats(r.from,r.to), notes=(settings()[r.notesKey]||{})[r.key];
  const {slipped,wins}=rpSlipsWins(st,r), g=settings().goals;
  const tags=Object.entries(st.byTag).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const n=st.all.length, bars=st.all.map((k,i)=>{ const s=k<=t?st.scores[i]:null, d=parseKey(k), lab=r.isM?(d.getDate()===1||d.getDate()%5===0?d.getDate():""):d.toLocaleDateString("en-IN",{weekday:"short"}).slice(0,2);
    return `<div class="wb"><span class="tiny">${!r.isM&&s?s.score:""}</span><i style="height:${s?Math.max(4,s.score):2}%;background:${scoreColor(s&&s.score)}" title="${esc(fmtDay(k))}: ${s?s.score:"no data"}"></i><span class="tiny muted">${lab}</span></div>`; }).join("");
  const tile=(l,v)=>`<div class="tile"><span class="eyebrow">${l}</span><span class="v">${v}</span></div>`;
  const line=(l,v)=>`<div class="item"><span class="grow small">${l}</span><strong class="small">${v}</strong></div>`;
  const types=Object.entries(st.byType).sort((a,b)=>b[1]-a[1]), labels=Object.entries(st.byLabel).sort((a,b)=>b[1]-a[1]).slice(0,5);
  const wch=st.wStart&&st.wEnd&&st.wStart!==st.wEnd?num(st.wEnd.weight)-num(st.wStart.weight):null;
  return header("Reports", r.isM?"Monthly report":"Weekly report", [["week","Week"],["month","Month"]], sub.week, `<button class="icon-btn" data-go="today">‹ Today</button>`)+`
  <div class="row between rp-nav"><button class="icon-btn" data-wk="-1" aria-label="Previous">‹ Prev</button><strong>${esc(r.label)}</strong><button class="icon-btn" data-wk="1" aria-label="Next" ${r.cur?"disabled style=\"opacity:.35\"":""}>Next ›</button></div>
  <p class="tiny muted mt0 rp-sub">${esc(fmtDay(r.from))} – ${esc(fmtDay(r.to))}${r.cur?` · ${st.days} ${st.days===1?"day":"days"} so far`:""}</p>
  <div class="tiles">${tile("Life score",(st.avgScore||"–")+"<small> avg</small>")}${tile("Sleep",st.sleep?fmtDur(Math.round(st.sleep*60))+"<small> avg</small>":"–")}${tile("Mood",st.mood?MOODS[Math.round(st.mood)-1][1]+"<small> "+st.mood.toFixed(1)+"</small>":"–")}${tile("Water",st.water.toFixed(1)+`<small> / day · ${st.waterFull} full</small>`)}
    ${tile("Steps",st.stepDays?n0(st.steps)+"<small> / day</small>":"–")}${tile("Gym",st.gymDays+"<small> / "+st.days+(st.days===1?" day":" days")+"</small>")}${tile("Spent",rs(st.spent)+(st.prevSpent?`<small> ${pct(st.spent,st.prevSpent)}</small>`:""))}${tile("Received",rs(st.recv))}
    ${tile("Tasks done",st.tasksDone+`<small> · ${st.points} pts</small>`)}${tile("Focus",fmtMins(st.focusMins)+`<small> · ${st.focusSessions}</small>`)}${tile("Schedule",st.blocksDone+`<small> / ${st.blocks} done</small>`)}${tile("Journal",st.journalDays+(st.journalDays===1?"<small> day</small>":"<small> days</small>"))}</div>
  <div class="grid">
  <section class="card night span2"><div class="card-h"><h2>Claude's take</h2>${SAMPLE?`<button class="btn sm" id="wk-ai">${notes?"Refresh":"Write my summary"}</button>`:""}</div>
    ${notes?`<div class="plan">${esc(notes)}</div>`:`<p class="empty">${SAMPLE?`Claude reads every number from this ${r.isM?"month":"week"} and writes a short summary, 3 suggestions and your biggest win.`:"Claude features aren't set up yet."}</p>`}
    <div class="row rp-dl"><button class="btn ghost sm" id="rp-csv">Download CSV</button><button class="btn ghost sm" id="rp-pdf">Save as PDF</button><button class="btn ghost sm" id="rp-copy">Copy as text</button></div></section>
  <section class="card span2"><div class="card-h"><h2>Daily life score</h2>${st.best?`<span class="tiny muted">Best ${esc(fmtShort(st.best.k))} · ${st.best.s.score}</span>`:""}</div><div class="wbars" style="grid-template-columns:repeat(${n},1fr);gap:${r.isM?3:8}px">${bars}</div></section>
  <section class="card mint"><div class="card-h"><h2>Wins</h2></div>${wins.length?`<div class="list">${wins.map(x=>`<div class="item"><span class="grow small">✓ ${esc(x)}</span></div>`).join("")}</div>`:`<p class="empty">Log a few days to see wins here.</p>`}</section>
  <section class="card peach"><div class="card-h"><h2>What slipped</h2></div>${slipped.length?`<div class="list">${slipped.map(x=>`<div class="item"><span class="grow small">${esc(x)}</span></div>`).join("")}</div>`:`<p class="empty">Nothing major. Good ${r.isM?"month":"week"}.</p>`}</section>
  <section class="card"><div class="card-h"><h2>Sleep</h2><span class="tiny muted">${st.sleepNights} ${st.sleepNights===1?"night":"nights"} logged</span></div><div class="list">
    ${line("Average",st.sleep?fmtDur(Math.round(st.sleep*60)):"–")}${line("Usual bedtime",st.bed?fmtTime(st.bed):"–")}${line("Usual wake-up",st.wake?fmtTime(st.wake):"–")}
    ${st.longest?line(`Longest · ${esc(fmtShort(st.longest.k))}`,fmtDur(st.longest.m)):""}${st.shortest&&st.sleepNights>1?line(`Shortest · ${esc(fmtShort(st.shortest.k))}`,fmtDur(st.shortest.m)):""}${line("Naps",st.naps?`${st.naps} · ${fmtDur(st.napMins)}`:"–")}</div></section>
  <section class="card"><div class="card-h"><h2>Body & food</h2></div><div class="list">
    ${line("Water a day",`${st.water.toFixed(1)} bottles`)}${line("Steps a day",st.stepDays?n0(st.steps):"–")}${line("Calories a day",st.foodDays?`${n0(st.kcal)} <span class="tiny muted">/ ${n0(g.kcal||2200)}</span>`:"–")}${line("Protein a day",st.foodDays?`${n0(st.protein)} g`:"–")}
    ${line("Weight",st.wEnd?`${num(st.wEnd.weight)} kg${wch!=null?` <span class="tiny muted">${wch>0?"+":wch<0?"−":"±"}${Math.abs(wch).toFixed(1)}</span>`:""}`:"–")}${line("Gym days",`${st.gymDays} / ${st.days}`)}</div>
    ${st.prs.length?`<div class="list">${st.prs.map(p=>`<div class="item"><span class="pill good">New best</span><span class="grow small">${esc(p)}</span></div>`).join("")}</div>`:""}</section>
  <section class="card butter"><div class="card-h"><h2>Money</h2><span class="tiny muted">${st.entries} ${st.entries===1?"entry":"entries"}</span></div><div class="list">
    ${line("Spent",rs(st.spent)+(st.prevSpent?` <span class="tiny muted">${pct(st.spent,st.prevSpent)} vs last ${r.isM?"month":"week"}</span>`:""))}${line("Received",rs(st.recv))}${line("Net",rs(st.recv-st.spent))}
    ${st.bigSpend?line(`Biggest · ${esc((st.bigSpend.note||"").slice(0,28)||fmtShort(st.bigSpend.date))}`,rs(num(st.bigSpend.amount))):""}</div>
    ${tags.length?`<span class="eyebrow">By tag</span><div class="list">${tags.map(([id,v])=>`<div class="item"><span class="grow">${id==="_none"?`<span class="tagdot">Untagged</span>`:tagLabel(id)}</span><span class="bar rp-bar"><i style="width:${Math.round(v/tags[0][1]*100)}%"></i></span><strong class="small">${rs(v)}</strong></div>`).join("")}</div>`:""}</section>
  <section class="card"><div class="card-h"><h2>To-dos</h2></div><div class="list">
    ${line("Done",`${st.tasksDone} <span class="tiny muted">${st.points} pts</span>`)}${line("Work / personal",`${st.proDone} / ${st.tasksDone-st.proDone}`)}${line("Cleared from backlog",st.fromBacklog)}${line("Overdue right now",st.overdue)}</div></section>
  <section class="card sky"><div class="card-h"><h2>Where your time went</h2><span class="tiny muted">${st.meetings} ${st.meetings===1?"meeting":"meetings"}</span></div>
    ${types.length?`<div class="tbar">${types.map(([ty,m])=>`<i style="flex:${m};background:${esc(typeColor(ty))}"></i>`).join("")}</div><div class="list">${types.map(([ty,m])=>line(`<span class="tagdot"><i style="background:${esc(typeColor(ty))}"></i>${esc(ty)}</span>`,fmtMins(m))).join("")}</div>`:`<p class="empty">No timed blocks on the schedule.</p>`}
    ${labels.length?`<span class="eyebrow">Focus went to</span><div class="list">${labels.map(([l,m])=>line(esc(l),fmtMins(m))).join("")}</div>`:""}</section>
  <section class="card mint"><div class="card-h"><h2>Habits</h2></div><div class="list">${st.habit.map(h=>`<div class="item"><span class="grow small">${esc(h.name)}</span>${r.isM?`<span class="bar rp-bar"><i style="width:${st.days?Math.round(h.n/st.days*100):0}%"></i></span>`:`<span class="strip">${st.ks.map(k=>`<i class="${habitDone(k,h.id)?"on":""}"></i>`).join("")}</span>`}<strong class="small">${h.n}/${st.days}</strong></div>`).join("")||`<p class="empty">No habits.</p>`}</div></section>
  <section class="card"><div class="card-h"><h2>Mind</h2></div><div class="list">${line("Average mood",st.mood?`${MOODS[Math.round(st.mood)-1][1]} ${st.mood.toFixed(1)}`:"–")}${line("Journal days",`${st.journalDays} / ${st.days}`)}${line("Words written",n0(st.journalWords))}${line("Saved to Brain",`${st.brainSaved}${st.brainIdeas?` <span class="tiny muted">${st.brainIdeas} ideas</span>`:""}`)}${line("Checked off in Brain",st.brainDone)}</div></section>
  <section class="card span2 rp-year"><div class="card-h"><h2>Your year</h2><span class="tiny muted">Life score per day</span></div>${yearHeat()}</section>
  </div>`;
}, after(){
  const r=rpRange(), st=()=>periodStats(r.from,r.to);
  const b=$("#wk-ai"); if(b) b.onclick=async()=>{ busy(b,true);
    try{ const {text}=await SAMPLE(`You are Abhishek's honest, kind personal coach. Here is his ${r.isM?"month":"week"} in abhiOS (his life app) as JSON: sleep, mood, water, steps, food, weight, gym, money, to-dos, focus, schedule, habits and journal, with a row per day.
Write plain text, no markdown headings:
1. One line starting "In short: " that sums up the ${r.isM?"month":"week"}.
2. Exactly 3 suggestions for next ${r.isM?"month":"week"}, each one line starting with "• ", specific and doable, pointing at a pattern in the numbers (for example sleep vs mood, spending spikes, missed habits, focus vs meetings).
3. One line starting "Win: " naming the best thing.
Under ${r.isM?150:120} words. Use ₹ for money.

${JSON.stringify(rpSummary(st(),r))}`,{cache:false});
      S.settings[r.notesKey]={...(settings()[r.notesKey]||{}),[r.key]:text.trim()}; saveSettings(); }
    catch(e){ busy(b,false); const m=aiErr(e); if(m) toast(m); } };
  const c=$("#rp-csv"); if(c) c.onclick=async()=>{ const s=st(), rows=[["Date","Life score","Sleep (h)","Bed","Wake","Mood","Water (bottles)","Steps","Calories","Protein (g)","Weight (kg)","Gym","Habits done","Tasks done","Points","Focus (min)","Scheduled done","Spent (INR)","Received (INR)","Journal words"]];
    s.ks.forEach((k,i)=>{ const d=day(k), ft=foodTotals(k), td=Object.values(S.todos).filter(x=>x.done&&x.doneDay===k), m=sleepMins(d), bl=blocksOn(k);
      rows.push([k, s.scores[i]?s.scores[i].score:"", m?(m/60).toFixed(1):"", d.bed||"", d.wake||"", num(d.mood)||"", num(d.water)||"", num(d.steps)||"", ft.kcal||"", ft.protein||"", num(d.weight)||"",
        (d.gym||[]).length||habitDone(k,"h-gym")?"yes":"", settings().habits.filter(h=>habitDone(k,h.id)).map(h=>h.name).join("; "), td.length, td.reduce((a,x)=>a+tPts(x),0), focusMinsOn(k),
        `${bl.filter(x=>x.done).length}/${bl.length}`, spentOn(k), Object.values(S.money).filter(x=>x.kind==="income"&&x.date===k).reduce((a,x)=>a+num(x.amount),0), words(jText(k))]); });
    const csv=rows.map(r2=>r2.map(v=>{ const x=String(v); return /[",\n]/.test(x)?`"${x.replace(/"/g,'""')}"`:x; }).join(",")).join("\n");
    try{ await downloads.save({filename:`abhiOS-${r.isM?"month":"week"}-${r.key}.csv`, data:csv}); }catch(e){ toast("Download was cancelled."); } };
  const p=$("#rp-pdf"); if(p) p.onclick=()=>{ document.body.classList.add("printing"); setTimeout(()=>{ try{ window.print(); }catch(e){ toast("Use Share → Print in your browser to save a PDF."); } document.body.classList.remove("printing"); },50); };
  const cp=$("#rp-copy"); if(cp) cp.onclick=async()=>{ const txt=rpText(st(),r); try{ if(navigator.share&&matchMedia("(pointer:coarse)").matches) await navigator.share({title:"abhiOS "+r.label, text:txt}); else { await navigator.clipboard.writeText(txt); toast("Copied"); } }catch(e){ if(e&&e.name!=="AbortError"){ try{ await navigator.clipboard.writeText(txt); toast("Copied"); }catch(e2){ toast("Couldn't copy on this device."); } } } };
}};
function rpSummary(st, r){
  const nm=id=>id==="_none"?"Untagged":(tagById(id)||{}).name||id;
  return {period:`${r.from} to ${r.to}`, kind:r.isM?"month":"week", daysSoFar:st.days, avgLifeScore:st.avgScore, bestDay:st.best&&{day:st.best.k,score:st.best.s.score}, worstDay:st.worst&&{day:st.worst.k,score:st.worst.s.score},
    sleep:{avgHours:+st.sleep.toFixed(1), usualBed:st.bed, usualWake:st.wake, nights:st.sleepNights, naps:st.naps, napMinutes:st.napMins}, avgMood:+st.mood.toFixed(1),
    water:{avgBottles:+st.water.toFixed(1), goal:settings().goals.water, fullDays:st.waterFull}, steps:{avg:Math.round(st.steps), goal:settings().goals.steps},
    food:{avgKcal:Math.round(st.kcal), kcalGoal:settings().goals.kcal, avgProtein:Math.round(st.protein), daysLogged:st.foodDays}, weight:st.wEnd?{start:num(st.wStart.weight), end:num(st.wEnd.weight)}:null,
    gym:{days:st.gymDays, newBests:st.prs}, money:{spent:st.spent, received:st.recv, previousPeriodSpent:st.prevSpent, byTag:Object.fromEntries(Object.entries(st.byTag).map(([id,v])=>[nm(id),v]))},
    todos:{done:st.tasksDone, points:st.points, work:st.proDone, fromBacklog:st.fromBacklog, overdueNow:st.overdue}, focus:{minutes:st.focusMins, sessions:st.focusSessions, byLabel:st.byLabel},
    schedule:{blocks:st.blocks, done:st.blocksDone, meetings:st.meetings, minutesByType:st.byType}, habits:st.habit.map(h=>({name:h.name,days:h.n})), journal:{days:st.journalDays, words:st.journalWords}, brain:{saved:st.brainSaved, ideas:st.brainIdeas, checkedOff:st.brainDone},
    daily:st.ks.map((k,i)=>({day:k, score:st.scores[i]?st.scores[i].score:null, sleepH:sleepMins(day(k))?+(sleepMins(day(k))/60).toFixed(1):null, mood:num(day(k).mood)||null, water:num(day(k).water), steps:num(day(k).steps), spent:spentOn(k), tasks:Object.values(S.todos).filter(x=>x.done&&x.doneDay===k).length, focusMin:focusMinsOn(k)}))};
}
function rpText(st, r){
  const {slipped,wins}=rpSlipsWins(st,r), notes=(settings()[r.notesKey]||{})[r.key];
  const L=[`abhiOS ${r.isM?"monthly":"weekly"} report · ${r.label}`, `${fmtDay(r.from)} – ${fmtDay(r.to)}`, "",
    `Life score ${st.avgScore||"–"} avg`, `Sleep ${st.sleep?fmtDur(Math.round(st.sleep*60)):"–"} avg${st.bed?` (bed ${fmtTime(st.bed)}, up ${fmtTime(st.wake||"")})`:""}`,
    `Water ${st.water.toFixed(1)} bottles a day · Steps ${n0(st.steps)} a day · Gym ${st.gymDays} days`,
    `Spent ${rs(st.spent)} · Received ${rs(st.recv)}`, `Tasks ${st.tasksDone} done (${st.points} pts) · Focus ${fmtMins(st.focusMins)}`, `Journal ${st.journalDays} days`];
  if(wins.length) L.push("", "Wins", ...wins.map(x=>"✓ "+x)); if(slipped.length) L.push("", "What slipped", ...slipped.map(x=>"• "+x)); if(notes) L.push("", notes);
  return L.join("\n");
}

/* ================= SMARTER GYM ================= */
function suggestNext(exId, k){
  const ls=lastSession(exId,k); if(!ls||!ls.sets.length) return null;
  const top=Math.max(...ls.sets.map(s=>num(s.kg))), work=ls.sets.filter(s=>num(s.kg)===top), minR=Math.min(...work.map(s=>num(s.reps)));
  if(!top) return {kg:0,reps:minR+2,why:`Last time ${minR} reps. Aim for ${minR+2}.`};
  if(minR>=10) return {kg:top+2.5,reps:8,why:`You hit ${minR}+ reps at ${top} kg. Go up to ${top+2.5} kg × 8.`};
  if(minR>=8) return {kg:top+2.5,reps:minR-1>=6?minR-1:6,why:`All sets at ${top} kg reached ${minR}. Try ${top+2.5} kg.`};
  if(minR<5) return {kg:Math.max(0,top-2.5),reps:6,why:`Reps dropped to ${minR} at ${top} kg. Ease to ${Math.max(0,top-2.5)} kg and build back.`};
  return {kg:top,reps:minR+1,why:`Stay at ${top} kg and aim for ${minR+1} reps on every set.`};
}
function liftChart(exId){
  const ss=exSessions(exId).slice().reverse().slice(-24).map(s=>({date:s.date,kg:Math.max(0,...s.sets.map(x=>num(x.kg))),e1:Math.max(0,...s.sets.map(x=>num(x.kg)*(1+num(x.reps)/30)))}));
  if(ss.length<2) return `<p class="empty">Log this lift on two days to see your progress chart.</p>`;
  const W=600,H=180,P=34, vs=ss.flatMap(s=>[s.kg,s.e1]), lo=Math.floor(Math.min(...vs)*.95), hi=Math.ceil(Math.max(...vs)*1.03)||1;
  const X=i=>P+i/(ss.length-1)*(W-P-10), Y=v=>10+(hi-v)/Math.max(1,hi-lo)*(H-34);
  const line=f=>ss.map((s,i)=>(i?"L":"M")+X(i).toFixed(1)+" "+Y(f(s)).toFixed(1)).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Top weight per session">${[lo,(lo+hi)/2,hi].map(t=>`<line x1="${P}" x2="${W-10}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="${P-6}" y="${Y(t)+3}" text-anchor="end">${Math.round(t)}</text>`).join("")}
    <path d="${line(s=>s.e1)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 4"/><path d="${line(s=>s.kg)}" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linejoin="round"/>
    ${ss.map((s,i)=>`<circle cx="${X(i)}" cy="${Y(s.kg)}" r="3.2" fill="var(--accent)"/>`).join("")}
    <text x="${P}" y="${H-6}">${esc(fmtShort(ss[0].date))}</text><text x="${W-10}" y="${H-6}" text-anchor="end">${esc(fmtShort(ss[ss.length-1].date))}</text></svg>
    <div class="row tiny muted" style="gap:14px"><span><b style="color:var(--accent)">━</b> Top weight (kg)</span><span>┅ Estimated 1-rep max</span></div>`;
}

/* ================= COMMAND BAR ================= */
function cmdBar(){
  return `<form class="cmd" id="cmd" autocomplete="off"><span class="cmd-i">${SAMPLE?"✦":"›"}</span><input type="text" id="cmd-in" placeholder="Type anything: spent 450 dinner UPI · meeting with Ravi tomorrow 3pm · 1 bottle water" aria-label="Quick command"><button class="btn sm">Go</button></form>`;
}
function localParse(txt){
  const s=txt.trim(), l=s.toLowerCase(), n=(l.match(/(\d[\d,]*\.?\d*)/)||[])[1], v=n?num(n.replace(/,/g,"")):0, k=todayKey();
  const date=/\byesterday\b/.test(l)?addDays(k,-1):/\btomorrow\b/.test(l)?addDays(k,1):k;
  if(/^(spent|paid|spend)\b/.test(l)&&v) return [{type:"expense",amount:v,note:s.replace(/^(spent|paid|spend)\s*₹?\s*[\d,.]+\s*(rs|rupees)?\s*(on|for)?\s*/i,""),date,mode:/\bcash\b/.test(l)?"Cash":/\bcard\b/.test(l)?"Card":"UPI",tags:[]}];
  if(/^(received|got|income|salary)\b/.test(l)&&v) return [{type:"income",amount:v,note:s.replace(/^\w+\s*₹?\s*[\d,.]+\s*(from)?\s*/i,""),date,mode:"UPI",tags:[]}];
  if(/^focus\b/.test(l)) return [{type:"focus",mins:v||fset().len,label:s.replace(/^focus\s*(\d+\s*(m|min|mins|minutes)?)?\s*(on|for)?\s*/i,"")}];
  if(/water|glass|bottle/.test(l)) return [{type:"water",glasses:v||1,date}];
  if(/steps?\b/.test(l)&&v) return [{type:"steps",steps:v,date}];
  if(/^(weight|weigh)/.test(l)&&v) return [{type:"weight",kg:v,date}];
  if(/^slept/.test(l)&&v) return [{type:"sleep",hours:v,date}];
  return [{type:"todo",title:s,due:date===k&&!/\btoday\b/.test(l)?null:date,priority:/urgent|asap/.test(l)?"urgent":"medium",todoType:"Personal"}];
}
async function parseCommand(txt){
  if(!SAMPLE) return localParse(txt);
  const k=todayKey(), st=settings();
  const prompt=`Turn Abhishek's note into actions for his life app. Today is ${fmtDay(k)} (${k}), time ${nowHM()}. Currency is INR.
Reply with ONLY a JSON array of action objects. Allowed shapes (dates YYYY-MM-DD, times HH:MM 24h):
{"type":"expense","amount":n,"tags":[tag names from list],"mode":"UPI"|"Cash"|"Card","note":"","date":""}
{"type":"income","amount":n,"tags":[],"mode":"UPI","note":"","date":""}
{"type":"todo","title":"","todoType":"Personal"|"Professional","priority":"urgent"|"high"|"medium"|"low","due":date or null,"time":"" }
{"type":"block","title":"","date":"","start":"","end":"","kind":one of ${JSON.stringify(st.schedTypes)},"done":false}  (meetings, appointments, time blocks, and things he already did with a time or "X min ago" like "dropped dad 7:45 to 8:15" (done:true, kind Family/Friends/Travel/Errand/Meal/Break/Work/Personal). Never a todo when a meeting or a time range is given)
{"type":"meal","meal":"Breakfast"|"Lunch"|"Dinner"|"Snacks","name":"","kcal":estimate,"protein":estimate grams,"date":""}
{"type":"water","glasses":n,"date":""}  (n = number of water bottles; "glasses" is just the field name)
{"type":"steps","steps":n,"date":""}  (steps to ADD)
{"type":"weight","kg":n,"date":""}
{"type":"habit","habit":one of ${JSON.stringify(st.habits.map(h=>h.name))},"date":""}
{"type":"sleep","hours":n,"date":""}
{"type":"mood","mood":1-5,"date":""}
{"type":"journal","text":"","date":""}
{"type":"focus","mins":n,"label":""}  (start a focus timer now, e.g. "focus 24 on client deck"; mins default 24)
Money tags available: ${JSON.stringify(st.tags.map(t=>t.name))}. Use as many actions as the note implies. Default date is today; default mode UPI. Work or business tasks are Professional.

Note: ${JSON.stringify(txt)}`;
  const r=await SAMPLE.json(prompt,{modelTier:"quick",cache:false});
  const arr=Array.isArray(r)?r:r&&Array.isArray(r.actions)?r.actions:[r];
  return arr.filter(a=>a&&typeof a==="object"&&a.type);
}
function describeAction(a){
  const d=a.date&&a.date!==todayKey()?` · ${dayLabel(a.date)}`:"";
  switch(a.type){
    case "expense": return `Spent ${rs(num(a.amount))}${a.note?` on ${a.note}`:""} · ${a.mode||"UPI"}${(a.tags||[]).length?` · ${a.tags.join(", ")}`:""}${d}`;
    case "income": return `Received ${rs(num(a.amount))}${a.note?` · ${a.note}`:""}${d}`;
    case "todo": return `To-do: ${a.title}${a.due?` · due ${dayLabel(a.due)}`:""}${a.time?` ${fmtTime(a.time)}`:""}${a.priority&&a.priority!=="medium"?` · ${PRIO_LABEL[a.priority]||""}`:""}${a.todoType==="Professional"?" · Professional":""}`;
    case "block": return `Schedule: ${a.title} · ${dayLabel(a.date||todayKey())}${a.start?` ${fmtTime(a.start)}`:""}${a.end?`–${fmtTime(a.end)}`:""}`;
    case "meal": return `${a.meal||"Meal"}: ${a.name}${a.kcal?` · ~${n0(num(a.kcal))} kcal`:""}${a.protein?` · ${n0(num(a.protein))} g protein`:""}${d}`;
    case "water": return `Water +${num(a.glasses)||1} ${(num(a.glasses)||1)===1?"bottle":"bottles"}${d}`;
    case "steps": return `Steps +${n0(num(a.steps))}${d}`;
    case "weight": return `Weight ${num(a.kg)} kg${d}`;
    case "habit": return `Habit done: ${a.habit}${d}`;
    case "sleep": return `Slept ${num(a.hours)} h${d}`;
    case "mood": return `Mood: ${(MOODS[Math.max(1,Math.min(5,Math.round(num(a.mood))))-1]||[])[2]||""}${d}`;
    case "focus": return `Start focus: ${num(a.mins)||fset().len} min${a.label?` on ${a.label}`:""}`;
    case "journal": return `Journal: "${String(a.text||"").slice(0,80)}"${d}`;
  } return `Unknown: ${a.type}`;
}
function applyAction(a){
  const k=/^\d{4}-\d{2}-\d{2}$/.test(a.date||"")?a.date:todayKey(), st=settings();
  const tagIds=(a.tags||[]).map(n=>(st.tags.find(t=>t.name.toLowerCase()===String(n).toLowerCase())||{}).id).filter(Boolean);
  switch(a.type){
    case "expense": case "income": if(!num(a.amount)) return; setDoc("money",{id:uid(),kind:a.type,amount:num(a.amount),tags:tagIds,mode:MODES.includes(a.mode)?a.mode:"UPI",note:String(a.note||""),date:k,createdAt:Date.now()}); break;
    case "todo": setDoc("todos",{id:uid(),title:String(a.title||"Task"),type:a.todoType==="Professional"?"Professional":"Personal",for:"",priority:PRIOS.includes(a.priority)?a.priority:"medium",due:/^\d{4}-\d{2}-\d{2}$/.test(a.due||"")?a.due:null,time:/^\d{2}:\d{2}$/.test(a.time||"")?a.time:"",repeat:null,tags:[],details:"",checklist:[],done:false,createdAt:Date.now()}); break;
    case "block": setDoc("schedule",{id:uid(),date:k,start:/^\d{2}:\d{2}$/.test(a.start||"")?a.start:"",end:/^\d{2}:\d{2}$/.test(a.end||"")?a.end:"",title:String(a.title||"Block"),type:st.schedTypes.includes(a.kind)?a.kind:"",notes:"",done:!!a.done,createdAt:Date.now()}); break;
    case "meal": mutDay(k,d=>d.meals.push({id:uid(),meal:MEALS.includes(a.meal)?a.meal:"Snacks",name:String(a.name||"Food"),kcal:Math.round(num(a.kcal)),protein:Math.round(num(a.protein))})); break;
    case "water": mutDay(k,d=>d.water=Math.max(0,num(d.water)+(Math.round(num(a.glasses))||1))); break;
    case "steps": { const n=Math.round(num(a.steps)); if(n) mutDay(k,d=>{ d.steps=num(d.steps)+n; d.stepLog=[...(d.stepLog||[]),{n,t:fmtTime(nowHM())}]; }); break; }
    case "weight": if(num(a.kg)) mutDay(k,d=>d.weight=num(a.kg)); break;
    case "habit": { const h=st.habits.find(x=>x.name.toLowerCase()===String(a.habit||"").toLowerCase()); if(h&&!habitDone(k,h.id)) toggleHabit(k,h.id); break; }
    case "sleep": if(num(a.hours)) mutDay(k,d=>d.sleep=num(a.hours)); break;
    case "mood": mutDay(k,d=>d.mood=Math.max(1,Math.min(5,Math.round(num(a.mood))))); break;
    case "focus": startFocus({mins:num(a.mins)||fset().len, label:String(a.label||""), todoId:"", mode:"timer"}); location.hash="focus"; break;
    case "journal": { const prev=jText(k); S.journal[k]={date:k,text:(prev?prev.trimEnd()+"\n\n":"")+String(a.text||""),updatedAt:Date.now()}; put("journal/"+k,S.journal[k],100); render(); break; }
  }
}
async function runCommand(txt, btn){
  if(!txt.trim()) return; busy(btn,true,SAMPLE?"Reading…":"…");
  let acts; try{ acts=await parseCommand(txt); } catch(e){ busy(btn,false); const m=aiErr(e); if(m) toast(m); return; }
  busy(btn,false); if(!acts.length){ toast("Couldn't work out what to log. Try saying it another way."); return; }
  sheet("Log this?", `<div class="stack"><p class="small muted mt0">"${esc(txt)}"</p><div class="list" id="cmd-list">${acts.map((a,i)=>`<label class="item" style="cursor:pointer"><input type="checkbox" class="check" data-ci="${i}" checked><span class="grow">${esc(describeAction(a))}</span></label>`).join("")}</div>
    <div class="row"><button class="btn" id="cmd-ok">Save</button><button class="btn ghost" data-close>Cancel</button></div></div>`, (root,close)=>{
    $("#cmd-ok",root).onclick=()=>{ const sel=$$("[data-ci]",root).filter(c=>c.checked).map(c=>acts[+c.dataset.ci]); sel.forEach(applyAction); close(); const i=$("#cmd-in"); if(i) i.value="";
      toast(sel.length?`Saved ${sel.length} ${sel.length===1?"item":"items"}`:"Nothing saved"); };
  });
}

/* ================= FOOD ESTIMATE ================= */
async function estimateFood(name, btn){
  if(!SAMPLE||!name.trim()) return null; busy(btn,true,"Estimating…");
  try{ const r=await SAMPLE.json(`Estimate calories and protein for this meal as normally served in India (home-style unless it says restaurant). Reply with ONLY JSON like {"kcal":520,"protein":18,"items":[{"name":"roti","qty":"2","kcal":240,"protein":6}]}. Meal: ${JSON.stringify(name)}`,{modelTier:"quick"});
    busy(btn,false); return r&&typeof r==="object"?r:null; }
  catch(e){ busy(btn,false); const m=aiErr(e); if(m) toast(m); return null; }
}

document.addEventListener("click", e => {
  const sl=e.target.closest("[data-sleep]"); if(sl){ const v=+sl.dataset.sleep; mutDay(todayKey(),d=>d.sleep=num(d.sleep)===v?null:v); return; }
  const md=e.target.closest("[data-mood]"); if(md){ const v=+md.dataset.mood; mutDay(todayKey(),d=>d.mood=num(d.mood)===v?null:v); return; }
  const wk=e.target.closest("[data-wk]"); if(wk){ if(sub.week==="month") WK.month=shiftMonth(WK.month||monthOf(todayKey()),+wk.dataset.wk); else WK.start=addDays(WK.start||weekStart(todayKey()),7*+wk.dataset.wk); render(); return; }
  const pb=e.target.closest("#plan-btn"); if(pb){ makePlan(pb); return; }
});
document.addEventListener("submit", e => { if(e.target.id==="cmd"){ e.preventDefault(); const v=$("#cmd-in").value; if(/https?:\/\/\S+/i.test(v)&&!/^(spent|paid|got|received)\b/i.test(v.trim())){ brSave(v.trim()); $("#cmd-in").value=""; return; } runCommand(v, e.target.querySelector("button")); } });
document.addEventListener("keydown", e => { if(e.key==="/" && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement||{}).tagName||"") && !$(".scrim")){ const i=$("#cmd-in"); if(i){ e.preventDefault(); i.focus(); } } });

/* ================= GOOGLE CALENDAR SYNC ================= */
const GC = { server:"Google Calendar", tool:"list_events", state:"idle", msg:"", at:null };
let MCP = null;
function gcalInput(schema, from, to){
  const props = (schema && typeof schema==="object" && schema.properties) || {};
  const names = Object.keys(props); const pick = re => names.find(n=>re.test(n));
  const fromIso = parseKey(from).toISOString(), toIso = parseKey(addDays(to,1)).toISOString();
  if(props.startTime && props.endTime){ const inp={startTime:from+"T00:00:00", endTime:addDays(to,1)+"T00:00:00"}; if(props.pageSize) inp.pageSize=250; if(props.orderBy) inp.orderBy="startTime"; return inp; }
  if(!names.length) return {timeMin:fromIso, timeMax:toIso, singleEvents:true, orderBy:"startTime", maxResults:250};
  const inp = {};
  const kMin = pick(/^time_?min$/i)||pick(/^(start|from|after|min)/i), kMax = pick(/^time_?max$/i)||pick(/^(end|to|before|max)(?!_?results)/i);
  if(kMin) inp[kMin]=fromIso; if(kMax&&kMax!==kMin) inp[kMax]=toIso;
  const kCal = pick(/calendar_?id/i); if(kCal) inp[kCal]="primary";
  const kMaxR = pick(/max_?results|limit|page_?size/i); if(kMaxR) inp[kMaxR]=250;
  const kSingle = pick(/single_?events/i); if(kSingle) inp[kSingle]=true;
  const kOrder = pick(/order_?by/i); if(kOrder) inp[kOrder]="startTime";
  const req = (schema.required||[]).filter(r=>!(r in inp)); req.forEach(r=>{ const p=props[r]||{}; if(p.type==="boolean") inp[r]=false; });
  return inp;
}
function findEvents(x, depth=0){
  if(!x||depth>5) return [];
  if(typeof x==="string"){ try{ return findEvents(JSON.parse(x),depth+1); }catch(e){ return []; } }
  if(Array.isArray(x)){ if(x.some(e=>e&&typeof e==="object"&&(e.start||e.startTime||e.start_time)&&(e.summary||e.title||e.name||e.id))) return x; return x.flatMap(v=>findEvents(v,depth+1)); }
  if(typeof x==="object"){ for(const k of ["events","items","data","results","value"]) if(x[k]){ const r=findEvents(x[k],depth+1); if(r.length) return r; }
    for(const k in x){ const r=findEvents(x[k],depth+1); if(r.length) return r; } }
  return [];
}
function evTime(v){
  if(!v) return null; const s = typeof v==="string"?v:(v.dateTime||v.date_time||v.date||"");
  if(!s) return null; if(/^\d{4}-\d{2}-\d{2}$/.test(s)) return {date:s, hm:""};
  const d=new Date(s); if(isNaN(d)) return null;
  return {date:key(d), hm:String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")};
}
const nowHMof = ms => { const d=new Date(ms); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
function gcalErr(e){ const c=e&&e.code;
  if(c==="no_google") return "Google access has expired. Tap Reconnect in Settings and allow calendar access.";
  if(c==="not_configured") return "Calendar sync needs the Google settings on the server.";
  return ({unauthorized:"Your session ended. Sign in again.", google_denied:"Google stopped allowing access. Tap Reconnect in Settings and allow calendar access.",
    server_unavailable:"Google Calendar didn't answer. Try again in a minute.", rate_limited:"Too many requests. Try again in a minute."}[c]) || "Couldn't sync with Google Calendar. Try again.";
}
async function syncGcal(manual){
  if(!MCP||GC.state==="busy") return; GC.state="busy"; GC.msg=""; render();
  const from=addDays(todayKey(),-14), to=addDays(todayKey(),60);
  try{
    let schema=null; try{ schema=(await MCP.describeTool(GC.server,GC.tool)).inputSchema; }catch(e){}
    const inp=gcalInput(schema,from,to); let evs=[], token=null, pages=0;
    do { const q=token?{...inp,pageToken:token}:inp; const res=await MCP.callTool(GC.server,GC.tool,q,{cache:false});
      const pl=res.payload!==undefined?res.payload:res.structuredContent||(res.content||[]).map(c=>c.text).join("\n");
      evs=evs.concat(findEvents(pl)); token=pl&&typeof pl==="object"&&pl.nextPageToken&&schema&&schema.properties&&schema.properties.pageToken?pl.nextPageToken:null; pages++; } while(token && pages<6);
    const seen=new Set(); let n=0;
    evs.forEach(e=>{ const st=evTime(e.start||e.startTime||e.start_time), en=evTime(e.end||e.endTime||e.end_time); if(!st) return;
      if((e.status||"")==="cancelled") return;
      const id="gcal-"+String(e.id||e.eventId||e.iCalUID||(st.date+st.hm+(e.summary||e.title))).replace(/[^A-Za-z0-9_-]/g,"").slice(0,120);
      seen.add(id); const old=S.schedule[id];
      const b={id,date:st.date,start:st.hm,end:en&&en.date===st.date?en.hm:"",title:String(e.summary||e.title||e.name||"Busy"),type:old&&old.type?old.type:"Meeting",
        notes:[e.location,e.conferenceUrl||e.hangoutLink||e.meetLink].filter(Boolean).map(String).join(" · "),done:old?!!old.done:false,source:"gcal",createdAt:old?old.createdAt:Date.now()};
      if(!old||JSON.stringify({...old,createdAt:0})!==JSON.stringify({...b,createdAt:0})){ S.schedule[id]=b; put("schedule/"+id,b,200); } n++; });
    Object.values(S.schedule).filter(b=>b.source==="gcal"&&b.date>=from&&b.date<=to&&!seen.has(b.id)).forEach(b=>{ delete S.schedule[b.id]; put("schedule/"+b.id,null,0); });
    if(!settings().gcalOn){ S.settings.gcalOn=true; put("settings/main",S.settings,300); }
    GC.state="ok"; GC.at=Date.now(); GC.msg=`${n} ${n===1?"event":"events"} synced`; if(manual) toast(GC.msg);
  }catch(e){ GC.state="err"; GC.msg=gcalErr(e); if(manual) toast(GC.msg); }
  render();
}
function gcalBar(){
  if(!MCP) return "";
  const on=settings().gcalOn;
  return `<div class="gcal"><span class="gdot ${GC.state==="err"?"bad":on?"on":""}"></span><span class="grow small">${GC.state==="busy"?"Syncing Google Calendar…":GC.msg?esc(GC.msg)+(GC.at?` · ${esc(fmtTime(nowHM()))}`:""):on?"Google Calendar connected":"Show your Google Calendar meetings here"}</span>
    <button class="btn ${on?"ghost":""} sm" data-act="gsync" ${GC.state==="busy"?"disabled":""}>${on?"Sync now":"Sync"}</button></div>`;
}
/* midnight rollover: done → history, today recalculated */
let lastDay=todayKey();
setInterval(()=>{
  if(todayKey()!==lastDay){ if(SC.date===lastDay) SC.date=todayKey(); if(JN.date===lastDay) JN.date=todayKey(); lastDay=todayKey(); render(); return; }
  if(MCP && settings().gcalOn && GC.state!=="busy" && GC.at && Date.now()-GC.at>30*60000 && document.visibilityState==="visible") syncGcal(false);
  const ae=document.activeElement; if((current==="today"||current==="schedule") && !(ae && $("#view").contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) && !$(".scrim")) render();
},60000);
/* ================= FOCUS ================= */
const FOCUS_DEF = {len:24, brk:5, longBrk:15, every:4, autoBreak:true, goal:5};
const FS = { mins:null, label:"", todoId:"", mode:"timer", full:false, week:null };
const BASE_TITLE = document.title;
function fset(){ return {...FOCUS_DEF, ...(settings().focus||{})}; }
function fActive(){ return settings().focusActive||null; }
function setActive(a){ S.settings.focusActive=a; put("settings/main", S.settings, 50); }
function fElapsed(a){ if(!a) return 0; return Math.max(0, (a.pausedAt||Date.now()) - a.startedAt - (a.pausedTotal||0)); }
function fRemain(a){ return a.planned*60000 - fElapsed(a); }
const mmss = ms => { const s=Math.max(0,Math.round(ms/1000)), h=Math.floor(s/3600), m=Math.floor(s%3600/60), x=s%60; return (h?h+":"+String(m).padStart(2,"0"):String(m))+":"+String(x).padStart(2,"0"); };
const fmtMins = m => { m=Math.round(m); const h=Math.floor(m/60); return h?`${h}h${m%60?" "+(m%60)+"m":""}`:`${m}m`; };
const hmOf = t => { const d=new Date(t); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
function sessionsOn(k){ return Object.values(S.focus).filter(f=>f.date===k).sort((a,b)=>(a.startedAt||0)-(b.startedAt||0)); }
function focusMinsOn(k){ return sessionsOn(k).reduce((a,f)=>a+num(f.mins),0); }
function focusStreak(){ let k=todayKey(); if(!sessionsOn(k).length) k=addDays(k,-1); let n=0; while(sessionsOn(k).length){ n++; k=addDays(k,-1); } return n; }
function focusVal(k){ const fs=fset(); return Math.min(1, focusMinsOn(k)/Math.max(1,fs.goal*fs.len)); }

function askNotify(){ try{ if("Notification" in window && Notification.permission==="default") Notification.requestPermission(); }catch(e){} }
function beep(){ try{ const C=window.AudioContext||window.webkitAudioContext; if(!C) return; const c=new C();
  [0,0.35,0.7].forEach((t,i)=>{ const o=c.createOscillator(), g=c.createGain(); o.frequency.value=i===2?880:660; o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0.0001,c.currentTime+t); g.gain.exponentialRampToValueAtTime(0.25,c.currentTime+t+0.02); g.gain.exponentialRampToValueAtTime(0.0001,c.currentTime+t+0.3); o.start(c.currentTime+t); o.stop(c.currentTime+t+0.32); });
  setTimeout(()=>c.close(),1500); }catch(e){} }
function alertDone(title, body){
  beep(); try{ navigator.vibrate && navigator.vibrate([200,100,200]); }catch(e){}
  try{ if(document.hidden && "Notification" in window && Notification.permission==="granted" && navigator.serviceWorker)
    navigator.serviceWorker.ready.then(r=>r.showNotification(title,{body, icon:"/icons/icon-192.png", tag:"focus", data:{url:"/#focus"}})); }catch(e){}
  toast(body);
}

function startFocus(o={}){
  const fs=fset();
  const a={id:uid(), phase:"focus", mode:o.mode||FS.mode, planned:num(o.mins)||num(FS.mins)||fs.len, label:String(o.label!=null?o.label:FS.label||"").trim(),
    todoId:o.todoId!=null?o.todoId:(FS.todoId||""), startedAt:Date.now(), pausedAt:null, pausedTotal:0, distractions:0};
  setActive(a); askNotify(); render(); fTick(); if(current==="focus") window.scrollTo({top:0,behavior:"smooth"});
}
function startBreak(long){ const fs=fset(); setActive({id:uid(), phase:"break", mode:"timer", planned:long?fs.longBrk:fs.brk, label:long?"Long break":"Break", startedAt:Date.now(), pausedAt:null, pausedTotal:0}); render(); }
function pauseFocus(){ const a=fActive(); if(!a||a.pausedAt) return; setActive({...a, pausedAt:Date.now()}); render(); }
function resumeFocus(){ const a=fActive(); if(!a||!a.pausedAt) return; setActive({...a, pausedTotal:(a.pausedTotal||0)+Date.now()-a.pausedAt, pausedAt:null}); render(); }
function discardFocus(){ const a=fActive(); if(!a) return; setActive(null); exitFull(); render();
  if(a.phase==="break") toast("Break skipped"); else toast("Session discarded", ()=>{ setActive(a); render(); }); }
function finishFocus(auto){
  const a=fActive(); if(!a) return;
  if(a.phase==="break"){ setActive(null); render(); if(auto) alertDone("Break over","Break's over. Ready for the next session?"); return; }
  const ms=a.mode==="stopwatch"?fElapsed(a):Math.min(fElapsed(a), a.planned*60000), mins=Math.round(ms/60000);
  setActive(null);
  if(mins<1){ exitFull(); render(); toast("Under a minute, so it wasn't saved."); return; }
  const endAt=auto?a.startedAt+(a.pausedTotal||0)+ms:Date.now(), todo=a.todoId&&S.todos[a.todoId];
  const label=a.label||(todo&&todo.title)||"Focus";
  const f={id:a.id, date:key(a.startedAt), start:hmOf(a.startedAt), end:hmOf(endAt), startedAt:a.startedAt, mins, planned:a.mode==="stopwatch"?null:a.planned,
    mode:a.mode, label, todoId:a.todoId||"", distractions:a.distractions||0, note:"", createdAt:Date.now()};
  setDoc("focus", f);
  setDoc("schedule", {id:"focus-"+f.id, date:f.date, start:f.start, end:f.end, title:"Focus: "+label, type:"Focus", notes:"", done:true, source:"focus", createdAt:Date.now()});
  if(auto) alertDone("Session done", `${mins} min of focus on ${label}. Take a break.`);
  const n=sessionsOn(f.date).length, fs=fset();
  if(fs.autoBreak && a.mode!=="stopwatch") startBreak(n%fs.every===0); else exitFull();
  afterSheet(f);
}
function afterSheet(f){
  const todo=f.todoId&&S.todos[f.todoId];
  sheet(`Nice work · ${fmtMins(f.mins)}`, `<form class="stack" id="fa">
    <p class="small muted mt0">${esc(f.label)} · ${esc(fmtTime(f.start))} – ${esc(fmtTime(f.end))}${f.distractions?` · ${f.distractions} ${f.distractions===1?"distraction":"distractions"}`:""}</p>
    <label class="f">What did you get done? (optional)<input type="text" id="fa-note" placeholder="e.g. Finished first draft of the deck"></label>
    ${todo&&!todo.done?`<label class="item" style="cursor:pointer"><input type="checkbox" class="check" id="fa-done"><span class="grow">Mark “${esc(todo.title)}” done</span></label>`:""}
    <button class="btn full">Save</button></form>`, (root,close)=>{
    $("#fa",root).onsubmit=e=>{ e.preventDefault(); const note=$("#fa-note",root).value.trim();
      if(note){ setDoc("focus",{...S.focus[f.id]||f, note}); const b=S.schedule["focus-"+f.id]; if(b) setDoc("schedule",{...b, notes:note}); }
      const d=$("#fa-done",root); if(d&&d.checked) completeTodo(f.todoId,true);
      close(); };
  });
}
function focusSettingsSheet(){
  const fs=fset();
  sheet("Focus settings", `<form class="form" id="fsx">
    <label class="f">Session length (min)<input type="number" id="fx-len" min="1" max="240" value="${fs.len}"></label>
    <label class="f">Daily goal (sessions)<input type="number" id="fx-goal" min="1" max="20" value="${fs.goal}"></label>
    <label class="f">Short break (min)<input type="number" id="fx-brk" min="1" max="60" value="${fs.brk}"></label>
    <label class="f">Long break (min)<input type="number" id="fx-lbrk" min="1" max="90" value="${fs.longBrk}"></label>
    <label class="f">Long break after every<input type="number" id="fx-every" min="2" max="10" value="${fs.every}"></label>
    <label class="item full" style="cursor:pointer"><input type="checkbox" class="check" id="fx-auto" ${fs.autoBreak?"checked":""}><span class="grow">Start the break by itself when a session ends</span></label>
    <button class="btn full">Save</button></form>`, (root,close)=>{
    $("#fsx",root).onsubmit=e=>{ e.preventDefault(); const v=id=>Math.max(1,Math.round(num($(id,root).value)));
      S.settings.focus={len:v("#fx-len"), goal:v("#fx-goal"), brk:v("#fx-brk"), longBrk:v("#fx-lbrk"), every:Math.max(2,v("#fx-every")), autoBreak:$("#fx-auto",root).checked};
      FS.mins=null; saveSettings(); close(); toast("Focus settings saved"); };
  });
}
function exitFull(){ FS.full=false; document.body.classList.remove("focus-full"); try{ if(document.fullscreenElement) document.exitFullscreen(); }catch(e){} }
function enterFull(){ FS.full=true; document.body.classList.add("focus-full"); try{ const el=document.documentElement; el.requestFullscreen && el.requestFullscreen().catch(()=>{}); }catch(e){} render(); }
document.addEventListener("fullscreenchange", ()=>{ if(!document.fullscreenElement && FS.full){ FS.full=false; document.body.classList.remove("focus-full"); render(); } });

function bigTimer(a){
  const R=120, C=2*Math.PI*R, sw=a&&a.mode==="stopwatch";
  const el=a?fElapsed(a):0, frac=!a?0:sw?(el%3600000)/3600000:Math.min(1,el/(a.planned*60000));
  const txt=!a?mmss((num(FS.mins)||fset().len)*60000):sw?mmss(el):mmss(fRemain(a));
  const col=a&&a.phase==="break"?"var(--water)":"var(--accent)";
  return `<div class="ftimer"><svg viewBox="0 0 280 280" role="img" aria-label="Timer">
    <circle cx="140" cy="140" r="${R}" fill="none" stroke="var(--sunk)" stroke-width="14"/>
    <circle id="fc-arc" cx="140" cy="140" r="${R}" fill="none" stroke="${col}" stroke-width="14" stroke-linecap="round" transform="rotate(-90 140 140)" stroke-dasharray="${(C*frac).toFixed(1)} ${C.toFixed(1)}" ${a?"":"stroke-opacity=\"0\""} data-c="${C.toFixed(2)}"/></svg>
    <div class="ft-in"><span class="eyebrow">${!a?(FS.mode==="stopwatch"?"Stopwatch":"Ready"):a.phase==="break"?esc(a.label):a.pausedAt?"Paused":sw?"Stopwatch":"Focusing"}</span>
    <span class="ft-time" id="fc-time">${txt}</span>${a&&a.phase==="focus"&&(a.label||a.todoId)?`<span class="small muted ft-lab">${esc(a.label||(S.todos[a.todoId]||{}).title||"")}</span>`:""}</div></div>`;
}
views.focus = { html(){
  const a=fActive(), fs=fset(), k=todayKey(), ss=sessionsOn(k), mins=focusMinsOn(k);
  if(FS.full && a) return `<div class="ffull">${bigTimer(a)}<div class="row" style="justify-content:center">${a.pausedAt?`<button class="btn" data-f="resume">Resume</button>`:`<button class="btn ghost" data-f="pause">Pause</button>`}
    ${a.phase==="focus"?`<button class="btn ghost" data-f="distract">Distracted +1${a.distractions?` (${a.distractions})`:""}</button><button class="btn" data-f="finish">Finish</button>`:`<button class="btn" data-f="discard">Skip break</button>`}
    <button class="btn ghost" data-f="unfull">Exit full screen</button></div></div>`;
  const open=Object.values(S.todos).filter(t=>!t.done).sort((x,y)=>prioRank(x.priority)-prioRank(y.priority)||(x.due||"9").localeCompare(y.due||"9")).slice(0,6);
  const sel=FS.todoId&&S.todos[FS.todoId];
  const durs=[15,24,45,60], cur=num(FS.mins)||fs.len;
  const control=a?`<div class="row" style="justify-content:center">
      ${a.pausedAt?`<button class="btn" data-f="resume">Resume</button>`:`<button class="btn ghost" data-f="pause">Pause</button>`}
      ${a.phase==="focus"?`<button class="btn" data-f="finish">${a.mode==="stopwatch"?"Stop and save":"Finish early"}</button><button class="btn ghost" data-f="distract">Distracted +1${a.distractions?` (${a.distractions})`:""}</button><button class="btn ghost danger-t" data-f="discard">Discard</button>`
        :`<button class="btn" data-f="discard">Skip break</button><button class="btn ghost" data-f="next">Start next session</button>`}
      <button class="btn ghost" data-f="full">⛶ Full screen</button></div>`
    :`<div class="stack" style="gap:12px">
      <div class="seg" role="group" aria-label="Mode"><button data-fmode="timer" aria-pressed="${FS.mode==="timer"}">Timer</button><button data-fmode="stopwatch" aria-pressed="${FS.mode==="stopwatch"}">Stopwatch</button></div>
      ${FS.mode==="timer"?`<div class="chips" style="justify-content:center">${durs.map(m=>`<button class="chip" data-fmin="${m}" aria-pressed="${cur===m}">${m} min</button>`).join("")}<label class="chip fcust">Custom <input type="number" id="f-cust" min="1" max="240" value="${durs.includes(cur)?"":cur}" placeholder="min"></label></div>`:""}
      <label class="f">What are you working on?<input type="text" id="f-label" value="${esc(sel?sel.title:FS.label)}" placeholder="e.g. Client deck, Study, Emails" list="f-todos"></label>
      <datalist id="f-todos">${Object.values(S.todos).filter(t=>!t.done).map(t=>`<option value="${esc(t.title)}">`).join("")}</datalist>
      ${open.length?`<div class="stack" style="gap:6px"><span class="eyebrow">Or pick a to-do</span><div class="chips">${open.map(t=>`<button class="chip" data-ftodo="${esc(t.id)}" aria-pressed="${FS.todoId===t.id}">${t.priority==="urgent"?"🔴 ":""}${esc(t.title.length>34?t.title.slice(0,33)+"…":t.title)}</button>`).join("")}</div></div>`:""}
      <button class="btn full fstart" data-f="start">▶ Start ${FS.mode==="stopwatch"?"stopwatch":cur+" min focus"}</button></div>`;
  // week
  const t=todayKey(); if(!FS.week) FS.week=weekStart(t); const ws=FS.week, wk=[...Array(7)].map((_,i)=>addDays(ws,i));
  const wm=wk.map(focusMinsOn), wTot=wm.reduce((x,y)=>x+y,0), max=Math.max(60,...wm), best=wm.indexOf(Math.max(...wm));
  const bars=wk.map((d,i)=>`<div class="wb"><span class="tiny">${wm[i]?fmtMins(wm[i]):""}</span><i style="height:${wm[i]?Math.max(4,wm[i]/max*100):2}%;background:var(--accent)"></i><span class="tiny muted">${parseKey(d).toLocaleDateString("en-IN",{weekday:"short"}).slice(0,2)}</span></div>`).join("");
  const byLab={}; Object.values(S.focus).filter(f=>f.date>=ws&&f.date<=addDays(ws,6)).forEach(f=>byLab[f.label||"Focus"]=(byLab[f.label||"Focus"]||0)+num(f.mins));
  const labs=Object.entries(byLab).sort((x,y)=>y[1]-x[1]).slice(0,6), lmax=labs.length?labs[0][1]:1;
  const recent=Object.values(S.focus).filter(f=>f.date<k&&f.date>=addDays(k,-14)).sort((x,y)=>y.startedAt-x.startedAt);
  const sRow=f=>`<div class="item"><div class="grow"><strong style="font-weight:600">${esc(f.label||"Focus")}</strong><div class="tiny muted">${esc(fmtTime(f.start))} – ${esc(fmtTime(f.end))}${f.distractions?` · ${f.distractions} distracted`:""}${f.mode==="stopwatch"?" · stopwatch":""}</div>${f.note?`<div class="small">${esc(f.note)}</div>`:""}</div><strong class="small">${fmtMins(f.mins)}</strong><button class="icon-btn" data-fdel="${esc(f.id)}" aria-label="Delete session">×</button></div>`;
  const dots=[...Array(Math.max(fs.goal,ss.length))].map((_,i)=>`<i class="fdot ${i<ss.length?"on":""}"></i>`).join("");
  return header("Focus", a?(a.phase==="break"?"On a break":"Session running"):`${ss.length} of ${fs.goal} sessions today`, null, null, `<button class="icon-btn" data-f="settings" aria-label="Focus settings">⚙</button>`)+`
  <div class="grid fgrid">
    <section class="card ${a&&a.phase==="focus"?"night":""} ftop">${bigTimer(a)}${control}</section>
    <section class="card mint"><div class="card-h"><h2>Today</h2><span class="small muted">${fmtMins(mins)} focused</span></div>
      <div class="fdots">${dots}</div><span class="tiny muted">${ss.length>=fs.goal?"Daily goal reached.":`${fs.goal-ss.length} more to reach your goal of ${fs.goal}.`}${focusStreak()>1?` ${focusStreak()}-day streak.`:""}</span>
      ${ss.length?`<div class="list">${ss.slice().reverse().map(sRow).join("")}</div>`:`<p class="empty">No sessions yet today.</p>`}</section>
    <section class="card"><div class="card-h"><h2>${ws===weekStart(t)?"This week":esc(fmtShort(ws)+" – "+fmtShort(addDays(ws,6)))}</h2><div class="row"><button class="icon-btn" data-fwk="-7" aria-label="Previous week">‹</button><button class="icon-btn" data-fwk="7" aria-label="Next week" ${ws>=weekStart(t)?"disabled style=\"opacity:.35\"":""}>›</button></div></div>
      <div class="row between"><div><div class="eyebrow">Total</div><div class="big">${fmtMins(wTot)}</div></div><div style="text-align:right"><div class="eyebrow">Best day</div><div class="big">${wm[best]?parseKey(wk[best]).toLocaleDateString("en-IN",{weekday:"short"}):"–"}</div></div></div>
      <div class="wbars">${bars}</div></section>
    <section class="card butter"><div class="card-h"><h2>Where the time went</h2><span class="tiny muted">This week</span></div>
      ${labs.length?`<div class="stack" style="gap:8px">${labs.map(([l,m])=>`<div class="flab"><span class="small">${esc(l)}</span><span class="bar"><i style="width:${Math.round(m/lmax*100)}%"></i></span><strong class="tiny">${fmtMins(m)}</strong></div>`).join("")}</div>`:`<p class="empty">Name your sessions to see where your time goes.</p>`}</section>
    <section class="card span2"><div class="card-h"><h2>Past two weeks</h2><span class="tiny muted">${recent.length} ${recent.length===1?"session":"sessions"}</span></div>
      ${recent.length?`<div class="list">${groupRecent(recent.slice(0,40),sRow)}</div>`:`<p class="empty">Your earlier sessions will be listed here.</p>`}</section>
  </div>`;
}, after(){
  const c=$("#f-cust"); if(c) c.oninput=()=>{ const v=Math.round(num(c.value)); if(v>0){ FS.mins=v; $$("[data-fmin]").forEach(b=>b.setAttribute("aria-pressed","false")); const s=$(".fstart"); if(s) s.textContent=`▶ Start ${v} min focus`; } };
  const l=$("#f-label"); if(l) l.oninput=()=>{ FS.label=l.value; const t=Object.values(S.todos).find(x=>!x.done&&x.title===l.value); FS.todoId=t?t.id:""; };
}};
document.addEventListener("click", e => {
  const f=e.target.closest("[data-f]"); if(f){ const a=f.dataset.f;
    ({ start:()=>startFocus({}), pause:pauseFocus, resume:resumeFocus, finish:()=>finishFocus(false), discard:discardFocus, full:enterFull, unfull:()=>{ exitFull(); render(); },
       next:()=>{ setActive(null); startFocus({label:"",todoId:""}); }, settings:focusSettingsSheet,
       distract:()=>{ const x=fActive(); if(x){ setActive({...x, distractions:(x.distractions||0)+1}); render(); } } }[a]||(()=>{}))(); return; }
  const m=e.target.closest("[data-fmin]"); if(m){ FS.mins=+m.dataset.fmin; render(); return; }
  const md=e.target.closest("[data-fmode]"); if(md){ FS.mode=md.dataset.fmode; render(); return; }
  const td=e.target.closest("[data-ftodo]"); if(td){ const id=td.dataset.ftodo; if(FS.todoId===id){ FS.todoId=""; FS.label=""; } else { FS.todoId=id; FS.label=(S.todos[id]||{}).title||""; } render(); return; }
  const wk=e.target.closest("[data-fwk]"); if(wk){ FS.week=addDays(FS.week||weekStart(todayKey()),+wk.dataset.fwk); render(); return; }
  const dl=e.target.closest("[data-fdel]"); if(dl){ const id=dl.dataset.fdel, o=delDoc("focus",id), b=S.schedule["focus-"+id]; if(b) delDoc("schedule","focus-"+id);
    toast("Session deleted", ()=>{ setDoc("focus",o); if(b) setDoc("schedule",b); }); return; }
  const fs=e.target.closest("[data-fstart]"); if(fs){ startFocus({}); location.hash="focus"; return; }
  const ch=e.target.closest("#fchip"); if(ch){ location.hash="focus"; return; }
});
document.addEventListener("keydown", e => { if(current==="focus" && e.key===" " && !/INPUT|TEXTAREA|SELECT|BUTTON/.test((document.activeElement||{}).tagName||"") && !$(".scrim")){ const a=fActive(); if(a){ e.preventDefault(); a.pausedAt?resumeFocus():pauseFocus(); } } });

function updateChip(a){
  let c=$("#fchip");
  if(!a || current==="focus"){ if(c) c.remove(); document.title=a?`${a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a))} · ${a.phase==="break"?"Break":"Focus"}`:BASE_TITLE; return; }
  if(!c){ c=document.createElement("button"); c.id="fchip"; c.className="fchip"; document.body.append(c); }
  const t=a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a));
  c.innerHTML=`<span class="fchip-dot ${a.pausedAt?"p":""} ${a.phase==="break"?"b":""}"></span>${a.phase==="break"?"Break":"Focus"} ${t}`;
  document.title=`${t} · ${a.phase==="break"?"Break":"Focus"}`;
}
function fTick(){
  if(!SESSION) return; const a=fActive(); updateChip(a); if(!a) return;
  if(a.mode!=="stopwatch" && !a.pausedAt && fRemain(a)<=0){ finishFocus(true); return; }
  { const ct=$("#fcard-time"); if(ct) ct.textContent=a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a)); }
  if(current==="focus"){ const t=$("#fc-time"); if(t) t.textContent=a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a));
    const r=$("#fc-arc"); if(r){ const C=+r.dataset.c, el=fElapsed(a), fr=a.mode==="stopwatch"?(el%3600000)/3600000:Math.min(1,el/(a.planned*60000)); r.setAttribute("stroke-dasharray",`${(C*fr).toFixed(1)} ${C.toFixed(1)}`); } }
}
setInterval(fTick, 1000);
document.addEventListener("visibilitychange", fTick);
function groupRecent(list,row){ let out="", last=null; list.forEach(x=>{ if(x.date!==last){ out+=`<div class="group-h">${esc(fmtDay(x.date))} · ${fmtMins(focusMinsOn(x.date))}</div>`; last=x.date; } out+=row(x); }); return out; }
function focusCard(){
  const a=fActive(), fs=fset(), k=todayKey(), ss=sessionsOn(k), mins=focusMinsOn(k);
  return `<section class="card"><div class="card-h"><h2>Focus</h2><button class="link" data-go="focus">Open Focus</button></div>
    ${a?`<div class="row between"><div><div class="eyebrow">${a.phase==="break"?"On a break":a.pausedAt?"Paused":"Running now"}</div><div class="big" id="fcard-time">${a.mode==="stopwatch"?mmss(fElapsed(a)):mmss(fRemain(a))}</div></div><button class="btn sm" data-go="focus">Go to timer</button></div>`
      :`<div class="row between"><div><div class="eyebrow">Today</div><div class="big">${fmtMins(mins)}</div><span class="tiny muted">${ss.length} of ${fs.goal} sessions</span></div><button class="btn sm" data-fstart>▶ Start ${fs.len} min</button></div>`}
    <div class="fdots">${[...Array(Math.max(fs.goal,ss.length))].map((_,i)=>`<i class="fdot ${i<ss.length?"on":""}"></i>`).join("")}</div></section>`;
}

document.addEventListener("click", e => { const c=e.target.closest("[data-ckedit]"); if(!c) return; e.stopPropagation(); const k=todayKey(), d=day(k);
  sheet("Morning check-in", `<div class="stack"><span class="eyebrow">Sleep last night</span>${sleepForm(k)}
    <span class="eyebrow">Mood</span><div class="moods">${MOODS.map(([v,e2,l])=>`<button data-mood="${v}" aria-pressed="${String(d.mood)===v}" aria-label="${l}"><span>${e2}</span><small>${l}</small></button>`).join("")}</div><button class="btn full" data-close>Done</button></div>`); }, true);
if(window.visualViewport){ const vv=visualViewport; const kb=()=>{ const h=Math.max(0,Math.round(innerHeight-vv.height-vv.offsetTop)); document.documentElement.style.setProperty("--kb",(h>80?h:0)+"px"); document.body.classList.toggle("kb-open",h>80); }; vv.addEventListener("resize",kb); vv.addEventListener("scroll",kb); }
/* ================= SLEEP ================= */
const toMin = t => { if(!t) return null; const [h,m]=String(t).split(":").map(Number); return h*60+(m||0); };
const fromMin = m => { m=((Math.round(m)%1440)+1440)%1440; return String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0"); };
const off20 = t => (toMin(t)-1200+1440)%1440;            // minutes after 8 PM, so a night never wraps
const slGoal = () => { const g=settings().goals; return {h:num(g.sleepH)||8, bed:g.bedT||"23:00", wake:g.wakeT||"07:00"}; };
function sleepMins(d){ if(d&&d.bed&&d.wake){ const m=(toMin(d.wake)-toMin(d.bed)+1440)%1440; return m||null; } return d&&num(d.sleep)?Math.round(num(d.sleep)*60):null; }
const napsOf = d => (d&&Array.isArray(d.naps))?d.naps:[];
const napMins = d => napsOf(d).reduce((a,n)=>a+num(n.mins),0);
const napRule = (startMs, mins) => { const h=new Date(startMs).getHours(); return h>=9 && h<20 && mins<240; };
const fmtDur = m => m==null?"–":Math.floor(m/60)?`${Math.floor(m/60)}h${m%60?` ${m%60}m`:""}`:`${m%60}m`;
let SLW = 0;
function usualTimes(){
  const ks=[...Array(14)].map((_,i)=>addDays(todayKey(),-i)).filter(k=>day(k).bed&&day(k).wake);
  if(!ks.length){ const g=slGoal(); return {bed:g.bed, wake:g.wake}; }
  const av=a=>a.reduce((x,y)=>x+y,0)/a.length;
  return {bed:fromMin(av(ks.map(k=>off20(day(k).bed)))+1200), wake:fromMin(av(ks.map(k=>off20(day(k).wake)))+1200)};
}
function sleepForm(k){
  const d=day(k), u=usualTimes(), now=new Date(), nowT=fromMin(now.getHours()*60+now.getMinutes());
  const bed=d.bed||u.bed, wake=d.wake||(k===todayKey()&&now.getHours()>=4&&now.getHours()<12?nowT:u.wake);
  const m=sleepMins({bed,wake});
  return `<div class="slform" data-k="${k}">
    <label class="f">Slept at<input type="time" class="sl-bed" value="${bed}"></label>
    <label class="f">Woke up<input type="time" class="sl-wake" value="${wake}"></label>
    <div class="sl-foot"><span class="sl-dur"><strong>${fmtDur(m)}</strong> of sleep</span><button type="button" class="btn sm" data-slsave>${d.bed&&d.wake?"Update":"Save sleep"}</button></div></div>`;
}
function napList(k){ const ns=napsOf(day(k));
  return `<div class="list" id="nap-list">${ns.map(n=>`<div class="item"><span class="grow small">😴 ${esc(fmtTime(n.start))} – ${esc(fmtTime(n.end))}</span><strong class="small">${fmtDur(num(n.mins))}</strong><button type="button" class="x" data-napdel="${esc(n.id)}" aria-label="Delete nap">×</button></div>`).join("")||`<p class="tiny muted mt0">No naps this day.</p>`}</div>`; }
function sleepSheet(k){
  sheet("Sleep · "+fmtDay(k), `<div class="stack"><span class="eyebrow">Night (ended this morning)</span>${sleepForm(k)}
    <span class="eyebrow">Naps</span>${napList(k)}
    <div class="slform napform"><label class="f">Nap from<input type="time" id="nap-a"></label><label class="f">To<input type="time" id="nap-b"></label><div class="sl-foot"><span class="tiny muted">Any sleep during the day</span><button type="button" class="btn sm" id="nap-add">Add nap</button></div></div>
    <span class="eyebrow">How did you sleep?</span><div class="chips">${["Badly","Okay","Well","Great"].map((l,i)=>`<button type="button" class="chip" data-slq="${i+1}" aria-pressed="${num(day(k).sleepQ)===i+1}">${l}</button>`).join("")}</div>
    ${day(k).bed||day(k).sleep?`<button type="button" class="btn ghost full" data-sldel="${k}">Clear this night</button>`:""}</div>`, (root,close)=>{
      const refresh=()=>{ const l=$("#nap-list",root); if(l) l.outerHTML=napList(k); };
      $("#nap-add",root).onclick=()=>{ const a=$("#nap-a",root).value, b=$("#nap-b",root).value; if(!a||!b) return toast("Add both times"); const m=(toMin(b)-toMin(a)+1440)%1440; if(!m) return;
        mutDay(k,d=>{ d.naps=[...napsOf(d),{id:uid(),start:a,end:b,mins:m}].sort((x,y)=>x.start.localeCompare(y.start)); }); $("#nap-a",root).value=""; $("#nap-b",root).value=""; refresh(); toast(`Nap saved: ${fmtDur(m)}`); };
      root.addEventListener("click",e=>{ const nd=e.target.closest("[data-napdel]"); if(nd){ const id=nd.dataset.napdel; mutDay(k,d=>{ d.naps=napsOf(d).filter(n=>n.id!==id); }); refresh(); return; }
        const q=e.target.closest("[data-slq]"); if(q){ const v=+q.dataset.slq; mutDay(k,d=>d.sleepQ=num(d.sleepQ)===v?null:v); $$("[data-slq]",root).forEach(b=>b.setAttribute("aria-pressed",+b.dataset.slq===num(day(k).sleepQ))); }
        if(e.target.closest("[data-slsave]")) setTimeout(close,150);
        if(e.target.closest("[data-sldel]")){ mutDay(k,d=>{ delete d.bed; delete d.wake; d.sleep=null; delete d.sleepQ; }); close(); } });
  });
}
document.addEventListener("input", e=>{ const f=e.target.closest(".slform"); if(!f||f.classList.contains("napform")) return; const m=sleepMins({bed:$(".sl-bed",f).value, wake:$(".sl-wake",f).value}); $(".sl-dur",f).innerHTML=`<strong>${fmtDur(m)}</strong> of sleep`; });
document.addEventListener("click", e=>{
  const sv=e.target.closest("[data-slsave]"); if(sv){ const f=sv.closest(".slform"), k=f.dataset.k, bed=$(".sl-bed",f).value, wake=$(".sl-wake",f).value; if(!bed||!wake) return toast("Add both times");
    const m=sleepMins({bed,wake}); mutDay(k,d=>{ d.bed=bed; d.wake=wake; d.sleep=Math.round(m/60*100)/100; }); toast(`Saved: ${fmtDur(m)} of sleep`); return; }
  const bn=e.target.closest("[data-bednow]"); if(bn){ const now=new Date(), t=fromMin(now.getHours()*60+now.getMinutes()), k=now.getHours()>=12?addDays(todayKey(),1):todayKey();
    mutDay(k,d=>{ d.bed=t; delete d.wake; }); toast(`Good night 🌙 Bed time ${fmtTime(t)} saved`); return; }
  const se=e.target.closest("[data-sledit]"); if(se){ sleepSheet(se.dataset.sledit||todayKey()); return; }
  const sw=e.target.closest("[data-slw]"); if(sw){ SLW+=+sw.dataset.slw; if(SLW>0) SLW=0; render(); return; }
  const sg=e.target.closest("[data-slgoal]"); if(sg){ const g=slGoal();
    sheet("Sleep goal", `<form class="form" id="slg"><label class="f">Hours a night<input type="number" step="0.5" id="slg-h" value="${g.h}"></label><label class="f">Target bed time<input type="time" id="slg-b" value="${g.bed}"></label><label class="f">Target wake time<input type="time" id="slg-w" value="${g.wake}"></label><button class="btn full">Save</button></form>`, (root,close)=>{
      $("#slg",root).onsubmit=ev=>{ ev.preventDefault(); Object.assign(S.settings.goals,{sleepH:num($("#slg-h",root).value)||8, bedT:$("#slg-b",root).value||"23:00", wakeT:$("#slg-w",root).value||"07:00"}); saveSettings(); close(); toast("Sleep goal saved"); }; }); }
});
function slDays(ws){ return [...Array(7)].map((_,i)=>addDays(ws,i)); }
function slDayLab(k, wide){ const d=parseKey(k); return d.toLocaleDateString("en-IN",{weekday:"short"})+(wide?" "+d.getDate():""); }
// Graph 1: how long you slept each day (night + naps stacked)
function sleepDurChart(ws){
  const wide=matchMedia("(min-width:600px)").matches, W=wide?700:360, H=wide?260:230, L=wide?40:34, R=8, T=24, B=28, ks=slDays(ws), cw=(W-L-R)/7;
  const vals=ks.map(k=>({k, n:sleepMins(day(k))||0, p:napMins(day(k))}));
  const max=Math.max(480, ...vals.map(v=>v.n+v.p)), top=Math.ceil(max/120)*120, y=m=>H-B-(m/top)*(H-T-B);
  let g=""; for(let h=0;h<=top;h+=120){ const yy=y(h); g+=`<line x1="${L}" x2="${W-R}" y1="${yy}" y2="${yy}" class="sc-grid"/><text x="${L-6}" y="${yy+4}" text-anchor="end" class="sc-ax">${h/60}h</text>`; }
  const got=vals.filter(v=>v.n+v.p); if(got.length){ const av=got.reduce((a,v)=>a+v.n+v.p,0)/got.length, ya=y(av);
    g+=`<line x1="${L}" x2="${W-R}" y1="${ya}" y2="${ya}" class="sc-avg"/>`; }
  let bars=""; vals.forEach((v,i)=>{ const cx=L+cw*i+cw/2, bw=Math.min(38,cw*.58), tot=v.n+v.p;
    bars+=`<text x="${cx}" y="${H-9}" text-anchor="middle" class="sc-ax ${v.k===todayKey()?"sc-today":""}">${slDayLab(v.k,wide)}</text>`;
    if(!tot) return;
    const yN=y(v.n), yT=y(tot);
    bars+=`<g class="sc-bar" data-sledit="${v.k}" role="button" aria-label="${fmtDay(v.k)}: ${fmtDur(tot)} total${v.p?`, naps ${fmtDur(v.p)}`:""}">`+
      (v.n?`<rect x="${cx-bw/2}" y="${yN}" width="${bw}" height="${H-B-yN}" rx="6"/>`:"")+
      (v.p?`<rect class="nap" x="${cx-bw/2}" y="${yT}" width="${bw}" height="${Math.max(3,yN-yT-(v.n?2:0))}" rx="6"/>`:"")+
      `<text x="${cx}" y="${yT-6}" text-anchor="middle" class="sc-lab">${fmtDur(tot)}</text></g>`; });
  return `<svg class="schart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Total sleep per day">${g}${bars}</svg>`;
}
// Graph 2: when you slept. One row per day, 8 PM the night before to 8 PM that day.
function sleepWhenChart(ws){
  const wide=matchMedia("(min-width:600px)").matches, W=wide?700:360, L=wide?62:50, R=10, T=22, rh=wide?34:30, ks=slDays(ws), H=T+rh*7+8, span=1440, x=m=>L+Math.max(0,Math.min(span,m))/span*(W-L-R);
  let g=""; for(let h=0;h<=1440;h+=240){ const xx=x(h); g+=`<line x1="${xx}" x2="${xx}" y1="${T-4}" y2="${H-6}" class="sc-grid"/><text x="${xx}" y="${T-9}" text-anchor="${h===0?"start":h===1440?"end":"middle"}" class="sc-ax">${fmtTime(fromMin(1200+h)).replace(":00","").replace(" ","")}</text>`; }
  let rows=""; ks.forEach((k,i)=>{ const d=day(k), yy=T+rh*i, bh=rh-12, cy=yy+rh/2;
    rows+=`<text x="${L-8}" y="${cy+4}" text-anchor="end" class="sc-ax ${k===todayKey()?"sc-today":""}">${slDayLab(k,wide)}</text><line x1="${L}" x2="${W-R}" y1="${cy}" y2="${cy}" class="sc-row"/>`;
    if(d.bed&&d.wake){ let b0=off20(d.bed), b1=off20(d.wake); if(b1<=b0) b1=b0+((toMin(d.wake)-toMin(d.bed)+1440)%1440);
      rows+=`<g class="sc-bar" data-sledit="${k}" role="button" aria-label="${fmtDay(k)}: night ${fmtTime(d.bed)} to ${fmtTime(d.wake)}"><rect x="${x(b0)}" y="${cy-bh/2}" width="${Math.max(4,x(b1)-x(b0))}" height="${bh}" rx="${bh/2}"/>${x(b1)-x(b0)>(wide?110:96)?`<text x="${(x(b0)+x(b1))/2}" y="${cy+4}" text-anchor="middle" class="sc-in">${fmtTime(d.bed).replace(" ","")}–${fmtTime(d.wake).replace(" ","")}</text>`:""}</g>`; }
    napsOf(d).forEach(n=>{ if(!n.start||!n.end) return; const a0=off20(n.start), a1=a0+((toMin(n.end)-toMin(n.start)+1440)%1440);
      rows+=`<g class="sc-bar" data-sledit="${k}" role="button" aria-label="${fmtDay(k)}: nap ${fmtTime(n.start)} to ${fmtTime(n.end)}"><rect class="nap" x="${x(a0)}" y="${cy-bh/2}" width="${Math.max(4,x(a1)-x(a0))}" height="${bh}" rx="${bh/2}"/></g>`; });
  });
  return `<svg class="schart" viewBox="0 0 ${W} ${H}" role="img" aria-label="When you slept each day">${g}${rows}</svg>`;
}
function sleepView(){
  const k=todayKey(), d=day(k), m=sleepMins(d);
  const ws=addDays(k,-6+SLW*7), ks=[...Array(7)].map((_,i)=>addDays(ws,i)).filter(x=>x<=k);
  const ms=ks.map(x=>sleepMins(day(x))).filter(Boolean), ex=ks.filter(x=>day(x).bed&&day(x).wake), has=ks.some(x=>sleepMins(day(x))||napMins(day(x)));
  const nps=ks.flatMap(x=>napsOf(day(x))), npm=nps.reduce((a,n)=>a+num(n.mins),0);
  const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const avgBed=ex.length?fromMin(avg(ex.map(x=>off20(day(x).bed)))+1200):null, avgWake=ex.length?fromMin(avg(ex.map(x=>off20(day(x).wake)))+1200):null;
  const spread=ex.length>1?Math.round((Math.max(...ex.map(x=>off20(day(x).bed)))-Math.min(...ex.map(x=>off20(day(x).bed))))/2):null;
  const prev7=[...Array(7)].map((_,i)=>sleepMins(day(addDays(k,-1-i)))).filter(Boolean), base=prev7.length?Math.round(avg(prev7)):null;
  const tile2=(l,v,sub2="")=>`<div class="tile"><span class="eyebrow">${l}</span><span class="v">${v}</span>${sub2?`<span class="tiny muted">${sub2}</span>`:""}</div>`;
  const recent=[...Array(14)].map((_,i)=>addDays(k,-i)).filter(x=>sleepMins(day(x))||napMins(day(x)));
  return `${sleepButton(true)}
    <section class="card"><div class="card-h"><h2>Last sleep</h2><button class="btn ghost sm" data-sledit="${k}">${m?"Edit":"Add by hand"}</button></div>
      ${m?`<div class="row between" style="align-items:flex-end"><div><div class="big">${fmtDur(m)}</div><span class="small muted">${d.bed&&d.wake?`${fmtTime(d.bed)} → ${fmtTime(d.wake)}`:"Hours only"}</span></div>
        ${base?`<span class="small muted">${Math.abs(m-base)<15?"About your usual":`${fmtDur(Math.abs(m-base))} ${m>base?"more":"less"} than your 7-day average`}</span>`:""}</div>`
      :`<p class="empty">Nothing saved for last night yet. Use the sleep button, or add the times by hand.</p>`}</section>
    <div class="row between sl-wk"><button class="icon-btn" data-slw="-1" aria-label="Previous week">‹ Prev</button><strong>${SLW===0?"Last 7 days":`${esc(fmtShort(ws))} – ${esc(fmtShort(addDays(ws,6)))}`}</strong><button class="icon-btn" data-slw="1" aria-label="Next week" ${SLW===0?"disabled style=\"opacity:.35\"":""}>Next ›</button></div>
    <section class="card"><div class="card-h"><h2>How long you slept</h2>${has?`<span class="tiny muted">avg ${fmtDur(Math.round(ks.map(x=>(sleepMins(day(x))||0)+napMins(day(x))).filter(Boolean).reduce((p,q,_,arr)=>p+q/arr.length,0)))} a day</span>`:""}</div>
      ${has?sleepDurChart(ws):`<p class="empty">No sleep saved in these 7 days.</p>`}
      <span class="tiny muted"><i class="sc-key"></i>Night <i class="sc-key nap" style="margin-left:10px"></i>Naps · dashed line is your average. Tap a bar to fix it.</span></section>
    <section class="card"><div class="card-h"><h2>When you slept</h2></div>
      ${has?sleepWhenChart(ws):`<p class="empty">Nothing to show yet.</p>`}
      <span class="tiny muted">Each row is one day, from 8 PM the night before to 8 PM. The night ends that morning, naps are in yellow.</span></section>
    <div class="tiles">${tile2("Avg sleep",ms.length?fmtDur(Math.round(avg(ms))):"–",ms.length?`${ms.length} night${ms.length===1?"":"s"}`:"")}${tile2("Avg sleep time",avgBed?fmtTime(avgBed):"–",spread!=null?`varies ± ${fmtDur(spread)}`:"")}${tile2("Avg wake-up",avgWake?fmtTime(avgWake):"–")}${tile2("Naps",nps.length?fmtDur(npm):"–",nps.length?`${nps.length} nap${nps.length===1?"":"s"} this week`:"none this week")}</div>
    <section class="card"><div class="card-h"><h2>Recent days</h2></div>
      ${recent.length?`<div class="list">${recent.map(x=>{ const dx=day(x), mx=sleepMins(dx); return `<button class="item tap" data-sledit="${x}" style="width:100%;text-align:left;background:none;border-left:0;border-right:0;border-bottom:0;font:inherit;color:inherit"><div class="grow"><strong>${esc(x===k?"Today":fmtDay(x))}</strong><div class="tiny muted">${mx?(dx.bed&&dx.wake?`Night ${fmtTime(dx.bed)} → ${fmtTime(dx.wake)}`:"Night, hours only"):"No night saved"}${napsOf(dx).length?` · ${napsOf(dx).length===1?"nap":napsOf(dx).length+" naps"} ${fmtDur(napMins(dx))}`:""}${dx.sleepQ?" · "+["Badly","Okay","Well","Great"][dx.sleepQ-1]:""}</div></div><span class="num">${fmtDur((mx||0)+napMins(dx))}</span></button>`; }).join("")}</div>`
        :`<p class="empty">No nights saved yet. Tap "Going to sleep" when you sleep and "I'm awake" when you wake up.</p>`}</section>`;
}

const slActive = () => { const a=settings().sleepActive; return a&&a.startedAt?a:null; };
const isDaytime = () => { const h=new Date().getHours(); return h>=9 && h<20; };
function startSleep(kind){ kind=kind||(isDaytime()?"nap":"night"); S.settings.sleepActive={startedAt:Date.now(), kind}; saveSettings();
  toast(kind==="nap"?`Nap started at ${fmtTime(hmOf(Date.now()))} 😴`:`Good night 🌙 Sleeping since ${fmtTime(hmOf(Date.now()))}`); }
function endSleep(){
  const a=slActive(); if(!a) return; const end=Date.now(), mins=Math.round((end-a.startedAt)/60000);
  S.settings.sleepActive=null; saveSettings();
  if(mins<10){ toast("Under 10 minutes, so it wasn't saved"); return; }
  const k=todayKey(), prev=structuredClone(day(k));
  if(a.kind==="nap" || (!a.kind && napRule(a.startedAt, mins))){
    const sk=key(new Date(a.startedAt)); const pv=structuredClone(day(sk));
    mutDay(sk,d=>{ d.naps=[...napsOf(d),{id:uid(),start:hmOf(a.startedAt),end:hmOf(end),mins}]; });
    toast(`Nap saved: ${fmtDur(mins)}`, ()=>{ S.days[sk]=pv; put("days/"+sk, pv); S.settings.sleepActive=a; saveSettings(); }); return; }
  mutDay(k,d=>{ d.bed=hmOf(a.startedAt); d.wake=hmOf(end); d.sleep=Math.round(mins/60*100)/100; d.sleepStart=a.startedAt; d.sleepEnd=end; });
  toast(`Good morning ☀️ You slept ${fmtDur(mins)}`, ()=>{ S.days[k]=prev; put("days/"+k, prev); S.settings.sleepActive=a; saveSettings(); });
}
function sleepButton(big){
  const a=slActive();
  if(a){ const m=Math.round((Date.now()-a.startedAt)/60000);
    const nap=a.kind==="nap";
    return `<section class="card night slnow ${big?"":"compact"}"><div class="row between" style="flex-wrap:nowrap;gap:12px"><div><div class="eyebrow" style="opacity:.7">${nap?"Napping":"Sleeping"} since ${fmtTime(hmOf(a.startedAt))} · <button class="link sl-kind" data-slkind="${nap?"night":"nap"}">${nap?"it's my night sleep":"it's a nap"}</button></div><div class="big" id="sl-elapsed">${fmtDur(m)}</div></div>
      <button class="btn slbtn wake" data-slwake>☀️ I'm awake</button></div></section>`; }
  const lk=[...Array(3)].map((_,i)=>addDays(todayKey(),-i)).find(x=>sleepMins(day(x)));
  if(isDaytime()) return `<div class="slbar-wrap"><button class="slbar" data-slstart="nap"><span class="slbar-i">😴</span><span class="grow"><strong>Taking a nap</strong><span class="tiny muted">Tap now, tap again when you wake up</span></span><span class="slbar-go">Start</span></button><button class="link tiny sl-alt" data-slstart="night">Going to sleep for the night instead</button></div>`;
  return `<button class="slbar" data-slstart="night"><span class="slbar-i">🌙</span><span class="grow"><strong>Going to sleep</strong><span class="tiny muted">${lk?`Last sleep ${fmtDur(sleepMins(day(lk)))}${day(lk).bed&&day(lk).wake?` · ${fmtTime(day(lk).bed)} → ${fmtTime(day(lk).wake)}`:""}`:"Tap when you sleep, tap again when you wake up"}</span></span><span class="slbar-go">Start</span></button>`;
}
document.addEventListener("click", e=>{ const st=e.target.closest("[data-slstart]"); if(st) return startSleep(st.dataset.slstart); if(e.target.closest("[data-slwake]")) return endSleep();
  const kd=e.target.closest("[data-slkind]"); if(kd){ const a=slActive(); if(a){ S.settings.sleepActive={...a, kind:kd.dataset.slkind}; saveSettings(); toast(kd.dataset.slkind==="nap"?"Saving this as a nap":"Saving this as your night sleep"); } } });
setInterval(()=>{ const el=$("#sl-elapsed"), a=slActive(); if(el&&a) el.textContent=fmtDur(Math.round((Date.now()-a.startedAt)/60000)); }, 30000);

function bootError(title, detail){
  $("#app").hidden=true; const l=$("#login"); l.hidden=false;
  l.innerHTML=`<div class="login"><section class="card"><img class="logo" src="/icons/icon-192.png" alt=""><h1>abhiOS</h1><p><strong>${esc(title)}</strong></p><p class="small muted mt0">${esc(detail)}</p><button class="btn ghost sm" onclick="location.reload()">Try again</button></section></div>`;
}
if(P.configMissing.length) bootError("Setup isn't finished", "Missing in Vercel environment variables: "+P.configMissing.join(", ")+". Add them, then redeploy.");
else init().catch(e=>{ console.error(e); bootError("Couldn't start", (e&&e.message)||String(e)); });
