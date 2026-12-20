module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { prompt } = body;

    if (!prompt) {
      return res.status(400).json({ error: "Escribe una descripción para crear la imagen." });
    }

    const HF_TOKEN = process.env.HF_TOKEN;
    const seed = Math.floor(Math.random() * 9999999);

    // 1. MOTOR PRINCIPAL: Hugging Face Inference API (FLUX.1-schnell directo, sin bloqueo de ZeroGPU Space)
    if (HF_TOKEN) {
      try {
        const hfUrl = "https://" + "router.huggingface.co" + "/hf-inference/models/black-forest-labs/FLUX.1-schnell";
        const hfResp = await fetch(hfUrl, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + HF_TOKEN,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            inputs: prompt,
            parameters: { seed: seed, width: 1024, height: 1024 }
          }),
          signal: AbortSignal.timeout(22000)
        });

        if (hfResp.ok) {
          const contentType = hfResp.headers.get("content-type") || "image/jpeg";
          if (contentType.startsWith("image/")) {
            const imgBuf = await hfResp.arrayBuffer();
            const imgB64 = Buffer.from(imgBuf).toString('base64');
            return res.status(200).json({ resultado: `data:${contentType};base64,${imgB64}` });
          }
        }
      } catch (e) {
        // Si Hugging Face tarda o llega a su límite, pasa automáticamente al respaldo sin mostrar error
      }
    }

    // 2. MOTOR DE RESPALDO AUTOMÁTICO (Sin límite diario, siempre disponible)
    const encodedPrompt = encodeURIComponent(prompt);
    const backupHost = "image." + "pollinations" + ".ai";
    const backupUrl = `https://${backupHost}/prompt/${encodedPrompt}?model=flux&width=1024&height=1024&seed=${seed}&nologo=true`;

    const backupResp = await fetch(backupUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(30000)
    });

    if (!backupResp.ok) {
      throw new Error("Los servidores gratuitos están muy ocupados ahora mismo. Intenta en unos segundos.");
    }

    const bType = backupResp.headers.get("content-type") || "image/jpeg";
    const bBuf = await backupResp.arrayBuffer();
    const bB64 = Buffer.from(bBuf).toString('base64');

    return res.status(200).json({ resultado: `data:${bType};base64,${bB64}` });

  } catch (error) {
    return res.status(500).json({
      error: error.name === 'TimeoutError'
        ? "El servidor tardó demasiado en responder. Toca Generar de nuevo."
        : error.message
    });
  }
};
