/**
 * Numbers read aloud correctly in Modern Standard Arabic.
 *
 * The model keeps numbers as digits in the spoken sentence (1.78, 66.7%,
 * CS 210) and this turns them into words, so the voice never has to guess
 * and the model never spells a number wrong ("1.78" → "واحد فاصلة ثمانية وسبعون").
 */

const ONES = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
const LETTERS: Record<string, string> = {
  A: 'إيه', B: 'بي', C: 'سي', D: 'دي', E: 'إي', F: 'إف', G: 'جي', H: 'إتش', I: 'آي', J: 'جيه', K: 'كيه', L: 'إل', M: 'إم',
  N: 'إن', O: 'أو', P: 'بي', Q: 'كيو', R: 'آر', S: 'إس', T: 'تي', U: 'يو', V: 'في', W: 'دبليو', X: 'إكس', Y: 'واي', Z: 'زد',
};

function under100(n: number): string {
  if (n < 10) return ONES[n];
  if (n < 20) return TEENS[n - 10];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${ONES[o]} و${TENS[t]}` : TENS[t];
}

function under1000(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (!h) return under100(rest);
  return rest ? `${HUNDREDS[h]} و${under100(rest)}` : HUNDREDS[h];
}

/** A whole number in words (0 – 999,999); larger numbers stay as digits. */
export function arabicNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) return String(n);
  if (n < 1000) return under1000(n);
  const k = Math.floor(n / 1000);
  const rest = n % 1000;
  let thousands: string;
  if (k === 1) thousands = 'ألف';
  else if (k === 2) thousands = 'ألفان';
  else if (k <= 10) thousands = `${under100(k)} آلاف`;
  else if (k < 100) thousands = `${under100(k)} ألفاً`;
  else thousands = `${under1000(k)} ألف`;
  return rest ? `${thousands} و${under1000(rest)}` : thousands;
}

/** "1.78" → واحد فاصلة ثمانية وسبعون; "2.05" → اثنان فاصلة صفر خمسة. */
export function arabicDecimal(raw: string): string {
  const [whole, rawFrac = ''] = raw.split('.');
  const frac = rawFrac.replace(/0+$/, '');
  const w = arabicNumber(Number(whole));
  if (!frac) return w;
  const f = frac.length <= 3 && !frac.startsWith('0') ? arabicNumber(Number(frac)) : [...frac].map(d => ONES[Number(d)]).join(' ');
  return `${w} فاصلة ${f}`;
}

/** Spoken text: course codes letter by letter, numbers and percentages in words. Dates and times stay as they are. */
export function speakNumbers(text: string, lang: 'ar' | 'en' = 'ar'): string {
  if (lang !== 'ar' || !text) return text;
  let s = String(text)
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/(\d)٫(\d)/g, '$1.$2')
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
  // Course codes: CS 210 / CS-210 / cs210 → سي إس مئتان وعشرة
  s = s.replace(/\b([A-Za-z]{2,4})\s?-?(\d{3})\b/g, (_m, letters: string, num: string) => {
    const said = [...letters.toUpperCase()].map(c => LETTERS[c] || c).join(' ');
    return `${said} ${arabicNumber(Number(num))}`;
  });
  // Percentages, then plain numbers (not parts of dates, times or ranges like 2026/2027 or 10:30).
  s = s.replace(/(?<![\d.\/:\-])(\d+(?:\.\d+)?)\s?[%٪](?![\d])/g, (_m, num: string) => `${arabicDecimal(num)} بالمئة`);
  s = s.replace(/(?<![\d.\/:\-])(\d+(?:\.\d+)?)(?![\d\/:\-]|\.\d)/g, (_m, num: string) => arabicDecimal(num));
  return s.replace(/\s{2,}/g, ' ').trim();
}
