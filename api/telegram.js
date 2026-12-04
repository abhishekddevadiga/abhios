// Telegram bot webhook: chat with your own bot to log things into abhiOS.
import Anthropic from "@anthropic-ai/sdk";
import { readBody, send, admin } from "./_lib/util.js";
import { tgReady, tgSecret, tg, sendTo, userForChat } from "./_lib/telegram.js";
import { deleteEvent } from "./_lib/google.js";
import { describe, URL_RE, DEF_BRAIN_CATS } from "./_lib/brain.js";
import { lastWeekReport, monthReport, looksLikeBlock, guessType, finishFocusSrv } from "./_lib/abhi.js";
import { store, recorder, applyActions, localParse, todayLists, todaySummary, localNow, addDays, fmtDay, fmtTime, fmtDur, rs, num, esc, uid, PTS, TZ } from "./_lib/abhi.js";

const HELP = `<b>Just type what happened</b>, like a chat:
• <code>spent 450 dinner</code> · <code>got 20000 salary</code>
• <code>call CA tomorrow !</code>  (! high, !! urgent, @work for work)
• <code>2 bottles</code> · <code>walked 3000 steps</code> · <code>weight 74.5</code>
• <code>doing: client deck</code> starts a timer, <code>stop</code> ends it, <code>now</code> shows it
• <code>picked up mom 6 to 6:40pm</code> · <code>dropped dad 30 min ago</code> logs what you did
• <code>meeting with Ravi fri 3pm</code> (add an email to send an invite)
• <code>block 2-5pm deep work</code> (goes on your Google Calendar too)
• <code>journal: closed the deal today</code>
• <code>focus 24 on client deck</code> · <code>deep work 1h</code> · <code>stop focus</code> · <code>focus status</code>

<b>Ask or do</b>
• <code>today</code> · <code>tasks</code> · <code>done 2</code> · <code>backlog</code>
• <code>money</code> (spent today and this month)
• Paste any link, or <code>idea: …</code>, to save it to your Brain · <code>brain</code> / <code>ideas</code> to see them
• <code>week</code> · <code>last week</code> · <code>month</code> · <code>last month</code> for reports
• <code>sleeping</code> when you go to bed (or <code>nap</code>), <code>awake</code> when you get up
• <code>undo</code> takes back the last thing I saved`;

export default async function handler(req, res) {
  if (req.method !== "POST" || !tgReady()) return send(res, 200, { ok: true });
  if (req.headers["x-telegram-bot-api-secret-token"] !== tgSecret()) return send(res, 401, { ok: false });
  const upd = await readBody(req);
  try { await handle(upd); } catch (e) { console.error("telegram handler", e && e.message); }
  send(res, 200, { ok: true }); // always 200 so Telegram doesn't retry
}

