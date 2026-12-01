// Telegram Bot API helpers.
import { createHash } from "node:crypto";
import { admin } from "./util.js";

export const tgReady = () => !!process.env.TELEGRAM_BOT_TOKEN;
// Secret Telegram sends back on every webhook call, derived from the bot token so there's no extra setting.
export const tgSecret = () => createHash("sha256").update("abhios-tg:" + (process.env.TELEGRAM_BOT_TOKEN || "")).digest("hex").slice(0, 48);

export async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) console.error("telegram", method, j.description);
  return j;
}
export const sendTo = (chatId, text, extra = {}) => tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

// Which abhiOS user a Telegram chat belongs to (stored as the user's own doc "telegram/link").
export async function userForChat(chatId) {
  const { data } = await admin().from("docs").select("user_id").eq("path", "telegram/link").eq("data->>chatId", String(chatId)).limit(1);
  return data && data[0] ? data[0].user_id : null;
}
export async function linkedChats() {
  const { data } = await admin().from("docs").select("user_id, data").eq("path", "telegram/link");
  return (data || []).filter(r => r.data && r.data.chatId).map(r => ({ userId: r.user_id, chatId: r.data.chatId, prefs: r.data }));
}
