/**
 * Segmentação de pessoa em tempo real usando MediaPipe ImageSegmenter (selfie_segmenter_landscape).
 * Recorta apenas a pessoa da webcam para renderizar sobre fundo preto puro no Canvas 2D.
 */

const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class PersonSegmenter {
  constructor() {
    this.segmenter = null;
    this.lastVideoTime = -1;
    this.hasMask = false;

    // Canvas pequeno para a máscara de alpha
    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d');
    this.maskImageData = null;
    this.smoothBuffer = null;

    // Canvas intermediário para compor vídeo + máscara sem afetar o fundo do palco
    this.personCanvas = document.createElement('canvas');
    this.personCtx = this.personCanvas.getContext('2d');
  }

  async init(onStatus) {
    if (this.segmenter) return;

    onStatus?.('Carregando recorte de fundo (Selfie Segmenter)...');
    const visionModule = await import(TASKS_VISION_CDN);
    const { FilesetResolver, ImageSegmenter } = visionModule;

    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);

    const options = {
      baseOptions: {
        modelAssetPath: SEGMENTER_MODEL_URL,
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    };

    try {
      this.segmenter = await ImageSegmenter.createFromOptions(vision, options);
    } catch {
      this.segmenter = await ImageSegmenter.createFromOptions(vision, {
        ...options,
        baseOptions: {
          modelAssetPath: SEGMENTER_MODEL_URL,
          delegate: 'CPU',
        },
      });
    }
  }

  /**
   * Atualiza a máscara de confiança da pessoa para o frame atual do vídeo.
   */
  update(video, now) {
    if (!this.segmenter || video.readyState < 2) return;
    if (video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = video.currentTime;

    this.segmenter.segmentForVideo(video, now, (result) => {
      const masks = result.confidenceMasks;
      if (!masks || masks.length === 0) return;

      // selfie_segmenter_landscape retorna 1 máscara (confiança da pessoa).
      // Se algum modelo retornar 2 classes [fundo, pessoa], usa o índice 1.
      const mask = masks.length > 1 ? masks[1] : masks[0];
      const mw = mask.width;
      const mh = mask.height;
      const data = mask.getAsFloat32Array();

      if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
        this.maskCanvas.width = mw;
        this.maskCanvas.height = mh;
        this.maskImageData = this.maskCtx.createImageData(mw, mh);
        this.smoothBuffer = new Float32Array(mw * mh);
      }

      const pixels = this.maskImageData.data;
      const smooth = this.smoothBuffer;
      const total = mw * mh;

      for (let i = 0; i < total; i++) {
        // Suavização temporal leve para eliminar flicker nas bordas do cabelo/mãos
        const prev = smooth[i];
        const curr = data[i];
        const blended = prev * 0.28 + curr * 0.72;
        smooth[i] = blended;

        // Curva smoothstep para bordas macias e fundo 100% preto limpo
        const alpha = smoothstep(0.28, 0.72, blended);
        const pIdx = i * 4;
        pixels[pIdx] = 255;
        pixels[pIdx + 1] = 255;
        pixels[pIdx + 2] = 255;
        pixels[pIdx + 3] = Math.round(alpha * 255);
      }

      this.maskCtx.putImageData(this.maskImageData, 0, 0);
      this.hasMask = true;
    });
  }

  /**
   * Desenha apenas a pessoa recortada (espelhada ou normal, com object-fit: cover) sobre o canvas alvo.
   * Usa resolução HiDPI (dpr) + imageSmoothingQuality='high' para preservar máxima nitidez da webcam.
   */
  drawPerson(
    targetCtx,
    video,
    width,
    height,
    coverRect,
    opacity = 1,
    mirrored = true,
    dpr = 1,
    enhanced = true
  ) {
    if (!this.hasMask || video.readyState < 2) return false;

    const scale = Math.max(1, Math.min(2, dpr));
    const pw = Math.max(1, Math.floor(width * scale));
    const ph = Math.max(1, Math.floor(height * scale));
    if (this.personCanvas.width !== pw || this.personCanvas.height !== ph) {
      this.personCanvas.width = pw;
      this.personCanvas.height = ph;
    }

    const pCtx = this.personCtx;
    const { dx, dy, dw, dh } = coverRect;

    pCtx.save();
    pCtx.setTransform(scale, 0, 0, scale, 0, 0);
    pCtx.globalCompositeOperation = 'source-over';
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = 'high';
    pCtx.clearRect(0, 0, width, height);

    let drawX = dx;
    if (mirrored) {
      pCtx.translate(width, 0);
      pCtx.scale(-1, 1);
      drawX = width - dx - dw;
    }

    // 1. Desenha o frame da câmera em alta nitidez (com melhoria opcional de contraste/brilho)
    pCtx.filter = enhanced ? 'contrast(1.07) saturate(1.08) brightness(1.04)' : 'none';
    pCtx.drawImage(video, drawX, dy, dw, dh);

    // 2. Recorta mantendo apenas a pessoa (destination-in com leve blur nas bordas)
    pCtx.globalCompositeOperation = 'destination-in';
    pCtx.filter = 'blur(1.5px)';
    pCtx.drawImage(this.maskCanvas, drawX, dy, dw, dh);
    pCtx.filter = 'none';
    pCtx.restore();

    // 3. Compõe a pessoa recortada no canvas principal sobre o fundo preto
    targetCtx.save();
    targetCtx.globalAlpha = opacity;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(this.personCanvas, 0, 0, width, height);
    targetCtx.restore();
    return true;
  }
}
