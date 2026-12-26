/* U²-NetP runs only after a user requests background removal. No image leaves the browser. */
let sessionPromise;
const SIZE = 320;

async function session() {
  if (!sessionPromise) sessionPromise = (async () => {
    importScripts(new URL('assets/ort/ort.wasm.min.js', self.location.href).href);
    if (!self.ort?.InferenceSession) throw new Error('O processador de imagens não foi carregado.');
    self.ort.env.wasm.wasmPaths = new URL('assets/ort/', self.location.href).href;
    self.ort.env.wasm.numThreads = 1;
    const model = new URL('assets/models/u2netp.onnx', self.location.href).href;
    return self.ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  })().catch(error => { sessionPromise = null; throw error; });
  return sessionPromise;
}

self.onmessage = async event => {
  const { id, pixels } = event.data || {};
  try {
    if (!(pixels instanceof Uint8ClampedArray) || pixels.length !== SIZE * SIZE * 4)
      throw new Error('A imagem enviada ao processador é inválida.');
    const network = await session();
    const plane = SIZE * SIZE;
    const input = new Float32Array(plane * 3);
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    for (let i = 0; i < plane; i++) {
      for (let channel = 0; channel < 3; channel++)
        input[channel * plane + i] = (pixels[i * 4 + channel] / 255 - mean[channel]) / std[channel];
    }
    const tensor = new self.ort.Tensor('float32', input, [1, 3, SIZE, SIZE]);
    const result = await network.run({ [network.inputNames[0]]: tensor });
    const output = result[network.outputNames[0]].data;
    if (output.length < plane) throw new Error('O modelo retornou uma máscara incompleta.');
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < plane; i++) {
      const value = output[i];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (!Number.isFinite(low) || !Number.isFinite(high) || high - low < 1e-6)
      throw new Error('O modelo não conseguiu distinguir o objeto do fundo.');
    const mask = new Uint8ClampedArray(plane);
    // Preserve low-confidence edges and thin equipment details for manual review.
    for (let i = 0; i < plane; i++) {
      const confidence = Math.max(0, Math.min(1, (output[i] - low) / (high - low)));
      mask[i] = Math.round(255 * Math.pow(confidence, 0.7));
    }
    self.postMessage({ id, mask }, [mask.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error?.message || 'Falha ao processar a imagem.' });
  }
};
