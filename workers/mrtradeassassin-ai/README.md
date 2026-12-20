# MrTradeAssassin AI Worker

Source mirror for the deployed Cloudflare Worker `mrtradeassassin-ai`.

## Required bindings

- `AI`: Workers AI binding.
- `API_SECRET`: write-only secret shared with Vercel `CLOUDFLARE_MTA_AI_SECRET`.
- `AI_ENABLED`: keep false until free-tier eligibility, usage limits, and the actual inference budget are verified.

## Safety

- Only the production MrTradeAssassin origin is allowed for browser CORS.
- Server-to-server requests must carry the shared bearer secret.
- Requests are capped at 16 KB and validated against the four supported bot families and contract types.
- The model is advisory only. It cannot execute trades or override the Hybrid Engine validation and risk gates.
- This source file is not deployed automatically. Review and test it before publishing a new Worker version.
