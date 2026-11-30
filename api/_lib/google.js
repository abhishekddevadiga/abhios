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
