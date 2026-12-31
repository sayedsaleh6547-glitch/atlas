export type AvatarStyleMode = 'realistic' | 'cartoon';
export type ScenePresetId =
  | 'whiteboard'
  | 'studio'
  | 'tourism'
  | 'shop'
  | 'interior'
  | 'doctor_office'
  | 'classroom'
  | 'courtroom'
  | 'custom_image';

export type JobOutfitId =
  | 'suit'
  | 'doctor'
  | 'lawyer'
  | 'teacher'
  | 'interior_designer'
  | 'shop_seller'
  | 'news_anchor'
  | 'tour_guide'
  | 'casual';

export type AccessoryId = 'none' | 'glasses_sun' | 'glasses_optical' | 'watch' | 'earrings' | 'headset' | 'badge';
export type HairMakeupPresetId = 'natural' | 'broadcast_glow' | 'warm_classic' | 'cool_studio' | 'editorial';

export interface CastCharacter {
  id: string;
  name: string;
  roleTitle: string;
  jobOutfit: JobOutfitId;
  voiceId: string;
  styleMode: AvatarStyleMode;
  portraitDataUrl: string | null;
  accessories: AccessoryId[];
  hairMakeup: HairMakeupPresetId;
  hairTintColor: string;
  garmentOverlayDataUrl: string | null;
  productInHandDataUrl: string | null;
  productLabel: string;
}

export interface SubtitleSegment {
  speaker: string;
  text: string;
  style?: string;
  durationSec: number;
  startSec: number;
  endSec: number;
}

export interface ComposeOptions {
  aspectRatio: '16:9' | '9:16';
  sceneType: ScenePresetId;
  sceneTitle: string;
  locationLabel: string;
  backgroundDataUrl: string | null;
  characters: CastCharacter[];
  segments: SubtitleSegment[];
  whiteboardBullets: string[];
  rtl: boolean;
  burnSubtitles: boolean;
  offerPriceTag?: string;
  audioWavBase64?: string | null;
  audioMimeType?: string;
  onProgress?: (pct: number, label: string) => void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
}

// Fast real client-side cel-shaded cartoonization filter (zero cost, offline)
export function applyCartoonFilterToCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const safeX = Math.max(0, Math.floor(x));
  const safeY = Math.max(0, Math.floor(y));
  const safeW = Math.max(1, Math.min(ctx.canvas.width - safeX, Math.floor(w)));
  const safeH = Math.max(1, Math.min(ctx.canvas.height - safeY, Math.floor(h)));
  const imgData = ctx.getImageData(safeX, safeY, safeW, safeH);
  const d = imgData.data;
  const copy = new Uint8ClampedArray(d);

  // Posterize + slight saturation boost + crisp dark ink edges
  for (let py = 0; py < safeH; py++) {
    for (let px = 0; px < safeW; px++) {
      const idx = (py * safeW + px) * 4;
      const r = copy[idx];
      const g = copy[idx + 1];
      const b = copy[idx + 2];

      // Simple Sobel-like horizontal+vertical luminance edge check
      let edge = 0;
      if (px > 0 && py > 0 && px < safeW - 1 && py < safeH - 1) {
        const right = (py * safeW + px + 1) * 4;
        const down = ((py + 1) * safeW + px) * 4;
        const lumC = 0.299 * r + 0.587 * g + 0.114 * b;
        const lumR = 0.299 * copy[right] + 0.587 * copy[right + 1] + 0.114 * copy[right + 2];
        const lumD = 0.299 * copy[down] + 0.587 * copy[down + 1] + 0.114 * copy[down + 2];
        edge = Math.abs(lumC - lumR) + Math.abs(lumC - lumD);
      }

      if (edge > 42) {
        d[idx] = 28;
        d[idx + 1] = 26;
        d[idx + 2] = 36;
      } else {
        const step = 42;
        const qr = Math.round(r / step) * step;
        const qg = Math.round(g / step) * step;
        const qb = Math.round(b / step) * step;
        const avg = (qr + qg + qb) / 3;
        const sat = 1.28;
        d[idx] = Math.max(0, Math.min(255, avg + (qr - avg) * sat));
        d[idx + 1] = Math.max(0, Math.min(255, avg + (qg - avg) * sat));
        d[idx + 2] = Math.max(0, Math.min(255, avg + (qb - avg) * sat));
      }
    }
  }
  ctx.putImageData(imgData, safeX, safeY);
}

