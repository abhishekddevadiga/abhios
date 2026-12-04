// Platform layer: replaces the claude.ai artifact runtime with Supabase (data + auth),
// Vercel functions (Claude + Google Calendar) and browser APIs (downloads, push).
import { createClient } from "@supabase/supabase-js";

const URL_ = import.meta.env.VITE_SUPABASE_URL;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configMissing = [!URL_ && "VITE_SUPABASE_URL", !ANON && "VITE_SUPABASE_ANON_KEY"].filter(Boolean);
export const sb = createClient(URL_ || "https://missing.supabase.co", ANON || "missing", { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

export async function getSession() { const { data, error } = await sb.auth.getSession(); if (error && !data.session) throw error; return data.session; }
export async function signInWithGoogle() {
  await sb.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: location.origin + "/",
      scopes: "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events",
      queryParams: { access_type: "offline", prompt: "consent" },
    },
  });
}
export async function signOut() { try { await sb.auth.signOut(); } catch (e) {} try { indexedDB.deleteDatabase("abhios"); } catch (e) {} location.hash = ""; location.reload(); }
export function hasStoredSession() { try { return Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k)); } catch (e) { return false; } }

async function authHeader() { const s = await getSession(); return s ? { Authorization: "Bearer " + s.access_token } : {}; }
async function api(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify(body || {}) });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const err = { code: (j && j.code) || (r.status === 429 ? "rate_limited" : "upstream_error"), message: (j && j.message) || r.statusText }; throw err; }
  return j;
}

// After Google sign-in Supabase hands us Google's refresh token once: store it server-side for calendar sync.
export async function captureGoogleToken(session) {
  if (session && session.provider_refresh_token) {
    try { await api("/api/google-token", { refresh_token: session.provider_refresh_token }); } catch (e) { console.warn("google token not stored", e); }
  }
}

/* ---------- db: a Firestore-like shim over one Supabase table "docs" ---------- */
// docs(user_id uuid, path text, coll text, data jsonb, updated_at timestamptz), PK (user_id, path), RLS: own rows only.
export function makeDb(uid) {
  const listeners = { doc: [], coll: [] };
  const snapDoc = row => ({ exists: !!row, data: () => (row ? row.data : undefined), metadata: { fromCache: false } });
  const snapColl = rows => ({ docs: rows.map(r => ({ id: r.path.slice(r.path.indexOf("/") + 1), data: () => r.data })), metadata: { fromCache: false } });

  async function fetchDoc(path) { const { data, error } = await sb.from("docs").select("path,data").eq("path", path).maybeSingle(); if (error) throw error; return data; }
  async function fetchColl(coll, order, limit) {
    let all = [], from = 0; const page = 1000;
    while (true) {
      let q = sb.from("docs").select("path,data").eq("coll", coll);
      if (order) q = q.order("data->>" + order.field, { ascending: order.dir !== "desc" });
      q = q.range(from, from + page - 1);
      const { data, error } = await q; if (error) throw error;
      all = all.concat(data); if (data.length < page || all.length >= (limit || 1e9)) break; from += page;
    }
    return limit ? all.slice(0, limit) : all;
  }

  // one realtime channel for this user; refetch the affected collection/doc (debounced)
  const timers = {};
  const refresh = (coll, path) => {
    clearTimeout(timers[coll]); timers[coll] = setTimeout(() => {
      listeners.coll.filter(l => l.coll === coll).forEach(l => fetchColl(l.coll, l.order, l.limit).then(r => l.cb(snapColl(r))).catch(l.err));
      listeners.doc.filter(l => l.path.split("/")[0] === coll).forEach(l => fetchDoc(l.path).then(r => l.cb(snapDoc(r))).catch(l.err));
    }, 250);
  };
  sb.channel("docs-" + uid)
    .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: "user_id=eq." + uid }, p => {
      const row = p.new && p.new.path ? p.new : p.old; if (!row) return;
      const coll = row.coll || (row.path || "").split("/")[0]; if (coll) refresh(coll, row.path);
    })
    .subscribe();
  // catch up when the app comes back to the foreground (phones suspend sockets)
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { new Set([...listeners.coll.map(l => l.coll), ...listeners.doc.map(l => l.path.split("/")[0])]).forEach(c => refresh(c)); } });

  return {
    doc(path) {
      return {
        async set(data) { const { error } = await sb.from("docs").upsert({ user_id: uid, path, coll: path.split("/")[0], data, updated_at: new Date().toISOString() }); if (error) throw { code: "unavailable", message: error.message }; },
        async delete() { const { error } = await sb.from("docs").delete().eq("path", path); if (error) throw { code: "unavailable", message: error.message }; },
        onSnapshot(cb, err) { const l = { path, cb, err: err || console.error }; listeners.doc.push(l); fetchDoc(path).then(r => cb(snapDoc(r))).catch(l.err); return () => { listeners.doc = listeners.doc.filter(x => x !== l); }; },
      };
    },
    collection(coll) {
      const q = { order: null, limit: 0 };
      const api_ = {
        orderBy(field, dir) { q.order = { field, dir }; return api_; },
        limit(n) { q.limit = n; return api_; },
        onSnapshot(cb, err) { const l = { coll, order: q.order, limit: q.limit, cb, err: err || console.error }; listeners.coll.push(l); fetchColl(coll, q.order, q.limit).then(r => cb(snapColl(r))).catch(l.err); return () => { listeners.coll = listeners.coll.filter(x => x !== l); }; },
      };
      return api_;
    },
    async exportAll() {
      let all = [], from = 0; const page = 1000;
      while (true) { const { data, error } = await sb.from("docs").select("path,data").order("path").range(from, from + page - 1); if (error) throw error; all = all.concat(data); if (data.length < page) break; from += page; }
      return all;
    },
    async importAll(rows) {
      const chunk = 400;
      for (let i = 0; i < rows.length; i += chunk) {
        const part = rows.slice(i, i + chunk).map(r => ({ user_id: uid, path: r.path, coll: r.path.split("/")[0], data: r.data, updated_at: new Date().toISOString() }));
        const { error } = await sb.from("docs").upsert(part); if (error) throw error;
      }
    },
  };
}

