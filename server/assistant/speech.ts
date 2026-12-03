import crypto from 'crypto';
import { aiSettings } from './config.js';
import { geminiSpeech, geminiTranscribe } from './providers/gemini.js';
import { openAiSpeech, openAiTranscribe } from './providers/openai.js';
import { azureSpeech } from './providers/azure.js';

/**
 * The assistant's voice: a male voice speaking Modern Standard Arabic.
 * Azure AI Speech (ar-SA-HamedNeural), Gemini or the OpenAI-compatible service
 * makes the audio, in that order; when none is set or all fail, the browser
 * reads the text with its own voice. (Claude has no voice of its own.)
 */
const cache = new Map<string, { audio: Buffer; mime: string }>();
const MAX_CACHE = 80;

/** A service whose key was refused is skipped for a while instead of failing on every reply. */
const refusedUntil = new Map<string, number>();
const REFUSED_FOR_MS = 10 * 60_000;
const keyRefused = (err: any) =>
  [401, 403].includes(Number(err?.status)) || /API key not valid|API_KEY_INVALID|PERMISSION_DENIED|invalid.{0,20}api.?key|unauthori[sz]ed/i.test(String(err?.message || err));
const usable = (engine: string) => (refusedUntil.get(engine) || 0) < Date.now();
function noteFailure(engine: string, err: any) {
  if (keyRefused(err)) refusedUntil.set(engine, Date.now() + REFUSED_FOR_MS);
}

/** Can the server make the voice right now (otherwise the browser speaks)? */
export function serverVoiceReady(): boolean {
  const s = aiSettings();
  return s.voice && ((!!s.azureSpeech && usable('azure')) || (!!s.gemini && usable('gemini')) || (!!s.openai && usable('openai')));
}

/** Can the server turn recorded speech into text right now? */
export function serverTranscribeReady(): boolean {
  const s = aiSettings();
  return (!!s.openai && usable('openai-stt')) || (!!s.gemini && usable('gemini-stt'));
}

/** Clean text for reading aloud: no markdown, no emoji, not too long (diacritics are kept: they guide the voice). */
export function speakable(text: string, max = 1200): string {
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
  // Azure first: its neural Arabic voices are the most natural and its free tier needs no billing.
  if (s.azureSpeech && usable('azure')) attempts.push({ engine: 'azure', run: () => azureSpeech(s.azureSpeech!, clean, lang) });
  if (s.gemini && usable('gemini')) attempts.push({ engine: 'gemini', run: () => geminiSpeech(s.gemini!, clean, lang) });
  if (s.openai && usable('openai')) attempts.push({ engine: 'openai', run: () => openAiSpeech(s.openai!, clean, lang) });

  for (const a of attempts) {
    try {
      const out = await a.run();
      if (out.audio.length > 1000) {
        cache.set(key, out);
        if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
        return { ...out, engine: a.engine };
      }
    } catch (err: any) {
      noteFailure(a.engine, err);
      console.warn(`[Assistant] voice (${a.engine}) failed: ${err?.message || err}`);
    }
  }
  return null;
}

export async function transcribe(audio: Buffer, mime: string, lang: 'ar' | 'en'): Promise<string | null> {
  const s = aiSettings();
  const attempts: { engine: string; run: () => Promise<string> }[] = [];
  if (s.openai && usable('openai-stt')) attempts.push({ engine: 'openai-stt', run: () => openAiTranscribe(s.openai!, audio, mime, lang) });
  if (s.gemini && usable('gemini-stt')) attempts.push({ engine: 'gemini-stt', run: () => geminiTranscribe(s.gemini!, audio, mime, lang) });
  for (const a of attempts) {
    try {
      const text = await a.run();
      if (text) return text;
    } catch (err: any) {
      noteFailure(a.engine, err);
      console.warn(`[Assistant] transcription failed: ${err?.message || err}`);
    }
  }
  return null;
}
