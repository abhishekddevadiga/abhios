// Called every 5 minutes by Supabase pg_cron (see supabase/schema.sql).
// Sends a push for: to-dos with a time due in the next 10 minutes, and schedule blocks / meetings starting in the next 10 minutes.
import { admin, send, fail } from "./_lib/util.js";
import { pushReady, pushToUser } from "./_lib/push.js";

const WINDOW_MIN = 10;

function localParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const toMin = hm => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  if (!process.env.CRON_SECRET || auth !== "Bearer " + process.env.CRON_SECRET) return fail(res, 401, "unauthorized");
  if (!pushReady()) return fail(res, 503, "not_configured");
  const db = admin();
  const { data: subs } = await db.from("push_subscriptions").select("user_id, tz");
  const users = new Map(); (subs || []).forEach(s => { if (!users.has(s.user_id)) users.set(s.user_id, s.tz || "Asia/Kolkata"); });
  let total = 0;
  for (const [uid, tz] of users) {
    const now = localParts(new Date(), tz);
    const [{ data: todos }, { data: blocks }] = await Promise.all([
      db.from("docs").select("path, data").eq("user_id", uid).eq("coll", "todos").eq("data->>due", now.day).eq("data->>done", "false"),
      db.from("docs").select("path, data").eq("user_id", uid).eq("coll", "schedule").eq("data->>date", now.day),
    ]);
    const due = [];
    for (const t of todos || []) {
      const m = toMin(t.data.time); if (m === null) continue;
      if (m >= now.min && m - now.min <= WINDOW_MIN) due.push({ key: `${t.path}@${now.day}T${t.data.time}`, title: t.data.priority === "urgent" ? "Urgent to-do" : "To-do", body: `${t.data.title} at ${t.data.time}`, url: "/#todos" });
    }
    for (const b of blocks || []) {
      if (b.data.done) continue;
      const m = toMin(b.data.start); if (m === null) continue;
      if (m >= now.min && m - now.min <= WINDOW_MIN) due.push({ key: `${b.path}@${now.day}T${b.data.start}`, title: b.data.type === "Meeting" ? "Meeting soon" : "Up next", body: `${b.data.title} at ${b.data.start}`, url: "/#schedule" });
    }
    for (const d of due) {
      // reminders_sent has a unique key, so each reminder goes out once even if the cron overlaps.
      const { error } = await db.from("reminders_sent").insert({ user_id: uid, key: d.key });
      if (error) continue;
      total += await pushToUser(uid, { title: d.title, body: d.body, url: d.url, tag: d.key });
    }
  }
  send(res, 200, { ok: true, sent: total });
}
