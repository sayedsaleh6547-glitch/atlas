export type VerificationStatus =
  | 'IMPLEMENTED AND VERIFIED'
  | 'IMPLEMENTED BUT NOT FULLY VERIFIED'
  | 'NOT IMPLEMENTED'
  | 'BLOCKED BY EXTERNAL LIMITATION'
  | 'FAILED';

export interface RequirementRow {
  area: string;
  requirementAr: string;
  requirementEn: string;
  status: VerificationStatus;
  notesAr: string;
  notesEn: string;
}

export const REQUIREMENT_MATRIX: RequirementRow[] = [
  {
    area: 'Central Ownership & Auth',
    requirementAr: 'المصادقة بـ Google وتعيين الحساب المركزي novaai.digital123s@gmail.com',
    requirementEn: 'Google Sign-In & central ownership identity novaai.digital123s@gmail.com',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'قواعد Firestore مفعلة وتدعم المالك المعتمد مع عزل كامل للبيانات لكل مستخدم.',
    notesEn: 'Firestore rules enforce verified ownership and isolate every record per UID.',
  },
  {
    area: 'Website-Only + Optional PWA',
    requirementAr: 'موقع ويب كامل يعمل مباشرة من متصفح الهاتف والحاسوب بدون تطبيق أصلي',
    requirementEn: 'Website-only HTTPS platform with optional browser shortcut manifest',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'واجهة عربية RTL وإنجليزية متجاوبة بالكامل مع manifest.webmanifest اختياري للتثبيت.',
    notesEn: 'Responsive Arabic RTL/English web platform with optional manifest.webmanifest shortcut.',
  },
  {
    area: 'Zero-Cost Architecture',
    requirementAr: 'عدم استخدام اشتراكات مدفوعة أو بطاقات ائتمان أو نماذج مدفوعة',
    requirementEn: 'Zero paid subscriptions, credit cards, or paid-only models',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'يعمل النظام على نموذج gemini-helium وحزمة Firebase المجانية فقط دون تفعيل أي فوترة.',
    notesEn: 'Uses server-side gemini-helium and Firebase free tier strictly with no billing.',
  },
  {
    area: 'Real Digital Hands Execution Layer',
    requirementAr: 'أدوات تنفيذ رقمية حقيقية (قراءة الويب، فحص الكود، SHA-256، فحص الاتصال، حفظ السحابة)',
    requirementEn: 'Real execution tools: safe public web reader, syntax/security code check, SHA-256, deep health probe',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'مسارات خلفية حقيقية محمية بالمصادقة وتسجل أدلة التنفيذ داخل سجل التدقيق وملفات السحابة.',
    notesEn: 'Authenticated backend tool endpoints log traceable execution evidence into auditLogs & files.',
  },
  {
    area: 'ATLAS Core Planner & Auto-Continue',
    requirementAr: 'فهم المصرية والفصحى والإنجليزية والتخطيط والتنفيذ واستكمال المهمة تلقائياً بعد الموافقة',
    requirementEn: 'Understands Egyptian Arabic/English, plans steps, delegates, auto-continues after approval',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'متصل بـ Gemini عبر الخادم؛ وكلاء البحث يستدعون البحث الموثّق فعلياً أثناء تنفيذ الخطوات.',
    notesEn: 'Live Gemini orchestration; research agents invoke grounded multi-source search during execution.',
  },
  {
    area: '20 Specialized Agents',
    requirementAr: 'توفير 20 وكيلاً بصلاحيات وحدود واضحة مع إمكانية إنشاء وكلاء جدد',
    requirementEn: '20 role-scoped agents plus ability to create custom agents',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'يُحفظ الوكلاء الـ 20 في قاعدة البيانات مع صلاحياتهم وإحصائيات التنفيذ والأخطاء.',
    notesEn: 'All 20 agents persist in Firestore with explicit permissions, prompts, and run counters.',
  },
  {
    area: 'Governance & Approval Center',
    requirementAr: 'موافقة المالك الصريحة بزرّي موافق وارفض على كل إجراء حساس أو خارجي',
    requirementEn: 'Mandatory Approve/Reject gate for publishing, deletion, pricing, outreach, finance',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'مقفل في قواعد Firestore بمجرد صدور القرار مع إشعار داخل التطبيق وتقرير بريدي.',
    notesEn: 'Terminal-locked in Firestore rules upon decision, triggering in-app alert and email report.',
  },
  {
    area: 'Email Communication — Resend Only',
    requirementAr: 'الاعتماد الحصري على Resend عبر RESEND_API_KEY وإرسال التقارير إلى novaai.digital123s@gmail.com',
    requirementEn: 'Resend-only email reporting via RESEND_API_KEY to novaai.digital123s@gmail.com',
    status: 'IMPLEMENTED BUT NOT FULLY VERIFIED',
    notesAr: 'تم حصر البريد في Resend وإزالة تيليجرام وبقية مزودي البريد تماماً. لم يُضف RESEND_API_KEY في بيئة التشغيل الحالية لذا يعرض النظام سبب عدم الإرسال بصراحة.',
    notesEn: 'Backend strictly uses Resend only (Telegram excluded permanently). RESEND_API_KEY is not injected in this runtime, so failures are logged truthfully.',
  },
  {
    area: 'Multi-Source Search Chain',
    requirementAr: 'Tavily ثم بحث جوجل في Gemini (مع معالجة 429) ثم ويكيبيديا ثم DuckDuckGo',
    requirementEn: 'Tavily -> Gemini Google Search (429 cooldown) -> Wikipedia -> DuckDuckGo fallback',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'تم إصلاح تكرار خطأ 429 بإضافة فترة تهدئة تلقائية وربط ويكيبيديا وDuckDuckGo المجانيين مع إزالة الروابط المكررة.',
    notesEn: 'Added 429 cooldown repair plus free Wikipedia and DuckDuckGo fallbacks with URL deduplication.',
  },
  {
    area: 'CRM, Leads, Orders & Financial Ledger',
    requirementAr: 'عملاء محتملون (الخليج ومصر أولاً)، عملاء، طلبات وعروض أسعار، وفواتير وديون',
    requirementEn: 'Leads (Gulf/Egypt priority), customers, orders/quotes, and invoices/debts',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'منع تكرار، بحث وتصفية، وتصدير CSV/JSON مع مسودات عروض مبنية على الأدلة فقط.',
    notesEn: 'Deduplication, search, CSV/JSON export, and evidence-first draft proposals.',
  },
  {
    area: 'Memory, Skills & Cloud Files',
    requirementAr: 'ذاكرة دائمة ومهارات بإصدارات وفهرس ملفات سحابي ونسخ احتياطي SHA-256',
    requirementEn: 'Persistent memory, versioned skills, cloud file index, SHA-256 verified backups',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'فصل واضح بين سجلات البيانات والملفات السحابية مع إمكانية حفظ مخرجات الأدوات الرقمية مباشرة.',
    notesEn: 'Separates structured DB records from cloud files and saves Digital Hands outputs directly.',
  },
  {
    area: 'Business Service Modules (A-G)',
    requirementAr: 'جميع وحدات الخدمات من A إلى G (بدون نظام توليد فيديو مستقل)',
    requirementEn: 'All business/digital service modules A-G (excluding standalone video generation)',
    status: 'IMPLEMENTED AND VERIFIED',
    notesAr: 'توليد حقيقي عبر الخادم وحفظ في قاعدة البيانات كمسودات قابلة للمراجعة.',
    notesEn: 'Real server-side generation persisted in Firestore as reviewable drafts.',
  },
  {
    area: 'Permanent Free Hosting (External)',
    requirementAr: 'استضافة دائمة مجانية للخادم الكامل بدون بطاقة ائتمان',
    requirementEn: 'Permanent free full-stack hosting without a credit card',
    status: 'BLOCKED BY EXTERNAL LIMITATION',
    notesAr: 'Firebase Hosting المجاني يستضيف ملفات ثابتة فقط؛ تشغيل خادم Express مع مفاتيح السيرفر يتطلب Blaze ببطاقة ائتمان. يمكن تنزيل حزمة الكود ونقلها إلى استضافة Node.js مجانية عند الحاجة.',
    notesEn: 'Static Firebase Hosting cannot run Express server routes without Blaze (card required). Downloadable source bundle supports portable Node.js deployment.',
  },
];

