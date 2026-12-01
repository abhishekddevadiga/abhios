// Server-side read/write of the app's data (the `docs` table), used by the Telegram bot and the cron.
// Mirrors the shapes the web app writes, so anything saved here shows up in the app straight away (realtime).
import { admin } from "./util.js";

export const TZ = "Asia/Kolkata";
export const PRIOS = ["urgent", "high", "medium", "low"];
export const PTS = { urgent: 30, high: 20, medium: 10, low: 5 };
const DEF_TAGS = [["t-food","Food"],["t-groc","Groceries"],["t-travel","Transport"],["t-bills","Bills"],["t-rent","Rent"],["t-shop","Shopping"],["t-health","Health"],["t-fun","Fun"],["t-salary","Salary"]].map(([id,name])=>({id,name}));
const DEF_HABITS = [["h-food","Good food"],["h-nosmoke","No smoking"],["h-nodrink","No drinking"],["h-walk","Walked"],["h-gym","Gym"]].map(([id,name])=>({id,name}));
const DEF_TYPES = ["Meeting","Work","Personal","Gym","Travel","Focus"];

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

export function localNow(tz = TZ, date = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
export const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); const dt = new Date(Date.UTC(y, m - 1, d + n)); return dt.toISOString().slice(0, 10); };
export const fmtDay = k => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); };
export const fmtTime = t => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }); };
export const rs = n => "₹" + Math.round(n).toLocaleString("en-IN");
export const fmtDur = m => m == null ? "–" : Math.floor(m / 60) ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m % 60}m`;

export function store(userId) {
  const db = admin();
  const api = {
    async get(path) { const { data } = await db.from("docs").select("data").eq("user_id", userId).eq("path", path).maybeSingle(); return data ? data.data : null; },
    async set(path, data) {
      const { error } = await db.from("docs").upsert({ user_id: userId, path, coll: path.split("/")[0], data, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    async del(path) { await db.from("docs").delete().eq("user_id", userId).eq("path", path); },
    async coll(coll) {
      let all = [], from = 0;
      while (true) {
        const { data, error } = await db.from("docs").select("path,data").eq("user_id", userId).eq("coll", coll).range(from, from + 999);
        if (error) throw error; all = all.concat(data || []); if (!data || data.length < 1000) break; from += 1000;
      }
      return all.map(r => r.data);
    },
    async settings() {
      const s = (await api.get("settings/main")) || {};
      return { ...s, tags: s.tags || DEF_TAGS, habits: s.habits || DEF_HABITS, schedTypes: s.schedTypes || DEF_TYPES, goals: { water: 4, steps: 8000, ...(s.goals || {}) } };
    },
  };
  return api;
}

// A write journal so the bot can offer "Undo" for the last message.
export function recorder(st) {
  const items = [];
  return {
    items,
    async set(path, data) { if (!items.find(i => i.path === path)) items.push({ path, prev: await st.get(path) }); await st.set(path, data); },
    async del(path) { if (!items.find(i => i.path === path)) items.push({ path, prev: await st.get(path) }); await st.del(path); },
  };
}

// ---- applying actions (same action shapes as the web app's command bar) ----
export async function applyActions(st, rec, acts, now) {
  const s = await st.settings(), done = [];
  for (const a of acts) {
    const k = /^\d{4}-\d{2}-\d{2}$/.test(a.date || "") ? a.date : now.day;
    const dayDoc = async () => ({ date: k, meals: [], gym: [], ...((await st.get("days/" + k)) || {}) });
    switch (a.type) {
      case "expense": case "income": {
        if (!num(a.amount)) break;
        const tagIds = (a.tags || []).map(n => (s.tags.find(t => t.name.toLowerCase() === String(n).toLowerCase()) || {}).id).filter(Boolean);
        const id = uid(); await rec.set("money/" + id, { id, kind: a.type, amount: num(a.amount), tags: tagIds, mode: ["UPI","Cash","Card"].includes(a.mode) ? a.mode : "UPI", note: String(a.note || ""), date: k, createdAt: Date.now() });
        done.push(`${a.type === "expense" ? "💸 Spent" : "💰 Received"} ${rs(num(a.amount))}${a.note ? ` · ${a.note}` : ""} · ${a.mode || "UPI"}${(a.tags||[]).length ? ` · ${a.tags.join(", ")}` : ""}${k !== now.day ? ` · ${fmtDay(k)}` : ""}`); break;
      }
      case "todo": {
        const id = uid(), due = a.due === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(a.due || "") ? a.due : now.day, pr = PRIOS.includes(a.priority) ? a.priority : "medium";
        await rec.set("todos/" + id, { id, title: String(a.title || "Task"), type: a.todoType === "Professional" ? "Professional" : "Personal", for: "", priority: pr, due, time: /^\d{2}:\d{2}$/.test(a.time || "") ? a.time : "", repeat: null, tags: [], details: "", checklist: [], done: false, doneAt: null, doneDay: null, createdAt: Date.now() });
        done.push(`✅ To-do: ${a.title}${pr !== "medium" ? ` (${pr})` : ""} · ${due ? (due === now.day ? "today" : fmtDay(due)) : "Someday"}${a.time ? ` ${fmtTime(a.time)}` : ""}`); break;
      }
      case "block": {
        const id = uid(); await rec.set("schedule/" + id, { id, date: k, start: /^\d{2}:\d{2}$/.test(a.start || "") ? a.start : "", end: /^\d{2}:\d{2}$/.test(a.end || "") ? a.end : "", title: String(a.title || "Block"), type: s.schedTypes.includes(a.kind) ? a.kind : "", notes: "", done: !!a.done, createdAt: Date.now() });
        done.push(`📅 ${a.title} · ${fmtDay(k)}${a.start ? ` ${fmtTime(a.start)}` : ""}${a.end ? `–${fmtTime(a.end)}` : ""}`); break;
      }
      case "meal": { const d = await dayDoc(); d.meals = [...(d.meals || []), { id: uid(), meal: ["Breakfast","Lunch","Dinner","Snacks"].includes(a.meal) ? a.meal : "Snacks", name: String(a.name || "Food"), kcal: Math.round(num(a.kcal)), protein: Math.round(num(a.protein)) }]; await rec.set("days/" + k, d); done.push(`🍽 ${a.meal || "Meal"}: ${a.name}${a.kcal ? ` · ~${Math.round(num(a.kcal))} kcal` : ""}`); break; }
      case "water": { const d = await dayDoc(); d.water = Math.max(0, num(d.water) + (Math.round(num(a.glasses)) || 1)); await rec.set("days/" + k, d); done.push(`💧 Water: ${d.water} / ${s.goals.water || 4} bottles${d.water >= (s.goals.water || 4) ? " · fully hydrated" : ""}`); break; }
      case "steps": { const n = Math.round(num(a.steps)); if (!n) break; const d = await dayDoc(); d.steps = num(d.steps) + n; d.stepLog = [...(d.stepLog || []), { n, t: fmtTime(now.hm) }]; await rec.set("days/" + k, d); done.push(`👟 +${n.toLocaleString("en-IN")} steps · ${d.steps.toLocaleString("en-IN")} today`); break; }
      case "weight": { if (!num(a.kg)) break; const d = await dayDoc(); d.weight = num(a.kg); await rec.set("days/" + k, d); done.push(`⚖️ Weight ${num(a.kg)} kg`); break; }
      case "habit": { const h = s.habits.find(x => x.name.toLowerCase() === String(a.habit || "").toLowerCase()); if (!h) break; const d = await dayDoc(); d.habits = { ...(d.habits || {}), [h.id]: true }; await rec.set("days/" + k, d); done.push(`✔️ Habit: ${h.name}`); break; }
      case "sleep": { if (!num(a.hours)) break; const d = await dayDoc(); d.sleep = num(a.hours); await rec.set("days/" + k, d); done.push(`😴 Slept ${num(a.hours)} h`); break; }
      case "mood": { const d = await dayDoc(); d.mood = String(Math.max(1, Math.min(5, Math.round(num(a.mood))))); await rec.set("days/" + k, d); done.push(`🙂 Mood ${d.mood}/5`); break; }
      case "journal": { const prev = await st.get("journal/" + k); const text = ((prev && prev.text) ? prev.text.trimEnd() + "\n\n" : "") + String(a.text || ""); await rec.set("journal/" + k, { date: k, text, updatedAt: Date.now() }); done.push(`📓 Added to journal (${fmtDay(k)})`); break; }
      case "focus": {
        const full = (await st.get("settings/main")) || {}; const mins = Math.round(num(a.mins)) || num((full.focus || {}).len) || 24;
        full.focusActive = { id: uid(), phase: "focus", mode: "timer", planned: mins, label: String(a.label || ""), todoId: "", startedAt: Date.now(), pausedAt: null, pausedTotal: 0, distractions: 0 };
        await rec.set("settings/main", full); done.push(`⏱ Focus ${mins} min started${a.label ? ` on ${a.label}` : ""}. It's running in the app.`); break;
      }
    }
  }
  return done;
}