const OUTFIT_COLORS: Record<JobOutfitId, { primary: string; accent: string; labelAr: string }> = {
  suit: { primary: '#1e293b', accent: '#d97706', labelAr: 'بدلة رسمية' },
  doctor: { primary: '#f8fafc', accent: '#0284c7', labelAr: 'طبيب' },
  lawyer: { primary: '#111827', accent: '#991b1b', labelAr: 'محامي' },
  teacher: { primary: '#334155', accent: '#059669', labelAr: 'مدرس' },
  interior_designer: { primary: '#44403c', accent: '#b45309', labelAr: 'مهندس ديكور' },
  shop_seller: { primary: '#0f766e', accent: '#fbbf24', labelAr: 'بائع / مبيعات' },
  news_anchor: { primary: '#1e3a8a', accent: '#ef4444', labelAr: 'مذيع استوديو' },
  tour_guide: { primary: '#78350f', accent: '#f59e0b', labelAr: 'مرشد سياحي' },
  casual: { primary: '#374151', accent: '#6366f1', labelAr: 'كاجوال' },
};

function drawSceneBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: ComposeOptions,
  bgImg: HTMLImageElement | null,
  elapsedSec: number
) {
  if (bgImg) {
    // Cover fit with subtle Ken Burns drift
    const zoom = 1.03 + Math.sin(elapsedSec * 0.25) * 0.02;
    const scale = Math.max(w / bgImg.width, h / bgImg.height) * zoom;
    const dw = bgImg.width * scale;
    const dh = bgImg.height * scale;
    ctx.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
    ctx.fillRect(0, 0, w, h);
  } else {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    if (opts.sceneType === 'studio') {
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(0.55, '#1e3a8a');
      grad.addColorStop(1, '#0b1120');
    } else if (opts.sceneType === 'whiteboard' || opts.sceneType === 'classroom') {
      grad.addColorStop(0, '#f1f5f9');
      grad.addColorStop(1, '#cbd5e1');
    } else if (opts.sceneType === 'tourism') {
      grad.addColorStop(0, '#78350f');
      grad.addColorStop(0.5, '#d97706');
      grad.addColorStop(1, '#fef3c7');
    } else if (opts.sceneType === 'shop') {
      grad.addColorStop(0, '#134e4a');
      grad.addColorStop(1, '#0f172a');
    } else if (opts.sceneType === 'interior') {
      grad.addColorStop(0, '#44403c');
      grad.addColorStop(0.6, '#78716c');
      grad.addColorStop(1, '#d6d3d1');
    } else if (opts.sceneType === 'doctor_office') {
      grad.addColorStop(0, '#e0f2fe');
      grad.addColorStop(1, '#bae6fd');
    } else if (opts.sceneType === 'courtroom') {
      grad.addColorStop(0, '#292524');
      grad.addColorStop(1, '#451a03');
    } else {
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#1e293b');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Scene-specific practical studio graphics
  if (opts.sceneType === 'whiteboard' || opts.sceneType === 'classroom') {
    const bx = opts.aspectRatio === '16:9' ? w * 0.44 : w * 0.08;
    const by = h * 0.08;
    const bw = opts.aspectRatio === '16:9' ? w * 0.5 : w * 0.84;
    const bh = opts.aspectRatio === '16:9' ? h * 0.58 : h * 0.34;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = `bold ${Math.round(h * 0.036)}px system-ui, "Cairo", sans-serif`;
    ctx.textAlign = opts.rtl ? 'right' : 'left';
    const titleX = opts.rtl ? bx + bw - 28 : bx + 28;
    ctx.fillText(opts.sceneTitle || 'الشرح على السبورة', titleX, by + 46);

    const bullets = opts.whiteboardBullets.length ? opts.whiteboardBullets : ['نقطة رئيسية ١', 'نقطة رئيسية ٢', 'الخلاصة العملية'];
    const shownCount = Math.min(bullets.length, Math.max(1, Math.floor(elapsedSec / 2.6) + 1));
    ctx.font = `500 ${Math.round(h * 0.028)}px system-ui, "Cairo", sans-serif`;
    ctx.fillStyle = '#334155';
    bullets.slice(0, shownCount).forEach((b, i) => {
      const ly = by + 98 + i * Math.round(h * 0.068);
      if (ly < by + bh - 20) {
        ctx.fillText(`• ${b.slice(0, 56)}`, titleX, ly);
      }
    });
  } else if (opts.sceneType === 'studio') {
    // News broadcast grid bar + desk edge
    ctx.fillStyle = 'rgba(239, 68, 68, 0.9)';
    ctx.fillRect(36, 30, 128, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('● مباشر', 100, 53);

    // Desk
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(0, h * 0.78, w, h * 0.22);
    ctx.fillStyle = '#d97706';
    ctx.fillRect(0, h * 0.78, w, 4);
  } else if (opts.sceneType === 'tourism') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(32, 30, 320, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 20px system-ui, "Cairo", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`📍 ${opts.locationLabel || 'معلم سياحي'}`, 52, 61);
  } else if (opts.sceneType === 'shop' && opts.offerPriceTag) {
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.roundRect(w - 220, 32, 188, 64, 14);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px system-ui, "Cairo", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(opts.offerPriceTag.slice(0, 16), w - 126, 72);
  } else if (opts.sceneType === 'interior') {
    // Palette swatch strip on corner
    const swatches = ['#44403c', '#a8a29e', '#d97706', '#f5f5f4', '#0f766e'];
    swatches.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(36 + i * 44, 34, 36, 36);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(36 + i * 44, 34, 36, 36);
    });
  } else if (opts.sceneType === 'doctor_office') {
    ctx.fillStyle = 'rgba(2, 132, 199, 0.9)';
    ctx.beginPath();
    ctx.roundRect(32, 30, 260, 44, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px system-ui, "Cairo", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`✚ ${opts.locationLabel || 'عيادة استشارية'}`, 48, 59);
  } else if (opts.sceneType === 'courtroom') {
    ctx.fillStyle = 'rgba(120, 53, 15, 0.92)';
    ctx.beginPath();
    ctx.roundRect(32, 30, 260, 44, 10);
    ctx.fill();
    ctx.fillStyle = '#fef3c7';
    ctx.font = 'bold 20px system-ui, "Cairo", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`⚖ ${opts.locationLabel || 'مكتب محاماة / محكمة'}`, 48, 59);
  }
}

