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

    // 1. GENERACIÓN DE IMAGEN NÍTIDA (FLUX.1-schnell)
    if (tipo === 'imagen') {
      const response = await fetch(
        "https://huggingface.co",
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
      "https://huggingface.co",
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
      throw new Error(`El servidor de video está ocupado o sin cuota gratuita: ${errTxt}`);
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
