import { admin } from "./util.js";

export async function googleAccessToken(userId) {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) { const e = new Error("not_configured"); e.code = "not_configured"; throw e; }
  const { data } = await admin().from("google_tokens").select("refresh_token").eq("user_id", userId).maybeSingle();
  if (!data || !data.refresh_token) { const e = new Error("no_google"); e.code = "no_google"; throw e; }
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) { const e = new Error("google_denied"); e.code = j.error === "invalid_grant" ? "no_google" : "google_denied"; throw e; }
  return j.access_token;
}

export async function listEvents(userId, { timeMin, timeMax, pageToken }) {
  const token = await googleAccessToken(userId);
  const q = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
  if (pageToken) q.set("pageToken", pageToken);
  const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?" + q, { headers: { Authorization: "Bearer " + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error("google_denied"); e.code = r.status === 401 || r.status === 403 ? "google_denied" : "upstream_error"; throw e; }
  const events = (j.items || []).map(ev => ({ ...ev, conferenceUrl: ev.hangoutLink || (ev.conferenceData && (ev.conferenceData.entryPoints || []).find(p => p.entryPointType === "video") || {}).uri }));
  return { events, nextPageToken: j.nextPageToken || null };
}

// ---- writing to Google Calendar (needs the calendar.events scope) ----
async function gfetch(userId, path, opts = {}) {
  const token = await googleAccessToken(userId);
  const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/" + path, { ...opts, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || "google_error"); e.code = r.status === 401 || r.status === 403 ? "google_denied" : "upstream_error"; e.status = r.status; throw e; }
  return j;
}
const TZ = "Asia/Kolkata";
const iso = (date, hm) => `${date}T${hm}:00+05:30`;
export async function createEvent(userId, { title, date, start, end, attendees = [], busy = true }) {
  const endDate = end <= start ? new Date(Date.parse(iso(date, "00:00")) + 864e5 + 19800e3).toISOString().slice(0, 10) : date;
  const body = { summary: title, start: { dateTime: iso(date, start), timeZone: TZ }, end: { dateTime: iso(endDate, end), timeZone: TZ }, transparency: busy ? "opaque" : "transparent",
    attendees: attendees.map(email => ({ email })), source: { title: "abhiOS", url: "https://os.abhishekdevadiga.com/#schedule" } };
  return gfetch(userId, "events?sendUpdates=" + (attendees.length ? "all" : "none"), { method: "POST", body: JSON.stringify(body) });
}
export async function deleteEvent(userId, eventId) {
  try { await gfetch(userId, "events/" + encodeURIComponent(eventId) + "?sendUpdates=all", { method: "DELETE" }); return true; } catch (e) { return e.status === 404 || e.status === 410; }
}
export async function clashes(userId, date, start, end) {
  const q = new URLSearchParams({ timeMin: iso(date, start), timeMax: iso(date, end > start ? end : "23:59"), singleEvents: "true", maxResults: "10" });
  const j = await gfetch(userId, "events?" + q);
  return (j.items || []).filter(e => e.status !== "cancelled" && e.start && e.start.dateTime && e.transparency !== "transparent").map(e => e.summary || "Busy");
}
