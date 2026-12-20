# MrTradeAssassin AI Worker

Hardened source candidate for the deployed Cloudflare Worker `mrtradeassassin-ai`.

The source adds stricter request-size and payload validation. It is intentionally not deployed automatically; the live Worker remains unchanged until this candidate is reviewed and published.

## Required bindings

- `AI`: Workers AI binding.
- `API_SECRET`: write-only secret shared with Vercel `CLOUDFLARE_MTA_AI_SECRET`.
- `AI_ENABLED`: keep unset or false until free-tier eligibility, usage limits, and inference budget are verified.

## Safety

- Only the production MrTradeAssassin origin is allowed for browser CORS.
- Server-to-server requests must carry the shared bearer secret.
- Requests are capped at 16 KB and validated against the four supported bot families and contract types.
- The model is advisory only. It cannot execute trades or override Hybrid Engine validation and risk gates.
- The deployed Worker currently has no `AI_ENABLED` binding, so inference remains disabled. Do not enable it until cost and usage controls are confirmed.
