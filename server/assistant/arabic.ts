/**
 * Arabic text helpers for the assistant: normalising spelling variants so that
 * «أحمد» = «احمد», «سارة» = «ساره», Arabic-Indic digits = Latin digits, and
 * matching a spoken/typed name against the students' names.
 */

const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;

export function normalizeArabic(input: string): string {
  return String(input || '')
    .normalize('NFKC')
    .replace(DIACRITICS, '')
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[٫]/g, '.')
    .replace(/[،؛؟!?,;:"'«»()[\]{}\-_/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Words that are never part of a name ("الطالب عمر" → "عمر"). */
const NAME_NOISE = new Set(
  [
    'الطالب', 'الطالبه', 'طالب', 'طالبه', 'الاستاذ', 'استاذ', 'د', 'دكتور', 'الدكتور', 'المهندس', 'م',
    // («على» is left out: normalised it is «علي», a common first name.)
    'اسمه', 'اسمها', 'اللي', 'الي', 'عن', 'بتاع', 'بتاعه', 'ده', 'دي', 'هو', 'هي',
    'student', 'mr', 'ms', 'dr',
  ].map(normalizeArabic)
);

export function nameTokens(name: string): string[] {
  return normalizeArabic(name)
    .split(' ')
    .filter(t => t && !NAME_NOISE.has(t))
    // «عبد الرحمن» is one name
    .reduce<string[]>((acc, t) => {
      if (acc.length && (acc[acc.length - 1] === 'عبد' || acc[acc.length - 1] === 'ابو')) {
        acc[acc.length - 1] = `${acc[acc.length - 1]} ${t}`;
      } else acc.push(t);
      return acc;
    }, []);
}

export interface NameCandidate {
  id: string;
  nameAr: string;
  nameEn: string;
  code?: string;
}

/**
 * Score how well a query matches a person. Exact code wins; then every query
 * token must appear (as a whole word or a prefix) in the Arabic or English name.
 */
export function matchScore(query: string, c: NameCandidate): number {
  const q = normalizeArabic(query);
  if (!q) return 0;
  if (c.code && normalizeArabic(c.code) === q) return 100;
  if (c.id && c.id.toLowerCase() === q) return 100;
  const qTokens = nameTokens(query);
  if (!qTokens.length) return 0;
  const words = [...nameTokens(c.nameAr), ...nameTokens(c.nameEn)];
  let score = 0;
  for (const t of qTokens) {
    if (words.includes(t)) score += 10;
    else if (t.length >= 3 && words.some(w => w.startsWith(t))) score += 6;
    else if (t.length >= 4 && words.some(w => w.includes(t))) score += 3;
    else return 0; // every word of the query must match something
  }
  // A match on the first name counts a little more.
  const first = nameTokens(c.nameAr)[0];
  if (first && qTokens[0] === first) score += 2;
  return score;
}

/** Best matches (all ties at the top score), or none. */
export function bestMatches<T extends NameCandidate>(query: string, people: T[]): T[] {
  let best = 0;
  let found: T[] = [];
  for (const p of people) {
    const s = matchScore(query, p);
    if (s <= 0) continue;
    if (s > best) {
      best = s;
      found = [p];
    } else if (s === best) found.push(p);
  }
  return found;
}

/** Display name without the demo-account label: "عمر فاروق (طالب - تحت الإنذار)" → "عمر فاروق". */
export const plainName = (raw?: string) => (raw || '').split('(')[0].trim() || raw || '';

/** First number in a text (Arabic or Latin digits, "2.5", "٢٫٥"). */
export function firstNumber(text: string): number | undefined {
  const m = normalizeArabic(text).match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : undefined;
}

/** Course codes such as "CS 201", "cs201", "BS-110". */
export function courseCodes(text: string): string[] {
  const out: string[] = [];
  const re = /\b([a-z]{2,4})\s*[- ]?\s*(\d{3})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalizeArabic(text)))) out.push(`${m[1].toUpperCase()} ${m[2]}`);
  return [...new Set(out)];
}
