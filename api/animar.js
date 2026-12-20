module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { imagenBase64, prompt, tipo } = body;
    const HF_TOKEN = process.env.HF_TOKEN;

    if (!HF_TOKEN) return res.status(500).json({ error: "Falta configurar HF_TOKEN en Vercel." });

    // 1. CREAR IMAGEN HD GRATIS (FLUX.1-schnell)
    if (tipo === 'imagen') {
      const urlSpaceImg = "https://" + "black-forest-labs-flux-1-schnell" + ".hf.space";
      const cfgResp = await fetch(urlSpaceImg + "/config", { headers: { Authorization: "Bearer " + HF_TOKEN } });
      const cfg = await cfgResp.json();
      const pref = cfg.api_prefix || "/gradio_api";
      const dep = (cfg.dependencies && cfg.dependencies.find(d => d.api_name === "infer")) || cfg.dependencies[0];

      const sHash = "img" + Date.now();
      const joinResp = await fetch(urlSpaceImg + pref + "/queue/join", {
        method: "POST",
        headers: { Authorization: "Bearer " + HF_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ data: [prompt, 0, true, 1024, 1024, 4], fn_index: dep ? dep.id : 0, session_hash: sHash })
      });
      if (!joinResp.ok) throw new Error("Servidor FLUX lleno. Intenta en unos segundos.");

      const streamResp = await fetch(urlSpaceImg + pref + "/queue/data?session_hash=" + sHash, {
        headers: { Authorization: "Bearer " + HF_TOKEN }
      });
      const textoStream = await streamResp.text();
      if (textoStream.includes("exceeded your ZeroGPU")) throw new Error("Cuota diaria ZeroGPU agotada.");

      const matchUrl = textoStream.match(/"url":\s*"([^"]+\.(?:webp|png|jpg|jpeg)[^"]*)"/);
      if (!matchUrl) throw new Error("El servidor FLUX tardó demasiado. Intenta de nuevo.");

      return res.status(200).json({ resultado: matchUrl[1] });
    }

    // 2. SUBIR FOTO Y PREPARAR CONEXIÓN EN VIVO PARA VIDEO
    const urlSpaceVid = "https://" + "zerogpu-aoti-wan2-2-fp8da-aoti-faster" + ".hf.space";
    const cfgResp = await fetch(urlSpaceVid + "/config", { headers: { Authorization: "Bearer " + HF_TOKEN } });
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

    const uploadResp = await fetch(urlSpaceVid + pref + "/upload", { method: "POST", headers: headersBase, body: formData });
    if (!uploadResp.ok) throw new Error("No se pudo subir la foto.");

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
    if (!joinResp.ok) throw new Error("No se pudo entrar a la fila de video.");

    return res.status(200).json({
      streamUrl: urlSpaceVid + pref + "/queue/data?session_hash=" + sHash,
      token: HF_TOKEN
    });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
