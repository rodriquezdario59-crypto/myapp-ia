export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const { imagenBase64, prompt, tipo } = req.body;
    const HF_TOKEN = process.env.HF_TOKEN;

    if (!HF_TOKEN) {
      return res.status(500).json({ error: "Falta configurar HF_TOKEN en Vercel." });
    }

    const base = "https://router.huggingface.co";

    // 1. GENERACIÓN DE IMAGEN NÍTIDA (FLUX.1-schnell)
    if (tipo === 'imagen') {
      const response = await fetch(
        base + "/hf-inference/models/black-forest-labs/FLUX.1-schnell",
        {
          headers: {
            Authorization: `Bearer ${HF_TOKEN}`,
            "Content-Type": "application/json",
          },
          method: "POST",
          body: JSON.stringify({ inputs: prompt }),
        }
      );

      if (!response.ok) {
        const errTxt = await response.text();
        throw new Error(`Error del motor de imagen: ${errTxt}`);
      }

      const buffer = await response.arrayBuffer();
      const base64Img = Buffer.from(buffer).toString('base64');
      return res.status(200).json({ resultado: `data:image/jpeg;base64,${base64Img}` });
    }

    // 2. ANIMACIÓN REAL DE FOTO A VIDEO (Image-to-Video)
    const response = await fetch(
      base + "/fal-ai/fal-ai/wan-i2v",
      {
        headers: {
          Authorization: `Bearer ${HF_TOKEN}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        body: JSON.stringify({
          image_url: imagenBase64,
          prompt: prompt || "natural realistic movement, smooth cinematic motion",
        }),
      }
    );

    if (!response.ok) {
      const errTxt = await response.text();
      throw new Error(`Error en motor de video: ${errTxt}`);
    }

    const data = await response.json();
    const videoUrl = data.video?.url || data.url || (Array.isArray(data) && data[0]?.url);

    if (!videoUrl) {
      throw new Error("No se recibió el enlace del video generado.");
    }

    return res.status(200).json({ resultado: videoUrl });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
