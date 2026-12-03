// Called every 5 minutes by Supabase pg_cron (see supabase/schema.sql).
// Sends reminders for to-dos with a time due in the next 10 minutes and schedule blocks / meetings starting in the next 10 minutes,
// by web push (if set up) and Telegram (if connected). Also sends the 8 AM Telegram brief.
import { admin, send, fail } from "./_lib/util.js";
import { pushReady, pushToUser } from "./_lib/push.js";
import { tgReady, sendTo, linkedChats } from "./_lib/telegram.js";
import { store, todaySummary, localNow, fmtTime, fmtDur, esc, weekStartOf, lastWeekReport, monthReport, finishFocusSrv } from "./_lib/abhi.js";

const WINDOW_MIN = 10, BRIEF_MIN = 8 * 60;
const toMin = hm => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  if (!process.env.CRON_SECRET || auth !== "Bearer " + process.env.CRON_SECRET) return fail(res, 401, "unauthorized");
  const push = pushReady(), tgOn = tgReady();
  if (!push && !tgOn) return fail(res, 503, "not_configured");
  const db = admin();
  const users = new Map(); // userId -> { tz, chatId, brief }
  if (push) { const { data: subs } = await db.from("push_subscriptions").select("user_id, tz"); (subs || []).forEach(s => { if (!users.has(s.user_id)) users.set(s.user_id, { tz: s.tz || "Asia/Kolkata" }); }); }
  if (tgOn) for (const c of await linkedChats()) { const u = users.get(c.userId) || { tz: "Asia/Kolkata" }; u.chatId = c.chatId; u.brief = c.prefs.brief !== false; users.set(c.userId, u); }

  let total = 0;
  for (const [uid, u] of users) {
    const now = localNow(u.tz);
    const once = async key => !(await db.from("reminders_sent").insert({ user_id: uid, key })).error;
    // Morning brief on Telegram
    if (u.chatId && u.brief && now.min >= BRIEF_MIN && now.min < BRIEF_MIN + 15 && await once(`brief@${now.day}`)) {
      const st = store(uid), s = await todaySummary(st, now, { morning: true });
      const cur = (await st.get("telegram/state")) || {}; await st.set("telegram/state", { ...cur, openIds: s.openIds });
      await sendTo(u.chatId, s.text); total++;
    }
    // Sunday 8 PM: this week's report. 1st of the month, 9 AM: last month's report.
    if (u.chatId && u.brief) {
      const dow = new Date(now.day + "T00:00:00Z").getUTCDay();
      if (dow === 0 && now.min >= 20 * 60 && now.min < 20 * 60 + 15 && await once(`week@${weekStartOf(now.day)}`)) { await sendTo(u.chatId, await lastWeekReport(store(uid), now, true)); total++; }
      if (now.day.endsWith("-01") && now.min >= 9 * 60 && now.min < 9 * 60 + 15 && await once(`month@${now.day.slice(0, 7)}`)) { await sendTo(u.chatId, await monthReport(store(uid), now, true)); total++; }
    }
    // A focus timer that ran out: save it and tell the user (works even with the app closed).
    if (u.chatId) {
      const st = store(uid), set0 = (await st.get("settings/main")) || {}, a = set0.focusActive;
      if (a && a.startedAt && a.phase !== "break" && a.mode !== "stopwatch" && !a.pausedAt && Date.now() - a.startedAt - (a.pausedTotal || 0) >= a.planned * 60000 && await once(`focus@${a.id}`)) {
        const r = await finishFocusSrv(st, a.startedAt + (a.pausedTotal || 0) + a.planned * 60000);
        if (r && r.mins) { await sendTo(u.chatId, `✅ <b>Focus done:</b> ${esc(r.label)} · ${fmtDur(r.mins)}\nToday: ${r.todayCount} ${r.todayCount === 1 ? "session" : "sessions"}, ${fmtDur(r.todayMins)}. Take a short break, then send <code>focus</code> to go again.`); total++; }
      }
    }
    const [{ data: todos }, { data: blocks }] = await Promise.all([
      db.from("docs").select("path, data").eq("user_id", uid).eq("coll", "todos").eq("data->>due", now.day).eq("data->>done", "false"),
      db.from("docs").select("path, data").eq("user_id", uid).eq("coll", "schedule").eq("data->>date", now.day),
    ]);
    const due = [];
    for (const t of todos || []) {
      const m = toMin(t.data.time); if (m === null) continue;
      if (m >= now.min && m - now.min <= WINDOW_MIN) due.push({ key: `${t.path}@${now.day}T${t.data.time}`, title: t.data.priority === "urgent" ? "Urgent to-do" : "To-do", body: `${t.data.title} at ${fmtTime(t.data.time)}`, url: "/#todos", todoId: t.data.id });
    }
    for (const b of blocks || []) {
      if (b.data.done) continue;
      const m = toMin(b.data.start); if (m === null) continue;
      if (m >= now.min && m - now.min <= WINDOW_MIN) due.push({ key: `${b.path}@${now.day}T${b.data.start}`, title: b.data.type === "Meeting" ? "Meeting soon" : "Up next", body: `${b.data.title} at ${fmtTime(b.data.start)}`, url: "/#schedule" });
    }
    for (const d of due) {
      // reminders_sent has a unique key, so each reminder goes out once even if the cron overlaps.
      if (!(await once(d.key))) continue;
      if (push) total += await pushToUser(uid, { title: d.title, body: d.body, url: d.url, tag: d.key });
      if (u.chatId) {
        await sendTo(u.chatId, `⏰ <b>${esc(d.title)}</b>\n${esc(d.body)}`, d.todoId ? { reply_markup: { inline_keyboard: [[{ text: "✅ Done", callback_data: "done:" + d.todoId }, { text: "Tomorrow →", callback_data: "tmr:" + d.todoId }]] } } : {});
        total++;
      }
    }
  }
  send(res, 200, { ok: true, sent: total });
}
