# abhiOS

Your personal life app: Today, Schedule, Fitness, Money, To-dos, Journal and Habits.
Works on phone, iPad and laptop, installs to the home screen, sends reminders, and syncs Google Calendar.

**Stack:** Vite (front end) · Vercel (hosting + `/api` functions) · Supabase (database, Google login, live sync) · Claude API (AI features) · Web Push (reminders).

---

## Go live in 6 steps (about 30 minutes)

### 1. Supabase (database + login)
1. Go to https://supabase.com, then **New project**. Name it `abhios`, pick region **Mumbai (ap-south-1)**, and save the database password somewhere.
2. Open **SQL Editor**, then **New query**. Paste all of `supabase/schema.sql`. In the last part, replace `YOUR-DOMAIN` and `YOUR-CRON-SECRET` (make up a long random string and keep it for step 4). Click **Run**.
3. Open **Project Settings > API** and copy the **Project URL**, the **anon public** key and the **service_role** key.

### 2. Google login + Calendar
1. Go to https://console.cloud.google.com, create a project `abhios`, and turn on the **Google Calendar API** (APIs & Services > Library).
2. **OAuth consent screen**: choose External, app name `abhiOS`, add your Gmail as a **test user**, and add the scope `.../auth/calendar.readonly`.
3. **Credentials > Create credentials > OAuth client ID** (type: Web application).
   - Authorised redirect URI: `https://<your-supabase-ref>.supabase.co/auth/v1/callback`
   - Copy the **Client ID** and **Client secret**.
4. Back in Supabase: **Authentication > Providers > Google**. Turn it on and paste the Client ID and secret.
5. In Supabase: **Authentication > URL Configuration**. Set Site URL to `https://YOUR-DOMAIN`, and add `https://YOUR-DOMAIN/**` and `http://localhost:5173/**` to Redirect URLs.

### 3. Keys for reminders and Claude
- Reminder keys: run `npx web-push generate-vapid-keys` once (or ask Claude to make them). This gives you a public and a private key.
- Claude key: https://console.anthropic.com > API Keys > Create key. Add a small amount of credit, and set a monthly spend limit under Limits.

### 4. Vercel (hosting)
1. Go to https://vercel.com, then **Add New > Project** and import the GitHub repo `abhios`. The framework is detected as Vite.
2. Under **Environment Variables**, add every line from `.env.example` with your real values:

| Name | Where it comes from |
|---|---|
| `VITE_SUPABASE_URL` | Supabase Project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key (secret) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google Cloud, step 2 |
| `ANTHROPIC_API_KEY` | Anthropic console |
| `VITE_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | step 3 |
| `VAPID_SUBJECT` | `mailto:` plus your email |
| `CRON_SECRET` | the same random string you put in schema.sql |
| `ALLOWED_EMAILS` | your Gmail. Only this account can sign in and use the API |

3. Click **Deploy**.

### 5. Your domain
1. In Vercel, open **Project > Settings > Domains** and add `yourdomain.com` and `www.yourdomain.com`.
2. At your registrar (GoDaddy, Hostinger, Namecheap and so on), add the two records Vercel shows. Usually these are:
   - `A` record, host `@`, value `76.76.21.21`
   - `CNAME` record, host `www`, value `cname.vercel-dns.com`
3. Wait 5 to 30 minutes. Vercel adds HTTPS automatically.

### 6. First sign-in
1. Open your domain, tap **Continue with Google** and allow calendar access.
2. Go to **Settings > Import backup** and pick `abhios-backup-2026-11-30.json` to bring over your settings from the old version.
3. On iPhone, open the site in Safari, tap **Share > Add to Home Screen**, open it from the home screen, then go to **Settings > Reminders > Turn on**. On Android or a laptop, use Chrome's **Install app** option.

---

## Run locally
```bash
npm install
cp .env.example .env.local   # fill in the VITE_ values
npm run dev                  # front end on http://localhost:5173
npx vercel dev               # front end + /api together
```

## How it fits together
- `src/main.js` holds the whole app UI. `src/platform.js` connects it to Supabase, `/api/claude`, `/api/calendar` and push.
- The `docs` table keeps one row per record (for example `todos/abc`, `days/2026-11-30`), with row-level security so each account can see only its own rows.
- `api/claude.js` uses Claude Opus 5.5 by default and Claude Haiku 5.5 for quick estimates. If Claude declines a request, the API automatically retries it on a fallback model. Each account is capped at `AI_DAILY_LIMIT` calls a day.
- `api/cron-reminders.js` is triggered by Supabase every 5 minutes. It sends a push 10 minutes before a timed to-do or a schedule block.
- Steps are entered by hand. Web apps can't read Apple Health or Google Fit.

## Telegram bot (optional)

Chat with your own private bot to log things ("spent 450 dinner", "call CA tomorrow !", "2 bottles", "sleeping" / "awake", "today", "done 1").

1. In Telegram, message **@BotFather**, send `/newbot`, pick a name and a username ending in `bot`. Copy the token.
2. Vercel → your project → Settings → Environment Variables → add `TELEGRAM_BOT_TOKEN` (Sensitive) for Production. Redeploy.
3. Open abhiOS → Settings → **Telegram bot** → **Connect**. Telegram opens; tap **Start**. Done.

The bot only answers the chat you connected. With `ANTHROPIC_API_KEY` set it understands free-form sentences; without it, it uses simple patterns.
Reminders and the 8 AM brief come from the same 5-minute cron as push reminders, so `CRON_SECRET` must be set in Vercel too.
