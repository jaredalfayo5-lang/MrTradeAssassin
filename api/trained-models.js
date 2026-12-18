module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'method_not_allowed' }); }
    const supabaseUrl = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return res.status(503).json({ error: 'model_registry_unavailable' });
    try {
        const response = await fetch(supabaseUrl + '/rest/v1/rpc/get_validated_training_models', {
            method: 'POST',
            headers: { apikey: anonKey, Authorization: 'Bearer ' + anonKey, 'Content-Type': 'application/json' },
            body: '{}',
        });
        const raw = await response.text();
        if (!response.ok) return res.status(502).json({ error: 'model_registry_request_failed' });
        let models; try { models = JSON.parse(raw); } catch { models = []; }
        return res.status(200).json({ models: Array.isArray(models) ? models : [] });
    } catch { return res.status(502).json({ error: 'model_registry_unreachable' }); }
}
