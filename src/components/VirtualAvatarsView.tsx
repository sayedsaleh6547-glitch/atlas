import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  Clapperboard,
  Download,
  FileText,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shirt,
  ShoppingBag,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Upload,
  UserCheck,
  Volume2,
  Wand2,
} from 'lucide-react';
import { getAuthToken } from '../firebase';
import { createServiceOutput, deleteServiceOutput } from '../lib/dbService';
import {
  composeAvatarVideoWebM,
  renderFrameToCanvas,
  type AccessoryId,
  type AvatarStyleMode,
  type CastCharacter,
  type HairMakeupPresetId,
  type JobOutfitId,
  type ScenePresetId,
  type SubtitleSegment,
} from '../lib/avatarComposer';
import type { AppNotification, Language, ServiceOutput } from '../types';

interface VoicePreset {
  id: string;
  gender: 'male' | 'female';
  labelAr: string;
  labelEn: string;
  styleHint: string;
}

interface AvatarLanguageOption {
  code: string;
  labelAr: string;
  labelEn: string;
  bcp47: string;
  rtl: boolean;
}

interface VirtualAvatarsViewProps {
  uid: string;
  language: Language;
  savedOutputs: ServiceOutput[];
  onRefresh: () => Promise<void>;
  onNotify: (type: AppNotification['type'], title: string, message: string) => void;
}

const DEFAULT_VOICES: VoicePreset[] = [
  { id: 'Puck', gender: 'male', labelAr: 'طارق (رجالي حيوي)', labelEn: 'Puck (Male Energetic)', styleHint: 'Warm, clear, energetic male presenter' },
  { id: 'Charon', gender: 'male', labelAr: 'كريم (رجالي إذاعي هادئ)', labelEn: 'Charon (Male Calm Deep)', styleHint: 'Deep, calm, authoritative broadcast anchor' },
  { id: 'Fenrir', gender: 'male', labelAr: 'عمر (رجالي إعلاني قوي)', labelEn: 'Fenrir (Male Bold)', styleHint: 'Confident, persuasive male commercial voice' },
  { id: 'Orus', gender: 'male', labelAr: 'يوسف (رجالي تعليمي واضح)', labelEn: 'Orus (Male Clear Tutor)', styleHint: 'Clear, articulate, patient male teacher' },
  { id: 'Kore', gender: 'female', labelAr: 'سارة (ستاتي دافئ ومهني)', labelEn: 'Kore (Female Warm Pro)', styleHint: 'Warm, clear, professional female host' },
  { id: 'Zephyr', gender: 'female', labelAr: 'نور (ستاتي شبابي مرح)', labelEn: 'Zephyr (Female Bright)', styleHint: 'Bright, friendly, engaging female creator' },
  { id: 'Aoede', gender: 'female', labelAr: 'ليلى (ستاتي إخباري رسمي)', labelEn: 'Aoede (Female Anchor)', styleHint: 'Polished, trustworthy female news anchor' },
  { id: 'Leda', gender: 'female', labelAr: 'منى (ستاتي تعليمي لطيف)', labelEn: 'Leda (Female Calm Guide)', styleHint: 'Gentle, articulate female educator and guide' },
];

const DEFAULT_LANGUAGES: AvatarLanguageOption[] = [
  { code: 'ar-EG', labelAr: 'العربية (مصري طبيعي)', labelEn: 'Arabic (Egyptian)', bcp47: 'ar-EG', rtl: true },
  { code: 'ar-SA', labelAr: 'العربية (فصحى واضحة)', labelEn: 'Arabic (MSA)', bcp47: 'ar-XA', rtl: true },
  { code: 'en-US', labelAr: 'English (US)', labelEn: 'English (US)', bcp47: 'en-US', rtl: false },
  { code: 'fr-FR', labelAr: 'Français', labelEn: 'French', bcp47: 'fr-FR', rtl: false },
  { code: 'es-ES', labelAr: 'Español', labelEn: 'Spanish', bcp47: 'es-ES', rtl: false },
  { code: 'de-DE', labelAr: 'Deutsch', labelEn: 'German', bcp47: 'de-DE', rtl: false },
  { code: 'tr-TR', labelAr: 'Türkçe', labelEn: 'Turkish', bcp47: 'tr-TR', rtl: false },
  { code: 'ja-JP', labelAr: '日本語', labelEn: 'Japanese', bcp47: 'ja-JP', rtl: false },
];

const OUTFIT_OPTIONS: Array<{ id: JobOutfitId; labelAr: string; labelEn: string }> = [
  { id: 'suit', labelAr: 'بدلة رسمية', labelEn: 'Business Suit' },
  { id: 'doctor', labelAr: 'دكتور / بالطو أبيض', labelEn: 'Doctor Coat' },
  { id: 'lawyer', labelAr: 'محامي / روب رسمي', labelEn: 'Lawyer' },
  { id: 'teacher', labelAr: 'مدرس / محاضر', labelEn: 'Teacher' },
  { id: 'interior_designer', labelAr: 'مهندس ديكور', labelEn: 'Interior Designer' },
  { id: 'shop_seller', labelAr: 'بائع في محل', labelEn: 'Shop Seller' },
  { id: 'news_anchor', labelAr: 'مذيع في استوديو', labelEn: 'News Anchor' },
  { id: 'tour_guide', labelAr: 'مرشد سياحي', labelEn: 'Tour Guide' },
  { id: 'casual', labelAr: 'كاجوال عصري', labelEn: 'Casual' },
];

const SCENE_OPTIONS: Array<{ id: ScenePresetId; labelAr: string; labelEn: string; defaultOutfit: JobOutfitId; defaultTitleAr: string; defaultTitleEn: string }> = [
  { id: 'whiteboard', labelAr: 'شخصية بتشرح على سبورة', labelEn: 'Whiteboard Explainer', defaultOutfit: 'teacher', defaultTitleAr: 'شرح مبسط على السبورة', defaultTitleEn: 'Whiteboard Lesson' },
  { id: 'studio', labelAr: 'مذيع في استوديو أخبار', labelEn: 'News Anchor Studio', defaultOutfit: 'news_anchor', defaultTitleAr: 'نشرة أخبار مباشرة', defaultTitleEn: 'Live Studio Broadcast' },
  { id: 'tourism', labelAr: 'مرشد في مكان سياحي', labelEn: 'Tour Guide at Landmark', defaultOutfit: 'tour_guide', defaultTitleAr: 'جولة سياحية مميزة', defaultTitleEn: 'Guided Landmark Tour' },
  { id: 'shop', labelAr: 'بائع في محل تجاري', labelEn: 'Shop Seller', defaultOutfit: 'shop_seller', defaultTitleAr: 'عرض خاص في المتجر', defaultTitleEn: 'In-Store Special Offer' },
  { id: 'interior', labelAr: 'مهندس ديكور في أوضة', labelEn: 'Interior Designer Room', defaultOutfit: 'interior_designer', defaultTitleAr: 'تصميم وتنسيق المساحة', defaultTitleEn: 'Room Interior Design' },
  { id: 'doctor_office', labelAr: 'دكتور في عيادة', labelEn: 'Doctor Clinic', defaultOutfit: 'doctor', defaultTitleAr: 'استشارة طبية مبسطة', defaultTitleEn: 'Medical Advice' },
  { id: 'classroom', labelAr: 'مدرس في فصل دراسي', labelEn: 'Classroom Teacher', defaultOutfit: 'teacher', defaultTitleAr: 'درس تفاعلي في الفصل', defaultTitleEn: 'Classroom Lesson' },
  { id: 'courtroom', labelAr: 'محامي في مكتب/محكمة', labelEn: 'Lawyer / Courtroom', defaultOutfit: 'lawyer', defaultTitleAr: 'توضيح قانوني هام', defaultTitleEn: 'Legal Briefing' },
  { id: 'custom_image', labelAr: 'وقوف في أي مكان من صورة', labelEn: 'Custom Photo Location', defaultOutfit: 'suit', defaultTitleAr: 'مشهد مخصص', defaultTitleEn: 'Custom Scene' },
];

