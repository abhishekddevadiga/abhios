// Stores the Google refresh token Supabase hands the browser once after sign-in.
import { requireUser, readBody, send, fail, admin } from "./_lib/util.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  const { refresh_token } = await readBody(req);
  if (!refresh_token || typeof refresh_token !== "string") return fail(res, 400, "bad_request");
  const { error } = await admin().from("google_tokens").upsert({ user_id: user.id, refresh_token, updated_at: new Date().toISOString() });
  if (error) return fail(res, 500, "db_error", error.message);
  send(res, 200, { ok: true });
}