async function handle(upd) {
  if (upd.callback_query) return onButton(upd.callback_query);
  const m = upd.message; if (!m || !m.chat || m.chat.type !== "private") return;
  const chatId = m.chat.id, raw = (m.text || m.caption || "").trim();
  // Links can arrive hidden behind text (a "text_link" entity, e.g. shared from another app): bring the URL into the text.
  const hidden = (m.entities || m.caption_entities || []).filter(e => e.type === "text_link" && e.url && !raw.includes(e.url)).map(e => e.url);
  const text = hidden.length ? `${raw}\n${hidden[0]}`.trim() : raw;
  if (/^\/start\b/.test(text)) return onStart(chatId, text.split(/\s+/)[1], m.from);
  const userId = await userForChat(chatId);
  if (!userId) return sendTo(chatId, "This is a private bot for abhiOS. To connect it, open abhiOS → Settings → Telegram.");
  if (!text) return sendTo(chatId, "I can read text for now. Type what you want to log.");
  await tg("sendChatAction", { chat_id: chatId, action: "typing" });
  const st = store(userId), now = localNow(TZ), l = text.toLowerCase().replace(/[?.!]+$/, "").trim();

  if (/^\/?help$/.test(l)) return sendTo(chatId, HELP);
  // Brain: links and ideas
  if ((URL_RE.test(text) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|in|io|co|org|net|ai|dev|app|me|fm|ly|so|gg|xyz)(\/\S*)?$/i.test(text)) && !/^(spent|paid|got|received)\b/i.test(l))
    return brainSave(st, chatId, URL_RE.test(text) ? text : "https://" + text.replace(/^https?:\/\//, ""));
  const im = /^(idea|brain|save|remember|thought)\s*[:\-]\s*([\s\S]{2,})$/i.exec(text.trim()); if (im) return brainSave(st, chatId, im[2], true);
  if (/^\/?(brain|ideas|my ideas|saved|reading list|to read)$/.test(l)) return brainList(st, chatId, /ideas/.test(l));
  if (/^\/?(week|weekly|this week|report|weekly report)$/.test(l)) return sendTo(chatId, await lastWeekReport(st, now, true));
  if (/^\/?(last week)$/.test(l)) return sendTo(chatId, await lastWeekReport(st, now, false));
  if (/^\/?(month|monthly|this month|monthly report)$/.test(l)) return sendTo(chatId, await monthReport(st, now, false));
  if (/^\/?(last month)$/.test(l)) return sendTo(chatId, await monthReport(st, now, true));
  if (/^\/?(today|summary|my day|what'?s (on )?today|plan)$/.test(l)) { const s = await todaySummary(st, now); await saveState(st, { openIds: s.openIds }); return sendTo(chatId, s.text); }
  if (/^\/?(tasks?|to-?dos?|list)$/.test(l)) return listTasks(st, chatId, now);
  if (/^\/?backlog$/.test(l)) return listBacklog(st, chatId, now);
  if (/^\/?(money|spent|spending|expenses?|how much (did i |have i )?spen[dt].*|spent (this month|today))$/.test(l)) return moneyReport(st, chatId, now);
  if (/^\/?undo$/.test(l)) return undo(st, chatId);
  const dm0 = /^(?:doing|now doing|start(?:ed|ing)?|working on|on)\s*[:\-]?\s+(.{2,})$/.exec(text.trim()); if (dm0 && !/\d\s*(am|pm)|\bat \d/i.test(dm0[1])) return actStart(st, chatId, now, dm0[1]);
  if (/^\/?(stop|end|cancel|finish|done with)\s+(the\s+)?(focus|deep work|pomodoro|session)$/.test(l) || (/^\/?(stop|stopped|end|ended|stop timer)$/.test(l) && await focusRunning(st) && !(await actRunning(st)))) return focusStop(st, chatId);
  if (/^\/?(focus status|focus\?|how much focus|focus left)$/.test(l)) return focusStatus(st, chatId, now);
  if (/^\/?(stop|stopped|end|ended|finished it|done with it|stop timer)$/.test(l)) return actStop(st, chatId, now);
  if (/^\/?(now|what am i doing|status)$/.test(l)) return actNow(st, chatId);
  if (/^(nap|napping|taking a nap|power nap|nap time)$/.test(l)) return sleepStart(st, chatId, now, "nap");
  if (/^(sleeping|going to (sleep|bed)|gn|good ?night|sleep now|off to bed)$/.test(l)) return sleepStart(st, chatId, now, "night");
  if (/^(awake|woke up|i'?m (up|awake)|gm|good ?morning|wake up)$/.test(l)) return sleepEnd(st, chatId, now);
  const dm = /^(done|finished|tick)\s+(.+)$/.exec(l);
  if (dm) return doneTasks(st, chatId, now, dm[2]);

  if (/^(start\s+)?(a\s+)?(focus|deep work|pomodoro|pomo)\b/.test(l) && !/\b(\d{1,2}\s*(am|pm)|ago)\b/.test(l)) {
    const rec0 = recorder(st), lines0 = await applyActions(st, rec0, localParse(text, now).filter(x => x.type === "focus"), now);
    if (lines0.length) { await saveState(st, { last: { items: rec0.items, at: Date.now(), what: lines0.join("\n") } }); return sendTo(chatId, lines0.map(esc).join("\n")); }
  }
  // Anything else: work out what to log.
  let acts = null;
  if (process.env.ANTHROPIC_API_KEY) acts = await aiParse(st, userId, text, now).catch(e => { console.error("ai parse", e && e.status, e && e.message); return null; });
  const aiMissed = !!process.env.ANTHROPIC_API_KEY && (!acts || !acts.length);
  if (!acts || !acts.length) acts = localParse(text, now);
  // Safety net: a meeting or time block with a time must land on the schedule, not the to-do list.
  if (looksLikeBlock(text) && !acts.some(x => x.type === "block")) { const lp = localParse(text, now); if (lp.some(x => x.type === "block")) acts = [...acts.filter(x => x.type !== "todo"), ...lp.filter(x => x.type === "block")]; }
  const emails = (text.match(/[^\s@<>(),;]+@[^\s@<>(),;]+\.[a-z]{2,}/gi) || []).map(e => e.toLowerCase());
  if (emails.length) acts.filter(x => x.type === "block").forEach(x => { x.attendees = emails; x.title = String(x.title || "").replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "").replace(/\s{2,}/g, " ").replace(/\b(with|and)\s*$/i, "").trim() || x.title; });
  const rec = recorder(st), lines = await applyActions(st, rec, acts, now);
  if (!lines.length) return sendTo(chatId, "I couldn't work out what to log. Try something like <code>spent 450 dinner</code> or <code>call CA tomorrow</code>. Type <code>help</code> for more.");
  await saveState(st, { last: { items: rec.items, gcal: rec.gcal, at: Date.now(), what: lines.join("\n") } });
  return sendTo(chatId, `Saved:\n${lines.map(esc).join("\n")}${aiMissed ? "\n\n<i>(Smart reading didn't respond, so I used simple mode.)</i>" : ""}`, { reply_markup: { inline_keyboard: [[{ text: "↩️ Undo", callback_data: "undo" }]] } });
}

async function onStart(chatId, code, from) {
  if (!code) {
    const userId = await userForChat(chatId);
    return sendTo(chatId, userId ? `You're connected 👋\n\n${HELP}` : "This is a private bot for abhiOS. To connect it, open abhiOS → Settings → Telegram and tap Connect.");
  }
  const db = admin();
  const { data } = await db.from("docs").select("user_id, data").eq("path", "telegram/code").eq("data->>code", code).limit(1);
  const row = data && data[0];
  if (!row || !row.data || row.data.exp < Date.now()) return sendTo(chatId, "That link has expired. Open abhiOS → Settings → Telegram and tap Connect again.");
  const st = store(row.user_id);
  await st.set("telegram/link", { chatId: String(chatId), name: [from && from.first_name, from && from.last_name].filter(Boolean).join(" "), username: from && from.username || "", linkedAt: Date.now(), brief: true });
  await st.del("telegram/code");
  return sendTo(chatId, `✅ <b>Connected to abhiOS.</b> Everything you send here goes straight into the app.\n\n${HELP}\n\nI'll also send you a short brief at 8 AM and reminders for timed to-dos and meetings.`);
}

async function onButton(q) {
  const chatId = q.message && q.message.chat && q.message.chat.id; if (!chatId) return;
  const userId = await userForChat(chatId);
  if (!userId) return tg("answerCallbackQuery", { callback_query_id: q.id, text: "Not connected" });
  const st = store(userId), now = localNow(TZ), data = q.data || "";
  if (data.startsWith("bhot:")) { const p = "brain/" + data.slice(5), it = await st.get(p); await tg("answerCallbackQuery", { callback_query_id: q.id, text: it ? "Marked 🔥 must check" : "Not found" }); if (it) await st.set(p, { ...it, prio: "hot" }); return; }
  if (data === "undo") { await tg("answerCallbackQuery", { callback_query_id: q.id }); return undo(st, chatId, q.message); }
  if (data.startsWith("done:")) {
    const r = await completeById(st, data.slice(5), now);
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: r ? `Done! +${r.pts} pts` : "Already done" });
    if (r && q.message) await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    return;
  }
  if (data.startsWith("tmr:")) {
    const t = await st.get("todos/" + data.slice(4)); if (t && !t.done) { t.due = addDays(now.day, 1); await st.set("todos/" + t.id, t); }
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "Moved to tomorrow" });
    if (q.message) await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  }
}