export const INTEGRATION_INVENTORY = [
  {
    name: 'Firebase Firestore (Free Tier)',
    owner: 'Project owner (provisioned in AI Studio)',
    cost: 'Free tier (daily read/write quotas reset midnight Pacific)',
    status: 'Connected',
    fallback: 'JSON backup export & portable migration',
  },
  {
    name: 'Firebase Authentication (Google Sign-In)',
    owner: 'novaai.digital123s@gmail.com / signed-in owner',
    cost: 'Free tier',
    status: 'Connected',
    fallback: 'Self-hosted OIDC / Auth0 free tier',
  },
  {
    name: 'Gemini API (gemini-helium server-side)',
    owner: 'AI Studio Secrets (GEMINI_API_KEY)',
    cost: 'Free tier quota (rate-limited)',
    status: 'Connected (text verified)',
    fallback: 'Error surfaced transparently — zero fabricated replies',
  },
  {
    name: 'Resend Email API (Official Channel)',
    owner: 'novaai.digital123s@gmail.com',
    cost: 'Free tier (RESEND_API_KEY required)',
    status: 'Waiting on RESEND_API_KEY secret in runtime',
    fallback: 'In-app notifications & persistent audit log',
  },
  {
    name: 'Tavily Search API',
    owner: 'Optional server-side secret (TAVILY_API_KEY)',
    cost: 'Free tier (limited monthly quota)',
    status: 'Optional — waiting on TAVILY_API_KEY if desired',
    fallback: 'Google Search grounding → Wikipedia → DuckDuckGo',
  },
  {
    name: 'Wikipedia API (ar/en)',
    owner: 'Open public Wikimedia endpoint',
    cost: 'Free (no key required)',
    status: 'Active & verified live',
    fallback: 'DuckDuckGo Instant Answer API',
  },
  {
    name: 'DuckDuckGo Instant Answer API',
    owner: 'Open public endpoint',
    cost: 'Free (no key required)',
    status: 'Active fallback',
    fallback: 'Wikipedia API',
  },
];