function drawAccessoryOverlays(
  ctx: CanvasRenderingContext2D,
  char: CastCharacter,
  cx: number,
  cy: number,
  cardW: number,
  cardH: number
) {
  const headY = cy - cardH * 0.14;
  if (char.accessories.includes('glasses_sun') || char.accessories.includes('glasses_optical')) {
    const isSun = char.accessories.includes('glasses_sun');
    const lensW = cardW * 0.14;
    const lensH = cardH * 0.05;
    ctx.save();
    ctx.fillStyle = isSun ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.18)';
    ctx.strokeStyle = isSun ? '#0f172a' : '#d97706';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(cx - lensW - 6, headY - lensH / 2, lensW, lensH, 6);
    ctx.roundRect(cx + 6, headY - lensH / 2, lensW, lensH, 6);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 6, headY - 2);
    ctx.lineTo(cx + 6, headY - 2);
    ctx.stroke();
    ctx.restore();
  }
  if (char.accessories.includes('watch')) {
    ctx.save();
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.roundRect(cx - cardW * 0.34, cy + cardH * 0.25, 22, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(cx - cardW * 0.34 + 11, cy + cardH * 0.25 + 11, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (char.accessories.includes('earrings')) {
    ctx.save();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(cx - cardW * 0.22, headY + 18, 5, 0, Math.PI * 2);
    ctx.arc(cx + cardW * 0.22, headY + 18, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (char.accessories.includes('headset')) {
    ctx.save();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, headY - 4, cardW * 0.24, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = '#d97706';
    ctx.fillRect(cx - cardW * 0.26, headY - 8, 12, 24);
    ctx.fillRect(cx + cardW * 0.26 - 12, headY - 8, 12, 24);
    ctx.restore();
  }
  if (char.accessories.includes('badge')) {
    ctx.save();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.roundRect(cx + cardW * 0.18, cy + cardH * 0.2, 28, 34, 6);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx + cardW * 0.18 + 5, cy + cardH * 0.2 + 8, 18, 10);
    ctx.restore();
  }
}

function wrapSubtitleLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.slice(-2);
}

export function renderFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  opts: ComposeOptions,
  elapsedSec: number,
  bgImg: HTMLImageElement | null,
  charImgs: Map<string, HTMLImageElement>,
  productImgs: Map<string, HTMLImageElement>,
  garmentImgs: Map<string, HTMLImageElement>
) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  drawSceneBackdrop(ctx, w, h, opts, bgImg, elapsedSec);

  const activeSeg = opts.segments.find((s) => elapsedSec >= s.startSec && elapsedSec <= s.endSec) || opts.segments[0];
  const cast = opts.characters.slice(0, 4);
  const count = cast.length || 1;
  const isWhiteboardSplit = (opts.sceneType === 'whiteboard' || opts.sceneType === 'classroom') && opts.aspectRatio === '16:9';

  const stageLeft = isWhiteboardSplit ? 24 : 36;
  const stageWidth = isWhiteboardSplit ? w * 0.39 : w - 72;
  const slotW = stageWidth / count;

  cast.forEach((char, idx) => {
    const isSpeaking = Boolean(activeSeg && activeSeg.speaker === char.name);
    const pulse = isSpeaking ? Math.sin(elapsedSec * 14) * 3 : 0;
    const cx = stageLeft + slotW * idx + slotW / 2;
    const cy = isWhiteboardSplit
      ? h * 0.45
      : opts.aspectRatio === '9:16'
      ? h * 0.56
      : h * 0.48;
    const cardW = Math.min(slotW * 0.88, opts.aspectRatio === '9:16' ? w * 0.72 : 340);
    const cardH = Math.min(h * 0.62, cardW * 1.18);
    const x = cx - cardW / 2;
    const y = cy - cardH / 2 + pulse * 0.4;

    const outfit = OUTFIT_COLORS[char.jobOutfit] || OUTFIT_COLORS.suit;

    // Active speaker spotlight glow
    if (isSpeaking) {
      ctx.save();
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 32;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(x - 4, y - 4, cardW + 8, cardH + 8, 22);
      ctx.stroke();
      ctx.restore();
    }

    // Clip character portrait card
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, cardW, cardH, 20);
    ctx.clip();

    const pImg = charImgs.get(char.id);
    if (pImg) {
      const scale = Math.max(cardW / pImg.width, cardH / pImg.height);
      const dw = pImg.width * scale;
      const dh = pImg.height * scale;
      // Hair/makeup subtle tone filter
      if (char.hairMakeup === 'broadcast_glow') ctx.filter = 'contrast(1.06) brightness(1.06) saturate(1.1)';
      else if (char.hairMakeup === 'warm_classic') ctx.filter = 'sepia(0.14) saturate(1.15) contrast(1.03)';
      else if (char.hairMakeup === 'cool_studio') ctx.filter = 'hue-rotate(-8deg) contrast(1.08) brightness(1.04)';
      else if (char.hairMakeup === 'editorial') ctx.filter = 'contrast(1.14) saturate(1.2)';
      else ctx.filter = 'none';

      ctx.drawImage(pImg, cx - dw / 2, y + (cardH - dh) / 2, dw, dh);
      ctx.filter = 'none';

      if (char.styleMode === 'cartoon') {
        applyCartoonFilterToCanvas(ctx, x, y, cardW, cardH);
      }

      // Subtle hair tint glaze on top hair band if chosen
      if (char.hairTintColor && char.hairTintColor !== 'none') {
        ctx.fillStyle = char.hairTintColor;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(x, y, cardW, cardH * 0.28);
        ctx.globalAlpha = 1;
      }
    } else {
      // Clean stylized silhouette avatar placeholder when no photo uploaded yet
      const avGrad = ctx.createLinearGradient(x, y, x, y + cardH);
      avGrad.addColorStop(0, outfit.primary);
      avGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = avGrad;
      ctx.fillRect(x, y, cardW, cardH);
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cx, cy - cardH * 0.14, cardW * 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = outfit.accent;
      ctx.beginPath();
      ctx.ellipse(cx, cy + cardH * 0.28, cardW * 0.34, cardH * 0.28, 0, Math.PI, 0, true);
      ctx.fill();
    }

    // Profession outfit lapel/collar banner along lower edge
    ctx.fillStyle = outfit.primary;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(x, y + cardH - 58, cardW, 58);
    ctx.globalAlpha = 1;
    ctx.fillStyle = outfit.accent;
    ctx.fillRect(x, y + cardH - 58, cardW, 4);

    // Optional uploaded garment try-on swatch on lower torso
    const gImg = garmentImgs.get(char.id);
    if (gImg) {
      ctx.save();
      ctx.globalAlpha = 0.86;
      ctx.drawImage(gImg, cx - cardW * 0.28, y + cardH * 0.56, cardW * 0.56, cardH * 0.26);
      ctx.restore();
    }

    // Character name & role lower-third inside card
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(Math.max(14, cardW * 0.068))}px system-ui, "Cairo", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(char.name.slice(0, 22), cx, y + cardH - 30);
    ctx.fillStyle = '#fbbf24';
    ctx.font = `600 ${Math.round(Math.max(11, cardW * 0.048))}px system-ui, "Cairo", sans-serif`;
    ctx.fillText((char.roleTitle || outfit.labelAr).slice(0, 26), cx, y + cardH - 11);

    ctx.restore();

    // Virtual try-on accessories (glasses, watch, earrings, headset)
    drawAccessoryOverlays(ctx, char, cx, cy, cardW, cardH);

    // Product held in hand overlay
    const prodImg = productImgs.get(char.id);
    if (prodImg) {
      const pw = cardW * 0.34;
      const ph = pw;
      const px = x + cardW - pw * 0.8;
      const py = y + cardH * 0.44 + pulse * 0.8;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.roundRect(px - 6, py - 6, pw + 12, ph + (char.productLabel ? 32 : 12), 14);
      ctx.fill();
      ctx.restore();
      ctx.drawImage(prodImg, px, py, pw, ph);
      if (char.productLabel) {
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 12px system-ui, "Cairo", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(char.productLabel.slice(0, 18), px + pw / 2, py + ph + 16);
      }
    }

    // Speaking animated audio waveform bar
    if (isSpeaking) {
      const barCount = 5;
      const startX = cx - (barCount * 8) / 2;
      const by = y - 22;
      for (let b = 0; b < barCount; b++) {
        const bh = 6 + Math.abs(Math.sin(elapsedSec * 12 + b * 1.1)) * 16;
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(startX + b * 8, by + (22 - bh) / 2, 5, bh);
      }
    }
  });

  // Burned-in auto-generated subtitles bar at bottom
  if (opts.burnSubtitles && activeSeg && activeSeg.text) {
    const barH = Math.round(h * 0.145);
    const barY = h - barH - 18;
    const barX = 36;
    const barW = w - 72;
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 14);
    ctx.fill();
    ctx.stroke();

    const fullText = activeSeg.speaker ? `${activeSeg.speaker}: ${activeSeg.text}` : activeSeg.text;
    ctx.direction = opts.rtl ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    const fontSize = Math.round(opts.aspectRatio === '9:16' ? w * 0.036 : h * 0.042);
    ctx.font = `700 ${Math.max(16, fontSize)}px system-ui, "Cairo", sans-serif`;
    const wrapped = wrapSubtitleLines(ctx, fullText, barW - 44);
    wrapped.forEach((line, i) => {
      const ly = barY + barH / 2 + (i - (wrapped.length - 1) / 2) * (fontSize + 8) + fontSize * 0.32;
      ctx.fillText(line, w / 2, ly);
    });
    ctx.restore();
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

