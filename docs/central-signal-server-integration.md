# Central signal server integration

Assassin Super Bots now consume the independent Cloudflare signal server through the same-origin Vercel route `/api/central-signals`. The browser never receives the Cloudflare Bearer keys.

## Required Vercel environment variables

Set these on the `mrtradeassassin` Vercel project:

- `MRTA_SIGNAL_SERVER_URL`: `https://mrtradeassassin-signal-server.jaredalfayo5.workers.dev`
- `MRTA_SIGNAL_READER_KEY`: must match the Cloudflare Worker secret `SIGNAL_READER_KEY`
- `MRTA_SIGNAL_INGEST_KEY`: must match the Cloudflare Worker secret `SIGNAL_INGEST_KEY`

Use Vercel's Sensitive environment-variable type for both keys. Set the targets required by the deployment (Production, Preview, Development). Do not put either key in browser code, source control, chat, or a `.env` file committed to Git.

If the Worker secret values are not available to copy, generate two new independent values locally and set each exact value in both systems. On Windows PowerShell:

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$readerBytes = New-Object byte[] 48
$ingestBytes = New-Object byte[] 48
$rng.GetBytes($readerBytes)
$rng.GetBytes($ingestBytes)
$ReaderKey = ([BitConverter]::ToString($readerBytes)).Replace('-', '').ToLower()
$IngestKey = ([BitConverter]::ToString($ingestBytes)).Replace('-', '').ToLower()
$rng.Dispose()
$ReaderKey
$IngestKey
```

In Cloudflare, replace the Worker secrets named `SIGNAL_READER_KEY` and `SIGNAL_INGEST_KEY`. In Vercel, set `MRTA_SIGNAL_READER_KEY` and `MRTA_SIGNAL_INGEST_KEY` to the corresponding values. Never reverse the mapping.

## Safety and current scope

- The central server is the only signal authority for Assassin Super Bots.
- Only fresh, approved `EVEN_ODD` and `OVER_UNDER` signals are routed. Matches/Differs and Rise/Fall remain HOLD-only until their own server-side models pass independent validation.
- The existing demo-account check, stake cap, daily-loss protection, proposal break-even filter, and 1-tick contract duration remain in place.
- If the central endpoint, reader key, or signal is missing/stale, bots fail closed and do not fall back to internal predictors.
- The Worker resolves each published signal against the next market tick. Actual Deriv contract claims and settlements are stored separately in `signal_executions`.
- No changes in this branch are merged into `master` or deployed to the production MrTradeAssassin site.
