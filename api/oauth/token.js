// Vercel serverless endpoint for Deriv OAuth 2.0 PKCE token exchange.
// Tokens and authorization codes are never written to logs.
module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'method_not_allowed', error_description: 'Use POST.' });
    }

    const clientId = process.env.CLIENT_ID || process.env.APP_ID;
    if (!clientId) {
        return res.status(500).json({
            error: 'server_configuration_error',
            error_description: 'Deriv OAuth client ID is not configured on the server.',
        });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch {
            return res.status(400).json({ error: 'invalid_request', error_description: 'Invalid JSON body.' });
        }
    }

    const code = typeof body.code === 'string' ? body.code : '';
    const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
    const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';

    if (!code || code.length > 2048 || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier) ||
        !redirectUri || redirectUri.length > 2048) {
        return res.status(400).json({
            error: 'invalid_request',
            error_description: 'Authorization code, PKCE verifier and redirect URI are required.',
        });
    }

    let callback;
    try {
        callback = new URL(redirectUri);
    } catch {
        return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Invalid redirect URI.' });
    }

    const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const isLocalHost = requestHost === 'localhost' || requestHost.startsWith('localhost:') ||
        requestHost === '127.0.0.1' || requestHost.startsWith('127.0.0.1:');
    const isProductionHost = requestHost === 'mrtradeassassin.vercel.app';
    const requestOrigin = requestHost ? (isLocalHost ? 'http://' : 'https://') + requestHost : '';
    const requestOriginHeader = String(req.headers.origin || '');
    if ((!isProductionHost && !isLocalHost) || callback.origin !== requestOrigin ||
        requestOriginHeader !== callback.origin || callback.username || callback.password ||
        callback.hash || (callback.protocol !== 'https:' && callback.hostname !== 'localhost' && callback.hostname !== '127.0.0.1')) {
        return res.status(400).json({
            error: 'invalid_redirect_uri',
            error_description: 'Redirect URI must match the current MrTradeAssassin site origin.',
        });
    }

    const isProduction = callback.hostname === 'mrtradeassassin.vercel.app';
    const oauthBase = isProduction ? 'https://auth.deriv.com/oauth2/' : 'https://staging-auth.deriv.com/oauth2/';

    const tokenBody = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: callback.origin,
        code_verifier: codeVerifier,
    });

    try {
        const upstream = await fetch(oauthBase + 'token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenBody.toString(),
        });

        const raw = await upstream.text();
        let payload;
        try { payload = JSON.parse(raw); } catch {
            payload = {
                error: 'invalid_token_response',
                error_description: 'Deriv returned an unreadable token response.',
            };
        }

        return res.status(upstream.status).json(payload);
    } catch {
        return res.status(502).json({
            error: 'deriv_unavailable',
            error_description: 'Could not reach Deriv authentication. Please retry.',
        });
    }
};
