// Daily Vercel cron: one tiny database read so the free Supabase project never counts as inactive and pauses.
import { admin, send, fail } from "./_lib/util.js";

export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  if (!process.env.CRON_SECRET || auth !== "Bearer " + process.env.CRON_SECRET) return fail(res, 401, "unauthorized");
  const { error } = await admin().from("docs").select("path").limit(1);
  if (error) return fail(res, 502, "db_unreachable", error.message);
  send(res, 200, { ok: true, at: new Date().toISOString() });
}
