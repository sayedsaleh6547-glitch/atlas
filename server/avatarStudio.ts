import { GoogleGenAI } from '@google/genai';

const TEXT_MODEL = 'gemini-helium';
const TTS_SINGLE_MODEL = 'gemini-3.8-flash-lite-tts';
const TTS_MULTI_MODEL = 'gemini-3.8-flash-tts';
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const VIDEO_MODEL = 'gemini-omni-1.2-flash';

// Strict owner directive: 100% free execution only — paid-only models are never invoked
export const ZERO_COST_MODE = true;

export interface VoicePreset {
  id: string;
  gender: 'male' | 'female';
  labelAr: string;
  labelEn: string;
  styleHint: string;
}

export const AVATAR_VOICE_PRESETS: VoicePreset[] = [
  { id: 'Puck', gender: 'male', labelAr: 'طارق (رجالي حيوي)', labelEn: 'Puck (Male Energetic)', styleHint: 'Warm, clear, energetic male presenter' },
  { id: 'Charon', gender: 'male', labelAr: 'كريم (رجالي إذاعي هادئ)', labelEn: 'Charon (Male Calm Deep)', styleHint: 'Deep, calm, authoritative broadcast anchor' },
  { id: 'Fenrir', gender: 'male', labelAr: 'عمر (رجالي إعلاني قوي)', labelEn: 'Fenrir (Male Bold)', styleHint: 'Confident, persuasive male commercial voice' },
  { id: 'Orus', gender: 'male', labelAr: 'يوسف (رجالي تعليمي واضح)', labelEn: 'Orus (Male Clear Tutor)', styleHint: 'Clear, articulate, patient male teacher' },
  { id: 'Kore', gender: 'female', labelAr: 'سارة (ستاتي دافئ ومهني)', labelEn: 'Kore (Female Warm Pro)', styleHint: 'Warm, clear, professional female host' },
  { id: 'Zephyr', gender: 'female', labelAr: 'نور (ستاتي شبابي مرح)', labelEn: 'Zephyr (Female Bright)', styleHint: 'Bright, friendly, engaging female creator' },
  { id: 'Aoede', gender: 'female', labelAr: 'ليلى (ستاتي إخباري رسمي)', labelEn: 'Aoede (Female Anchor)', styleHint: 'Polished, trustworthy female news anchor' },
  { id: 'Leda', gender: 'female', labelAr: 'منى (ستاتي تعليمي لطيف)', labelEn: 'Leda (Female Calm Guide)', styleHint: 'Gentle, articulate female educator and guide' },
];

export interface AvatarLanguageOption {
  code: string;
  labelAr: string;
  labelEn: string;
  bcp47: string;
  rtl: boolean;
}

export const AVATAR_LANGUAGES: AvatarLanguageOption[] = [
  { code: 'ar-EG', labelAr: 'العربية (مصري طبيعي)', labelEn: 'Arabic (Egyptian)', bcp47: 'ar-EG', rtl: true },
  { code: 'ar-SA', labelAr: 'العربية (فصحى واضحة)', labelEn: 'Arabic (MSA)', bcp47: 'ar-XA', rtl: true },
  { code: 'en-US', labelAr: 'English (US)', labelEn: 'English (US)', bcp47: 'en-US', rtl: false },
  { code: 'fr-FR', labelAr: 'Français', labelEn: 'French', bcp47: 'fr-FR', rtl: false },
  { code: 'es-ES', labelAr: 'Español', labelEn: 'Spanish', bcp47: 'es-ES', rtl: false },
  { code: 'de-DE', labelAr: 'Deutsch', labelEn: 'German', bcp47: 'de-DE', rtl: false },
  { code: 'tr-TR', labelAr: 'Türkçe', labelEn: 'Turkish', bcp47: 'tr-TR', rtl: false },
  { code: 'ja-JP', labelAr: '日本語', labelEn: 'Japanese', bcp47: 'ja-JP', rtl: false },
];

export interface DialogueLine {
  speaker: string;
  text: string;
  style?: string;
  durationSec: number;
  startSec: number;
  endSec: number;
}

