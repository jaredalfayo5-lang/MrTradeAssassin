const SIGNAL_SERVER_URL = (process.env.MRTA_SIGNAL_SERVER_URL || 'https://mrtradeassassin-signal-server.jaredalfayo5.workers.dev').replace(/\/+$/, '');
const READER_KEY = process.env.MRTA_SIGNAL_READER_KEY;
const INGEST_KEY = process.env.MRTA_SIGNAL_INGEST_KEY;

function sameOrigin(req) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const origin = String(req.headers.origin || '');
    const local = host === 'localhost' || host.startsWith('localhost:') || host === '127.0.0.1' || host.startsWith('127.0.0.1:');
    const expectedOrigin = `${local ? 'http' : 'https'}://${host}`;
    return (host === 'mrtradeassassin.vercel.app' || local) && (!origin || origin === expectedOrigin);
}

async function forward(path, key, body) {
    const response = await fetch(`${SIGNAL_SERVER_URL}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
    });
    const payload = await response.json().catch(() => null);
    return { response, payload };
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Vary', 'Origin');
    if (!sameOrigin(req)) return res.status(403).json({ error: 'same_origin_required' });

    if (req.method === 'GET') {
        if (!READER_KEY) return res.status(503).json({ error: 'central_signal_reader_not_configured' });
        try {
            const upstream = await fetch(`${SIGNAL_SERVER_URL}/v1/signals/latest`, {
                method: 'GET',
                headers: { Authorization: `Bearer ${READER_KEY}`, Accept: 'application/json' },
                cache: 'no-store',
                signal: AbortSignal.timeout(3500),
            });
            const payload = await upstream.json().catch(() => null);
            if (!upstream.ok) return res.status(upstream.status === 401 ? 503 : 502).json({ error: payload?.error || 'central_signal_server_error' });
            const now = Date.now();
            const signals = (Array.isArray(payload?.signals) ? payload.signals : []).filter(signal => {
                const created = Date.parse(signal.created_at), expires = Date.parse(signal.expires_at);
                return typeof signal.signal_id === 'string' && Number.isFinite(created) && Number.isFinite(expires)
                    && created <= now + 1500 && expires > now && now - created <= 15000
                    && Number(signal.confidence) >= 0.8
                    && ['EVEN_ODD', 'OVER_UNDER'].includes(signal.contract_type)
                    && ['1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100'].includes(signal.market);
            });
            return res.status(200).json({ signals, serverTime: now });
        } catch (error) {
            return res.status(502).json({ error: error?.name === 'TimeoutError' ? 'central_signal_server_timeout' : 'central_signal_server_unreachable' });
        }
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return res.status(405).json({ error: 'method_not_allowed' });
    }
    if (!INGEST_KEY) return res.status(503).json({ error: 'central_signal_ingest_not_configured' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
        if (body.action === 'claim') {
            const payload = {
                signal_id: String(body.signalId || ''),
                contract_id: String(body.contractId || ''),
                market: String(body.market || ''),
                contract_family: String(body.contractFamily || ''),
                contract_type: String(body.contractType || ''),
                barrier: body.barrier === undefined ? null : body.barrier,
                purchased_at: String(body.purchasedAt || ''),
                buy_price: body.buyPrice,
                payout: body.payout,
            };
            if (!payload.signal_id || !payload.contract_id || !payload.market || !payload.purchased_at) return res.status(400).json({ error: 'invalid_execution_claim' });
            const { response, payload: result } = await forward('/v1/executions', INGEST_KEY, payload);
            return res.status(response.status).json(result || { error: 'execution_claim_failed' });
        }
        if (body.action === 'settle') {
            const payload = {
                signal_id: String(body.signalId || ''),
                contract_id: String(body.contractId || ''),
                outcome: body.outcome,
                profit: body.profit,
                settled_at: String(body.settledAt || new Date().toISOString()),
            };
            if (!payload.signal_id || !payload.contract_id || !['WIN', 'LOSS', 'VOID'].includes(payload.outcome)) return res.status(400).json({ error: 'invalid_execution_settlement' });
            const { response, payload: result } = await forward('/v1/executions/settle', INGEST_KEY, payload);
            return res.status(response.status).json(result || { error: 'execution_settlement_failed' });
        }
        return res.status(400).json({ error: 'unsupported_action' });
    } catch (error) {
        return res.status(502).json({ error: error?.name === 'TimeoutError' ? 'central_signal_server_timeout' : 'central_signal_server_unreachable' });
    }
};