export const LICENSE_COMPLIANCE_CHECKLIST = [
  { item: 'React / React DOM / Vite / Tailwind CSS', license: 'MIT', commercialUse: 'Permitted with copyright notice' },
  { item: 'Express / Zod / Lucide Icons', license: 'MIT / ISC', commercialUse: 'Permitted with attribution' },
  { item: 'Firebase JS SDK', license: 'Apache-2.0', commercialUse: 'Permitted under Apache-2.0 terms' },
  { item: '@google/genai SDK', license: 'Apache-2.0', commercialUse: 'Permitted; API usage subject to Google Gemini API Terms' },
  { item: 'Cairo / Plus Jakarta Sans / IBM Plex Mono Fonts', license: 'OFL-1.1', commercialUse: 'Permitted for web embedding and commercial use' },
  { item: 'Generated Brand Mark Image', license: 'AI-generated asset', commercialUse: 'Flagged for owner review before external commercial trademark registration' },
];

export const RECOVERY_PROCEDURES = [
  {
    scenarioAr: 'فقدان أو تلف الهاتف المحمول',
    scenarioEn: 'Lost or damaged Android phone',
    stepsAr: '1) افتح حساب Google المركزي من أي هاتف بديل وألغِ جلسة الهاتف المفقود. 2) افتح رابط موقع أطلس وسجل الدخول بحساب Google. 3) كل البيانات والملفات والمهام محفوظة سحابياً ولا تعتمد على الهاتف.',
    stepsEn: '1) Sign into your central Google account from any replacement device and revoke the lost phone. 2) Open the ATLAS web URL and sign in. 3) All records load from Firestore.',
  },
  {
    scenarioAr: 'انتهاء الجلسة أو صلاحيات التكامل (Resend / Tavily)',
    scenarioEn: 'Expired session or rotated API keys',
    stepsAr: 'أعد تسجيل الدخول عبر Google. لتحديث مفتاح البريد (Resend) أو البحث (Tavily) قم بتدويره من لوحة أسرار بيئة الاستضافة فقط (RESEND_API_KEY / TAVILY_API_KEY) دون وضعه في الكود أو الشات.',
    stepsEn: 'Sign in again with Google. Rotate RESEND_API_KEY or TAVILY_API_KEY strictly inside server-side secrets, never in source code or chat.',
  },
  {
    scenarioAr: 'فشل أو تجاوز حصة قاعدة البيانات أو البحث',
    scenarioEn: 'Database or search quota exhaustion',
    stepsAr: 'تتجدد حصص Firestore يومياً منتصف الليل بتوقيت المحيط الهادئ. عند خطأ 429 في بحث جوجل يفعل أطلس فترة تهدئة تلقائية ويتحول فوراً إلى ويكيبيديا وDuckDuckGo المجانيين.',
    stepsEn: 'Firestore daily quotas reset at midnight Pacific. On Google Search 429 errors, Atlas automatically applies a cooldown and falls back to free Wikipedia and DuckDuckGo APIs.',
  },
  {
    scenarioAr: 'نقل النظام إلى استضافة أخرى (Portability)',
    scenarioEn: 'Migrating to another hosting provider',
    stepsAr: '1) نزّل حزمة الكود المصدري JSON من صفحة التوثيق والتصدير. 2) نزّل نسخة قاعدة البيانات JSON. 3) شغّل الملفات على أي خادم Node.js 22 مجاني مع ضبط المتغيرات في .env وتشغيل npm install && npm run build && npm start.',
    stepsEn: '1) Download the source bundle JSON. 2) Export all Firestore collections as JSON. 3) Deploy on any Node.js 22 host with .env configured and run npm install && npm run build && npm start.',
  },
];

