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

    // 1. CREAR IMAGEN HD GRATIS (Space ZeroGPU de FLUX.1-schnell)
    if (tipo === 'imagen') {
      const urlSpaceImg = "https://black-forest-labs-flux-1-schnell.hf.space";

      const joinResp = await fetch(urlSpaceImg + "/gradio_api/call/infer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${HF_TOKEN}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          data: [prompt, 0, true, 1024, 1024, 4]
        })
      });

      if (!joinResp.ok) {
        const err = await joinResp.text();
        throw new Error(`El servidor gratuito FLUX está ocupado: ${err}`);
      }

      const { event_id } = await joinResp.json();
      const streamResp = await fetch(urlSpaceImg + `/gradio_api/call/infer/${event_id}`, {
        headers: { Authorization: `Bearer ${HF_TOKEN}` }
      });
      const textoStream = await streamResp.text();

      const matchUrl = textoStream.match(/"url":\s*"([^"]+\.(?:webp|png|jpg|jpeg)[^"]*)"/);
      if (!matchUrl) {
        throw new Error("El servidor gratuito FLUX tardó demasiado o agotó tu cuota diaria de ZeroGPU.");
      }

      return res.status(200).json({ resultado: matchUrl[1] });
    }

    // 2. ANIMAR FOTO REAL GRATIS (Space ZeroGPU de AnimateLCM-SVD)
    const urlSpaceVid = "https://wangfuyun-animatelcm-svd.hf.space";
    const base64Limpio = imagenBase64.split(',')[1];
    const imgBuffer = Buffer.from(base64Limpio, 'base64');

    const formData = new FormData();
    formData.append('files', new Blob([imgBuffer], { type: 'image/jpeg' }), 'foto.jpg');

    const uploadResp = await fetch(urlSpaceVid + "/gradio_api/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${HF_TOKEN}` },
      body: formData
    });

    if (!uploadResp.ok) {
      throw new Error("No se pudo subir la foto al servidor de video. Intenta en unos segundos.");
    }
    const archivosSubidos = await uploadResp.json();
    const rutaRemota = archivosSubidos[0];

    const joinResp = await fetch(urlSpaceVid + "/gradio_api/call/video_gen", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${HF_TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        data: [
          { path: rutaRemota, meta: { _type: "gradio.FileData" } },
          42,
          true,
          4,
          6
        ]
      })
    });

    if (!joinResp.ok) {
      throw new Error("No se pudo iniciar la cola de video en ZeroGPU.");
    }
    const { event_id } = await joinResp.json();

    const streamResp = await fetch(urlSpaceVid + `/gradio_api/call/video_gen/${event_id}`, {
      headers: { Authorization: `Bearer ${HF_TOKEN}` }
    });
    const textoStream = await streamResp.text();

    const coincidencia = textoStream.match(/"url":\s*"([^"]+\.mp4[^"]*)"/);
    if (!coincidencia) {
      throw new Error("El servidor ZeroGPU tardó demasiado o está lleno. Vuelve a intentarlo.");
    }

    return res.status(200).json({ resultado: coincidencia[1] });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
