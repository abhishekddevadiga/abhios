// Reads a link (or tidies an idea) for the Brain tab: title, summary, type, category, tags.
import { requireUser, readBody, send, fail } from "./_lib/util.js";
import { describe } from "./_lib/brain.js";

export default async function handler(req, res) {
  const user = await requireUser(req, res); if (!user) return;
  const { url, text, cats } = await readBody(req);
  if ((!url || typeof url !== "string" || !/^https?:\/\//i.test(url)) && (!text || typeof text !== "string")) return fail(res, 400, "bad_request");
  const list = Array.isArray(cats) ? cats.map(String).slice(0, 40) : [];
  try { send(res, 200, await describe({ url: url || null, text: typeof text === "string" ? text.slice(0, 2000) : "" }, list)); }
  catch (e) { fail(res, 502, "upstream_error"); }
}