async function saveState(st, patch) { const cur = (await st.get("telegram/state")) || {}; await st.set("telegram/state", { ...cur, ...patch }); }

async function undo(st, chatId, msg) {
  const state = (await st.get("telegram/state")) || {}, last = state.last;
  if (!last || !last.items || !last.items.length) return sendTo(chatId, "Nothing to undo.");
  for (const it of last.items) { if (it.prev == null) await st.del(it.path); else await st.set(it.path, it.prev); }
  for (const id of last.gcal || []) await deleteEvent(st.userId, id).catch(() => {});
  await saveState(st, { last: null });
  if (msg) await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } });
  return sendTo(chatId, `↩️ Undone:\n${esc(last.what || "")}`);
}

async function listTasks(st, chatId, now) {
  const { open, done } = await todayLists(st, now);
  await saveState(st, { openIds: open.slice(0, 15).map(t => t.id) });
  const pts = done.reduce((a, t) => a + (PTS[t.priority || "medium"] || 10), 0);
  if (!open.length) return sendTo(chatId, done.length ? `🎉 Day cleared! ${done.length} done today, ${pts} pts.` : "Today's list is empty. Send me a task to add one.");
  return sendTo(chatId, `<b>Today's to-dos</b>${done.length ? ` · ${done.length} done · ${pts} pts` : ""}\n${open.slice(0, 15).map((t, i) => `${i + 1}. ${esc(t.title)}${t.priority === "urgent" ? " 🔴" : t.priority === "high" ? " 🟠" : ""}${t.time ? ` · ${fmtTime(t.time)}` : ""}`).join("\n")}\n\nReply <code>done 1</code> (or <code>done 1 3</code>) to tick.`);
}
async function listBacklog(st, chatId, now) {
  const { backlog } = await todayLists(st, now);
  if (!backlog.length) return sendTo(chatId, "🧹 Backlog is empty.");
  backlog.sort((a, b) => b.due.localeCompare(a.due));
  return sendTo(chatId, `<b>Backlog · ${backlog.length}</b>\n${backlog.slice(0, 15).map(t => `• ${esc(t.title)} <i>(${fmtDay(t.due)})</i>`).join("\n")}\n\nOpen the app to move them to today.`);
}
async function moneyReport(st, chatId, now) {
  const money = await st.coll("money"), month = now.day.slice(0, 7), s = await st.settings();
  const ex = money.filter(m => m.kind === "expense"), inc = money.filter(m => m.kind === "income" && (m.date || "").startsWith(month));
  const today = ex.filter(m => m.date === now.day), mon = ex.filter(m => (m.date || "").startsWith(month));
  const sum = a => a.reduce((x, m) => x + num(m.amount), 0), byTag = {};
  mon.forEach(m => { const ts = (m.tags || []).length ? m.tags : ["_none"]; ts.forEach(t => byTag[t] = (byTag[t] || 0) + num(m.amount)); });
  const top = Object.entries(byTag).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, v]) => `  • ${id === "_none" ? "Untagged" : esc((s.tags.find(t => t.id === id) || {}).name || id)}: ${rs(v)}`);
  return sendTo(chatId, `<b>💸 Money</b>\nToday: ${rs(sum(today))}${today.length ? ` (${today.length} ${today.length === 1 ? "entry" : "entries"})` : ""}\nThis month: ${rs(sum(mon))}${inc.length ? `\nReceived this month: ${rs(sum(inc))}` : ""}${top.length ? `\n\nTop this month:\n${top.join("\n")}` : ""}`);
}

