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
      const cfgResp = await fetch(urlSpaceImg + "/config", {
        headers: { Authorization: `Bearer ${HF_TOKEN}` }
      });
      const cfg = await cfgResp.json();
      const apiPrefix = cfg.api_prefix || "/gradio_api";
      const dep = cfg.dependencies.find(d => d.api_name === "infer") || cfg.dependencies[0];

      const sessionHash = "img" + Date.now();
      const joinResp = await fetch(urlSpaceImg + apiPrefix + "/queue/join", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${HF_TOKEN}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          data: [prompt, 0, true, 1024, 1024, 4],
          fn_index: dep.id ?? 0,
          session_hash: sessionHash
        })
      });

      if (!joinResp.ok) {
        throw new Error(`No se pudo entrar a la cola de FLUX: ${await joinResp.text()}`);
      }

      const streamResp = await fetch(`${urlSpaceImg}${apiPrefix}/queue/data?session_hash=${sessionHash}`, {
        headers: { Authorization: `Bearer ${HF_TOKEN}` }
      });
      const textoStream = await streamResp.text();

      if (textoStream.includes("exceeded your ZeroGPU")) {
        throw new Error("Agotaste tu cuota gratuita diaria de ZeroGPU en Hugging Face. Prueba con otro token hf_...");
      }

      const matchUrl = textoStream.match(/"url":\s*"([^"]+\.(?:webp|png|jpg|jpeg)[^"]*)"/);
      if (!matchUrl) {
        throw new Error("El servidor FLUX está muy ocupado. Intenta de nuevo en unos segundos.");
      }

      return res.status(200).json({ resultado: matchUrl[1] });
    }

    // 2. ANIMAR FOTO REAL CON TEXTO (Space ZeroGPU Wan 2.2 Fast)
    const urlSpaceVid = "https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space";
    const cfgResp = await fetch(urlSpaceVid + "/config", {
      headers: { Authorization: `Bearer ${HF_TOKEN}` }
    });
    if (!cfgResp.ok) {
      throw new Error("El servidor de video Wan 2.2 está reiniciando. Intenta en 1 minuto.");
    }
    const cfg = await cfgResp.json();
    const apiPrefix = cfg.api_prefix || "/gradio_api";
    const replica = cfgResp.headers.get("x-proxied-replica");

    const headersBase = { Authorization: `Bearer ${HF_TOKEN}` };
    if (replica) headersBase["x-proxied-replica"] = replica;

    const base64Limpio = imagenBase64.split(',')[1];
    const imgBuffer = Buffer.from(base64Limpio, 'base64');
    const formData = new FormData();
    formData.append('files', new Blob([imgBuffer], { type: 'image/jpeg' }), 'foto.jpg');

    const uploadResp = await fetch(urlSpaceVid + apiPrefix + "/upload", {
      method: "POST",
      headers: headersBase,
      body: formData
    });

    if (!uploadResp.ok) {
      throw new Error("No se pudo subir la foto al servidor Wan 2.2.");
    }
    const archivosSubidos = await uploadResp.json();
    const fileData = { path: archivosSubidos[0], meta: { _type: "gradio.FileData" } };

    const depVid = cfg.dependencies.find(d => d.api_name && d.api_name.includes("generate")) || cfg.dependencies[0];
    const sessionHash = "vid" + Date.now();

    const joinResp = await fetch(urlSpaceVid + apiPrefix + "/queue/join", {
      method: "POST",
      headers: { ...headersBase, "Content-Type": "application/json" },
      body: JSON.stringify({
        data: [fileData, prompt || "natural realistic movement", 4, 1.0, 2.0, 42, true],
        fn_index: depVid.id ?? 0,
        session_hash: sessionHash
      })
    });

    if (!joinResp.ok) {
      throw new Error(`Error al entrar en cola Wan 2.2: ${await joinResp.text()}`);
    }

    const streamResp = await fetch(`${urlSpaceVid}${apiPrefix}/queue/data?session_hash=${sessionHash}`, {
      headers: headersBase
    });
    const textoStream = await streamResp.text();

    if (textoStream.includes("exceeded your ZeroGPU")) {
      throw new Error("Tu token alcanzó el límite gratuito diario de ZeroGPU en Hugging Face.");
    }

    const coincidencia = textoStream.match(/"url":\s*"([^"]+\.mp4[^"]*)"/);
    if (!coincidencia) {
      throw new Error("El video tardó más de 60 segundos (límite gratuito de Vercel) o el servidor está lleno.");
    }

    return res.status(200).json({ resultado: coincidencia[1] });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
