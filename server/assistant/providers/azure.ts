/**
 * The assistant's voice from Azure AI Speech (Microsoft): natural neural
 * voices with a male voice for Modern Standard Arabic (ar-SA-HamedNeural).
 * The free tier (F0) covers half a million characters a month.
 *
 *   AZURE_SPEECH_KEY     key of the Speech resource (Keys and Endpoint → KEY 1)
 *   AZURE_SPEECH_REGION  its region, e.g. westeurope / uaenorth / eastus
 *   AZURE_SPEECH_VOICE   optional, default ar-SA-HamedNeural (ar-EG-ShakirNeural is an Egyptian male voice)
 */
import { ProviderError } from './provider.js';

export interface AzureSpeechSettings {
  key: string;
  region: string;
  endpoint?: string;
  voiceAr: string;
  voiceEn: string;
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** The voice's locale from its name: ar-SA-HamedNeural → ar-SA. */
const localeOf = (voice: string) => voice.split('-').slice(0, 2).join('-') || 'ar-SA';

export function azureSsml(text: string, voice: string): string {
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${localeOf(voice)}"><voice name="${escapeXml(voice)}">${escapeXml(text)}</voice></speak>`;
}

export async function azureSpeech(s: AzureSpeechSettings, text: string, lang: 'ar' | 'en'): Promise<{ audio: Buffer; mime: string }> {
  const voice = lang === 'ar' ? s.voiceAr : s.voiceEn;
  const url = s.endpoint || `https://${s.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': s.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'smart-academic-advisor',
      },
      body: azureSsml(text, voice),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new ProviderError(`azure speech HTTP ${res.status}${detail ? `: ${detail}` : ''}`, res.status);
    }
    return { audio: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') || 'audio/mpeg' };
  } catch (err: any) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(err?.name === 'AbortError' ? 'azure speech timeout' : String(err?.message || err), 0);
  } finally {
    clearTimeout(timer);
  }
}
