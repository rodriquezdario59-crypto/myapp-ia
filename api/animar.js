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

    // 1. GENERACIÓN DE IMAGEN HD (Ruta oficial actual de Hugging Face Router)
    if (tipo === 'imagen') {
      const endpoints = [
        {
          url: base + "/hf-inference/models/stabilityai/stable-diffusion-3-medium-diffusers",
          body: { inputs: prompt },
          tipoRespuesta: "bytes"
        },
        {
          url: base + "/fal-ai/fal-ai/flux/schnell",
          body: { prompt: prompt, image_size: "square_hd" },
          tipoRespuesta: "json_url"
        },
        {
          url: base + "/nebius/v1/images/generations",
          body: { model: "black-forest-labs/FLUX.1-dev", prompt: prompt, response_format: "b64_json" },
          tipoRespuesta: "json_b64"
        }
      ];

      let ultimoError = "";
      for (const ep of endpoints) {
        const response = await fetch(ep.url, {
          headers: {
            Authorization: `Bearer ${HF_TOKEN}`,
            "Content-Type": "application/json",
          },
          method: "POST",
          body: JSON.stringify(ep.body),
        });

        if (response.ok) {
          if (ep.tipoRespuesta === "bytes") {
            const buffer = await response.arrayBuffer();
            const base64Img = Buffer.from(buffer).toString('base64');
            return res.status(200).json({ resultado: `data:image/jpeg;base64,${base64Img}` });
          } else if (ep.tipoRespuesta === "json_b64") {
            const json = await response.json();
            const b64 = json.data?.[0]?.b64_json;
            if (b64) return res.status(200).json({ resultado: `data:image/jpeg;base64,${b64}` });
          } else if (ep.tipoRespuesta === "json_url") {
            const json = await response.json();
            const imgUrl = json.images?.[0]?.url || json.url;
            if (imgUrl) return res.status(200).json({ resultado: imgUrl });
          }
        } else {
          ultimoError = await response.text();
        }
      }
      throw new Error(`No se pudo generar imagen: ${ultimoError}`);
    }

    // 2. ANIMACIÓN REAL DE FOTO A VIDEO (Hugging Face ZeroGPU Space)
    const spaceUrl = "https://wangfuyun-animatelcm-svd.hf.space";
    const base64Limpio = imagenBase64.split(',')[1];
    const imgBuffer = Buffer.from(base64Limpio, 'base64');

    const formData = new FormData();
    formData.append('files', new Blob([imgBuffer], { type: 'image/jpeg' }), 'foto.jpg');

    const uploadResp = await fetch(spaceUrl + "/gradio_api/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${HF_TOKEN}` },
      body: formData
    });

    if (!uploadResp.ok) {
      throw new Error("El servidor gratuito de video está saturado. Intenta de nuevo en unos segundos.");
    }
    const archivosSubidos = await uploadResp.json();
    const rutaRemota = archivosSubidos[0];

    const joinResp = await fetch(spaceUrl + "/gradio_api/call/video_gen", {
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

    const streamResp = await fetch(spaceUrl + `/gradio_api/call/video_gen/${event_id}`, {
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
