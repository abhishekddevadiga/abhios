import { requireUser, readBody, send, fail, admin } from "./_lib/util.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  const { subscription, tz, endpoint, remove } = await readBody(req);
  const db = admin();
  if (remove) { await db.from("push_subscriptions").delete().eq("user_id", user.id).eq("endpoint", endpoint); return send(res, 200, { ok: true }); }
  if (!subscription || !subscription.endpoint) return fail(res, 400, "bad_request");
  const { error } = await db.from("push_subscriptions").upsert({ endpoint: subscription.endpoint, user_id: user.id, subscription, tz: tz || "Asia/Kolkata", updated_at: new Date().toISOString() });
  if (error) return fail(res, 500, "db_error", error.message);
  send(res, 200, { ok: true });
}