const ACCESSORY_OPTIONS: Array<{ id: AccessoryId; labelAr: string; labelEn: string }> = [
  { id: 'glasses_sun', labelAr: 'نضارة شمس', labelEn: 'Sunglasses' },
  { id: 'glasses_optical', labelAr: 'نضارة طبية', labelEn: 'Optical Glasses' },
  { id: 'watch', labelAr: 'ساعة يد', labelEn: 'Watch' },
  { id: 'earrings', labelAr: 'حلق / إكسسوار', labelEn: 'Earrings' },
  { id: 'headset', labelAr: 'سماعة استوديو', labelEn: 'Headset' },
  { id: 'badge', labelAr: 'شارة تعريف', labelEn: 'ID Badge' },
];

const HAIR_MAKEUP_OPTIONS: Array<{ id: HairMakeupPresetId; labelAr: string; labelEn: string }> = [
  { id: 'natural', labelAr: 'طبيعي متوازن', labelEn: 'Natural' },
  { id: 'broadcast_glow', labelAr: 'إضاءة استوديو ومكياج ناعم', labelEn: 'Broadcast Glow' },
  { id: 'warm_classic', labelAr: 'دافئ كلاسيكي', labelEn: 'Warm Classic' },
  { id: 'cool_studio', labelAr: 'بارد سينمائي', labelEn: 'Cool Studio' },
  { id: 'editorial', labelAr: 'إعلاني قوي', labelEn: 'Editorial' },
];

const HAIR_TINT_OPTIONS: Array<{ value: string; labelAr: string; labelEn: string; swatchClass: string }> = [
  { value: 'none', labelAr: 'لون الشعر الأصلي', labelEn: 'Original', swatchClass: 'bg-slate-400' },
  { value: '#1c1917', labelAr: 'أسود داكن', labelEn: 'Jet Black', swatchClass: 'bg-stone-900' },
  { value: '#451a03', labelAr: 'بني كستنائي', labelEn: 'Chestnut Brown', swatchClass: 'bg-amber-950' },
  { value: '#b45309', labelAr: 'عسلي / أشقر دافئ', labelEn: 'Warm Honey', swatchClass: 'bg-amber-700' },
  { value: '#991b1b', labelAr: 'أحمر برغندي', labelEn: 'Burgundy', swatchClass: 'bg-red-800' },
  { value: '#334155', labelAr: 'رمادي فضي', labelEn: 'Silver Slate', swatchClass: 'bg-slate-600' },
];

const AVATAR_PROJECT_PREFIX = '[AVATAR_STUDIO]';

function readFileAsDataUrl(file: File): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      resolve({ dataUrl, base64, mimeType: file.type || 'application/octet-stream' });
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف.'));
    reader.readAsDataURL(file);
  });
}

function formatSrtTimeClient(sec: number, vtt = false): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  const sep = vtt ? '.' : ',';
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

function buildLocalTimedSubtitles(lines: Array<{ speaker: string; text: string; style?: string }>) {
  let cursor = 0.2;
  const segments: SubtitleSegment[] = lines.map((line) => {
    const words = line.text.trim().split(/\s+/).filter(Boolean).length;
    const durationSec = Math.max(2.6, Math.min(12, Number((words * 0.48 + 1.1).toFixed(2))));
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((cursor + durationSec).toFixed(2));
    cursor = endSec + 0.25;
    return { speaker: line.speaker, text: line.text.trim(), style: line.style, durationSec, startSec, endSec };
  });
  const srt = segments
    .map((seg, i) => `${i + 1}\n${formatSrtTimeClient(seg.startSec, false)} --> ${formatSrtTimeClient(seg.endSec, false)}\n${seg.speaker ? `${seg.speaker}: ` : ''}${seg.text}`)
    .join('\n\n');
  const vtt =
    'WEBVTT\n\n' +
    segments
      .map((seg) => `${formatSrtTimeClient(seg.startSec, true)} --> ${formatSrtTimeClient(seg.endSec, true)}\n${seg.speaker ? `${seg.speaker}: ` : ''}${seg.text}`)
      .join('\n\n');
  return { segments, srt, vtt, totalDurationSec: Number(Math.max(3, cursor).toFixed(2)) };
}

function buildLocalFallbackScript(params: {
  topic: string;
  sceneType: ScenePresetId;
  languageCode: string;
  characters: CastCharacter[];
  productLabel?: string;
  locationLabel?: string;
}) {
  const isArabic = params.languageCode.startsWith('ar');
  const cleanTopic = params.topic.trim() || (isArabic ? 'عرض تعريفي سريع' : 'Quick intro presentation');
  const prod = params.productLabel?.trim();
  const loc = params.locationLabel?.trim();

  const lines: Array<{ speaker: string; text: string }> = [];
  if (params.characters.length === 1) {
    const c = params.characters[0];
    if (isArabic) {
      lines.push({ speaker: c.name, text: `أهلاً بكم! أنا ${c.name}، هكلمكم النهاردة عن ${cleanTopic}.` });
      if (loc) lines.push({ speaker: c.name, text: `إحنا دلوقتي موجودين في ${loc} علشان تشوفوا كل التفاصيل على الطبيعة.` });
      if (prod) lines.push({ speaker: c.name, text: `معايا هنا ${prod}، منتج عملي ومناسب للاستخدام اليومي.` });
      lines.push({ speaker: c.name, text: `لو عايز تفاصيل أكتر، سيب رسالتك وهنرد عليك فوراً!` });
    } else {
      lines.push({ speaker: c.name, text: `Hello everyone! I am ${c.name}, and today we are talking about ${cleanTopic}.` });
      if (loc) lines.push({ speaker: c.name, text: `We are coming to you live from ${loc}.` });
      if (prod) lines.push({ speaker: c.name, text: `Here in my hand is ${prod}, crafted for everyday performance.` });
      lines.push({ speaker: c.name, text: `Reach out today for full details and live support!` });
    }
  } else {
    params.characters.forEach((c, idx) => {
      if (isArabic) {
        if (idx === 0) {
          lines.push({ speaker: c.name, text: `أهلاً بيك يا ${params.characters[1].name}! النهاردة بنناقش ${cleanTopic}.` });
        } else if (idx === 1) {
          lines.push({ speaker: c.name, text: `موضوع مهم جداً، خصوصاً${loc ? ` في ${loc}` : ''}${prod ? ` ومع وجود ${prod}` : ''}.` });
        } else {
          lines.push({ speaker: c.name, text: `وأنا كـ${c.roleTitle} بأكد إن التنفيذ السهل والسريع هو الأهم للعميل.` });
        }
      } else {
        if (idx === 0) {
          lines.push({ speaker: c.name, text: `Welcome ${params.characters[1].name}! Today let us discuss ${cleanTopic}.` });
        } else if (idx === 1) {
          lines.push({ speaker: c.name, text: `Great topic${loc ? ` here at ${loc}` : ''}${prod ? ` featuring ${prod}` : ''}.` });
        } else {
          lines.push({ speaker: c.name, text: `As ${c.roleTitle}, I believe clear and fast results matter most.` });
        }
      }
    });
    if (isArabic) {
      lines.push({ speaker: params.characters[0].name, text: `ممتاز! تابعوا النقاط اللي على الشاشة وابدأوا فوراً.` });
    } else {
      lines.push({ speaker: params.characters[0].name, text: `Awesome! Follow the key points on screen and let us get started.` });
    }
  }

  const bullets = isArabic
    ? [cleanTopic.slice(0, 40), loc ? `المكان: ${loc}` : 'تصميم مجاني داخل المتصفح', prod ? `المنتج: ${prod}` : 'ترجمة تلقائية أسفل الفيديو', 'جاهز للتحميل بصيغة WebM و SRT']
    : [cleanTopic.slice(0, 40), loc ? `Location: ${loc}` : '100% Free browser studio', prod ? `Product: ${prod}` : 'Auto burned-in subtitles', 'Ready to download as WebM & SRT'];

  const timed = buildLocalTimedSubtitles(lines);
  return {
    title: cleanTopic.slice(0, 72),
    segments: timed.segments,
    whiteboardBullets: bullets,
    srt: timed.srt,
    vtt: timed.vtt,
    sourceLabel: isArabic ? 'قالب محلي مجاني (قابل للتعديل)' : 'Free local template (editable)',
  };
}

function triggerDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function downloadText(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createCharacter(index: number, isAr: boolean): CastCharacter {
  const maleNames = ['طارق', 'كريم', 'عمر', 'يوسف'];
  const femaleNames = ['سارة', 'نور', 'ليلى', 'منى'];
  const voices = ['Puck', 'Kore', 'Charon', 'Zephyr'];
  const isFemale = index % 2 === 1;
  return {
    id: `char-${Date.now().toString(36)}-${index}`,
    name: isAr ? (isFemale ? femaleNames[index % 4] : maleNames[index % 4]) : isFemale ? `Sara ${index + 1}` : `Tarek ${index + 1}`,
    roleTitle: isAr ? (index === 0 ? 'مقدم رئيسي' : 'مشارك في الحوار') : index === 0 ? 'Lead Host' : 'Co-Host',
    jobOutfit: index === 0 ? 'suit' : 'news_anchor',
    voiceId: voices[index % voices.length],
    styleMode: 'realistic',
    portraitDataUrl: null,
    accessories: [],
    hairMakeup: 'natural',
    hairTintColor: 'none',
    garmentOverlayDataUrl: null,
    productInHandDataUrl: null,
    productLabel: '',
  };
}

function loadImgAsync(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
}

type StudioSubTab = 'cast' | 'voice' | 'scene' | 'produce';

export function VirtualAvatarsView({
  uid,
  language,
  savedOutputs,
  onRefresh,
  onNotify,
}: VirtualAvatarsViewProps) {
  const isAr = language === 'ar';
  const [subTab, setSubTab] = useState<StudioSubTab>('cast');
  const [voices, setVoices] = useState<VoicePreset[]>(DEFAULT_VOICES);
  const [languages, setLanguages] = useState<AvatarLanguageOption[]>(DEFAULT_LANGUAGES);

  // Cast state (1 to 4 characters)
  const [characters, setCharacters] = useState<CastCharacter[]>(() => [createCharacter(0, isAr)]);
  const [activeCharId, setActiveCharId] = useState<string>('');

  // Scene state
  const [sceneType, setSceneType] = useState<ScenePresetId>('whiteboard');
  const [sceneTitle, setSceneTitle] = useState(isAr ? 'شرح مبسط على السبورة' : 'Whiteboard Lesson');
  const [locationLabel, setLocationLabel] = useState(isAr ? 'أهرامات الجيزة - القاهرة' : 'Cairo, Egypt');
  const [offerPriceTag, setOfferPriceTag] = useState(isAr ? 'خصم 25%' : '25% OFF');
  const [backgroundDataUrl, setBackgroundDataUrl] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [languageCode, setLanguageCode] = useState('ar-EG');
  const [burnSubtitles, setBurnSubtitles] = useState(true);

  // Voice Cloning (Style Design — Honest Free Tier)
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [voiceSampleDataUrl, setVoiceSampleDataUrl] = useState<string | null>(null);
  const [voiceSampleBase64, setVoiceSampleBase64] = useState('');
  const [voiceSampleMime, setVoiceSampleMime] = useState('audio/webm');
  const [clonedVoiceStyle, setClonedVoiceStyle] = useState('');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [recordingMic, setRecordingMic] = useState(false);
  const [analyzingVoice, setAnalyzingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micChunksRef = useRef<BlobPart[]>([]);

  // Production / Script / Subtitles / Video state
  const [topic, setTopic] = useState(isAr ? 'شرح ميزة المنتج الجديد في 3 نقاط بسيطة' : 'Explain the new product in 3 clear points');
  const [customTone, setCustomTone] = useState(isAr ? 'ودود ومقنع وطبيعي' : 'Friendly, natural, persuasive');
  const [durationTargetSec, setDurationTargetSec] = useState(18);
  const [segments, setSegments] = useState<SubtitleSegment[]>(() =>
    buildLocalTimedSubtitles([
      {
        speaker: isAr ? 'طارق' : 'Tarek 1',
        text: isAr
          ? 'أهلاً بكم في استوديو الشخصيات الافتراضية المجاني جوه أطلس!'
          : 'Welcome to the free Virtual Avatars Studio inside Atlas!',
      },
    ]).segments
  );
  const [whiteboardBullets, setWhiteboardBullets] = useState<string[]>(
    isAr
      ? ['شخصية حقيقية أو كرتونية مجاناً', 'تغيير الملابس والمنتج والمكان', 'ترجمة تلقائية أسفل الفيديو']
      : ['Realistic or cartoon avatar free', 'Swap outfits, products & scenes', 'Auto burned-in subtitles']
  );
  const [srtText, setSrtText] = useState('');
  const [vttText, setVttText] = useState('');
  const [scriptSourceLabel, setScriptSourceLabel] = useState('');

  const [audioBase64, setAudioBase64] = useState<string | null>(null);
  const [audioMimeType, setAudioMimeType] = useState('audio/wav');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioSourceLabel, setAudioSourceLabel] = useState('');

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState(0);

  const [busyStep, setBusyStep] = useState<'idle' | 'script' | 'tts' | 'compose' | 'subtitles' | 'save'>('idle');
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const selectedChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0],
    [activeCharId, characters]
  );

  const selectedLang = useMemo(
    () => languages.find((l) => l.code === languageCode) || DEFAULT_LANGUAGES[0],
    [languageCode, languages]
  );

  const avatarSavedProjects = useMemo(
    () => savedOutputs.filter((o) => o.title.startsWith(AVATAR_PROJECT_PREFIX)),
    [savedOutputs]
  );

  // Sync initial active character ID
  useEffect(() => {
    if (!activeCharId && characters[0]) {
      setActiveCharId(characters[0].id);
    }
  }, [activeCharId, characters]);

  // Fetch server preset catalog (zero secrets, public read-only)
  useEffect(() => {
    let active = true;
    fetch('/api/avatars/presets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.voices) && data.voices.length > 0) setVoices(data.voices);
        if (Array.isArray(data.languages) && data.languages.length > 0) setLanguages(data.languages);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Re-render live Canvas preview immediately whenever any visual setting changes
  useEffect(() => {
    let cancelled = false;
    const draw = async () => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      canvas.width = aspectRatio === '9:16' ? 540 : 960;
      canvas.height = aspectRatio === '9:16' ? 960 : 540;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bgImg = backgroundDataUrl ? await loadImgAsync(backgroundDataUrl).catch(() => null) : null;
      const charImgs = new Map<string, HTMLImageElement>();
      const productImgs = new Map<string, HTMLImageElement>();
      const garmentImgs = new Map<string, HTMLImageElement>();

      for (const ch of characters) {
        if (ch.portraitDataUrl) {
          const im = await loadImgAsync(ch.portraitDataUrl).catch(() => null);
          if (im) charImgs.set(ch.id, im);
        }
        if (ch.productInHandDataUrl) {
          const im = await loadImgAsync(ch.productInHandDataUrl).catch(() => null);
          if (im) productImgs.set(ch.id, im);
        }
        if (ch.garmentOverlayDataUrl) {
          const im = await loadImgAsync(ch.garmentOverlayDataUrl).catch(() => null);
          if (im) garmentImgs.set(ch.id, im);
        }
      }
      if (cancelled) return;

      renderFrameToCanvas(
        ctx,
        {
          aspectRatio,
          sceneType,
          sceneTitle,
          locationLabel,
          backgroundDataUrl,
          characters,
          segments,
          whiteboardBullets,
          rtl: selectedLang.rtl,
          burnSubtitles,
          offerPriceTag,
        },
        0.8,
        bgImg,
        charImgs,
        productImgs,
        garmentImgs
      );
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, [
    aspectRatio,
    backgroundDataUrl,
    burnSubtitles,
    characters,
    locationLabel,
    offerPriceTag,
    sceneTitle,
    sceneType,
    segments,
    selectedLang.rtl,
    whiteboardBullets,
  ]);

  // Revoke object URLs on unmount/replace
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const updateSelectedChar = useCallback(
    (patch: Partial<CastCharacter>) => {
      if (!selectedChar) return;
      setCharacters((prev) => prev.map((c) => (c.id === selectedChar.id ? { ...c, ...patch } : c)));
    },
    [selectedChar]
  );

  const handleAddCharacter = () => {
    if (characters.length >= 4) return;
    const next = createCharacter(characters.length, isAr);
    setCharacters((prev) => [...prev, next]);
    setActiveCharId(next.id);
    onNotify(
      'success',
      isAr ? 'تمت إضافة شخصية جديدة' : 'Character added',
      isAr ? `الآن يمكنك عمل حوار بين ${characters.length + 1} شخصيات في فيديو واحد.` : `Cast now has ${characters.length + 1} characters.`
    );
  };

  const handleRemoveCharacter = (id: string) => {
    if (characters.length <= 1) return;
    const remaining = characters.filter((c) => c.id !== id);
    setCharacters(remaining);
    if (activeCharId === id) setActiveCharId(remaining[0].id);
  };

  const handleImageUpload = async (
    ev: ChangeEvent<HTMLInputElement>,
    target: 'portrait' | 'garment' | 'product' | 'background'
  ) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('error', isAr ? 'صيغة غير مدعومة' : 'Unsupported file', isAr ? 'ارفع صورة (PNG/JPG/WebP).' : 'Please upload an image file.');
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      onNotify('error', isAr ? 'حجم الصورة كبير' : 'Image too large', isAr ? 'الحد الأقصى 7 ميجابايت.' : 'Max image size is 7 MB.');
      return;
    }
    const { dataUrl } = await readFileAsDataUrl(file);
    if (target === 'background') {
      setBackgroundDataUrl(dataUrl);
      setSceneType('custom_image');
    } else if (target === 'portrait') {
      updateSelectedChar({ portraitDataUrl: dataUrl });
    } else if (target === 'garment') {
      updateSelectedChar({ garmentOverlayDataUrl: dataUrl });
    } else if (target === 'product') {
      updateSelectedChar({ productInHandDataUrl: dataUrl });
    }
  };

  const toggleAccessory = (acc: AccessoryId) => {
    if (!selectedChar) return;
    const exists = selectedChar.accessories.includes(acc);
    const next = exists
      ? selectedChar.accessories.filter((a) => a !== acc)
      : [...selectedChar.accessories, acc];
    updateSelectedChar({ accessories: next });
  };

  // Free browser speechSynthesis fallback
  const speakWithBrowser = (text: string, voiceGender: 'male' | 'female', bcp47: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onNotify('warning', isAr ? 'صوت المتصفح غير متاح' : 'Speech unavailable', isAr ? 'المتصفح الحالي لا يدعم Web Speech API.' : 'Browser does not support Web Speech API.');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = bcp47;
    utter.pitch = voiceGender === 'female' ? 1.15 : 0.88;
    utter.rate = 0.98;
    const avail = window.speechSynthesis.getVoices();
    const matched = avail.find((v) => v.lang.toLowerCase().startsWith(bcp47.slice(0, 2).toLowerCase()));
    if (matched) utter.voice = matched;
    window.speechSynthesis.speak(utter);
  };

  const handlePreviewVoice = async (preset: VoicePreset) => {
    setPreviewingVoiceId(preset.id);
    const sampleText = selectedLang.code.startsWith('ar')
      ? `أهلاً بك، أنا ${preset.labelAr.split(' ')[0]}، وده مثال مجاني لصوتي جوه أطلس.`
      : `Hello! This is a free voice preview for ${preset.id} inside Atlas.`;
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/avatars/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          languageCode,
          lines: [{ speaker: preset.id, text: sampleText, voice: preset.id, style: preset.styleHint }],
          clonedVoiceStyle: clonedVoiceStyle || undefined,
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.audioBase64) {
        const mime = data.mimeType || 'audio/wav';
        const bin = atob(data.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
      } else {
        speakWithBrowser(sampleText, preset.gender, selectedLang.bcp47);
        onNotify(
          'info',
          isAr ? 'معاينة عبر صوت المتصفح المجاني' : 'Browser free voice preview',
          isAr
            ? `تم استخدام صوت المتصفح المجاني لأن محرك TTS السحابي أرجع: HTTP ${resp.status}.`
            : `Used free browser voice (cloud TTS returned HTTP ${resp.status}).`
        );
      }
    } catch {
      speakWithBrowser(sampleText, preset.gender, selectedLang.bcp47);
    } finally {
      setPreviewingVoiceId(null);
    }
  };

  // Microphone recording for voice style sample
  const handleToggleMic = async () => {
    if (recordingMic) {
      mediaRecorderRef.current?.stop();
      setRecordingMic(false);
      return;
    }
    if (!voiceConsent) {
      onNotify(
        'warning',
        isAr ? 'الموافقة مطلوبة' : 'Consent required',
        isAr ? 'فعّل مربع الموافقة الصريحة على استخدام عينة صوتك أولاً.' : 'Please confirm explicit consent before recording your voice.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      micChunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) micChunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(micChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const file = new File([blob], 'voice-sample.webm', { type: blob.type });
        const loaded = await readFileAsDataUrl(file);
        setVoiceSampleDataUrl(loaded.dataUrl);
        setVoiceSampleBase64(loaded.base64);
        setVoiceSampleMime(blob.type || 'audio/webm');
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecordingMic(true);
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر تشغيل الميكروفون' : 'Mic error',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleUploadVoiceSample = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!voiceConsent) {
      onNotify('warning', isAr ? 'الموافقة مطلوبة' : 'Consent required', isAr ? 'فعّل مربع الموافقة قبل رفع عينة صوت.' : 'Confirm consent before uploading.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      onNotify('error', isAr ? 'حجم الصوت كبير' : 'Audio too large', isAr ? 'الحد الأقصى 8 ميجابايت.' : 'Max audio size is 8 MB.');
      return;
    }
    const loaded = await readFileAsDataUrl(file);
    setVoiceSampleDataUrl(loaded.dataUrl);
    setVoiceSampleBase64(loaded.base64);
    setVoiceSampleMime(file.type || 'audio/webm');
  };

  const handleAnalyzeVoiceSample = async () => {
    if (!voiceSampleBase64 || !voiceConsent) {
      onNotify('warning', isAr ? 'أضف عينة صوت أولاً' : 'Missing sample', isAr ? 'سجّل أو ارفع عينة صوت مع تفعيل الموافقة.' : 'Record or upload a sample with consent.');
      return;
    }
    setAnalyzingVoice(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/avatars/analyze-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          audioBase64: voiceSampleBase64,
          mimeType: voiceSampleMime,
          consentConfirmed: true,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        onNotify(
          'warning',
          isAr ? 'تحليل الصوت السحابي غير متاح الآن' : 'Cloud analysis unavailable',
          String(data.error || `HTTP ${resp.status}`)
        );
        return;
      }
      setVoiceTranscript(String(data.transcript || ''));
      setClonedVoiceStyle(String(data.voicePersonaStyle || ''));
      if (data.suggestedBaseVoice && selectedChar) {
        updateSelectedChar({ voiceId: data.suggestedBaseVoice });
      }
      onNotify(
        'success',
        isAr ? 'تم استخراج بصمة أسلوب صوتك' : 'Voice style extracted',
        isAr ? 'تم ربط نبرة الصوت وأسلوب الإلقاء بتصميم الصوت المجاني.' : 'Voice tone guidance linked to free Voice Design.'
      );
    } catch (err) {
      onNotify('error', isAr ? 'خطأ أثناء تحليل الصوت' : 'Voice analysis failed', err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzingVoice(false);
    }
  };

  const rebuildSubtitles = async (nextSegments: SubtitleSegment[]) => {
    setBusyStep('subtitles');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/avatars/subtitles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          lines: nextSegments.map((s) => ({ speaker: s.speaker, text: s.text, style: s.style })),
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setSegments(data.segments);
        setSrtText(data.srt);
        setVttText(data.vtt);
      } else {
        const local = buildLocalTimedSubtitles(nextSegments);
        setSegments(local.segments);
        setSrtText(local.srt);
        setVttText(local.vtt);
      }
    } catch {
      const local = buildLocalTimedSubtitles(nextSegments);
      setSegments(local.segments);
      setSrtText(local.srt);
      setVttText(local.vtt);
    } finally {
      setBusyStep('idle');
    }
  };

  // Full Autonomous FREE Pipeline: Script -> Audio (Gemini Free TTS or Web Speech) -> WebM Video with Burned-in Subtitles
  const handleAutonomousProduce = async () => {
    setSubTab('produce');
    setBusyStep('script');
    setProgressPct(8);
    setProgressLabel(isAr ? '1/3 كتابة السيناريو والترجمة التلقائية...' : '1/3 Generating script & subtitles...');

    let activeSegments = segments;
    let activeBullets = whiteboardBullets;
    let generatedTitle = sceneTitle;

    try {
      const token = await getAuthToken();
      const scriptResp = await fetch('/api/avatars/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          topic,
          sceneType,
          languageCode,
          characters: characters.map((c) => ({ name: c.name, role: c.roleTitle, outfit: c.jobOutfit })),
          durationTargetSec,
          productName: characters.find((c) => c.productLabel)?.productLabel || undefined,
          locationLabel: locationLabel || undefined,
          customTone,
        }),
      });
      const scriptData = await scriptResp.json();
      if (scriptResp.ok && scriptData.ok && Array.isArray(scriptData.segments) && scriptData.segments.length > 0) {
        activeSegments = scriptData.segments;
        activeBullets = Array.isArray(scriptData.whiteboardBullets) ? scriptData.whiteboardBullets : activeBullets;
        generatedTitle = scriptData.title || generatedTitle;
        setSegments(activeSegments);
        setWhiteboardBullets(activeBullets);
        setSceneTitle(generatedTitle);
        setSrtText(scriptData.srt || '');
        setVttText(scriptData.vtt || '');
        setScriptSourceLabel(`${scriptData.modelUsed} (مجاني)`);
      } else {
        const localFallback = buildLocalFallbackScript({
          topic,
          sceneType,
          languageCode,
          characters,
          productLabel: characters.find((c) => c.productLabel)?.productLabel,
          locationLabel,
        });
        activeSegments = localFallback.segments;
        activeBullets = localFallback.whiteboardBullets;
        generatedTitle = localFallback.title;
        setSegments(activeSegments);
        setWhiteboardBullets(activeBullets);
        setSceneTitle(generatedTitle);
        setSrtText(localFallback.srt);
        setVttText(localFallback.vtt);
        setScriptSourceLabel(localFallback.sourceLabel);
        onNotify(
          'info',
          isAr ? 'تم استخدام قالب سيناريو محلي مجاني' : 'Used free local script template',
          isAr
            ? `استجابة الخادم (HTTP ${scriptResp.status}): تم إنشاء سيناريو قابل للتعديل مجاناً بدون توقف.`
            : `Server returned HTTP ${scriptResp.status}; created an editable free local script.`
        );
      }

      // Step 2: Try Free-Tier Gemini TTS
      setBusyStep('tts');
      setProgressPct(22);
      setProgressLabel(isAr ? '2/3 توليد الصوت المجاني للشخصيات...' : '2/3 Synthesizing free voice track...');

      let wavB64: string | null = null;
      let wavMime = 'audio/wav';
      try {
        const ttsResp = await fetch('/api/avatars/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            languageCode,
            lines: activeSegments.map((s) => {
              const ch = characters.find((c) => c.name === s.speaker) || characters[0];
              return { speaker: s.speaker, text: s.text, voice: ch.voiceId, style: s.style };
            }),
            clonedVoiceStyle: clonedVoiceStyle || undefined,
          }),
        });
        const ttsData = await ttsResp.json();
        if (ttsResp.ok && ttsData.ok && ttsData.audioBase64) {
          const nextWav = String(ttsData.audioBase64);
          wavB64 = nextWav;
          wavMime = ttsData.mimeType || 'audio/wav';
          setAudioBase64(nextWav);
          setAudioMimeType(wavMime);
          const bin = atob(nextWav);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          if (audioUrl) URL.revokeObjectURL(audioUrl);
          setAudioUrl(URL.createObjectURL(new Blob([bytes], { type: wavMime })));
          setAudioSourceLabel(`${ttsData.modelUsed} (WAV حقيقي)`);
        } else {
          setAudioBase64(null);
          setAudioSourceLabel(
            isAr
              ? `فيديو بدون مسار WAV (HTTP ${ttsResp.status}) — يمكنك تشغيل الصوت عبر زر المتصفح المجاني`
              : `No WAV track (HTTP ${ttsResp.status}) — browser Web Speech preview available`
          );
        }
      } catch {
        setAudioBase64(null);
        setAudioSourceLabel(isAr ? 'وضع تركيب فيديو مجاني بدون WAV' : 'Silent WebM mode (free)');
      }

      // Step 3: Compose Real Downloadable WebM Video in Browser (100% Free!)
      setBusyStep('compose');
      setProgressLabel(isAr ? '3/3 تركيب الفيديو والترجمة داخل المتصفح...' : '3/3 Composing WebM video & subtitles...');
      const composed = await composeAvatarVideoWebM({
        aspectRatio,
        sceneType,
        sceneTitle: generatedTitle,
        locationLabel,
        backgroundDataUrl,
        characters,
        segments: activeSegments,
        whiteboardBullets: activeBullets,
        rtl: selectedLang.rtl,
        burnSubtitles,
        offerPriceTag,
        audioWavBase64: wavB64,
        audioMimeType: wavMime,
        onProgress: (pct, lbl) => {
          setProgressPct(pct);
          setProgressLabel(lbl);
        },
      });
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoUrl(composed.url);
      setVideoDurationSec(composed.durationSec);
      onNotify(
        'success',
        isAr ? 'تم إنتاج الفيديو المجاني بنجاح!' : 'Free video produced!',
        isAr
          ? `الفيديو جاهز للعرض والتحميل (${composed.durationSec.toFixed(1)} ثانية) مع الترجمة التلقائية.`
          : `Video is ready to play and download (${composed.durationSec.toFixed(1)}s).`
      );
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر إكمال تركيب الفيديو' : 'Production error',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyStep('idle');
    }
  };

  const handleSaveProject = async () => {
    setBusyStep('save');
    try {
      const payloadSummary = [
        `المشهد: ${sceneType} | الأبعاد: ${aspectRatio} | اللغة: ${languageCode}`,
        `الشخصيات (${characters.length}): ${characters.map((c) => `${c.name} (${c.jobOutfit}, ${c.styleMode}, صوت: ${c.voiceId})`).join('، ')}`,
        clonedVoiceStyle ? `بصمة الصوت: ${clonedVoiceStyle}` : '',
        '',
        'النقاط:',
        ...whiteboardBullets.map((b) => `• ${b}`),
        '',
        'الحوار:',
        ...segments.map((s) => `${s.speaker}: ${s.text}`),
        '',
        srtText ? `SRT:\n${srtText}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      await createServiceOutput(uid, {
        moduleKey: 'creative_design',
        title: `${AVATAR_PROJECT_PREFIX} ${sceneTitle || topic}`.slice(0, 140),
        inputPrompt: topic,
        outputText: payloadSummary,
        agentId: 'creative_agent',
      });
      await onRefresh();
      onNotify(
        'success',
        isAr ? 'تم حفظ المشروع في Firebase' : 'Project saved to Firebase',
        isAr ? 'تم حفظ السيناريو وإعدادات الشخصيات والترجمة.' : 'Script, cast settings, and subtitles saved.'
      );
    } catch (err) {
      onNotify('error', isAr ? 'فشل حفظ المشروع' : 'Save failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep('idle');
    }
  };

  const handleSnapshotPng = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    triggerDownload(canvas.toDataURL('image/png'), `atlas-avatar-${Date.now()}.png`);
  };

  const handleDownloadWav = () => {
    if (!audioBase64) return;
    const bin = atob(audioBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: audioMimeType || 'audio/wav' }));
    triggerDownload(url, `atlas-avatar-audio-${Date.now()}.wav`);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const subTabs: Array<{ id: StudioSubTab; labelAr: string; labelEn: string; icon: typeof UserCheck }> = [
    { id: 'cast', labelAr: 'الشخصيات والمظهر', labelEn: 'Cast & Look', icon: UserCheck },
    { id: 'voice', labelAr: 'صوتي المستنسخ', labelEn: 'Voice Style', icon: Mic },
    { id: 'scene', labelAr: 'المكان والمشهد', labelEn: 'Scene & Place', icon: ImagePlus },
    { id: 'produce', labelAr: 'الإنتاج والفيديو', labelEn: 'Auto Video', icon: Clapperboard },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <h1 className="text-xl md:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
            <Clapperboard className="w-6 h-6 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{isAr ? 'الشخصيات الافتراضية' : 'Virtual Avatars Studio'}</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? 'تنفيذ مجاني بالكامل (0$): شخصية حقيقية أو كرتونية، تجربة ملابس وإكسسوارات ومنتجات، عدة شخصيات في فيديو واحد، ترجمة تلقائية وتركيب WebM داخل المتصفح.'
              : '100% Free Execution ($0): realistic or cartoon avatars, outfit/accessory/product try-on, multi-character dialogue, auto subtitles, and in-browser WebM rendering.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleAutonomousProduce}
          disabled={busyStep !== 'idle'}
          className="min-h-[46px] px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 shrink-0 transition-colors"
        >
          {busyStep !== 'idle' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          <span>{isAr ? 'اكتب الكلام وركّب الفيديو تلقائياً' : 'Auto Write & Compose Video'}</span>
        </button>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2">
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[42px] px-4 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
                active
                  ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{isAr ? tab.labelAr : tab.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls Column */}
        <div className="lg:col-span-7 space-y-5">
          {/* === TAB 1: CAST & LOOK === */}
          {subTab === 'cast' && selectedChar && (
            <div className="space-y-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              {/* Cast selector (1 to 4 characters) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {isAr ? `طاقم الشخصيات (${characters.length}/4)` : `Cast Characters (${characters.length}/4)`}
                  </span>
                  <button
                    type="button"
                    onClick={handleAddCharacter}
                    disabled={characters.length >= 4}
                    className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-amber-500 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-40 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isAr ? 'أضف شخصية للحوار' : 'Add Character'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {characters.map((ch) => (
                    <div key={ch.id} className="inline-flex items-center rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setActiveCharId(ch.id)}
                        className={`px-3 py-2 text-xs font-semibold ${
                          selectedChar.id === ch.id
                            ? 'bg-slate-900 text-white dark:bg-amber-600'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {ch.name}
                      </button>
                      {characters.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCharacter(ch.id)}
                          aria-label={isAr ? 'حذف الشخصية' : 'Remove character'}
                          className="px-2 py-2 bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Name & Role */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'اسم الشخصية' : 'Character Name'}</span>
                  <input
                    type="text"
                    value={selectedChar.name}
                    onChange={(e) => updateSelectedChar({ name: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'المسمى الوظيفي' : 'Role / Title'}</span>
                  <input
                    type="text"
                    value={selectedChar.roleTitle}
                    onChange={(e) => updateSelectedChar({ roleTitle: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
              </div>

              {/* Lookalike vs Cartoon */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'شكل الشخصية (حقيقية شبهك / كرتونية)' : 'Avatar Style'}</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { id: 'realistic', labelAr: 'شخصية شبهي بالظبط', labelEn: 'Exact Lookalike' },
                      { id: 'cartoon', labelAr: 'شخصية كرتونية مني', labelEn: 'Cartoon Filter (Free)' },
                    ] as Array<{ id: AvatarStyleMode; labelAr: string; labelEn: string }>
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => updateSelectedChar({ styleMode: mode.id })}
                      className={`min-h-[42px] px-3 rounded-lg border text-xs font-bold transition-colors ${
                        selectedChar.styleMode === mode.id
                          ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isAr ? mode.labelAr : mode.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              {/* Upload Portrait / Garment / Product */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="cursor-pointer rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-amber-500 transition-colors">
                  <Camera className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <span className="text-xs font-semibold">{isAr ? 'صورتك (للشخصية)' : 'Your Photo'}</span>
                  <span className="text-[11px] text-slate-500">{selectedChar.portraitDataUrl ? (isAr ? 'تم الرفع ✓' : 'Uploaded ✓') : isAr ? 'ارفع صورة وجهك' : 'Upload portrait'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleImageUpload(e, 'portrait')} />
                </label>

                <label className="cursor-pointer rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-amber-500 transition-colors">
                  <Shirt className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <span className="text-xs font-semibold">{isAr ? 'تجربة لبس (صورة)' : 'Try-On Garment'}</span>
                  <span className="text-[11px] text-slate-500">{selectedChar.garmentOverlayDataUrl ? (isAr ? 'تم التركيب ✓' : 'Attached ✓') : isAr ? 'صورة تيشيرت/جاكت' : 'Upload clothing'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleImageUpload(e, 'garment')} />
                </label>

                <label className="cursor-pointer rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-amber-500 transition-colors">
                  <ShoppingBag className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <span className="text-xs font-semibold">{isAr ? 'مسك منتج في إيدها' : 'Product in Hand'}</span>
                  <span className="text-[11px] text-slate-500">{selectedChar.productInHandDataUrl ? (isAr ? 'تم التركيب ✓' : 'Attached ✓') : isAr ? 'ارفع صورة المنتج' : 'Upload product'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleImageUpload(e, 'product')} />
                </label>
              </div>

              {(selectedChar.productInHandDataUrl || selectedChar.productLabel) && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={selectedChar.productLabel}
                    onChange={(e) => updateSelectedChar({ productLabel: e.target.value })}
                    placeholder={isAr ? 'اسم المنتج الظاهر تحت الصورة...' : 'Product label on video...'}
                    className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  {selectedChar.productInHandDataUrl && (
                    <button
                      type="button"
                      onClick={() => updateSelectedChar({ productInHandDataUrl: null, productLabel: '' })}
                      className="min-h-[38px] px-3 rounded-lg border border-red-300 dark:border-red-900 text-xs text-red-600"
                    >
                      {isAr ? 'إزالة المنتج' : 'Remove'}
                    </button>
                  )}
                </div>
              )}

              {/* Profession outfit */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'اللبس حسب الشغلانة' : 'Outfit by Profession'}</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {OUTFIT_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => updateSelectedChar({ jobOutfit: o.id })}
                      className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold ${
                        selectedChar.jobOutfit === o.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-600 dark:border-amber-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isAr ? o.labelAr : o.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              {/* Accessories */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'تجربة النضارة والساعة والإكسسوار' : 'Accessories Try-On'}</span>
                <div className="flex flex-wrap gap-2">
                  {ACCESSORY_OPTIONS.map((acc) => {
                    const active = selectedChar.accessories.includes(acc.id);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleAccessory(acc.id)}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold ${
                          active
                            ? 'border-amber-600 bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isAr ? acc.labelAr : acc.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Hairstyle tint & Makeup */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'المكياج وإضاءة الوجه' : 'Makeup & Lighting'}</span>
                  <select
                    value={selectedChar.hairMakeup}
                    onChange={(e) => updateSelectedChar({ hairMakeup: e.target.value as HairMakeupPresetId })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  >
                    {HAIR_MAKEUP_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>{isAr ? m.labelAr : m.labelEn}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'لون / تسريحة الشعر' : 'Hair Color Tint'}</span>
                  <div className="flex flex-wrap gap-2">
                    {HAIR_TINT_OPTIONS.map((tint) => (
                      <button
                        key={tint.value}
                        type="button"
                        onClick={() => updateSelectedChar({ hairTintColor: tint.value })}
                        title={isAr ? tint.labelAr : tint.labelEn}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 ${
                          selectedChar.hairTintColor === tint.value
                            ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/40'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <span className={`w-3 h-3 rounded-full shrink-0 ${tint.swatchClass}`} />
                        <span>{isAr ? tint.labelAr : tint.labelEn}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Preset Male & Female Voices */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {isAr ? 'أصوات جاهزة رجالي وستاتي (معاينة مجانية)' : 'Preset Male & Female Voices'}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {voices.map((v) => {
                    const selected = selectedChar.voiceId === v.id;
                    return (
                      <div
                        key={v.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
                          selected
                            ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/30'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => updateSelectedChar({ voiceId: v.id })}
                          className="text-start flex-1 min-w-0"
                        >
                          <div className="text-xs font-bold truncate">{isAr ? v.labelAr : v.labelEn}</div>
                          <div className="text-[11px] text-slate-500">{v.gender === 'male' ? (isAr ? 'رجالي' : 'Male') : isAr ? 'ستاتي' : 'Female'}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePreviewVoice(v)}
                          disabled={previewingVoiceId === v.id}
                          aria-label={isAr ? 'استماع للصوت' : 'Preview voice'}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {previewingVoiceId === v.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* === TAB 2: VOICE STYLE / CLONED VOICE === */}
          {subTab === 'voice' && (
            <div className="space-y-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="space-y-1">
                <h2 className="text-base font-bold">{isAr ? 'تحليل بصمة صوتي (مجاني)' : 'Free Voice Style Analysis'}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isAr
                    ? 'الأمانة التقنية: استنساخ النبرة البيومترية المطابق بنسبة 100% يحتاج محركات مدفوعة؛ هنا نستخدم تحليل Gemini المجاني لاستخراج النبرة والسرعة واللهجة وربطها بمحرك Voice Design المجاني.'
                    : 'Honest note: exact biometric waveform cloning requires paid engines. Here Atlas uses free Gemini transcription to extract tone, pace, and dialect guidance for Voice Design.'}
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceConsent}
                  onChange={(e) => setVoiceConsent(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-amber-600"
                />
                <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                  {isAr
                    ? 'أؤكد أن عينة الصوت خاصة بي أو لدي موافقة صريحة من صاحبها لتحليل أسلوب الإلقاء فقط.'
                    : 'I confirm this voice sample is mine or used with explicit owner consent for style analysis.'}
                </span>
              </label>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleToggleMic()}
                  className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 ${
                    recordingMic
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 text-white dark:bg-amber-600'
                  }`}
                >
                  {recordingMic ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{recordingMic ? (isAr ? 'إيقاف التسجيل' : 'Stop Recording') : isAr ? 'سجّل صوتك بالمايك' : 'Record Mic Sample'}</span>
                </button>

                <label className="cursor-pointer min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Upload className="w-4 h-4" />
                  <span>{isAr ? 'رفع ملف صوتي' : 'Upload Audio'}</span>
                  <input type="file" accept="audio/*" className="hidden" onChange={(e) => void handleUploadVoiceSample(e)} />
                </label>
              </div>

              {voiceSampleDataUrl && (
                <div className="space-y-3 pt-2">
                  <audio controls src={voiceSampleDataUrl} className="w-full" />
                  <button
                    type="button"
                    onClick={() => void handleAnalyzeVoiceSample()}
                    disabled={analyzingVoice || !voiceConsent}
                    className="min-h-[42px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    {analyzingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    <span>{isAr ? 'استخراج بصمة الأسلوب وربطها' : 'Analyze Voice Style'}</span>
                  </button>
                </div>
              )}

              <label className="block space-y-1 pt-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {isAr ? 'وصف أسلوب الصوت المربوط بالإنتاج (يمكنك تعديله يدوياً أيضاً)' : 'Linked Voice Style Description (editable)'}
                </span>
                <textarea
                  rows={3}
                  value={clonedVoiceStyle}
                  onChange={(e) => setClonedVoiceStyle(e.target.value)}
                  placeholder={isAr ? 'مثال: صوت مصري دافئ وسريع الإيقاع بطاقة إيجابية...' : 'Example: warm Egyptian presenter, calm pace, clear articulation...'}
                  className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </label>

              {voiceTranscript && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                  <strong>{isAr ? 'تفريغ العينة:' : 'Transcript:'}</strong> {voiceTranscript}
                </div>
              )}
            </div>
          )}

          {/* === TAB 3: SCENE & BACKGROUND === */}
          {subTab === 'scene' && (
            <div className="space-y-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="space-y-2">
                <span className="text-sm font-bold">{isAr ? 'اختر نوع المشهد والدور' : 'Choose Scene Preset'}</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {SCENE_OPTIONS.map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => {
                        setSceneType(sc.id);
                        setSceneTitle(isAr ? sc.defaultTitleAr : sc.defaultTitleEn);
                        if (selectedChar) updateSelectedChar({ jobOutfit: sc.defaultOutfit });
                      }}
                      className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold text-start ${
                        sceneType === sc.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-600 dark:border-amber-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isAr ? sc.labelAr : sc.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="cursor-pointer rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 flex flex-col items-center justify-center gap-1.5 text-center hover:border-amber-500">
                  <ImagePlus className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <span className="text-xs font-bold">{isAr ? 'وقوف الشخصية جوه أي مكان من صورة' : 'Upload Any Location Photo'}</span>
                  <span className="text-[11px] text-slate-500">
                    {backgroundDataUrl ? (isAr ? 'تم رفع الخلفية ✓' : 'Background set ✓') : isAr ? 'محل، أوضة، معلم سياحي، مكتب...' : 'Room, shop, landmark, office...'}
                  </span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleImageUpload(e, 'background')} />
                </label>

                <div className="space-y-2.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'لغة الكلام والترجمة' : 'Spoken & Subtitle Language'}</span>
                    <select
                      value={languageCode}
                      onChange={(e) => setLanguageCode(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                    >
                      {languages.map((l) => (
                        <option key={l.code} value={l.code}>{isAr ? l.labelAr : l.labelEn}</option>
                      ))}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    {(['16:9', '9:16'] as const).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() => setAspectRatio(ar)}
                        className={`min-h-[38px] rounded-lg border text-xs font-bold ${
                          aspectRatio === ar
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {ar === '16:9' ? (isAr ? 'أفقي 16:9' : 'Landscape 16:9') : isAr ? 'رأسي 9:16' : 'Vertical 9:16'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'عنوان المشهد / السبورة' : 'Scene / Board Title'}</span>
                  <input
                    type="text"
                    value={sceneTitle}
                    onChange={(e) => setSceneTitle(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'اسم المكان / المعلم السياحي' : 'Location Label'}</span>
                  <input
                    type="text"
                    value={locationLabel}
                    onChange={(e) => setLocationLabel(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
              </div>

              {sceneType === 'shop' && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'ملصق السعر / العرض داخل المحل' : 'Offer / Price Tag'}</span>
                  <input
                    type="text"
                    value={offerPriceTag}
                    onChange={(e) => setOfferPriceTag(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
              )}

              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={burnSubtitles}
                    onChange={(e) => setBurnSubtitles(e.target.checked)}
                    className="w-4 h-4 accent-amber-600"
                  />
                  <span>{isAr ? 'كتابة الترجمة تلقائياً تحت الفيديو' : 'Burn subtitles automatically into video'}</span>
                </label>

                {backgroundDataUrl && (
                  <button
                    type="button"
                    onClick={() => setBackgroundDataUrl(null)}
                    className="text-xs text-red-600 hover:underline"
                  >
                    {isAr ? 'إزالة صورة الخلفية' : 'Clear background'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* === TAB 4: AUTONOMOUS PRODUCER & VIDEO === */}
          {subTab === 'produce' && (
            <div className="space-y-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'فكرة الفيديو / الموضوع' : 'Video Topic / Goal'}</span>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {isAr ? `المدة (${durationTargetSec} ث)` : `Duration (${durationTargetSec}s)`}
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={40}
                    value={durationTargetSec}
                    onChange={(e) => setDurationTargetSec(Number(e.target.value))}
                    className="w-full accent-amber-600 mt-2.5"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isAr ? 'النبرة والأسلوب' : 'Tone & Style'}</span>
                <input
                  type="text"
                  value={customTone}
                  onChange={(e) => setCustomTone(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </label>

              {busyStep !== 'idle' && (
                <div className="space-y-1.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
                  <div className="flex items-center justify-between text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <span>{progressLabel}</span>
                    <span className="font-mono-tabular">{progressPct}%</span>
                  </div>
                  <progress
                    max={100}
                    value={Math.min(100, Math.max(4, progressPct))}
                    className="w-full h-2.5 rounded-full overflow-hidden accent-amber-600"
                  />
                </div>
              )}

              {/* Editable Dialogue Lines */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <Subtitles className="w-4 h-4 text-amber-600" />
                    {isAr ? 'الحوار وسطور الترجمة (قابل للتعديل)' : 'Dialogue & Subtitle Lines'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const speaker = characters[segments.length % characters.length]?.name || characters[0].name;
                        setSegments((prev) => [
                          ...prev,
                          { speaker, text: isAr ? 'سطر حوار جديد...' : 'New dialogue line...', durationSec: 3, startSec: 0, endSec: 3 },
                        ]);
                      }}
                      className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      + {isAr ? 'إضافة سطر' : 'Add line'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void rebuildSubtitles(segments)}
                      className="min-h-[32px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{isAr ? 'تحديث SRT' : 'Rebuild SRT'}</span>
                    </button>
                  </div>
                </div>

                {scriptSourceLabel && (
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'مصدر السيناريو:' : 'Script source:'} <strong>{scriptSourceLabel}</strong>
                  </div>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto pe-1">
                  {segments.map((seg, idx) => (
                    <div key={idx} className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <select
                        value={seg.speaker}
                        onChange={(e) =>
                          setSegments((prev) => prev.map((s, i) => (i === idx ? { ...s, speaker: e.target.value } : s)))
                        }
                        className="min-h-[36px] px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                      >
                        {characters.map((c) => (
                          <option key={c.id} value={c.name}>{c.name}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={seg.text}
                        onChange={(e) =>
                          setSegments((prev) => prev.map((s, i) => (i === idx ? { ...s, text: e.target.value } : s)))
                        }
                        className="flex-1 min-h-[36px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      {segments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSegments((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-2 text-slate-400 hover:text-red-600"
                          aria-label={isAr ? 'حذف السطر' : 'Delete line'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Audio Result */}
              {audioSourceLabel && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">{isAr ? 'المسار الصوتي:' : 'Audio Track:'} {audioSourceLabel}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const joined = segments.map((s) => `${s.text}`).join('. ');
                        const ch = characters[0];
                        const preset = voices.find((v) => v.id === ch?.voiceId);
                        speakWithBrowser(joined, preset?.gender || 'male', selectedLang.bcp47);
                      }}
                      className="text-amber-700 dark:text-amber-400 font-semibold hover:underline inline-flex items-center gap-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>{isAr ? 'تشغيل بصوت المتصفح المجاني' : 'Play via Browser Speech'}</span>
                    </button>
                  </div>
                  {audioUrl && <audio controls src={audioUrl} className="w-full" />}
                </div>
              )}

              {/* Composed Video Output */}
              {videoUrl && (
                <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      {isAr ? `الفيديو جاهز (${videoDurationSec.toFixed(1)} ثانية)` : `Video Ready (${videoDurationSec.toFixed(1)}s)`}
                    </span>
                  </div>
                  <video controls src={videoUrl} className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-black" />
                </div>
              )}

              {/* Download & Save Toolbar */}
              <div className="flex flex-wrap gap-2 pt-2">
                {videoUrl && (
                  <button
                    type="button"
                    onClick={() => triggerDownload(videoUrl, `atlas-avatar-${Date.now()}.webm`)}
                    className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    <span>{isAr ? 'تحميل الفيديو (.webm)' : 'Download WebM'}</span>
                  </button>
                )}
                {audioBase64 && (
                  <button
                    type="button"
                    onClick={handleDownloadWav}
                    className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{isAr ? 'صوت (.wav)' : 'Audio (.wav)'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const out = srtText || buildLocalTimedSubtitles(segments).srt;
                    downloadText(out, `atlas-subtitles-${Date.now()}.srt`, 'text/plain;charset=utf-8');
                  }}
                  className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{isAr ? 'ترجمة (.srt)' : 'Subtitles (.srt)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const out = vttText || buildLocalTimedSubtitles(segments).vtt;
                    downloadText(out, `atlas-subtitles-${Date.now()}.vtt`, 'text/vtt;charset=utf-8');
                  }}
                  className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{isAr ? 'ترجمة (.vtt)' : 'Subtitles (.vtt)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveProject()}
                  disabled={busyStep === 'save'}
                  className="min-h-[40px] px-4 rounded-lg bg-slate-900 text-white dark:bg-amber-600 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {busyStep === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{isAr ? 'حفظ المشروع' : 'Save Project'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live Canvas Preview Column */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold flex items-center gap-2">
                <Square className="w-3.5 h-3.5 text-amber-600 fill-amber-600" />
                {isAr ? 'المعاينة الحية (مجانية)' : 'Live Canvas Preview'}
              </span>
              <button
                type="button"
                onClick={handleSnapshotPng}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAr ? 'تحميل الصورة PNG' : 'Save PNG'}</span>
              </button>
            </div>

            <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 flex items-center justify-center">
              <canvas
                ref={previewCanvasRef}
                className={`w-full h-auto ${aspectRatio === '9:16' ? 'max-w-[290px]' : ''}`}
              />
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {isAr
                ? 'جميع التغييرات (اللبس، الكرتون، الإكسسوار، المنتج، الخلفية، عدد الشخصيات، الترجمة) تظهر فوراً مجاناً بدون استهلاك أي رصيد.'
                : 'All visual edits update live at zero cost with no paid API credits used.'}
            </div>
          </div>

          {/* Saved Projects List */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-bold">{isAr ? 'المشاريع المحفوظة' : 'Saved Avatar Projects'}</h3>
            {avatarSavedProjects.length === 0 ? (
              <p className="text-xs text-slate-500">{isAr ? 'لا توجد مشاريع محفوظة بعد. احفظ مشروعك بعد تجهيزه.' : 'No saved projects yet.'}</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {avatarSavedProjects.map((proj) => (
                  <div
                    key={proj.id}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-bold truncate">
                        {proj.title.replace(AVATAR_PROJECT_PREFIX, '').trim()}
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2 whitespace-pre-wrap">{proj.outputText}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteServiceOutput(uid, proj.id);
                        await onRefresh();
                      }}
                      aria-label={isAr ? 'حذف المشروع' : 'Delete project'}
                      className="p-1.5 text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