async function completeById(st, id, now) {
  const t = await st.get("todos/" + id); if (!t || t.done) return null;
  t.done = true; t.doneAt = Date.now(); t.doneDay = now.day; if (t.due && t.due < now.day) t.wasBacklog = true;
  if (t.repeat && !t.spawned) {
    const n = { ...JSON.parse(JSON.stringify(t)), id: uid(), done: false, doneAt: null, doneDay: null, createdAt: Date.now(), wasBacklog: undefined };
    const base = t.due || now.day, r = t.repeat;
    n.due = r.freq === "daily" ? addDays(base, 1) : r.freq === "weekly" ? addDays(base, 7) : r.freq === "monthly" ? addMonth(base) : r.freq === "custom" ? addDays(base, Math.max(1, num(r.every) || 1)) : null;
    n.checklist = (n.checklist || []).map(c => ({ ...c, done: false })); t.spawned = n.id; await st.set("todos/" + n.id, n);
  }
  await st.set("todos/" + id, t);
  return { t, pts: PTS[t.priority || "medium"] || 10 };
}
const addMonth = k => { const [y, m, d] = k.split("-").map(Number); const dt = new Date(Date.UTC(y, m, Math.min(d, 28))); return dt.toISOString().slice(0, 10); };

async function doneTasks(st, chatId, now, arg) {
  const state = (await st.get("telegram/state")) || {}; let ids = state.openIds || [];
  if (!ids.length) { const { open } = await todayLists(st, now); ids = open.slice(0, 15).map(t => t.id); }
  const nums = (arg.match(/\d+/g) || []).map(Number);
  let targets = [];
  if (nums.length && /^[\d\s,and&]+$/.test(arg)) targets = nums.map(n => ids[n - 1]).filter(Boolean);
  else { const { open } = await todayLists(st, now); const q = arg.toLowerCase(); const hit = open.find(t => t.title.toLowerCase().includes(q)); if (hit) targets = [hit.id]; }
  if (!targets.length) return sendTo(chatId, "I couldn't find that task. Send <code>tasks</code> to see the numbers.");
  const out = []; let pts = 0;
  for (const id of targets) { const r = await completeById(st, id, now); if (r) { out.push(`✅ ${esc(r.t.title)} +${r.pts}`); pts += r.pts; } }
  const { open, done } = await todayLists(st, now);
  const total = done.reduce((a, t) => a + (PTS[t.priority || "medium"] || 10), 0);
  await saveState(st, { openIds: open.slice(0, 15).map(t => t.id) });
  return sendTo(chatId, `${out.join("\n") || "Already done."}\n\n${open.length ? `${open.length} left today · ${total} pts so far` : `🎉 <b>Day cleared!</b> ${total} pts today.`}`);
}

