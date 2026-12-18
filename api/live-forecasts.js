// Forecast writes now run through the authenticated Supabase Edge Function.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Allow', 'POST');
  return res.status(410).json({ error: 'endpoint_moved', endpoint: 'Supabase Edge Function: live-forecast-recorder' });
};
