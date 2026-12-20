module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { imagenBase64, prompt, tipo, accion, streamUrl, replica } = body;
    const HF_TOKEN = process.env.HF_TOKEN;

    if (!HF_TOKEN) return res.status(500).json({ error: "Falta configurar HF_TOKEN en Vercel." });

    // 1. CREAR IMAGEN HD (EXACTAMENTE COMO YA TE FUNCIONA)
    if (tipo === 'imagen') {
      const urlImg = "https://" + "black-forest-labs-flux-1-schnell" + ".hf.space/gradio_api/call/infer";
      const joinResp = await fetch(urlImg, {
        method: "POST",
        headers: { Authorization: "Bearer " + HF_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ data: [prompt, 0, true, 1024, 1024, 4] }),
        signal: AbortSignal.timeout(15000)
      });
      if (!joinResp.ok) throw new Error("Servidor FLUX ocupado (" + joinResp.status + "). Intenta de nuevo.");

      const { event_id } = await joinResp.json();
      const streamResp = await fetch(urlImg + "/" + event_id, {
        headers: { Authorization: "Bearer " + HF_TOKEN },
        signal: AbortSignal.timeout(45000)
      });
      const texto = await streamResp.text();
      if (texto.includes("exceeded your ZeroGPU")) throw new Error("Cuota diaria ZeroGPU agotada.");

      const matchUrl = texto.match(/"url":\s*"([^"]+\.(?:webp|png|jpg|jpeg)[^"]*)"/);
      if (!matchUrl) throw new Error("No se recibió la imagen. Intenta otra vez.");

            const imgResp = await fetch(matchUrl[1], { headers: { Authorization: "Bearer " + HF_TOKEN } });
      const imgBuf = await imgResp.arrayBuffer();
      const imgB64 = Buffer.from(imgBuf).toString('base64');
      return res.status(200).json({ resultado: "data:image/webp;base64," + imgB64 });

    }

    // 2. VIDEO: PASO A (INICIAR EN WAN 2.2 FAST CON /call)
    const spaceVid = "https://" + "zerogpu-aoti-wan2-2-fp8da-aoti-faster" + ".hf.space";
    const apiVid = spaceVid + "/gradio_api";

    if (accion === 'iniciar') {
      const base64Limpio = imagenBase64.split(',')[1];
      const imgBuffer = Buffer.from(base64Limpio, 'base64');
      const formData = new FormData();
      formData.append('files', new Blob([imgBuffer], { type: 'image/jpeg' }), 'foto.jpg');

      const uploadResp = await fetch(apiVid + "/upload", {
        method: "POST",
        headers: { Authorization: "Bearer " + HF_TOKEN },
        body: formData,
        signal: AbortSignal.timeout(15000)
      });
      if (!uploadResp.ok) throw new Error("No se pudo subir la foto (" + uploadResp.status + "). Intenta en unos segundos.");

      const rep = uploadResp.headers.get("x-proxied-replica") || "";
      const archivos = await uploadResp.json();
      const fileData = { path: archivos[0], meta: { _type: "gradio.FileData" } };

      const headersJoin = { Authorization: "Bearer " + HF_TOKEN, "Content-Type": "application/json" };
      if (rep) headersJoin["x-proxied-replica"] = rep;

      const joinResp = await fetch(apiVid + "/call/generate_video", {
        method: "POST",
        headers: headersJoin,
        body: JSON.stringify({
          data: [fileData, prompt || "natural realistic movement", 4, 1.0, 2.0, 42, true]
        }),
        signal: AbortSignal.timeout(15000)
      });

      if (!joinResp.ok) {
        const errTxt = await joinResp.text();
        throw new Error("Servidor de video ocupado (" + joinResp.status + "): " + errTxt.slice(0, 80));
      }

      const { event_id } = await joinResp.json();
      return res.status(200).json({
        streamUrl: apiVid + "/call/generate_video/" + event_id,
        replica: rep
      });
    }

    // 3. VIDEO: PASO B (LEER RESULTADO EN TRAMOS DE 25 SEGUNDOS)
    if (accion === 'revisar') {
      const headersRev = { Authorization: "Bearer " + HF_TOKEN };
      if (replica) headersRev["x-proxied-replica"] = replica;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      let texto = "";

      try {
        const resp = await fetch(streamUrl, { headers: headersRev, signal: controller.signal });
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          texto += decoder.decode(value, { stream: true });
          if (texto.includes("event: complete") || texto.includes("event: error") || texto.includes("exceeded your ZeroGPU")) {
            controller.abort();
            break;
          }
        }
      } catch (e) {
      } finally {
        clearTimeout(timer);
      }

      if (texto.includes("exceeded your ZeroGPU")) {
        return res.status(200).json({ estado: "error", error: "Agotaste tu cuota gratuita diaria de ZeroGPU en Hugging Face." });
      }
      if (texto.includes("event: error")) {
        return res.status(200).json({ estado: "error", error: "El servidor gratuito de video tuvo un fallo al procesar. Intenta con otra frase." });
      }

      const matchMp4 = texto.match(/"url":\s*"([^"]+\.mp4[^"]*)"/);
      if (matchMp4) {
        const vidResp = await fetch(matchMp4[1], { headers: headersRev });
        const vidBuf = await vidResp.arrayBuffer();
        const vidB64 = Buffer.from(vidBuf).toString('base64');
        return res.status(200).json({ estado: "listo", resultado: "data:video/mp4;base64," + vidB64 });
      }

      return res.status(200).json({ estado: "esperando" });
    }

  } catch (error) {
    return res.status(500).json({ error: error.name === 'TimeoutError' ? "El servidor tardó demasiado en responder. Intenta de nuevo." : error.message });
  }
};
