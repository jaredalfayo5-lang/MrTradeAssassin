// Server-side AI signal validation for Assassin Super Bots.
// Uses Vercel OIDC in deployments; no provider secret is exposed to the browser.
const MODEL = process.env.AI_GATEWAY_MODEL || 'alibaba/qwen3.5-flash';
const recentRequests = new Map();
const ALLOWED_BOTS = new Set(['over-under', 'even-odd', 'matches-differs', 'rise-fall']);
const ALLOWED_CONTRACTS = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF', 'CALL', 'PUT']);

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'method_not_allowed' });
    }

    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const origin = String(req.headers.origin || '');
    if (!host || origin !== `https://${host}`) {
        return res.status(403).json({ error: 'same_origin_required' });
    }

    const token = process.env.VERCEL_OIDC_TOKEN;
    if (!token) {
        return res.status(503).json({ error: 'ai_gateway_unavailable', message: 'Vercel AI Gateway OIDC is not available in this deployment.' });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'invalid_json' }); }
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

    const key = `${botId}:${symbol}`;
    const now = Date.now();
    const last = recentRequests.get(key) || 0;
    if (now - last < 4000) {
        return res.status(429).json({ error: 'ai_rate_limited', retry_after_ms: 4000 - (now - last) });
    }
    recentRequests.set(key, now);
    if (recentRequests.size > 500) {
        for (const [requestKey, timestamp] of recentRequests) if (now - timestamp > 60000) recentRequests.delete(requestKey);
    }

    const prompt = {
        bot: botId,
        market: String(market || symbol).slice(0, 80),
        symbol,
        proposed_contract: contractType,
        barrier: barrier === undefined ? null : String(barrier).slice(0, 8),
        quantitative_score: Number(score),
        score_warning: 'This score is a heuristic ranking, not a calibrated win probability.',
        indicator_summary: analysis,
        recent_quotes: recentQuotes.map(Number),
        task: 'Independently review whether this proposed contract is coherent with the supplied recent market data and strategy family. Treat random digit outcomes as noisy; do not claim predictability. Reject weak, contradictory, or insufficient evidence. Return JSON only with keys approve (boolean), confidence (integer 0-100 describing confidence in the quality of this signal review, not win probability), reason (short string).',
    };

    try {
        const upstream = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: MODEL,
                messages: [
                    { role: 'system', content: 'You are a conservative quantitative trading risk filter. You do not predict guaranteed outcomes, do not invent missing indicators, and prefer HOLD when evidence is weak. Follow the requested JSON schema exactly.' },
                    { role: 'user', content: JSON.stringify(prompt) },
                ],
                temperature: 0.1,
                max_tokens: 180,
            }),
        });
        const raw = await upstream.text();
        let result;
        try { result = JSON.parse(raw); } catch { result = null; }
        if (!upstream.ok) {
            return res.status(upstream.status >= 500 ? 502 : upstream.status).json({
                error: 'ai_gateway_request_failed',
                message: result?.error?.message || result?.message || 'AI Gateway request failed.',
            });
        }
        const content = result?.choices?.[0]?.message?.content;
        let decision;
        try {
            decision = typeof content === 'string' ? JSON.parse(content) : content;
        } catch {
            const match = String(content || '').match(/\{[\s\S]*\}/);
            try { decision = match ? JSON.parse(match[0]) : null; } catch { decision = null; }
        }
        if (!decision || typeof decision.approve !== 'boolean') {
            return res.status(502).json({ error: 'invalid_ai_decision', message: 'AI model did not return a valid decision.' });
        }
        return res.status(200).json({
            approve: decision.approve,
            confidence: Math.max(0, Math.min(100, Math.round(Number(decision.confidence) || 0))),
            reason: String(decision.reason || 'No explanation returned.').slice(0, 280),
            model: MODEL,
        });
    } catch {
        return res.status(502).json({ error: 'ai_gateway_unreachable', message: 'AI Gateway could not be reached.' });
    }
};
