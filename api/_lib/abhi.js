// Server-side read/write of the app's data (the `docs` table), used by the Telegram bot and the cron.
// Mirrors the shapes the web app writes, so anything saved here shows up in the app straight away (realtime).
import { admin } from "./util.js";
import { createEvent, clashes } from "./google.js";

export const TZ = "Asia/Kolkata";
export const PRIOS = ["urgent", "high", "medium", "low"];
export const PTS = { urgent: 30, high: 20, medium: 10, low: 5 };
const DEF_TAGS = [["t-food","Food"],["t-groc","Groceries"],["t-travel","Transport"],["t-bills","Bills"],["t-rent","Rent"],["t-shop","Shopping"],["t-health","Health"],["t-fun","Fun"],["t-salary","Salary"]].map(([id,name])=>({id,name}));
const DEF_HABITS = [["h-food","Good food"],["h-nosmoke","No smoking"],["h-nodrink","No drinking"],["h-walk","Walked"],["h-gym","Gym"]].map(([id,name])=>({id,name}));
const DEF_TYPES = ["Meeting","Work","Personal","Gym","Travel","Focus"];
export const ACT_TYPES = ["Focus","Work","Family","Friends","Travel","Errand","Meal","Break","Personal"];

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
    userId,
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
      return { ...s, tags: s.tags || DEF_TAGS, habits: s.habits || DEF_HABITS, schedTypes: [...new Set([...(s.schedTypes || DEF_TYPES), ...ACT_TYPES])], goals: { water: 4, steps: 8000, ...(s.goals || {}) } };
    },
  };
  return api;
}

// A write journal so the bot can offer "Undo" for the last message.
export function recorder(st) {
  const items = [], gcal = [];
  return {
    items, gcal,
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
        const st0 = /^\d{2}:\d{2}$/.test(a.start || "") ? a.start : ""; if (st0 && !/^\d{2}:\d{2}$/.test(a.end || "")) a.end = addMin(st0, a.kind === "Meeting" ? 30 : 60);
        const end0 = /^\d{2}:\d{2}$/.test(a.end || "") ? a.end : "", title = String(a.title || "Block"), kind = s.schedTypes.includes(a.kind) ? a.kind : "";
        let id = uid(), source = "", note = "";
        if (st0 && end0 && !a.done && st.userId && process.env.GOOGLE_CLIENT_ID) {
          try {
            const busy = await clashes(st.userId, k, st0, end0).catch(() => []);
            const ev = await createEvent(st.userId, { title, date: k, start: st0, end: end0, attendees: (a.attendees || []).filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)).slice(0, 20) });
            if (ev && ev.id) { id = "gcal-" + String(ev.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 120); source = "gcal"; rec.gcal && rec.gcal.push(ev.id);
              note = ` · 🗓 added to Google Calendar${(a.attendees || []).length ? `, invite sent to ${a.attendees.join(", ")}` : ""}`; if (busy.length) note += `\n   ⚠️ Clashes with: ${busy.slice(0, 3).join(", ")}`; }
          } catch (e) { note = e.code === "google_denied" || e.code === "no_google" ? "\n   (Saved in abhiOS only. To add it to Google Calendar, tap Reconnect in abhiOS → Settings → Google Calendar.)" : "\n   (Saved in abhiOS only. Google Calendar didn't answer.)"; }
        }
        await rec.set("schedule/" + id, { id, date: k, start: st0, end: end0, title, type: kind, notes: "", done: !!a.done, ...(source ? { source } : {}), createdAt: Date.now() });
        done.push(`📅 ${title} · ${fmtDay(k)}${st0 ? ` ${fmtTime(st0)}` : ""}${end0 ? `–${fmtTime(end0)}` : ""}${note}`); break;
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
        await rec.set("settings/main", full); done.push(`⏱ Focus ${mins} min started${a.label ? ` on ${a.label}` : ""}, ends at ${fmtTime(addMin(now.hm, mins))}. I'll message you when it's done. Send "stop focus" to end early.`); break;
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
// ---- dates and times in chat text ----
const WD = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
const MEET_RE = /\b(meeting|meet(ing)? with|call with|calls? (at|on)|zoom|google meet|appointment|appt|interview|catch ?up|sync|standup|stand-up|demo|presentation|session with|lunch with|dinner with|coffee with)\b/i;
const BLOCK_RE = /^(block|schedule|book|reserve|plan)\b|\bblock (my )?(time|calendar|out)\b/i;
export function dateIn(l, k) {
  if (/\bday after tomorrow\b/.test(l)) return addDays(k, 2);
  if (/\b(tomorrow|tmrw|tmr)\b/.test(l)) return addDays(k, 1);
  if (/\byesterday\b/.test(l)) return addDays(k, -1);
  const m = /\b(next\s+)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(day|nesday|rsday|urday|sday)?\b/.exec(l);
  if (m) { const want = WD.findIndex(w => w.startsWith(m[2].slice(0, 3))), [y, mo, d] = k.split("-").map(Number), cur = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    let diff = (want - cur + 7) % 7; if (diff === 0) diff = 7; if (m[1]) diff += diff < 7 ? 0 : 0; return addDays(k, diff); }
  return k;
}
const hhmm = (h, m) => String(h).padStart(2, "0") + ":" + String(m || 0).padStart(2, "0");
const to24 = (h, m, ap, hint) => { h = Number(h); m = Number(m || 0); ap = ap || hint;
  if (ap === "pm" && h < 12) h += 12; else if (ap === "am" && h === 12) h = 0; else if (!ap && h >= 1 && h <= 7) h += 12; return h < 24 && m < 60 ? hhmm(h, m) : null; };