export const ARABIC_USER_GUIDE = [
  '1. افتح موقع أطلس مباشرة من متصفح الهاتف أو الحاسوب وسجل الدخول بحساب Google المعتمد.',
  '2. من "الوكلاء" فعّل الوكلاء الـ 20 مرة واحدة لتهيئة الفريق المتخصص.',
  '3. استخدم "الأدوات الرقمية" لقراءة وتحليل صفحات الويب العامة، وفحص الكود وأمانه، وحساب بصمة SHA-256، وحفظ النتائج مباشرة في السحابة مع أدلة تنفيذ مسجلة.',
  '4. من "أطلس الأساسي" اكتب طلبك بالمصرية أو الفصحى أو الإنجليزية لإنشاء خطة متعددة الخطوات أو الدردشة المباشرة مع Gemini.',
  '5. راجع صفحة "الموافقات" واضغط "موافق" أو "ارفض" — عند الموافقة يستكمل أطلس تنفيذ المهمة تلقائياً ويصلك تنبيه فوري داخل الموقع.',
  '6. استخدم "العملاء والمالية" لتسجيل العملاء المحتملين في الخليج ومصر، الطلبات وعروض الأسعار، والفواتير مع تصدير CSV/JSON.',
  '7. استخدم "التقارير والأتمتة" لفحص تكامل Resend وTavily وويكيبيديا وDuckDuckGo وإجراء فحص تشخيصي عميق للخادم.',
  '8. من "التوثيق والتصدير" نزّل نسخ احتياطية كاملة للكود المصدري وقاعدة البيانات بدون أي أسرار.',
];
