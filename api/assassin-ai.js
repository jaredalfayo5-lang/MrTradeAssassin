// Server-side AI signal validation for Assassin Super Bots.
// Cloudflare Workers AI is advisory only; model/risk gates remain authoritative.
const recentRequests = new Map();
const ALLOWED_BOTS = new Set(['over-under', 'even-odd', 'matches-differs', 'rise-fall']);
const ALLOWED_CONTRACTS = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF', 'CALL', 'PUT']);

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'method_not_allowed' });
    }

    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const origin = String(req.headers.origin || '');
    const isLocalHost = host === 'localhost' || host.startsWith('localhost:') ||
        host === '127.0.0.1' || host.startsWith('127.0.0.1:');
    if ((host !== 'mrtradeassassin.vercel.app' && !isLocalHost) ||
        origin !== `${isLocalHost ? 'http' : 'https'}://${host}`) {
        return res.status(403).json({ error: 'same_origin_required' });
    }

    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > 16000) {
        return res.status(413).json({ error: 'payload_too_large' });
    }

    const endpoint = String(process.env.CLOUDFLARE_MTA_AI_URL || '').replace(/\/+$/, '');
    const secret = process.env.CLOUDFLARE_MTA_AI_SECRET;
    if (!endpoint || !secret) {
        return res.status(503).json({ error: 'cloudflare_ai_unconfigured', message: 'Cloudflare AI connection is not configured in this deployment.' });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'invalid_json' }); }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Buffer.byteLength(JSON.stringify(body), 'utf8') > 16000) {
        return res.status(413).json({ error: 'payload_too_large' });
    }
    const { botId, symbol, market, contractType, barrier, score, analysis, recentQuotes } = body;
    if (!ALLOWED_BOTS.has(botId) || !ALLOWED_CONTRACTS.has(contractType) ||
        typeof symbol !== 'string' || !/^[A-Z0-9_]{2,20}$/.test(symbol) ||
        !Number.isFinite(Number(score)) || Number(score) < 0 || Number(score) > 100 ||
        typeof analysis !== 'string' || analysis.length > 1200 ||
        !Array.isArray(recentQuotes) || recentQuotes.length < 20 || recentQuotes.length > 80 ||
        !recentQuotes.every(value => Number.isFinite(Number(value)))) {
        return res.status(400).json({ error: 'invalid_signal_payload' });
    }

    const clientIp = String(req.headers['x-vercel-forwarded-for'] ||
        req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown')
        .split(',')[0].trim().slice(0, 64);
    const key = `${clientIp}:${botId}:${symbol}`;
    const now = Date.now();
    const last = recentRequests.get(key) || 0;
    if (now - last < 4000) {
        return res.status(429).json({ error: 'ai_rate_limited', retry_after_ms: 4000 - (now - last) });
    }
    recentRequests.set(key, now);
    if (recentRequests.size > 500) {
        for (const [requestKey, timestamp] of recentRequests) if (now - timestamp > 60000) recentRequests.delete(requestKey);
    }

    try {
        const upstream = await fetch(`${endpoint}/v1/analyze`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${secret}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                botId,
                symbol,
                market: String(market || symbol).slice(0, 80),
                contract: contractType,
                barrier: barrier === undefined ? null : String(barrier).slice(0, 8),
                indicators: {
                    quantitativeScore: Number(score),
                    scoreWarning: 'Heuristic ranking only; not a calibrated win probability.',
                    summary: analysis.slice(0, 1200),
                },
                marketData: recentQuotes.map(Number),
            }),
            signal: AbortSignal.timeout(4500),
        });
        const raw = await upstream.text();
        let result;
        try { result = JSON.parse(raw); } catch { result = null; }
        if (!upstream.ok) {
            return res.status(upstream.status === 503 ? 503 : 502).json({
                error: result?.error || 'cloudflare_ai_request_failed',
                message: result?.message || 'Cloudflare AI analysis is unavailable.',
                status: result?.status,
            });
        }

        const aiOutput = result?.result?.response ?? result?.result?.output ?? result?.result?.text ?? result?.result;
        let decision;
        try {
            decision = typeof aiOutput === 'string' ? JSON.parse(aiOutput) : aiOutput;
        } catch {
            const match = String(aiOutput || '').match(/\{[\s\S]*\}/);
            try { decision = match ? JSON.parse(match[0]) : null; } catch { decision = null; }
        }
        const approved = decision?.decision === 'BUY' || decision?.approve === true;
        if (!decision || (decision.decision !== 'BUY' && decision.decision !== 'HOLD' && typeof decision.approve !== 'boolean')) {
            return res.status(502).json({ error: 'invalid_ai_decision', message: 'Cloudflare AI did not return a valid decision.' });
        }
        return res.status(200).json({
            approve: approved,
            confidence: Math.max(0, Math.min(100, Math.round(Number(decision.confidence) || 0))),
            reason: String(decision.reason || 'No explanation returned.').slice(0, 280),
            model: result.model || '@cf/openai/gpt-oss-20b',
            advisoryOnly: true,
        });
    } catch (error) {
        return res.status(502).json({
            error: 'cloudflare_ai_unreachable',
            message: error?.name === 'TimeoutError' ? 'Cloudflare AI request timed out.' : 'Cloudflare AI could not be reached.',
        });
    }
};