/* ---------- sample: Claude via /api/claude (same call shape the app already uses) ---------- */
export function makeSample() {
  const call = async (input, opts = {}) => {
    const r = await api("/api/claude", { prompt: typeof input === "string" ? input : input, tier: opts.modelTier || "default" });
    return { text: r.text, truncated: !!r.truncated };
  };
  const fn = (input, opts) => call(input, opts);
  fn.json = async (input, opts) => {
    const { text } = await call(input + "\n\nReply with only the JSON value, no other text.", opts);
    const tryParse = s => { try { return JSON.parse(s); } catch (e) { return undefined; } };
    let v = tryParse(text.trim());
    if (v === undefined) { const m = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (m) v = tryParse(m[1]); }
    if (v === undefined) { const a = Math.min(...["{", "["].map(c => text.indexOf(c)).filter(i => i >= 0)); const b = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]")); if (isFinite(a) && b > a) v = tryParse(text.slice(a, b + 1)); }
    if (v === undefined) throw { code: "invalid_json", message: "Could not parse JSON", text };
    return v;
  };
  return fn;
}

/* ---------- mcp: Google Calendar via /api/calendar (mimics callTool/describeTool) ---------- */
export function makeMcp() {
  return {
    async describeTool() { return { inputSchema: { type: "object", properties: { startTime: {}, endTime: {}, pageSize: {}, orderBy: {}, pageToken: {} } } }; },
    async callTool(server, tool, input) {
      const toIso = s => new Date(s).toISOString(); // local "YYYY-MM-DDT00:00:00" → UTC ISO
      const r = await api("/api/calendar", { timeMin: toIso(input.startTime), timeMax: toIso(input.endTime), pageToken: input.pageToken || null });
      return { payload: r };
    },
  };
}

/* ---------- downloads ---------- */
export const downloads = {
  async save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: filename.endsWith(".csv") ? "text/csv" : "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
};

/* ---------- push reminders ---------- */
const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const b64 = s => { const p = "=".repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
export function pushSupported() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!VAPID; }
export async function pushStatus() {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
  return sub ? "on" : "off";
}
export async function enablePush() {
  if (!pushSupported()) throw { code: "unsupported" };
  const perm = await Notification.requestPermission(); if (perm !== "granted") throw { code: "denied" };
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID) });
  await api("/api/push-subscribe", { subscription: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
}
export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
  if (sub) { try { await api("/api/push-subscribe", { endpoint: sub.endpoint, remove: true }); } catch (e) {} await sub.unsubscribe(); }
}
export async function testPush() { return api("/api/push-test", {}); }

/* ---------- telegram bot ---------- */
export async function telegram(body) { return api("/api/telegram-link", body || {}); }
export async function brain(body) { return api("/api/brain", body || {}); }
