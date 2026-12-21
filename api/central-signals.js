// Server-side bridge to the independent canonical signal service.
const SIGNAL_SERVER_URL = 'https://mrtradeassassin-signal-server.jaredalfayo5.workers.dev';
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Vary', 'Origin');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'method_not_allowed' }); }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '');
  const local = host === 'localhost' || host.startsWith('localhost:') || host === '127.0.0.1' || host.startsWith('127.0.0.1:');
  const allowedLocalOrigin = origin === 'http://' + host || origin === 'https://' + host;
  const expectedOrigin = 'https://' + host;
  if ((!local && host !== 'mrtradeassassin.vercel.app' && !(host.startsWith('mrtradeassassin-') && host.endsWith('-jaredalfayo5-langs-projects.vercel.app'))) || (origin && (local ? !allowedLocalOrigin : origin !== expectedOrigin))) return res.status(403).json({ error: 'same_origin_required' });
  const key = process.env.SIGNAL_SERVER_READER_KEY;
  if (!key) return res.status(503).json({ error: 'signal_server_not_configured' });
  const market = String(req.query?.market || '');
  if (!/^(1HZ(10|15|25|30|50|75|90|100)V|R_(10|25|50|75|100))$/.test(market)) return res.status(400).json({ error: 'invalid_market' });
  try {
    const upstream = await fetch(SIGNAL_SERVER_URL + '/v1/signals/latest', {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (!upstream.ok) return res.status(upstream.status === 401 ? 502 : 503).json({ error: 'signal_server_unavailable' });
    const payload = await upstream.json();
    const now = Date.now();
    const signals = (Array.isArray(payload?.signals) ? payload.signals : [])
      .filter(s => s.market === market && s.status === 'APPROVED' && Date.parse(s.expires_at) > now)
      .slice(0, 10);
    return res.status(200).json({ signals, source: 'mrtradeassassin-signal-server', serverTime: now });
  } catch (error) {
    return res.status(503).json({ error: error?.name === 'TimeoutError' ? 'signal_server_timeout' : 'signal_server_unreachable' });
  }
};
