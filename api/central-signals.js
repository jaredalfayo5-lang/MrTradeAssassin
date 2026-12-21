const SIGNAL_SERVER_URL = (process.env.MRTA_SIGNAL_SERVER_URL || 'https://mrtradeassassin-signal-server.jaredalfayo5.workers.dev').replace(/\/+$/, '');
const READER_KEY = process.env.MRTA_SIGNAL_READER_KEY;

function sameOrigin(req) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const origin = String(req.headers.origin || '');
    const local = host === 'localhost' || host.startsWith('localhost:') || host === '127.0.0.1' || host.startsWith('127.0.0.1:');
    return (host === 'mrtradeassassin.vercel.app' || local) && origin === `${local ? 'http' : 'https'}://${host}`;
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Vary', 'Origin');
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'method_not_allowed' });
    }
    if (!sameOrigin(req)) return res.status(403).json({ error: 'same_origin_required' });
    if (!READER_KEY) return res.status(503).json({ error: 'central_signal_reader_not_configured' });

    try {
        const upstream = await fetch(`${SIGNAL_SERVER_URL}/v1/signals/latest`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${READER_KEY}`, Accept: 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(3500),
        });
        const payload = await upstream.json().catch(() => null);
        if (!upstream.ok) return res.status(upstream.status === 401 ? 503 : 502).json({
            error: payload?.error || 'central_signal_server_error',
            upstreamStatus: upstream.status,
        });
        const now = Date.now();
        const signals = (Array.isArray(payload?.signals) ? payload.signals : []).filter(signal => {
            const created = Date.parse(signal.created_at), expires = Date.parse(signal.expires_at);
            return typeof signal.signal_id === 'string'
                && Number.isFinite(created) && Number.isFinite(expires)
                && created <= now + 1500 && expires > now
                && now - created <= 15000
                && Number(signal.confidence) >= 0.8
                && ['EVEN_ODD', 'OVER_UNDER'].includes(signal.contract_type)
                && ['1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100'].includes(signal.market);
        });
        return res.status(200).json({ signals, serverTime: now });
    } catch (error) {
        return res.status(502).json({
            error: error?.name === 'TimeoutError' ? 'central_signal_server_timeout' : 'central_signal_server_unreachable',
        });
    }
};
