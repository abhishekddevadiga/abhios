// Called from abhiOS Settings: registers the bot's webhook and returns a one-time link that connects your Telegram chat.
import { randomBytes } from "node:crypto";
import { requireUser, readBody, send, fail } from "./_lib/util.js";
import { tgReady, tgSecret, tg } from "./_lib/telegram.js";
import { store } from "./_lib/abhi.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  if (!tgReady()) return fail(res, 503, "not_configured", "TELEGRAM_BOT_TOKEN is not set");
  const body = await readBody(req), st = store(user.id);
  if (body.action === "status") { const link = await st.get("telegram/link"); return send(res, 200, { linked: !!(link && link.chatId), name: link && (link.username ? "@" + link.username : link.name) || "", brief: !link || link.brief !== false }); }
  if (body.action === "unlink") { await st.del("telegram/link"); return send(res, 200, { ok: true }); }
  if (body.action === "brief") { const link = await st.get("telegram/link"); if (link) await st.set("telegram/link", { ...link, brief: !!body.on }); return send(res, 200, { ok: true }); }

  const me = await tg("getMe"); if (!me.ok) return fail(res, 502, "bad_token", "Telegram rejected the bot token. Check TELEGRAM_BOT_TOKEN in Vercel.");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const hook = await tg("setWebhook", { url: `https://${host}/api/telegram`, secret_token: tgSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  if (!hook.ok) return fail(res, 502, "webhook_failed", hook.description || "Couldn't register the webhook");
  await tg("setMyCommands", { commands: [
    { command: "today", description: "Today's plan, tasks and numbers" }, { command: "tasks", description: "Today's to-dos (reply done 1 to tick)" },
    { command: "money", description: "Spent today and this month" }, { command: "backlog", description: "Unfinished tasks from earlier days" },
    { command: "week", description: "This week's report" }, { command: "month", description: "This month's report" },
    { command: "undo", description: "Undo the last thing saved" }, { command: "help", description: "What you can send" } ] });
  const code = randomBytes(12).toString("hex");
  await st.set("telegram/code", { code, exp: Date.now() + 15 * 60 * 1000 });
  send(res, 200, { url: `https://t.me/${me.result.username}?start=${code}`, bot: me.result.username });
}