async function brainSave(st, chatId, text, isIdea) {
  const s = (await st.get("settings/main")) || {}, cats = s.brainCats || DEF_BRAIN_CATS;
  const m = isIdea ? null : URL_RE.exec(text), url = m ? m[0].replace(/[).,]+$/, "") : "", note = m ? text.replace(m[0], "").trim() : "";
  if (url) { const dup = (await st.coll("brain")).find(x => x.url === url); if (dup) return sendTo(chatId, `🧠 Already saved: <b>${esc(dup.title)}</b>`); }
  const d = await describe({ url: url || null, text: url ? note : text }, cats);
  const id = uid(), it = { id, kind: url ? "link" : "idea", url, domain: d.domain || "", title: url ? (d.title || url) : (text.length > 80 && d.title ? d.title : text.split("\n")[0].slice(0, 120)),
    summary: d.summary || "", note: url ? note : (text.length > 120 || text.includes("\n") ? text : ""), type: url ? (d.type || "Other") : "Idea", cat: d.cat || "", tags: d.tags || [], prio: "soon", done: false, createdAt: Date.now() };
  await st.set("brain/" + id, it);
  await saveState(st, { last: { items: [{ path: "brain/" + id, prev: null }], at: Date.now(), what: "Brain: " + it.title } });
  return sendTo(chatId, `🧠 <b>Saved to Brain</b>\n${esc(it.title)}${it.summary ? `\n<i>${esc(it.summary)}</i>` : ""}\n${[url ? it.type : "Idea", it.cat, ...(it.tags || []).map(t => "#" + t)].filter(Boolean).map(esc).join(" · ")}`,
    { reply_markup: { inline_keyboard: [[{ text: "🔥 Must check", callback_data: "bhot:" + id }, { text: "↩️ Undo", callback_data: "undo" }]] } });
}
async function brainList(st, chatId, ideas) {
  const all = (await st.coll("brain")).filter(x => !x.done && (ideas ? x.kind === "idea" : x.kind !== "idea"));
  const r = x => x.prio === "hot" ? 0 : x.prio === "soon" ? 1 : 2; all.sort((a, b) => r(a) - r(b) || b.createdAt - a.createdAt);
  if (!all.length) return sendTo(chatId, ideas ? "No open ideas. Send <code>idea: …</code> to save one." : "Nothing waiting in your Brain. Paste any link here to save it.");
  return sendTo(chatId, `🧠 <b>${ideas ? "Your ideas" : "To check"}</b> · ${all.length}\n${all.slice(0, 10).map(x => `${x.prio === "hot" ? "🔥" : "•"} ${x.url ? `<a href="${esc(x.url)}">${esc(x.title)}</a>` : esc(x.title)}${x.cat ? ` <i>(${esc(x.cat)})</i>` : ""}`).join("\n")}${all.length > 10 ? `\n…and ${all.length - 10} more in the app` : ""}`);
}
async function focusRunning(st) { const s = (await st.get("settings/main")) || {}; return !!(s.focusActive && s.focusActive.startedAt); }
async function actRunning(st) { const s = (await st.get("settings/main")) || {}; return !!(s.actActive && s.actActive.startedAt); }
async function focusStop(st, chatId) {
  const r = await finishFocusSrv(st, Date.now());
  if (!r) return sendTo(chatId, "No focus session is running. Send <code>focus 24 on client deck</code> to start one.");
  if (r.brk) return sendTo(chatId, "Break ended.");
  if (!r.mins) return sendTo(chatId, "Stopped. That was under a minute, so it wasn't saved.");
  return sendTo(chatId, `✅ Focus saved: <b>${esc(r.label)}</b> · ${fmtDur(r.mins)} (${fmtTime(r.start)}–${fmtTime(r.end)})\nToday: ${r.todayCount} ${r.todayCount === 1 ? "session" : "sessions"}, ${fmtDur(r.todayMins)}. It's on your Schedule too.`);
}
async function focusStatus(st, chatId, now) {
  const s = (await st.get("settings/main")) || {}, a = s.focusActive;
  if (!a || !a.startedAt) return sendTo(chatId, "No focus session running. Send <code>focus 24 on …</code> to start one.");
  const el = Math.round((Date.now() - a.startedAt - (a.pausedTotal || 0)) / 60000);
  return sendTo(chatId, a.mode === "stopwatch" ? `⏱ Focus${a.label ? ` on <b>${esc(a.label)}</b>` : ""}: ${fmtDur(el)} so far.` : `⏱ Focus${a.label ? ` on <b>${esc(a.label)}</b>` : ""}: ${fmtDur(el)} done, ${fmtDur(Math.max(0, a.planned - el))} left.`);
}
async function actStart(st, chatId, now, title) {
  const s = (await st.get("settings/main")) || {}, prev = s.actActive && s.actActive.startedAt ? s.actActive : null, t = Date.now();
  let msg = ""; if (prev) { const r = await actSave(st, prev, t); if (r) msg = `✓ Saved ${esc(prev.title)} (${fmtDur(r)})\n`; }
  const type = guessType(title); title = title.trim().replace(/^./, c => c.toUpperCase());
  s.actActive = { title, type, startedAt: t }; await st.set("settings/main", s);
  return sendTo(chatId, `${msg}⏱ <b>${esc(title)}</b> started at ${fmtTime(now.hm)} · ${type}\nSend <code>stop</code> when you're done, or <code>doing: …</code> to switch.`);
}
async function actSave(st, a, end) {
  const mins = Math.round((end - a.startedAt) / 60000); if (mins < 1) return 0;
  const id = "act-" + uid(), s0 = localNow(TZ, new Date(a.startedAt)), e0 = localNow(TZ, new Date(end));
  await st.set("schedule/" + id, { id, date: s0.day, start: s0.hm, end: e0.hm, title: a.title || a.type, type: a.type || guessType(a.title), notes: "", done: true, source: "act", createdAt: Date.now() });
  return mins;
}
async function actStop(st, chatId, now) {
  const s = (await st.get("settings/main")) || {}, a = s.actActive;
  if (!a || !a.startedAt) return sendTo(chatId, "Nothing is running. Send <code>doing: picking up mom</code> to start.");
  s.actActive = null; await st.set("settings/main", s);
  const m = await actSave(st, a, Date.now());
  return sendTo(chatId, m ? `✓ Saved <b>${esc(a.title)}</b> · ${fmtTime(localNow(TZ, new Date(a.startedAt)).hm)}–${fmtTime(now.hm)} (${fmtDur(m)})` : "That was under a minute, so I didn't save it.");
}
async function actNow(st, chatId) {
  const s = (await st.get("settings/main")) || {}, a = s.actActive;
  if (!a || !a.startedAt) return sendTo(chatId, "Nothing is running right now. Send <code>doing: …</code> to start tracking.");
  return sendTo(chatId, `⏱ <b>${esc(a.title)}</b> for ${fmtDur(Math.round((Date.now() - a.startedAt) / 60000))} (since ${fmtTime(localNow(TZ, new Date(a.startedAt)).hm)}). Send <code>stop</code> when done.`);
}
async function sleepStart(st, chatId, now, kind) {
  const s = (await st.get("settings/main")) || {};
  if (s.sleepActive && s.sleepActive.startedAt) return sendTo(chatId, `You're already asleep since ${fmtTime(localNow(TZ, new Date(s.sleepActive.startedAt)).hm)} 😴 Send <code>awake</code> when you get up.`);
  s.sleepActive = { startedAt: Date.now(), kind }; await st.set("settings/main", s);
  if (kind === "nap") return sendTo(chatId, `😴 Nap started at ${fmtTime(now.hm)}. Send <code>awake</code> when you get up.`);
  return sendTo(chatId, `🌙 Good night. Sleep started at ${fmtTime(now.hm)}.\nSend <code>awake</code> when you get up.`);
}
async function sleepEnd(st, chatId, now) {
  const s = (await st.get("settings/main")) || {}, a = s.sleepActive;
  if (!a || !a.startedAt) return sendTo(chatId, "I don't have a sleep running. Next time send <code>sleeping</code> when you go to bed.");
  const end = Date.now(), mins = Math.round((end - a.startedAt) / 60000);
  s.sleepActive = null; await st.set("settings/main", s);
  if (mins < 10) return sendTo(chatId, "That was under 10 minutes, so I didn't save it.");
  const sh = Number(localNow(TZ, new Date(a.startedAt)).hm.slice(0, 2));
  if (a.kind === "nap" || (!a.kind && sh >= 9 && sh < 20 && mins < 240)) {
    const nk = localNow(TZ, new Date(a.startedAt)).day, nd = { date: nk, meals: [], gym: [], ...((await st.get("days/" + nk)) || {}) };
    nd.naps = [...(Array.isArray(nd.naps) ? nd.naps : []), { id: uid(), start: localNow(TZ, new Date(a.startedAt)).hm, end: now.hm, mins }];
    await st.set("days/" + nk, nd);
    return sendTo(chatId, `☀️ Nap saved: <b>${fmtDur(mins)}</b> (${fmtTime(localNow(TZ, new Date(a.startedAt)).hm)} → ${fmtTime(now.hm)}).`);
  }
  const k = now.day, d = { date: k, meals: [], gym: [], ...((await st.get("days/" + k)) || {}) };
  d.bed = localNow(TZ, new Date(a.startedAt)).hm; d.wake = now.hm; d.sleep = Math.round(mins / 60 * 100) / 100; d.sleepStart = a.startedAt; d.sleepEnd = end;
  await st.set("days/" + k, d);
  const brief = await todaySummary(st, now, { morning: true }); await saveState(st, { openIds: brief.openIds });
  return sendTo(chatId, `☀️ Good morning! You slept <b>${fmtDur(mins)}</b> (${fmtTime(d.bed)} → ${fmtTime(d.wake)}).\n\n${brief.text}`);
}

