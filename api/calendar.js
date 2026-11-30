// Lists Google Calendar events for the signed-in user (read-only).
import { requireUser, readBody, send, fail } from "./_lib/util.js";
import { listEvents } from "./_lib/google.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  const { timeMin, timeMax, pageToken } = await readBody(req);
  if (!timeMin || !timeMax || isNaN(Date.parse(timeMin)) || isNaN(Date.parse(timeMax))) return fail(res, 400, "bad_request");
  try { send(res, 200, await listEvents(user.id, { timeMin, timeMax, pageToken })); }
  catch (e) { fail(res, e.code === "no_google" ? 409 : e.code === "not_configured" ? 503 : 502, e.code || "upstream_error"); }
}
