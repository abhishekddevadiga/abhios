import { requireUser, send, fail } from "./_lib/util.js";
import { pushReady, pushToUser } from "./_lib/push.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  if (!pushReady()) return fail(res, 503, "not_configured");
  const sent = await pushToUser(user.id, { title: "abhiOS", body: "Reminders are working.", url: "/#today", tag: "test" });
  send(res, 200, { sent });
}