export function timesIn(l) {
  l = l.replace(/\bnoon\b/g, "12pm").replace(/\bmidnight\b/g, "12am").replace(/(\d)\s*\.\s*(\d{2})\s*(am|pm)/g, "$1:$2$3");
  let start = null, end = null;
  const r = /\b(?:from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to|till|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(l);
  if (r && (r[3] || r[6] || r[2] || r[5] || /\b(at|from)\b/.test(l))) { const ap2 = r[6]; start = to24(r[1], r[2], r[3], !r[3] && ap2 && Number(r[1]) <= Number(r[4]) ? ap2 : null); end = to24(r[4], r[5], r[6], r[3] && !r[6] ? r[3] : null); }
  if (!start) { const a = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(l) || /\b(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:min|mins|minutes|h|hr|hrs|hours|steps|kg|bottles))/.exec(l) || /\b(\d{1,2}):(\d{2})\b/.exec(l);
    if (a) start = to24(a[1], a[2], a[3]); }
  if (!start && /\bmorning\b/.test(l)) start = "09:00"; else if (!start && /\bafternoon\b/.test(l)) start = "14:00"; else if (!start && /\bevening\b/.test(l)) start = "18:00";
  const d = /\bfor\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/.exec(l) || /\bfor\s+(an|a|half an)\s+(hour)\b/.exec(l);
  let dur = null; if (d) { const n = d[1] === "half an" ? 0.5 : /^an?$/.test(d[1]) ? 1 : Number(d[1]); dur = /^h/.test(d[2]) ? Math.round(n * 60) : Math.round(n); }
  return { start, end, dur };
}
export const addMin = (t, m) => { const [h, mi] = t.split(":").map(Number), x = ((h * 60 + mi + m) % 1440 + 1440) % 1440; return hhmm(Math.floor(x / 60), x % 60); };
export function guessType(txt) { const l = String(txt || "").toLowerCase();
  if (/\b(mom|mum|mother|dad|father|papa|mummy|wife|husband|son|daughter|kids?|family|parents?|sister|brother|grand(ma|pa|mother|father)|uncle|aunt)\b/.test(l)) return "Family";
  if (/\b(friends?|frnds?|buddies|party|hangout|hung out|went out|movie)\b/.test(l)) return "Friends";
  if (/\b(lunch|dinner|breakfast|ate|eating|meal|snack)\b/.test(l)) return "Meal";
  if (/\b(grocer|bank|shop|market|pharmacy|errand|bill|post office|atm|laundry|repair)\w*/.test(l)) return "Errand";
  if (/\b(drive|driving|drove|commute|travel|flight|train|cab|uber|metro|drop|dropped|pick|picked)\w*/.test(l)) return "Travel";
  if (/\b(gym|workout|run|running|yoga|walk)\b/.test(l)) return "Gym";
  if (/\b(break|rest|nap|chill|tea|coffee)\b/.test(l)) return "Break";
  if (/\b(work|client|office|deck|email|meeting|call|project|report|code|coding|review)\w*/.test(l)) return "Work";
  return "Personal"; }
