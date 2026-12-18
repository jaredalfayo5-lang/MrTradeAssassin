// Records predictions from an already-approved Hybrid Engine model.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method_not_allowed' }); }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ error: 'forecast_ledger_not_configured' });
  const body = req.body || {};
  const symbols = new Set(['1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100']);
  const families = new Set(['rise-fall','over-under','even-odd','matches-differs']);
  const probabilities = Array.isArray(body.probabilities) ? body.probabilities.map(Number) : [];
  const classes = body.contractType === 'matches-differs' ? 10 : 2;
  if (!symbols.has(body.symbol) || !families.has(body.contractType) ||
      typeof body.predictionKey !== 'string' || body.predictionKey.length < 8 || body.predictionKey.length > 300 ||
      typeof body.modelVersion !== 'string' || body.modelVersion.length > 100 ||
      !Number.isSafeInteger(body.issuedEpoch) || !Number.isFinite(Number(body.issueQuote)) || Number(body.issueQuote) <= 0 ||
      !Number.isInteger(body.horizonTicks) || body.horizonTicks !== (body.contractType === 'rise-fall' ? 5 : 1) ||
      !Number.isInteger(body.decimals) || body.decimals < 0 || body.decimals > 10 ||
      !Number.isInteger(body.predictedClass) || body.predictedClass < 0 || body.predictedClass >= classes ||
      probabilities.length !== classes || probabilities.some(p => !Number.isFinite(p) || p < 0 || p > 1) ||
      Math.abs(probabilities.reduce((a,b) => a+b,0)-1) > 0.002) {
    return res.status(400).json({ error: 'invalid_forecast_payload' });
  }
  try {
    const response = await fetch(url + '/rest/v1/rpc/record_live_model_forecast', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_prediction_key: body.predictionKey, p_symbol: body.symbol, p_contract_type: body.contractType,
        p_model_version: body.modelVersion, p_issued_epoch: body.issuedEpoch, p_issue_quote: body.issueQuote,
        p_horizon_ticks: body.horizonTicks, p_decimals: body.decimals,
        p_predicted_class: body.predictedClass, p_probabilities: probabilities
      })
    });
    const text = await response.text();
    if (!response.ok) return res.status(response.status === 400 ? 400 : 502).json({ error: 'forecast_record_failed', detail: text.slice(0, 200) });
    return res.status(202).json({ recorded: true });
  } catch {
    return res.status(502).json({ error: 'forecast_ledger_unavailable' });
  }
};