// ---- simple parser used when there's no Anthropic key (or it fails) ----
// Splits "drank a bottle, have to call Ravi and pay rent" into parts and parses each one.
export function localParse(txt, now) {
  const parts = String(txt).split(/\n+|[,;]+|\s+(?:and also|and then|also)\s+|\.\s+|\s+and\s+(?=(?:call|pay|buy|send|email|text|meet|finish|work|book|fix|review|write|have to|need to|i have to|spent|paid|got|drank|walked|weight|journal)\b)/i).map(x => x.trim()).filter(x => x.length > 1);
  if (parts.length <= 1) return localParseOne(txt, now);
  return parts.flatMap(p => localParseOne(p, now));
}
const cleanTask = t => {
  let x = t.replace(/^(please\s+)?(add\s+)?(a\s+|to\s+)?(new\s+)?(task|to-?do)s?\s*(that\s+|to\s+|:)?\s*/i, "")
    .replace(/^(remind me to|i\s+(have|need|got)\s+to|have to|need to|got to|gotta|i\s+must|must|i\s+should|should)\s+/i, "").trim();
  return x ? x[0].toUpperCase() + x.slice(1) : t;
};
function localParseOne(txt, now) {
  const s = txt.trim(), l = s.toLowerCase(), n = (l.match(/(\d[\d,]*\.?\d*)/) || [])[1], v = n ? num(n.replace(/,/g, "")) : 0, k = now.day;
  const date = /\byesterday\b/.test(l) ? addDays(k, -1) : /\btomorrow\b/.test(l) ? addDays(k, 1) : k;
  if (/^(spent|paid|spend)\b/.test(l) && v) return [{ type: "expense", amount: v, note: s.replace(/^(spent|paid|spend)\s*₹?\s*[\d,.]+\s*(rs|rupees)?\s*(on|for)?\s*/i, "").replace(/\b(upi|cash|card|yesterday)\b/ig, "").trim(), date, mode: /\bcash\b/.test(l) ? "Cash" : /\bcard\b/.test(l) ? "Card" : "UPI", tags: [] }];
  if (/^(received|got|income|salary)\b/.test(l) && v) return [{ type: "income", amount: v, note: s.replace(/^\w+\s*₹?\s*[\d,.]+\s*(from)?\s*/i, ""), date, mode: "UPI", tags: [] }];
  if (/^focus\b/.test(l)) return [{ type: "focus", mins: v || 24, label: s.replace(/^focus\s*(\d+\s*(m|min|mins|minutes)?)?\s*(on|for)?\s*/i, "") }];
  if (/\b(water|bottles?)\b/.test(l) && !/\b(have to|need to|task|buy|order)\b/.test(l)) return [{ type: "water", glasses: v || (/\b(one|a|an)\b/.test(l) ? 1 : 1), date }];
  if (/steps?\b/.test(l) && v) return [{ type: "steps", steps: v, date }];
  if (/^(weight|weigh)/.test(l) && v) return [{ type: "weight", kg: v, date }];
  if (/^(journal|note|diary)\s*[:\-]/.test(l)) return [{ type: "journal", text: s.replace(/^\w+\s*[:\-]\s*/, ""), date }];
  let title = s, pr = "medium";
  if (/!!\s*$/.test(title)) { pr = "urgent"; title = title.replace(/!!\s*$/, ""); } else if (/!\s*$/.test(title)) { pr = "high"; title = title.replace(/!\s*$/, ""); }
  if (/\b(urgent|asap)\b/.test(l)) pr = "urgent";
  const work = /@work\b/i.test(title); title = cleanTask(title.replace(/\s*@work\b/i, "").replace(/\b(today|tomorrow)\b/ig, "").replace(/\s{2,}/g, " ").trim());
  return [{ type: "todo", title, due: date, priority: pr, todoType: work ? "Professional" : "Personal" }];
}