// Real browser-side WebM Video Composer (Canvas2D + MediaRecorder + Web Audio WAV muxing)
export async function composeAvatarVideoWebM(opts: ComposeOptions): Promise<{
  blob: Blob;
  url: string;
  durationSec: number;
  mimeType: string;
}> {
  const width = opts.aspectRatio === '9:16' ? 720 : 1280;
  const height = opts.aspectRatio === '9:16' ? 1280 : 720;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  opts.onProgress?.(10, 'جاري تحميل صور الشخصيات والخلفية...');

  const bgImg = opts.backgroundDataUrl ? await loadImage(opts.backgroundDataUrl).catch(() => null) : null;
  const charImgs = new Map<string, HTMLImageElement>();
  const productImgs = new Map<string, HTMLImageElement>();
  const garmentImgs = new Map<string, HTMLImageElement>();

  for (const ch of opts.characters) {
    if (ch.portraitDataUrl) {
      const img = await loadImage(ch.portraitDataUrl).catch(() => null);
      if (img) charImgs.set(ch.id, img);
    }
    if (ch.productInHandDataUrl) {
      const img = await loadImage(ch.productInHandDataUrl).catch(() => null);
      if (img) productImgs.set(ch.id, img);
    }
    if (ch.garmentOverlayDataUrl) {
      const img = await loadImage(ch.garmentOverlayDataUrl).catch(() => null);
      if (img) garmentImgs.set(ch.id, img);
    }
  }

  let audioCtx: AudioContext | null = null;
  let audioBuffer: AudioBuffer | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  let totalDurationSec = opts.segments.length
    ? Math.max(...opts.segments.map((s) => s.endSec)) + 0.5
    : 5;

  if (opts.audioWavBase64) {
    try {
      opts.onProgress?.(25, 'جاري دمج مسار الصوت الحقيقي...');
      audioCtx = new AudioContext();
      const decoded = await audioCtx.decodeAudioData(base64ToArrayBuffer(opts.audioWavBase64));
      audioBuffer = decoded;
      totalDurationSec = Math.max(2.5, decoded.duration + 0.35);
      audioDest = audioCtx.createMediaStreamDestination();
    } catch {
      audioCtx?.close().catch(() => undefined);
      audioCtx = null;
    }
  }

  // Re-time subtitles cleanly to actual audio length when WAV exists
  const normalizedSegments: SubtitleSegment[] = (() => {
    if (!opts.segments.length) return [];
    const origTotal = Math.max(0.5, opts.segments[opts.segments.length - 1].endSec);
    const scale = totalDurationSec / origTotal;
    return opts.segments.map((s) => ({
      ...s,
      startSec: Number((s.startSec * scale).toFixed(2)),
      endSec: Number((s.endSec * scale).toFixed(2)),
      durationSec: Number((s.durationSec * scale).toFixed(2)),
    }));
  })();

  const finalOpts: ComposeOptions = { ...opts, segments: normalizedSegments };
  const videoStream = canvas.captureStream(24);
  const combinedTracks = [...videoStream.getVideoTracks()];
  if (audioDest) {
    combinedTracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(combinedTracks);

  const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(combinedStream, { mimeType: preferredMime });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: preferredMime }));
    };
  });

  // Cap real-time recording safely to 45s max so browser never stalls
  const cappedDuration = Math.min(45, Math.max(3, totalDurationSec));
  recorder.start(250);

  let sourceNode: AudioBufferSourceNode | null = null;
  if (audioCtx && audioBuffer && audioDest) {
    await audioCtx.resume().catch(() => undefined);
    sourceNode = audioCtx.createBufferSource();
    sourceNode.buffer = audioBuffer;
    sourceNode.connect(audioDest);
    sourceNode.start(0);
  }

  const startedAt = performance.now();
  await new Promise<void>((resolve) => {
    const step = () => {
      const elapsedSec = (performance.now() - startedAt) / 1000;
      renderFrameToCanvas(ctx, finalOpts, elapsedSec, bgImg, charImgs, productImgs, garmentImgs);
      const pct = Math.min(96, Math.round(30 + (elapsedSec / cappedDuration) * 66));
      opts.onProgress?.(pct, `جاري تركيب الفيديو والترجمة (${elapsedSec.toFixed(1)}s / ${cappedDuration.toFixed(1)}s)`);
      if (elapsedSec >= cappedDuration) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    step();
  });

  if (sourceNode) {
    try {
      sourceNode.stop();
    } catch {
      // ignore if already ended
    }
  }
  recorder.stop();
  const blob = await stopPromise;
  await audioCtx?.close().catch(() => undefined);
  opts.onProgress?.(100, 'تم تركيب الفيديو بنجاح!');

  return {
    blob,
    url: URL.createObjectURL(blob),
    durationSec: cappedDuration,
    mimeType: preferredMime,
  };
}
