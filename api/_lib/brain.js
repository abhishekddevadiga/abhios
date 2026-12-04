// Brain: reads a saved link (title, description) and asks Claude for a short summary, type and category.
import Anthropic from "@anthropic-ai/sdk";

export const BRAIN_TYPES = ["Article", "Podcast", "Video", "GitHub", "Doc", "Tool", "Post", "Other"];
export const DEF_BRAIN_CATS = ["Work", "Business ideas", "Learning", "Tech", "Personal", "Money"];
export const URL_RE = /https?:\/\/[^\s<>"']+/i;

export function typeFromUrl(u) {
  let h = ""; try { h = new URL(u).hostname.replace(/^www\./, ""); } catch { return "Other"; }
  if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|loom\.com)$/.test(h)) return "Video";
  if (/(^|\.)(spotify\.com|podcasts\.apple\.com|overcast\.fm|pca\.st|pocketcasts\.com|castbox\.fm)$/.test(h)) return "Podcast";
  if (/(^|\.)(github\.com|gitlab\.com|huggingface\.co)$/.test(h)) return "GitHub";
  if (/(^|\.)(docs\.google\.com|drive\.google\.com|notion\.so|notion\.site|dropbox\.com|figma\.com)$/.test(h) || /\.pdf($|\?)/i.test(u)) return "Doc";
  if (/(^|\.)(x\.com|twitter\.com|linkedin\.com|instagram\.com|threads\.net|reddit\.com)$/.test(h)) return "Post";
  if (/(^|\.)(medium\.com|substack\.com|dev\.to|hashnode\.dev)$/.test(h) || /blog|news/.test(h)) return "Article";
  return "Other";
}

function privateHost(h) { return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[?::1\]?$)/i.test(h) || h.endsWith(".local") || h.endsWith(".internal"); }
const pick = (html, re) => { const m = re.exec(html); return m ? m[1].replace(/\s+/g, " ").trim() : ""; };
const unent = s => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

async function get(url, ms = 6000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { signal: c.signal, redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; abhiOS link reader)", Accept: "text/html,application/json;q=0.9,*/*;q=0.5" } }); }
  finally { clearTimeout(t); }
}

export async function fetchMeta(url) {
  let u; try { u = new URL(url); } catch { return { url }; }
  if (!/^https?:$/.test(u.protocol) || privateHost(u.hostname)) return { url };
  const out = { url: u.toString(), domain: u.hostname.replace(/^www\./, ""), type: typeFromUrl(url), title: "", desc: "", site: "", text: "" };
  try {
    if (out.type === "Video" && /youtu/.test(out.domain)) { const r = await get("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url)); if (r.ok) { const j = await r.json(); out.title = j.title || ""; out.site = j.author_name || "YouTube"; } }
    if (out.type === "Podcast" && /spotify/.test(out.domain)) { const r = await get("https://open.spotify.com/oembed?url=" + encodeURIComponent(url)); if (r.ok) { const j = await r.json(); out.title = j.title || ""; out.site = "Spotify"; } }
    if (out.type === "GitHub" && out.domain === "github.com") { const p = u.pathname.split("/").filter(Boolean); if (p.length >= 2) { const r = await get(`https://api.github.com/repos/${p[0]}/${p[1]}`); if (r.ok) { const j = await r.json(); out.title = j.full_name || ""; out.desc = j.description || ""; out.site = `GitHub · ★ ${j.stargazers_count || 0}`; } } }
    if (!out.title || !out.desc) {
      const r = await get(url);
      const ct = r.headers.get("content-type") || "";
      if (r.ok && /html/.test(ct)) {
        const html = (await r.text()).slice(0, 400000);
        out.title ||= unent(pick(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || pick(html, /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title/i) || pick(html, /<title[^>]*>([^<]{1,300})<\/title>/i));
        out.desc ||= unent(pick(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i) || pick(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i) || pick(html, /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description/i));
        out.site ||= unent(pick(html, /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i));
        out.text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 3000);
      } else if (r.ok && /pdf/.test(ct)) out.type = "Doc";
    }
  } catch {}
  return out;
}

// Claude turns what we found into a clean card. Falls back to the page's own title if Claude isn't set up.
export async function describe({ url, text }, cats) {
  const m = url ? await fetchMeta(url) : null;
  const base = m ? { url: m.url, domain: m.domain, type: m.type, title: m.title || m.domain || url, summary: (m.desc || "").slice(0, 220), cat: "", tags: [] } : { type: "Idea", title: String(text || "").slice(0, 120), summary: "", cat: "", tags: [] };
  if (!process.env.ANTHROPIC_API_KEY) return base;
  try {
    const client = new Anthropic();
    const prompt = `Abhishek saved this to his "second brain". Make a clean card for it.
${m ? `Link: ${m.url}\nPage title: ${m.title}\nSite: ${m.site}\nDescription: ${m.desc}\nPage text (may be partial): ${m.text.slice(0, 2500)}` : `Idea or note: ${text}`}
${m && text ? `His note: ${text}` : ""}
Reply with only JSON: {"title": short clear title (max 80 chars, no site name), "summary": 1-2 plain sentences on what it is and why it might be useful (max 200 chars; for an idea, tidy the idea in his voice), "type": one of ${JSON.stringify(m ? BRAIN_TYPES : ["Idea"])}, "cat": the best fit from ${JSON.stringify(cats)} or "" if none fits, "tags": up to 3 short lowercase tags}`;
    const params = { model: "claude-haiku-5-5", max_tokens: 1000, messages: [{ role: "user", content: prompt }] };
    let msg; try { msg = await client.messages.create({ ...params, output_config: { effort: "low" } }); } catch (e) { if (e && e.status === 400) msg = await client.messages.create(params); else throw e; }
    const t = msg.content.filter(b => b.type === "text").map(b => b.text).join(""), a = t.indexOf("{"), b = t.lastIndexOf("}");
    const j = JSON.parse(t.slice(a, b + 1));
    return { ...base, title: String(j.title || base.title).slice(0, 120), summary: String(j.summary || base.summary).slice(0, 240),
      type: (m ? BRAIN_TYPES : ["Idea"]).includes(j.type) ? j.type : base.type, cat: cats.includes(j.cat) ? j.cat : "", tags: Array.isArray(j.tags) ? j.tags.map(x => String(x).toLowerCase().slice(0, 24)).slice(0, 3) : [] };
  } catch { return base; }
}
