// Shared helpers for the Vercel functions.
import { createClient } from "@supabase/supabase-js";

export const admin = () =>
  createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
export const fail = (res, status, code, message) => send(res, status, { code, message: message || code });

export async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = []; for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return {}; }
}

// Checks the Supabase access token and the optional ALLOWED_EMAILS list. Returns the user or sends an error.
export async function requireUser(req, res) {
  if (req.method !== "POST") { fail(res, 405, "method_not_allowed"); return null; }
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) { fail(res, 401, "unauthorized"); return null; }
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data || !data.user) { fail(res, 401, "unauthorized"); return null; }
  const allow = (process.env.ALLOWED_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allow.length && !allow.includes((data.user.email || "").toLowerCase())) { fail(res, 403, "not_allowed"); return null; }
  return data.user;
}