async function aiParse(st, userId, text, now) {
  try { const { data } = await admin().rpc("bump_ai_usage", { uid: userId }); if (typeof data === "number" && data > Number(process.env.AI_DAILY_LIMIT || 200)) return null; } catch {}
  const s = await st.settings();
  const prompt = `Turn Abhishek's chat message into actions for his life app. Today is ${fmtDay(now.day)} (${now.day}), time ${now.hm} IST. Currency is INR.
Reply with ONLY a JSON array of action objects. Allowed shapes (dates YYYY-MM-DD, times HH:MM 24h):
{"type":"expense","amount":n,"tags":[tag names from list],"mode":"UPI"|"Cash"|"Card","note":"","date":""}
{"type":"income","amount":n,"tags":[],"mode":"UPI","note":"","date":""}
{"type":"todo","title":"","todoType":"Personal"|"Professional","priority":"urgent"|"high"|"medium"|"low","due":date or null,"time":""}  (no date mentioned = today's date; null only if he says someday/later; a trailing "!" = high, "!!" = urgent, "@work" = Professional)
{"type":"block","title":"","date":"","start":"","end":"","kind":one of ${JSON.stringify(s.schedTypes)},"done":false}  (things he ALREADY DID with a time or "X min ago", e.g. "picked up mom 6 to 6:40pm", "dropped dad 30 min ago", "out with friends 8-11pm" = block with done:true and kind Family/Friends/Travel/Errand/Meal/Break/Work/Personal; also meetings, calls with people, appointments, interviews, "block/schedule X from 2 to 5". ALWAYS use block, never todo, when the message mentions a meeting/call/appointment/block AND a time. No end given: meeting = start + 30 min, other blocks = start + 60 min. Title like "Meeting with Ravi". done:true only if it already happened)
{"type":"meal","meal":"Breakfast"|"Lunch"|"Dinner"|"Snacks","name":"","kcal":estimate,"protein":estimate grams,"date":""}
{"type":"water","glasses":n,"date":""}  (n = number of water bottles)
{"type":"steps","steps":n,"date":""}  (steps to ADD)
{"type":"weight","kg":n,"date":""}
{"type":"habit","habit":one of ${JSON.stringify(s.habits.map(h => h.name))},"date":""}
{"type":"mood","mood":1-5,"date":""}
{"type":"journal","text":"","date":""}  (thoughts, notes about the day, anything that reads like a diary line)
{"type":"focus","mins":n,"label":""}  (start a focus timer now)
Money tags available: ${JSON.stringify(s.tags.map(t => t.name))}. Use as many actions as the message implies: one message often holds several things (e.g. water AND a task). Write task titles short and clean, starting with a verb, without filler like "add a task that I have to". Default date is today; default mode UPI. Work or business tasks are Professional.

Message: ${JSON.stringify(text)}`;
  const client = new Anthropic();
  const params = { model: "claude-haiku-5-5", max_tokens: 4000, system: "You convert short chat notes into JSON actions for a personal life app. Reply with only JSON.", messages: [{ role: "user", content: prompt }] };
  let msg;
  try { msg = await client.messages.create({ ...params, output_config: { effort: "low" } }); }
  catch (e) { if (e && e.status === 400) msg = await client.messages.create(params); else throw e; }
  if (msg.stop_reason === "refusal") return null;
  const out = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  const a = out.indexOf("["), b = out.lastIndexOf("]"); if (a < 0 || b <= a) return null;
  const arr = JSON.parse(out.slice(a, b + 1));
  return Array.isArray(arr) ? arr.filter(x => x && typeof x === "object" && x.type) : null;
}