// Module-scope dedicated v1beta clients per @google/genai skill rules
function getAudioClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getMediaBetaClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: { timeout: 300_000, headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function extractGeminiErrorMeta(err: unknown): { status: number; message: string; isPaidModelRequired: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  let status = 502;
  if (raw.includes('429') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    status = 429;
  } else if (raw.includes('403') || lower.includes('permission_denied')) {
    status = 403;
  } else if (raw.includes('404') || lower.includes('not_found')) {
    status = 404;
  } else if (raw.includes('400') || lower.includes('invalid_argument')) {
    status = 400;
  }
  const isPaidModelRequired =
    status === 429 ||
    lower.includes('billing') ||
    lower.includes('paid') ||
    lower.includes('quota') ||
    lower.includes('free tier');
  return { status, message: raw.slice(0, 420), isPaidModelRequired };
}

function formatSrtTime(sec: number, vtt = false): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  const sep = vtt ? '.' : ',';
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

export function buildTimedSubtitles(lines: Array<{ speaker: string; text: string; style?: string }>): {
  segments: DialogueLine[];
  srt: string;
  vtt: string;
  totalDurationSec: number;
} {
  let cursor = 0.2;
  const segments: DialogueLine[] = lines.map((line) => {
    const words = line.text.trim().split(/\s+/).filter(Boolean).length;
    const durationSec = Math.max(2.6, Math.min(14, Number((words * 0.48 + 1.1).toFixed(2))));
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((cursor + durationSec).toFixed(2));
    cursor = endSec + 0.25;
    return {
      speaker: line.speaker,
      text: line.text.trim(),
      style: line.style,
      durationSec,
      startSec,
      endSec,
    };
  });

  const srt = segments
    .map(
      (seg, i) =>
        `${i + 1}\n${formatSrtTime(seg.startSec, false)} --> ${formatSrtTime(seg.endSec, false)}\n${seg.speaker ? `${seg.speaker}: ` : ''}${seg.text}`
    )
    .join('\n\n');

  const vtt =
    'WEBVTT\n\n' +
    segments
      .map(
        (seg) =>
          `${formatSrtTime(seg.startSec, true)} --> ${formatSrtTime(seg.endSec, true)}\n${seg.speaker ? `${seg.speaker}: ` : ''}${seg.text}`
      )
      .join('\n\n');

  return {
    segments,
    srt,
    vtt,
    totalDurationSec: Number(Math.max(3, cursor).toFixed(2)),
  };
}

// 1) Auto-write single or multi-character script + whiteboard bullets + subtitles + visual prompt
export async function generateAvatarScript(
  ai: GoogleGenAI,
  params: {
    topic: string;
    sceneType: string;
    languageCode: string;
    characters: Array<{ name: string; role: string; outfit: string }>;
    durationTargetSec: number;
    productName?: string;
    locationLabel?: string;
    customTone?: string;
  }
): Promise<{
  ok: boolean;
  httpStatus: number;
  title?: string;
  segments?: DialogueLine[];
  whiteboardBullets?: string[];
  srt?: string;
  vtt?: string;
  totalDurationSec?: number;
  visualPrompt?: string;
  modelUsed: string;
  error?: string;
  isPaidModelRequired?: boolean;
}> {
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, httpStatus: 503, modelUsed: TEXT_MODEL, error: 'مفتاح GEMINI_API_KEY غير متوفر.' };
  }

  const langOpt = AVATAR_LANGUAGES.find((l) => l.code === params.languageCode) || AVATAR_LANGUAGES[0];
  const castText = params.characters
    .map((c, i) => `${i + 1}. "${c.name}" — Role: ${c.role} — Outfit: ${c.outfit}`)
    .join('\n');

  try {
    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      system_instruction: `You are the Atlas Virtual Avatars Video Director & Screenwriter.
Write a crisp, natural, broadcast-ready script strictly in ${langOpt.labelEn} (${langOpt.code}).
Rules:
- If there are multiple characters, create a genuine back-and-forth conversation between ALL listed characters using their exact names.
- Match the scene (${params.sceneType}), job roles, location (${params.locationLabel || 'unspecified'}), and product (${params.productName || 'none'}).
- Keep total speaking length around ${params.durationTargetSec} seconds (natural short punchy lines suitable for video subtitles).
- Provide 3-5 concise whiteboardBullets for on-screen display/explanation.
- Provide a detailed English visualPrompt describing the avatar(s), clothing, pose, product in hand, accessories, lighting, and location for AI image/video generation.
- Return strictly valid JSON matching the schema.`,
      input: `Topic / Goal: ${params.topic}\nTone: ${params.customTone || 'Engaging, trustworthy, natural'}\nCharacters:\n${castText}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            lines: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  speaker: { type: 'string' },
                  text: { type: 'string' },
                  style: { type: 'string' },
                },
                required: ['speaker', 'text'],
              },
            },
            whiteboardBullets: {
              type: 'array',
              items: { type: 'string' },
            },
            visualPrompt: { type: 'string' },
          },
          required: ['title', 'lines', 'whiteboardBullets', 'visualPrompt'],
        },
      },
    });

    const raw = (interaction.output_text || '').trim();
    if (!raw) {
      return { ok: false, httpStatus: 502, modelUsed: TEXT_MODEL, error: 'لم يرجع Gemini سيناريو نصي.' };
    }
    const parsed = JSON.parse(raw) as {
      title: string;
      lines: Array<{ speaker: string; text: string; style?: string }>;
      whiteboardBullets: string[];
      visualPrompt: string;
    };

    const timed = buildTimedSubtitles(parsed.lines || []);
    return {
      ok: true,
      httpStatus: 200,
      title: parsed.title || params.topic.slice(0, 80),
      segments: timed.segments,
      whiteboardBullets: (parsed.whiteboardBullets || []).slice(0, 6),
      srt: timed.srt,
      vtt: timed.vtt,
      totalDurationSec: timed.totalDurationSec,
      visualPrompt: parsed.visualPrompt || '',
      modelUsed: TEXT_MODEL,
    };
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    return {
      ok: false,
      httpStatus: meta.status,
      modelUsed: TEXT_MODEL,
      error: meta.message,
      isPaidModelRequired: meta.isPaidModelRequired,
    };
  }
}

// 2) Analyze user's uploaded voice sample for Voice Design / cloned-style persona metadata
export async function analyzeVoiceSample(params: {
  audioBase64: string;
  mimeType: string;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  transcript?: string;
  voicePersonaStyle?: string;
  suggestedBaseVoice?: string;
  modelUsed: string;
  error?: string;
}> {
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, httpStatus: 503, modelUsed: TRANSCRIBE_MODEL, error: 'مفتاح GEMINI_API_KEY غير متوفر.' };
  }
  const audioAi = getAudioClient();
  try {
    const interaction = await audioAi.interactions.create({
      model: TRANSCRIBE_MODEL,
      input: [
        {
          type: 'audio',
          data: params.audioBase64,
          mime_type: params.mimeType,
        },
        {
          type: 'text',
          text: 'Transcribe this audio accurately. Also describe the speaker tone, pitch, pace, warmth, and dialect in one short English sentence for voice style guidance.',
        },
      ],
      store: false,
    });
    const text = (interaction.output_text || '').trim();
    const isFemaleHint = /\b(female|woman|warm alto|soprano|lady|سيدة|فتاة)\b/i.test(text);
    return {
      ok: Boolean(text),
      httpStatus: text ? 200 : 502,
      transcript: text,
      voicePersonaStyle: text.slice(0, 260),
      suggestedBaseVoice: isFemaleHint ? 'Kore' : 'Puck',
      modelUsed: TRANSCRIBE_MODEL,
    };
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    return { ok: false, httpStatus: meta.status, modelUsed: TRANSCRIBE_MODEL, error: meta.message };
  }
}

// 3) Single-speaker or Multi-speaker Real Studio WAV TTS via gemini-3.8-flash-lite-tts / gemini-3.8-flash-tts
export async function synthesizeAvatarSpeech(params: {
  languageCode: string;
  lines: Array<{ speaker: string; text: string; voice: string; style?: string }>;
  clonedVoiceStyle?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  audioBase64?: string;
  mimeType?: string;
  modelUsed: string;
  error?: string;
  isPaidModelRequired?: boolean;
}> {
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, httpStatus: 503, modelUsed: TTS_SINGLE_MODEL, error: 'مفتاح GEMINI_API_KEY غير متوفر.' };
  }
  const cleanLines = params.lines.filter((l) => l.text.trim().length > 0);
  if (cleanLines.length === 0) {
    return { ok: false, httpStatus: 400, modelUsed: TTS_SINGLE_MODEL, error: 'لا يوجد نص لتحويله إلى صوت.' };
  }

  const audioAi = getAudioClient();
  const langOpt = AVATAR_LANGUAGES.find((l) => l.code === params.languageCode) || AVATAR_LANGUAGES[0];
  const uniqueSpeakers = Array.from(new Set(cleanLines.map((l) => l.speaker)));
  const isMulti = uniqueSpeakers.length > 1 || Boolean(params.clonedVoiceStyle);
  const modelUsed = isMulti ? TTS_MULTI_MODEL : TTS_SINGLE_MODEL;

  try {
    let interaction;
    if (uniqueSpeakers.length > 1) {
      const speakersConfig = uniqueSpeakers.map((sp) => {
        const match = cleanLines.find((l) => l.speaker === sp);
        return {
          speaker: sp,
          voice: match?.voice || 'Puck',
        };
      });

      interaction = await audioAi.interactions.create({
        model: TTS_MULTI_MODEL,
        input: cleanLines.map((l) => ({
          type: 'text',
          text: `${l.speaker}: ${l.text}`,
          annotations: [
            {
              type: 'speech_metadata',
              speaker: l.speaker,
              style: l.style || params.clonedVoiceStyle || 'Natural, clear presenter tone',
            },
          ],
        })),
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: {
            speakers: speakersConfig,
          },
        } as never,
        store: false,
      });
    } else {
      const first = cleanLines[0];
      const joinedText = cleanLines.map((l) => l.text.trim()).join(' ');
      interaction = await audioAi.interactions.create({
        model: modelUsed,
        input: [
          {
            type: 'text',
            text: joinedText,
            annotations: [
              {
                type: 'speech_metadata',
                style: params.clonedVoiceStyle || first.style || 'Clear, warm, natural studio voice',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: langOpt.bcp47,
              voice: first.voice || 'Puck',
            },
          ],
        } as never,
        store: false,
      });
    }

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return {
        ok: false,
        httpStatus: 502,
        modelUsed,
        error: `لم يُرجع نموذج الصوت بيانات WAV (status=${interaction.status ?? 'unknown'}).`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      modelUsed,
    };
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    return {
      ok: false,
      httpStatus: meta.status,
      modelUsed,
      error: meta.message,
      isPaidModelRequired: meta.isPaidModelRequired,
    };
  }
}

// 4) Real Photorealistic Avatar / Cartoon / Outfit / Try-On / Product-in-Hand / Scene Placement Image Generation
export async function generateAvatarImage(
  _ai: GoogleGenAI,
  _params: {
    mode:
      | 'realistic_twin'
      | 'cartoon_twin'
      | 'outfit_swap'
      | 'scene_placement'
      | 'product_in_hand'
      | 'try_on_accessories'
      | 'hair_makeup';
    prompt: string;
    aspectRatio: '16:9' | '9:16' | '1:1' | '3:4' | '4:3';
    referenceImages: Array<{ data: string; mimeType: string }>;
  }
): Promise<{
  ok: boolean;
  httpStatus: number;
  imageBase64?: string;
  mimeType?: string;
  modelUsed: string;
  error?: string;
  isPaidModelRequired?: boolean;
  zeroCostEnforced?: boolean;
}> {
  if (ZERO_COST_MODE) {
    return {
      ok: false,
      httpStatus: 403,
      modelUsed: IMAGE_MODEL,
      isPaidModelRequired: true,
      zeroCostEnforced: true,
      error:
        'الوضع المجاني بالكامل مفعّل: تم إيقاف نموذج الصور المدفوع (gemini-3.1-flash-lite-image). استخدم محرك التركيب المجاني داخل المتصفح (الشخصية الحقيقية، فلتر الكرتون Cel-Shading، الملابس، المنتجات، الإكسسوارات، وتغيير الخلفية) مجاناً بدون أي تكلفة.',
    };
  }
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, httpStatus: 503, modelUsed: IMAGE_MODEL, error: 'مفتاح GEMINI_API_KEY غير متوفر.' };
  }
  const params = _params;
  const ai = _ai;

  const modeInstructions: Record<typeof params.mode, string> = {
    realistic_twin:
      'Create a hyper-realistic studio portrait strictly preserving the exact facial features, skin tone, and identity from the reference photo.',
    cartoon_twin:
      'Transform the person in the reference photo into a polished, expressive 3D/cel-shaded cartoon avatar while clearly preserving their exact facial likeness, hair, and glasses/features.',
    outfit_swap:
      'Preserve the exact person face and identity, seamlessly changing ONLY their outfit to the requested professional clothing or attached garment photo with realistic folds and studio lighting.',
    scene_placement:
      'Place the exact person standing naturally inside the provided background location photo (matching perspective, ambient lighting, shadows, and color temperature).',
    product_in_hand:
      'Show the exact person holding the attached product naturally in their hand facing the camera, photorealistic hand anatomy, accurate reflections and lighting.',
    try_on_accessories:
      'Virtually fit the requested eyeglasses, wristwatch, and accessories accurately onto the exact person with realistic scale, shadows, and reflections.',
    hair_makeup:
      'Preserve the exact face identity while updating hairstyle, hair color, and refined natural/broadcast makeup seamlessly.',
  };

  try {
    const inputParts: Array<Record<string, unknown>> = params.referenceImages.slice(0, 3).map((img) => ({
      type: 'image',
      data: img.data,
      mime_type: img.mimeType,
    }));
    inputParts.push({
      type: 'text',
      text: `${modeInstructions[params.mode]}\n\nDetails: ${params.prompt}`,
    });

    const interaction = await ai.interactions.create({
      model: IMAGE_MODEL,
      input: (params.referenceImages.length > 0 ? inputParts : `${modeInstructions[params.mode]}\n\nDetails: ${params.prompt}`) as never,
      response_format: {
        type: 'image',
        aspect_ratio: params.aspectRatio,
      } as never,
      store: false,
    });

    const img = interaction.output_image;
    if (!img?.data) {
      return {
        ok: false,
        httpStatus: 502,
        modelUsed: IMAGE_MODEL,
        error: `لم يُرجع نموذج الصور صورة (status=${interaction.status ?? 'unknown'}).`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      imageBase64: img.data,
      mimeType: img.mime_type || 'image/png',
      modelUsed: IMAGE_MODEL,
    };
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    return {
      ok: false,
      httpStatus: meta.status,
      modelUsed: IMAGE_MODEL,
      error: meta.message,
      isPaidModelRequired: meta.isPaidModelRequired,
    };
  }
}

// 5) Real AI Talking Video Generation via gemini-omni-1.2-flash (v1beta, paid key required)
export async function generateAvatarVideo(_params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  durationSec: number;
  resolution: '360p' | '720p';
  avatarImage?: { data: string; mimeType: string };
}): Promise<{
  ok: boolean;
  httpStatus: number;
  videoBase64?: string;
  mimeType?: string;
  modelUsed: string;
  error?: string;
  isPaidModelRequired?: boolean;
  zeroCostEnforced?: boolean;
}> {
  if (ZERO_COST_MODE) {
    return {
      ok: false,
      httpStatus: 403,
      modelUsed: VIDEO_MODEL,
      isPaidModelRequired: true,
      zeroCostEnforced: true,
      error:
        'الوضع المجاني بالكامل مفعّل: تم إيقاف نموذج الفيديو المدفوع (gemini-omni-1.2-flash). استخدم محرك تركيب الفيديو المجاني داخل المتصفح (WebM + ترجمة تلقائية + صوت متعدد الشخصيات + مشاهد السبورة والاستوديو والسياحة والمتجر) مجاناً بالكامل.',
    };
  }
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, httpStatus: 503, modelUsed: VIDEO_MODEL, error: 'مفتاح GEMINI_API_KEY غير متوفر.' };
  }
  const params = _params;

  const mediaBetaAi = getMediaBetaClient();
  const safeDuration = `${Math.max(3, Math.min(15, Math.round(params.durationSec)))}s`;

  try {
    const inputPayload = params.avatarImage
      ? [
          { type: 'image', data: params.avatarImage.data, mime_type: params.avatarImage.mimeType },
          { type: 'text', text: params.prompt },
        ]
      : params.prompt;

    const interaction = await mediaBetaAi.interactions.create(
      {
        model: VIDEO_MODEL,
        input: inputPayload as never,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: params.aspectRatio,
          duration: safeDuration,
          resolution: params.resolution,
        } as never,
      },
      { timeout: 300_000 }
    );

    const videoPart = interaction.output_video;
    let videoBuffer: Buffer;
    if (videoPart?.data) {
      videoBuffer = Buffer.from(videoPart.data, 'base64');
    } else if (videoPart?.uri) {
      const parsedUri = new URL(videoPart.uri);
      if (parsedUri.protocol !== 'https:' || parsedUri.hostname !== 'generativelanguage.googleapis.com') {
        return { ok: false, httpStatus: 502, modelUsed: VIDEO_MODEL, error: `مصدر فيديو غير موثوق: ${parsedUri.origin}` };
      }
      const upstream = await fetch(parsedUri, {
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
      });
      if (!upstream.ok) {
        return { ok: false, httpStatus: upstream.status, modelUsed: VIDEO_MODEL, error: `فشل تنزيل الفيديو: HTTP ${upstream.status}` };
      }
      videoBuffer = Buffer.from(await upstream.arrayBuffer());
    } else {
      return {
        ok: false,
        httpStatus: 502,
        modelUsed: VIDEO_MODEL,
        error: `لم يُرجع نموذج الفيديو ملف فيديو (status=${interaction.status ?? 'unknown'}).`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      videoBase64: videoBuffer.toString('base64'),
      mimeType: videoPart?.mime_type || 'video/mp4',
      modelUsed: VIDEO_MODEL,
    };
  } catch (err) {
    const meta = extractGeminiErrorMeta(err);
    return {
      ok: false,
      httpStatus: meta.status,
      modelUsed: VIDEO_MODEL,
      error: meta.message,
      isPaidModelRequired: meta.isPaidModelRequired,
    };
  }
}
