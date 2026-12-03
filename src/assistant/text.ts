/** Same spelling rules as the server (server/assistant/arabic.ts) for matching labels on the page. */
export function normalizeArabic(input: string): string {
  return String(input || '')
    .normalize('NFKC')
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[«»"'()[\]{}:،؛,.!?؟]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Words that mean "this button saves or changes something". */
export const CHANGING_WORDS = /(حذف|احذف|اعتماد|اعتمد|رفض|ارفض|ارسال|إرسال|ارسل|حفظ|احفظ|تسجيل|سجل|تأكيد|تاكيد|اقبل|قبول|اعاده|إعادة|delete|remove|approve|reject|send|submit|save|register|confirm|accept)/i;
