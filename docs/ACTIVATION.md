# Activating Northvale

Everything starts in **test mode**. You switch on one real capability at a time, after checking it.
Nothing below spends money until the step that says so.

## 1. Accounts and keys you need

| Purpose | Account | What to put in settings | Cost / notes |
|---|---|---|---|
| Hosting (web + worker + database) | Render (or Railway / Fly.io) | Connect the GitHub repo; `render.yaml` sets up all three | Paid monthly; check current pricing |
| Owner login | none | `ADMIN_PASSWORD_HASH`, `ADMIN_TOTP_SECRET` from `npm run admin:mfa -- '<password>'` | Add the secret to an authenticator app |
| Product catalogue + fulfilment | **CJdropshipping** (free account) | `CJ_API_KEY` (CJ dashboard → Authorization → API) | You pay CJ per order from a CJ balance you top up yourself |
| AI research review, copywriting, support | **Anthropic Console** (console.anthropic.com) | `ANTHROPIC_API_KEY` | Pay per use; set a monthly spend limit in the Console |
| Search-demand data (optional) | **Google Trends API alpha** (apply at developers.google.com/search/apis/trends) | `GOOGLE_TRENDS_API_KEY`, `GOOGLE_TRENDS_ENDPOINT` | Free alpha, access by application |
| Print-on-demand (optional, later) | Printful or Printify | API token | Adapter not built yet |
| Payments (phase 3) | Stripe, PayPal Business | Added in phase 3 | Needs a registered business + business bank account |
| Email (phase 6) | Postmark or Resend + your domain | `EMAIL_PROVIDER_KEY` | Needed before real customers |

**You don't need "plugins".** Popular products come from the research agent: it searches the CJ catalogue for your
category keywords, ranks results by how many stores sell them, adds Google Trends demand when connected, screens out
risky items, scores margin/shipping/quality, and lists the winners (or asks you). Amazon best-seller data is not used:
Amazon's API is limited to affiliates with recent qualifying sales, and scraping it breaks their terms. TikTok has no
public product-trend API; trending items there usually show up in CJ's listing counts quickly.

## 2. Deploy (still test mode)

1. Connect GitHub to Render → **New → Blueprint** → pick the `northvale` repo. Render reads `render.yaml`.
2. Enter the secret values when Render asks (owner login, `OWNER_EMAIL`; leave the others blank for now).
3. After the first deploy, open a Render shell on the web service and run `npm run db:seed` once (sample data).
4. Visit `https://<your-app>.onrender.com/admin`, sign in with password + authenticator code.
5. Add your domain in Render when you have one.

## 3. Turn on real product research (no spending)

1. Add `CJ_API_KEY` and `ANTHROPIC_API_KEY` to both services in Render.
2. Dashboard → Product research → check both show **Connected**.
3. Set research to live data: for now run in a Render shell:
   `psql $DATABASE_URL -c "INSERT INTO settings (key,value) VALUES ('research','{\"liveData\":true,\"autoListEnabled\":false}') ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value"`
   (a dashboard switch arrives with phase 10). Auto-listing stays **off** so every product waits for you.
4. Click **Run research now**. Review candidates. Approve the CJ supplier only once you are happy with what it finds.
5. Order one or two samples from CJ yourself to check quality before listing for real.

## 4. Later switches (each needs your explicit approval)

- **Supplier orders live**: after payments are live and you've topped up a small CJ balance. Keep the daily supplier limit low at first.
- **Payments live**: phase 3 (Stripe/PayPal verification).
- **Auto-listing**: once you trust the research results, enable it with a daily cap.
- **Advertising**: phase 7, with daily and monthly budgets.

The emergency pause on the dashboard stops new orders, supplier spending and ads instantly.
