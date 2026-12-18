// Daily server-side collection of Deriv historical ticks for offline AI training.
module.exports.config = { maxDuration: 60 };

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "unauthorized" });
  }

  const collectorUrl = process.env.TRAINING_COLLECTOR_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!collectorUrl || !anonKey) {
    return res.status(503).json({ error: "training_collector_not_configured" });
  }

  try {
    const upstream = await fetch(collectorUrl, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    const body = await upstream.text();
    let result;
    try { result = JSON.parse(body); } catch { result = { message: body.slice(0, 500) }; }
    return res.status(upstream.status).json(result);
  } catch (error) {
    return res.status(502).json({
      error: "collector_unreachable",
      message: String(error).slice(0, 300),
    });
  }
};
