export const LIMITS = {
  TITLE: 200,
  PROMPT: 4000,
  SHORT_ID: 128,
  CODE: 64,
  NAME: 120,
  ROLE: 500,
  SYSTEM_PROMPT: 3000,
  CHECKPOINT: 500,
  RESULT_SUMMARY: 20000,
  ERROR_MESSAGE: 2000,
  PAYLOAD_SUMMARY: 4000,
  DECISION_NOTE: 1000,
  SECTOR: 120,
  COUNTRY: 100,
  CITY: 100,
  CONTACT: 300,
  URL: 500,
  EVIDENCE: 3000,
  PROPOSAL: 10000,
  DRAFT_MESSAGE: 4000,
  DUP_KEY: 220,
  PHONE: 60,
  EMAIL: 200,
  NOTES: 3000,
  DUE_DATE: 40,
  INVOICE_NOTES: 1500,
  VERSION: 32,
  CATEGORY: 100,
  CONTENT: 20000,
  FILE_CONTENT: 25000,
  FILE_NAME: 200,
  MIME: 120,
  CHECKSUM: 128,
  MAX_TAGS: 10,
  MAX_PERMISSIONS: 15,
  MAX_DELEGATED: 12,
  MAX_STEPS: 20,
} as const;

export const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export function clip(val: string | undefined | null, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (cleaned || 'item').slice(0, 64);
}

export function makeDuplicateKey(businessName: string, country: string): string {
  const norm = `${businessName} ${country}`
    .toLowerCase()
    .replace(/[\s\-_.,/\\]+/g, ' ')
    .trim();
  return norm.slice(0, LIMITS.DUP_KEY) || 'lead';
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url.trim()) return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function safeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = str.replace(/"/g, '""');
  const neutralized = /^[=+\-@\t\r]/.test(escaped) ? `'${escaped}` : escaped;
  return `"${neutralized}"`;
}
