// Claude for the app's AI features: command bar, food estimate, plan/review my day, weekly notes.
import Anthropic from "@anthropic-ai/sdk";
import { requireUser, readBody, send, fail, admin } from "./_lib/util.js";

const MODELS = { default: "claude-opus-5-5", quick: "claude-haiku-5-5" };
const DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 200);

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  if (!process.env.ANTHROPIC_API_KEY) return fail(res, 503, "not_configured", "ANTHROPIC_API_KEY is not set");
  const { prompt, tier } = await readBody(req);
  const text = typeof prompt === "string" ? prompt : JSON.stringify(prompt || "");
  if (!text.trim()) return fail(res, 400, "bad_request", "prompt is empty");
  if (text.length > 60000) return fail(res, 400, "bad_request", "prompt too long");

  // Simple per-user daily cap so a leaked session can't run up the bill.
  try {
    const { data } = await admin().rpc("bump_ai_usage", { uid: user.id });
    if (typeof data === "number" && data > DAILY_LIMIT) return fail(res, 429, "rate_limited", "Daily AI limit reached");
  } catch {}

  const quick = tier === "quick";
  const client = new Anthropic();
  try {
    const params = {
      model: quick ? MODELS.quick : MODELS.default,
      max_tokens: 16000,
      system: "You are the assistant inside abhiOS, a personal life app for one person in India (₹, kg, IST). Be brief and practical. When the prompt asks for JSON, reply with only that JSON.",
      messages: [{ role: "user", content: text }],
    };
    let msg;
    if (quick) {
      msg = await client.messages.create({ ...params, output_config: { effort: "low" } });
    } else {
      // Server-side fallback: if the main model declines, the API retries on its default fallback model in the same call.
      msg = await client.beta.messages.create({ ...params, output_config: { effort: "medium" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    }
    if (msg.stop_reason === "refusal") return fail(res, 422, "refused", "Claude declined this one");
    const out = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
    send(res, 200, { text: out, truncated: msg.stop_reason === "max_tokens" });
  } catch (e) {
    const status = e && e.status;
    if (status === 429) return fail(res, 429, "rate_limited");
    if (status === 401 || status === 403) return fail(res, 503, "not_configured", "Anthropic key rejected");
    console.error("claude error", status, e && e.message);
    fail(res, 502, "upstream_error", "Claude is unavailable right now");
  }
}
