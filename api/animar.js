module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { imagenBase64, prompt, tipo, accion, sessionHash, apiPrefix, replica } = body;
    const HF_TOKEN = process.env.HF_TOKEN;

    if (!HF_TOKEN) {
      return res.status(500).json({ error: "Falta configurar HF_TOKEN en Vercel." });
    }
    if (tipo === 'imagen') {
      const urlSpaceImg = "https://" + "black-forest-labs-flux-1-schnell" + ".hf.space";
      const cfgResp = await fetch(urlSpaceImg + "/config", {
        headers: { Authorization: "Bearer " + HF_TOKEN }
      });
      if (!cfgResp.ok) throw new Error("El servidor FLUX está reiniciando. Intenta en 30 segundos.");
      const cfg = await cfgResp.json();
      const pref = cfg.api_prefix || "/gradio_api";
      const dep = (cfg.dependencies && cfg.dependencies.find(d => d.api_name === "infer")) || cfg.dependencies[0];

      const sHash = "img" + Date.now();
      const joinResp = await fetch(urlSpaceImg + pref + "/queue/join", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + HF_TOKEN,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          data: [prompt, 0, true, 1024, 1024, 4],
          fn_index: dep ? dep.id : 0,
          session_hash: sHash
        })
      });

      if (!joinResp.ok) throw new Error("El servidor de imágenes está lleno. Intenta de nuevo.");

      const streamResp = await fetch(urlSpaceImg + pref + "/queue/data?session_hash=" + sHash, {
        headers: { Authorization: "Bearer " + HF_TOKEN }
      });
      const textoStream = await streamResp.text();

      if (textoStream.includes("exceeded your ZeroGPU")) {
        throw new Error("Agotaste tu cuota gratuita diaria de ZeroGPU en Hugging Face.");
      }

      const matchUrl = textoStream.match(/"url":\s*"([^"]+\.(?:webp|png|jpg|jpeg)[^"]*)"/);
      if (!matchUrl) throw new Error("El servidor FLUX tardó demasiado. Intenta de nuevo.");

      return res.status(200).json({ resultado: matchUrl[1] });
    }
    const urlSpaceVid = "https://" + "zerogpu-aoti-wan2-2-fp8da-aoti-faster" + ".hf.space";

    if (accion === 'iniciar') {
      const cfgResp = await fetch(urlSpaceVid + "/config", {
        headers: { Authorization: "Bearer " + HF_TOKEN }
      });
      if (!cfgResp.ok) throw new Error("El servidor de video está reiniciando. Intenta en 1 minuto.");
      
      const cfg = await cfgResp.json();
      const pref = cfg.api_prefix || "/gradio_api";
      const rep = cfgResp.headers.get("x-proxied-replica") || "";

      const headersBase = { Authorization: "Bearer " + HF_TOKEN };
      if (rep) headersBase["x-proxied-replica"] = rep;

      const base64Limpio = imagenBase64.split(',')[1];
      const imgBuffer = Buffer.from(base64Limpio, 'base64');
      const formData = new FormData();
      formData.append('files', new Blob([imgBuffer], { type: 'image/jpeg' }), 'foto.jpg');

      const uploadResp = await fetch(urlSpaceVid + pref + "/upload", {
        method: "POST",
        headers: headersBase,
        body: formData
      });
      if (!uploadResp.ok) throw new Error("No se pudo subir la foto al servidor.");
      
      const archivosSubidos = await uploadResp.json();
      const fileData = { path: archivosSubidos[0], meta: { _type: "gradio.FileData" } };
      const depVid = (cfg.dependencies && cfg.dependencies.find(d => d.api_name && d.api_name.includes("generate"))) || cfg.dependencies[0];
      const sHash = "vid" + Date.now();

      const joinResp = await fetch(urlSpaceVid + pref + "/queue/join", {
        method: "POST",
        headers: Object.assign({}, headersBase, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          data: [fileData, prompt || "natural realistic movement", 4, 1.0, 2.0, 42, true],
          fn_index: depVid ? depVid.id : 0,
          session_hash: sHash
        })
      });
      if (!joinResp.ok) throw new Error("No se pudo iniciar la cola de video.");

      return res.status(200).json({ estado: "procesando", sessionHash: sHash, apiPrefix: pref, replica: rep });
    }

    if (accion === 'revisar') {
      const headersBase = { Authorization: "Bearer " + HF_TOKEN };
      if (replica) headersBase["x-proxied-replica"] = replica;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);

      let textoStream = "";
      try {
        const streamResp = await fetch(urlSpaceVid + apiPrefix + "/queue/data?session_hash=" + sessionHash, {
          headers: headersBase,
          signal: controller.signal
        });
        const reader = streamResp.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          textoStream += decoder.decode(value, { stream: true });
          if (textoStream.includes("process_completed") || textoStream.includes("exceeded your ZeroGPU")) {
            controller.abort();
            break;
          }
        }
      } catch (e) {
      } finally {
        clearTimeout(timeout);
      }

      if (textoStream.includes("exceeded your ZeroGPU")) {
        return res.status(200).json({ estado: "error", error: "Agotaste tu cuota gratuita diaria de ZeroGPU en Hugging Face." });
      }

      const coincidencia = textoStream.match(/"url":\s*"([^"]+\.mp4[^"]*)"/);
      if (coincidencia) {
        return res.status(200).json({ estado: "listo", resultado: coincidencia[1] });
      }

      return res.status(200).json({ estado: "procesando" });
    }

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
