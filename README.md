# Northvale — automated Canadian e-commerce platform

**Status: Phases 1–2 complete, running in TEST MODE.** See [docs/ACTIVATION.md](docs/ACTIVATION.md) to deploy and activate.

 No real payments, supplier purchases, emails or ad spend happen.
Everything that touches money goes through simulators until the owner verifies accounts and switches modes.

## What works today (real, tested)
| Area | State |
|---|---|
| Storefront: home, categories, product pages, cart, checkout, FAQ, About, Contact, policies, mobile layout | Working |
| Customer accounts (scrypt passwords, rate-limited login), guest checkout, order tracking portal, returns portal | Working |
| Canadian tax by province (GST/HST, optional PST/QST registrations), postal-code validation, CAD | Working |
| Deterministic order workflow: payment verify → fraud check → address → spend limits → live supplier stock/price check → supplier order → tracking → delivery → follow-up | Working against simulated suppliers |
| Duplicate protection: one order per checkout key, one successful payment per order (DB constraint), one supplier order per order+supplier, idempotent refunds, webhook replay table | Working |
| Inventory sync: out-of-stock pauses sales, alternate identical-item supplier used automatically, restock emails to opted-in customers, supplier outage handling | Working |
| Pricing engine: cost + shipping + duties + fees + returns reserve + ad cost → target margin; max price change cap; auto-pause below minimum margin | Working |
| Refunds: auto within owner's limit, owner approval above it | Working |
| Owner dashboard: KPIs (gross vs net vs tax owed vs awaiting payout), approvals, alerts, limits, activity log, **emergency pause**, password + TOTP MFA | Working |
| Background worker (runs without the dashboard open), transactional outbox for email/push | Working (emails simulated) |
| Audit log of every automated action | Working |

## Demonstration only / not built yet
- Payments: **simulated**. Stripe/PayPal live adapters are Phase 3.
- Suppliers: **simulated** by default. A real CJdropshipping adapter exists (catalogue, stock, shipping quotes, orders, tracking) but is untested against the live API until a key is added; endpoints marked VERIFY in `src/lib/adapters/suppliers/cj.ts` must be checked on first connection. Printful/Printify not built.
- Products and images are **samples** (marked as such on the site).
- Email/push delivery: recorded as "simulated" until an email provider key is set (Phase 6).
- Product research agent + merchandising (Phase 2): **working** on simulated market data; deterministic compliance screen and scoring, optional Claude risk review and copywriting (needs `ANTHROPIC_API_KEY`), auto-listing within owner rules, discontinue recommendations. Google Trends adapter waits for alpha access.
- AI support chat, marketing, business manager: Phases 6, 7, 9.
- Policies are drafts for legal review.

## Run locally
```bash
docker compose up -d            # or use any PostgreSQL 14+
cp .env.example .env.local      # then fill ADMIN_* using the next command
npm install
npm run admin:mfa -- 'a-long-owner-password'   # paste output into .env.local, add secret to your authenticator app
npm run db:migrate && npm run db:seed
npm run dev                     # storefront at http://localhost:3000, owner dashboard at /admin
npm run worker                  # in a second terminal: background automation
npm test                        # 28 scenario tests (uses database northvale_test)
```
Tests need a database named `northvale_test` (or set `TEST_DATABASE_URL`). They wipe it each run.

## Architecture
- `src/lib/engine/` — deterministic business logic (orders, inventory, pricing, tax). No LLM calls.
- `src/lib/adapters/` — payment and supplier integrations behind interfaces; simulators for test mode.
- `src/lib/controls.ts` — owner settings, limits, emergency pause. Agents can read, never write.
- `scripts/worker.ts` — scheduled jobs: fulfilment, tracking, inventory sync, outbox.
- `db/schema.sql` — PostgreSQL schema. Money in integer cents (CAD).
- LLM agents (later phases) will only propose actions through the approvals table or call these engines within limits.
