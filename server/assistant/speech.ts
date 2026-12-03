import crypto from 'crypto';
import { aiSettings } from './config.js';
import { geminiSpeech, geminiTranscribe } from './providers/gemini.js';
import { openAiSpeech, openAiTranscribe } from './providers/openai.js';

/**
 * The assistant's voice: a male voice speaking Modern Standard Arabic.
 * Gemini (free key) or the OpenAI-compatible service makes the audio; when
 * neither is set or both fail, the browser reads the text with its own voice.
 */
const cache = new Map<string, { audio: Buffer; mime: string }>();
const MAX_CACHE = 80;

/** Clean text for reading aloud: no markdown, no emoji, not too long. */
export function speakable(text: string, max = 600): string {
  return String(text || '')
    .replace(/[*_`#>|]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export async function synthesize(text: string, lang: 'ar' | 'en'): Promise<{ audio: Buffer; mime: string; engine: string } | null> {
  const s = aiSettings();
  if (!s.voice) return null;
  const clean = speakable(text);
  if (!clean) return null;
  const key = crypto.createHash('sha1').update(`${lang}|${clean}`).digest('hex');
  const hit = cache.get(key);
  if (hit) return { ...hit, engine: 'cache' };

  const attempts: { engine: string; run: () => Promise<{ audio: Buffer; mime: string }> }[] = [];
  // Gemini first when there is a Gemini key: its voices read Arabic best on the free tier.
  if (s.gemini) attempts.push({ engine: 'gemini', run: () => geminiSpeech(s.gemini!, clean, lang) });
  if (s.openai) attempts.push({ engine: 'openai', run: () => openAiSpeech(s.openai!, clean, lang) });

  for (const a of attempts) {
    try {
      const out = await a.run();
      if (out.audio.length > 1000) {
        cache.set(key, out);
        if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
        return { ...out, engine: a.engine };
      }
    } catch (err: any) {
      console.warn(`[Assistant] voice (${a.engine}) failed: ${err?.message || err}`);
    }
  }
  return null;
}

export async function transcribe(audio: Buffer, mime: string, lang: 'ar' | 'en'): Promise<string | null> {
  const s = aiSettings();
  const attempts: (() => Promise<string>)[] = [];
  if (s.openai) attempts.push(() => openAiTranscribe(s.openai!, audio, mime, lang));
  if (s.gemini) attempts.push(() => geminiTranscribe(s.gemini!, audio, mime, lang));
  for (const run of attempts) {
    try {
      const text = await run();
      if (text) return text;
    } catch (err: any) {
      console.warn(`[Assistant] transcription failed: ${err?.message || err}`);
    }
  }
  return null;
}