const AGO_RE = /\b(\d+(?:\.\d+)?|an?|half an)\s*(m|min|mins|minutes|h|hr|hrs|hour|hours)\s+ago\b/;
// "picked up mom 6 to 6:40pm", "dropped dad 30 min ago": something already done, with a time.
export function looksLikeDone(txt) { const l = String(txt).toLowerCase(); if (MEET_RE.test(l) || BLOCK_RE.test(l)) return false; const t = timesIn(l); return AGO_RE.test(l) || !!(t.start && t.end); }
export function looksLikeBlock(txt) { const l = String(txt).toLowerCase(); return ((MEET_RE.test(l) || BLOCK_RE.test(l)) && !!timesIn(l).start) || looksLikeDone(txt); }
function doneFrom(s, l, now) {
  let date = dateIn(l, now.day), start, end; const ag = AGO_RE.exec(l);
  if (ag) { const n = ag[1] === "half an" ? 0.5 : /^an?$/.test(ag[1]) ? 1 : Number(ag[1]), m = /^h/.test(ag[2]) ? Math.round(n * 60) : Math.round(n); const t = timesIn(l.replace(AGO_RE, ""));
    end = addMin(now.hm, -m); start = addMin(end, -(t.dur || 30)); }
  else { const t = timesIn(l); start = t.start; end = t.end; if (date === now.day && !/\b(today|tomorrow|tmrw|tmr)\b/.test(l) && start > now.hm && toMin2(start) - 12 * 60 >= 0 && toMin2(start) - 12 * 60 <= toMin2(now.hm) && !/(am|pm)/.test(l)) { start = addMin(start, -720); end = addMin(end, -720); } }
  let title = s.replace(AGO_RE, "").replace(/\b(from\s+)?\d{1,2}([:.]\d{2})?\s*(am|pm)?\s*(-|–|to|till|until)\s*\d{1,2}([:.]\d{2})?\s*(am|pm)?/ig, "").replace(/\b(at|@)\s*\d{1,2}([:.]\d{2})?\s*(am|pm)?/ig, "")
    .replace(/\bfor\s+(\d+(\.\d+)?\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)|an hour|half an hour)\b/ig, "").replace(/\b(today|yesterday)\b/ig, "").replace(/\s{2,}/g, " ").replace(/^[\s,:-]+|[\s,:-]+$/g, "").replace(/^(i\s+)/i, "").trim();
  if (!title) title = "Activity";
  const future = date > now.day || (date === now.day && start && start > now.hm);
  return { type: "block", title: title[0].toUpperCase() + title.slice(1), date, start, end, kind: guessType(title), done: !future };
}
const toMin2 = t => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
function blockFrom(s, l, now, types) {
  const t = timesIn(l), meet = MEET_RE.test(l); let date = dateIn(l, now.day);
  if (date === now.day && !/\btoday|tonight\b/.test(l) && now.hm && t.start < now.hm) date = addDays(date, 1); // "meeting at 5" said at 11 PM means tomorrow
  const kind = meet ? "Meeting" : /\bgym|workout|run\b/.test(l) ? "Gym" : /\b(focus|deep work)\b/.test(l) ? "Focus" : /\b(travel|flight|drive)\b/.test(l) ? "Travel" : /\b(personal|family)\b/.test(l) ? "Personal" : "Work";
  const end = t.end || addMin(t.start, t.dur || (meet ? 30 : 60));
  let title = s.replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "").replace(/^(please\s+)?(schedule|book|block|set up|setup|add|plan|reserve)\s+(a\s+|an\s+|my\s+)?(time\s+)?(for\s+)?/i, "")
    .replace(/\b(on\s+)?(next\s+)?(today|tomorrow|tmrw|tmr|day after tomorrow|(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(day|nesday|rsday|urday|sday)?)\b/ig, "")
    .replace(/\b(from\s+)?\d{1,2}([:.]\d{2})?\s*(am|pm)?\s*(-|–|to|till|until)\s*\d{1,2}([:.]\d{2})?\s*(am|pm)?/ig, "").replace(/\b(at|@)\s*\d{1,2}([:.]\d{2})?\s*(am|pm)?/ig, "").replace(/\b\d{1,2}([:.]\d{2})?\s*(am|pm)\b/ig, "")
    .replace(/\bfor\s+(\d+(\.\d+)?\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)|an hour|a hour|half an hour)\b/ig, "").replace(/\b(in the\s+)?(morning|afternoon|evening)\b/ig, "").replace(/\b(on|in|to)\s+(my\s+)?(google\s+)?calendar\b/ig, "").replace(/\b(google\s+)?calendar\b/ig, "")
    .replace(/\s{2,}/g, " ").replace(/^[\s,:-]+|[\s,:-]+$/g, "").replace(/^(for|a|an)\s+/i, "").replace(/\s+(on|at|for)$/i, "").trim();
  if (!title) title = meet ? "Meeting" : "Busy";
  return { type: "block", title: title[0].toUpperCase() + title.slice(1), date, start: t.start, end, kind: types && types.includes(kind) ? kind : kind, done: false };
}
function localParseOne(txt, now) {
  const s = txt.trim(), l = s.toLowerCase(), n = (l.match(/(\d[\d,]*\.?\d*)/) || [])[1], v = n ? num(n.replace(/,/g, "")) : 0, k = now.day;
  const date = dateIn(l, k);
  if (looksLikeDone(s)) return [doneFrom(s, l, now)];
  if (looksLikeBlock(s)) return [blockFrom(s, l, now)];
  if (/^(spent|paid|spend)\b/.test(l) && v) return [{ type: "expense", amount: v, note: s.replace(/^(spent|paid|spend)\s*₹?\s*[\d,.]+\s*(rs|rupees)?\s*(on|for)?\s*/i, "").replace(/\b(upi|cash|card|yesterday)\b/ig, "").trim(), date, mode: /\bcash\b/.test(l) ? "Cash" : /\bcard\b/.test(l) ? "Card" : "UPI", tags: [] }];
  if (/^(received|got|income|salary)\b/.test(l) && v) return [{ type: "income", amount: v, note: s.replace(/^\w+\s*₹?\s*[\d,.]+\s*(from)?\s*/i, ""), date, mode: "UPI", tags: [] }];
  if (/^(start\s+)?(a\s+)?(focus|deep work|pomodoro|pomo)\b/.test(l) && !/\b(\d{1,2}\s*(am|pm)|ago)\b/.test(l)) {
    const hm = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)\b/.exec(l), mm = /(\d+)\s*(m|min|mins|minutes)?\b/.exec(l);
    const mins = hm ? Math.round(Number(hm[1]) * 60) : mm ? Number(mm[1]) : 0;
    return [{ type: "focus", mins, label: s.replace(/^(start\s+)?(a\s+)?(focus|deep work|pomodoro|pomo)(\s+(session|timer))?\s*(for\s+)?(\d+(\.\d+)?\s*(hours|hour|hrs|hr|h|minutes|mins|min|m)?\b)?\s*(on|for)?\s*/i, "").trim() }];
  }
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
  if (opts.morning) {
    const br = (await st.coll("brain")).filter(x => !x.done && x.kind !== "idea"), hot = br.filter(x => x.prio === "hot"), pickB = (hot.length ? hot : br).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (pickB) { L.push(""); L.push(`🧠 <b>From your Brain</b>${hot.length > 1 ? ` · ${hot.length} 🔥` : ""}`); L.push(`  ${pickB.url ? `<a href="${esc(pickB.url)}">${esc(pickB.title)}</a>` : esc(pickB.title)}${pickB.type && pickB.type !== "Other" ? ` <i>(${esc(pickB.type)})</i>` : ""}`); }
  }
  if (open.length) L.push(`\nReply <code>done 1</code> to tick a task.`);
  return { text: L.join("\n"), openIds: open.slice(0, 8).map(t => t.id) };
}
export const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Weekly / monthly report for Telegram, from the same docs the app reads.
export const weekStartOf = k => { const [y, m, d] = k.split("-").map(Number); const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return addDays(k, -wd); };
export async function periodReport(st, from, to, title) {
  const [s, days, money, todos, focus, sched, journal, brain] = await Promise.all([st.settings(), st.coll("days"), st.coll("money"), st.coll("todos"), st.coll("focus"), st.coll("schedule"), st.coll("journal"), st.coll("brain")]);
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
  const dk = t => localNow(TZ, new Date(t)).day, bs = brain.filter(x => x.createdAt && inR(dk(x.createdAt))), bd = brain.filter(x => x.done && x.doneAt && inR(dk(x.doneAt)));
  if (bs.length || bd.length) L.push(`🧠 Brain: ${bs.length} saved${bs.filter(x => x.kind === "idea").length ? ` (${bs.filter(x => x.kind === "idea").length} ideas)` : ""} · ${bd.length} checked off`);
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

// Ends a running focus session from the server (Telegram or the cron), saving it the same way the app does.
export async function finishFocusSrv(st, endAt) {
  const full = (await st.get("settings/main")) || {}, a = full.focusActive;
  if (!a || !a.startedAt) return null;
  full.focusActive = null; await st.set("settings/main", full);
  if (a.phase === "break") return { brk: true };
  const paused = (a.pausedTotal || 0) + (a.pausedAt ? endAt - a.pausedAt : 0);
  const ms = Math.max(0, endAt - a.startedAt - paused), worked = a.mode === "stopwatch" ? ms : Math.min(ms, a.planned * 60000), mins = Math.round(worked / 60000);
  if (mins < 1) return { mins: 0 };
  const s0 = localNow(TZ, new Date(a.startedAt)), e0 = localNow(TZ, new Date(a.startedAt + paused + worked)), label = a.label || "Focus";
  const f = { id: a.id, date: s0.day, start: s0.hm, end: e0.hm, startedAt: a.startedAt, mins, planned: a.mode === "stopwatch" ? null : a.planned, mode: a.mode || "timer", label, todoId: a.todoId || "", distractions: a.distractions || 0, note: "", createdAt: Date.now() };
  await st.set("focus/" + f.id, f);
  await st.set("schedule/focus-" + f.id, { id: "focus-" + f.id, date: f.date, start: f.start, end: f.end, title: "Focus: " + label, type: "Focus", notes: "", done: true, source: "focus", createdAt: Date.now() });
  const today = (await st.coll("focus")).filter(x => x.date === s0.day);
  return { mins, label, start: f.start, end: f.end, todayCount: today.length, todayMins: today.reduce((x, y) => x + num(y.mins), 0) };
}