// ---- summaries ----
export async function todayLists(st, now) {
  const todos = await st.coll("todos"), k = now.day;
  const open = todos.filter(t => !t.done && (t.due === k || (t.priority === "urgent" && (!t.due || t.due < k))))
    .sort((a, b) => PRIOS.indexOf(a.priority || "medium") - PRIOS.indexOf(b.priority || "medium") || (a.time || "99").localeCompare(b.time || "99"));
  const done = todos.filter(t => t.done && t.doneDay === k);
  const backlog = todos.filter(t => !t.done && t.due && t.due < k && t.priority !== "urgent");
  return { open, done, backlog, todos };
}
export async function todaySummary(st, now, opts = {}) {
  const k = now.day, s = await st.settings();
  const [{ open, done, backlog }, sched, day, money] = await Promise.all([todayLists(st, now), st.coll("schedule"), st.get("days/" + k), st.coll("money")]);
  const d = day || {}, bl = sched.filter(b => b.date === k).sort((a, b) => (a.start || "99").localeCompare(b.start || "99"));
  const upcoming = bl.filter(b => !b.done && (!b.start || (b.end || b.start) >= now.hm));
  const spent = money.filter(m => m.kind === "expense" && m.date === k).reduce((a, m) => a + num(m.amount), 0);
  const pts = done.reduce((a, t) => a + (PTS[t.priority || "medium"] || 10), 0);
  const L = [];
  L.push(opts.morning ? `☀️ <b>Good morning! Here's ${fmtDay(k)}</b>` : `<b>Today · ${fmtDay(k)}</b>`);
  if (opts.morning && d.sleep) L.push(`😴 Slept ${fmtDur(Math.round(num(d.sleep) * 60))}${d.bed && d.wake ? ` (${fmtTime(d.bed)} → ${fmtTime(d.wake)})` : ""}`);
  L.push("");
  L.push(`📅 <b>${upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? "thing" : "things"} on the schedule` : "Nothing else on the schedule"}</b>`);
  upcoming.slice(0, 6).forEach(b => L.push(`  • ${b.start ? fmtTime(b.start) + " " : ""}${esc(b.title)}`));
  L.push("");
  L.push(`✅ <b>${open.length} to-do${open.length === 1 ? "" : "s"} left</b>${done.length ? ` · ${done.length} done · ${pts} pts` : ""}`);
  open.slice(0, 8).forEach((t, i) => L.push(`  ${i + 1}. ${esc(t.title)}${t.priority === "urgent" ? " 🔴" : t.priority === "high" ? " 🟠" : ""}${t.time ? ` · ${fmtTime(t.time)}` : ""}`));
  if (backlog.length) L.push(`  📥 ${backlog.length} in backlog`);
  if (!opts.morning) {
    L.push("");
    L.push(`💧 ${num(d.water)}/${s.goals.water || 4} bottles · 👟 ${num(d.steps).toLocaleString("en-IN")} steps · 💸 ${rs(spent)} spent`);
  }
  if (open.length) L.push(`\nReply <code>done 1</code> to tick a task.`);
  return { text: L.join("\n"), openIds: open.slice(0, 8).map(t => t.id) };
}
export const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Weekly / monthly report for Telegram, from the same docs the app reads.
export const weekStartOf = k => { const [y, m, d] = k.split("-").map(Number); const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return addDays(k, -wd); };
export async function periodReport(st, from, to, title) {
  const [s, days, money, todos, focus, sched, journal] = await Promise.all([st.settings(), st.coll("days"), st.coll("money"), st.coll("todos"), st.coll("focus"), st.coll("schedule"), st.coll("journal")]);
  const inR = k => k && k >= from && k <= to, avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  let n = 0; for (let k = from; k <= to; k = addDays(k, 1)) n++;
  const ds = days.filter(d => inR(d.date)), toM = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; };
  const sl = ds.map(d => d.bed && d.wake ? ((toM(d.wake) - toM(d.bed) + 1440) % 1440) : num(d.sleep) * 60).filter(Boolean);
  const water = ds.map(d => num(d.water)), steps = ds.map(d => num(d.steps)).filter(Boolean), moods = ds.map(d => num(d.mood)).filter(Boolean);
  const gym = ds.filter(d => (d.gym || []).length || (d.habits || {})["h-gym"]).length;
  const ex = money.filter(m => inR(m.date) && m.kind === "expense"), spent = ex.reduce((a, m) => a + num(m.amount), 0);
  const recv = money.filter(m => inR(m.date) && m.kind === "income").reduce((a, m) => a + num(m.amount), 0);
  const pfrom = addDays(from, -n), prev = money.filter(m => m.kind === "expense" && m.date >= pfrom && m.date < from).reduce((a, m) => a + num(m.amount), 0);
  const byTag = {}; ex.forEach(m => { const ts = (m.tags || []).length ? m.tags : ["_none"]; ts.forEach(t => byTag[t] = (byTag[t] || 0) + num(m.amount)); });
  const tagName = id => id === "_none" ? "Untagged" : ((s.tags.find(t => t.id === id) || {}).name || id);
  const done = todos.filter(t => t.done && inR(t.doneDay)), pts = done.reduce((a, t) => a + (PTS[t.priority || "medium"] || 10), 0);
  const fm = focus.filter(f => inR(f.date)).reduce((a, f) => a + num(f.mins), 0);
  const bl = sched.filter(b => inR(b.date)), meet = bl.filter(b => b.type === "Meeting").length;
  const jd = journal.filter(j => inR(j.date) && (j.text || "").trim()).length;
  const habits = s.habits.map(h => ({ name: h.name, n: ds.filter(d => (d.habits || {})[h.id]).length }));
  const L = [`📊 <b>${esc(title)}</b>`, `<i>${fmtDay(from)} – ${fmtDay(to)}</i>`, ""];
  L.push(`😴 Sleep ${sl.length ? fmtDur(Math.round(avg(sl))) + " avg" : "not logged"}${moods.length ? ` · mood ${avg(moods).toFixed(1)}/5` : ""}`);
  L.push(`💧 ${avg(water).toFixed(1)} bottles a day · 👟 ${steps.length ? Math.round(avg(steps)).toLocaleString("en-IN") + " steps a day" : "no steps"} · 🏋️ gym ${gym} ${gym === 1 ? "day" : "days"}`);
  L.push(`💸 Spent ${rs(spent)}${prev ? ` (${spent >= prev ? "+" : "−"}${Math.abs(Math.round((spent / prev - 1) * 100))}% vs before)` : ""}${recv ? ` · received ${rs(recv)}` : ""}`);
  Object.entries(byTag).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([id, v]) => L.push(`   • ${esc(tagName(id))} ${rs(v)}`));
  L.push(`✅ ${done.length} tasks done · ${pts} pts · ⏱ focus ${fmtDur(Math.round(fm))}`);
  L.push(`📅 ${bl.filter(b => b.done).length}/${bl.length} schedule blocks done${meet ? ` · ${meet} ${meet === 1 ? "meeting" : "meetings"}` : ""} · 📓 journal ${jd} ${jd === 1 ? "day" : "days"}`);
  const hb = habits.filter(h => h.n).map(h => `${esc(h.name)} ${h.n}/${n}`); if (hb.length) L.push(`🔁 ${hb.join(" · ")}`);
  L.push("", "Full report with charts: open abhiOS → Today → Reports.");
  return L.join("\n");
}
export async function lastWeekReport(st, now, thisWeek) {
  const ws = thisWeek ? weekStartOf(now.day) : addDays(weekStartOf(now.day), -7);
  return periodReport(st, ws, addDays(ws, 6), thisWeek ? "This week so far" : "Last week");
}
export async function monthReport(st, now, last) {
  const [y, m] = now.day.split("-").map(Number), d = new Date(Date.UTC(y, m - 1 - (last ? 1 : 0), 1));
  const from = d.toISOString().slice(0, 10), to = addDays(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10), -1);
  const name = d.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  return periodReport(st, from, last ? to : (to < now.day ? to : now.day), `${name}${last ? "" : " so far"}`);
}
