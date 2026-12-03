/**
 * Google Gemini through the official SDK (@google/genai). The key comes from
 * Google AI Studio (GEMINI_API_KEY). Model names change often, so the newest
 * available Flash model and TTS model are found from the key's model list,
 * unless GEMINI_MODEL / GEMINI_TTS_MODEL name one.
 */
import { GoogleGenAI } from '@google/genai';
import type { AssistantTool, ChatTurn } from '../types.js';
import type { ChatProvider, ToolExecutor } from './provider.js';
import { ProviderError } from './provider.js';

interface Settings {
  apiKey: string;
  model?: string;
  ttsModel?: string;
  ttsVoice: string;
}

const PREFERRED_CHAT = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-flash-latest',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-2.5-flash',
];
const PREFERRED_TTS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];

const MAX_ROUNDS = 8;

let discovered: { key: string; at: number; chat: string; tts?: string } | null = null;

/** GEMINI_BASE_URL: optional API address (a proxy, or a test server). */
const clientFor = (s: Settings) => {
  const baseUrl = String(process.env.GEMINI_BASE_URL || '').trim();
  return new GoogleGenAI({ apiKey: s.apiKey, ...(baseUrl ? { httpOptions: { baseUrl } } : {}) });
};

function toProviderError(err: any): ProviderError {
  const status = Number(err?.status || err?.code || 0) || 0;
  return new ProviderError(String(err?.message || err).slice(0, 300), status);
}

async function models(s: Settings): Promise<{ chat: string; tts?: string }> {
  const key = s.apiKey.slice(-6);
  if (discovered && discovered.key === key && Date.now() - discovered.at < 6 * 3600_000) {
    return { chat: s.model || discovered.chat, tts: s.ttsModel || discovered.tts };
  }
  const names: string[] = [];
  try {
    const pager = await clientFor(s).models.list({ config: { pageSize: 200 } } as any);
    for await (const m of pager as any) {
      const name = String(m?.name || '').replace(/^models\//, '');
      const actions: string[] = m?.supportedActions || [];
      if (name && (!actions.length || actions.includes('generateContent'))) names.push(name);
    }
  } catch {
    /* listing is optional; fall back to the preferred names */
  }
  const has = (id: string) => names.includes(id);
  const chat =
    s.model ||
    PREFERRED_CHAT.find(has) ||
    names.filter(n => /flash/.test(n) && !/(tts|image|live|audio|embed|transcribe|translate)/.test(n)).sort().reverse()[0] ||
    'gemini-flash-latest';
  const tts = s.ttsModel || PREFERRED_TTS.find(has) || names.filter(n => /tts/.test(n)).sort().reverse()[0] || PREFERRED_TTS[0];
  discovered = { key, at: Date.now(), chat, tts };
  return { chat, tts };
}

/** Some models take a thinking level, older ones do not: remember which. */
let thinkingLevelRejected = false;

export function geminiProvider(s: Settings): ChatProvider {
  const provider: ChatProvider = {
    name: 'gemini',
    model: s.model,
    async chat(system: string, history: ChatTurn[], message: string, tools: AssistantTool[], exec: ToolExecutor): Promise<string> {
      const ai = clientFor(s);
      const { chat: model } = await models(s);
      provider.model = model;
      const contents: any[] = [
        ...history.map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] })),
        { role: 'user', parts: [{ text: message }] },
      ];
      const functionDeclarations = tools.map(t => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters }));
      const generate = async () => {
        const config: any = { systemInstruction: system, tools: [{ functionDeclarations }] };
        if (!thinkingLevelRejected) config.thinkingConfig = { thinkingLevel: 'LOW' };
        try {
          return await ai.models.generateContent({ model, contents, config });
        } catch (err: any) {
          if (!thinkingLevelRejected && /thinking/i.test(String(err?.message || ''))) {
            thinkingLevelRejected = true;
            delete config.thinkingConfig;
            return await ai.models.generateContent({ model, contents, config });
          }
          throw err;
        }
      };
      try {
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const resp: any = await generate();
          const content = resp?.candidates?.[0]?.content;
          const parts: any[] = content?.parts || [];
          const calls = parts.filter(p => p.functionCall);
          if (!calls.length) {
            const text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
            if (!text && resp?.promptFeedback?.blockReason) throw new ProviderError(`blocked: ${resp.promptFeedback.blockReason}`, 400);
            return text;
          }
          // Keep the model's turn exactly as it came (it carries the thought signatures).
          contents.push(content);
          const responses: any[] = [];
          for (const p of calls) {
            const fc = p.functionCall;
            const result = await exec(String(fc.name || ''), fc.args || {});
            responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result } } });
          }
          contents.push({ role: 'user', parts: responses });
        }
        contents.push({ role: 'user', parts: [{ text: 'أجب الآن بما لديك.' }] });
        const last: any = await ai.models.generateContent({ model, contents, config: { systemInstruction: system } });
        return String(last?.text || '');
      } catch (err: any) {
        if (err instanceof ProviderError) throw err;
        throw toProviderError(err);
      }
    },
  };
  return provider;
}

// ---------------------------------------------------------------------------
// voice

/** 16-bit PCM → WAV (Gemini speech comes as raw PCM, 24 kHz mono). */
export function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bits = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bits) / 8;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE((channels * bits) / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function audioFrom(data: string, mime: string): { audio: Buffer; mime: string } {
  const bytes = Buffer.from(data, 'base64');
  if (/wav|mpeg|mp3|ogg/i.test(mime) && !/l16|pcm/i.test(mime)) return { audio: bytes, mime };
  const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
  return { audio: pcmToWav(bytes, rate), mime: 'audio/wav' };
}

export async function geminiSpeech(s: Settings, text: string, lang: 'ar' | 'en'): Promise<{ audio: Buffer; mime: string }> {
  const ai = clientFor(s);
  const { tts } = await models(s);
  const model = tts || PREFERRED_TTS[0];
  const style =
    lang === 'ar'
      ? 'Read aloud in clear Modern Standard Arabic (fusha), with the calm, warm and confident voice of a male academic advisor, at a moderate pace'
      : 'Read aloud with the calm, warm and confident voice of a male academic advisor, at a moderate pace';
  try {
    const resp: any = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: `${style}:\n\n${text}` }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.ttsVoice } } },
      } as any,
    });
    const part = resp?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
    if (part) return audioFrom(part.inlineData.data, String(part.inlineData.mimeType || 'audio/L16;rate=24000'));
  } catch (err) {
    // Newer speech models may only answer through the Interactions API: try it below.
    if (!(ai as any).interactions) throw toProviderError(err);
  }
  try {
    const out: any = await (ai as any).interactions.create({
      model,
      input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: s.ttsVoice }] },
    });
    const audio = (out?.steps || [])
      .filter((st: any) => st.type === 'model_output')
      .flatMap((st: any) => st.content || [])
      .filter((c: any) => c.type === 'audio' && c.data)
      .pop();
    if (audio) return audioFrom(audio.data, String(audio.mime_type || audio.mimeType || 'audio/wav'));
  } catch (err) {
    throw toProviderError(err);
  }
  throw new ProviderError('no audio in the response', 502);
}

export async function geminiTranscribe(s: Settings, audio: Buffer, mime: string, lang: 'ar' | 'en'): Promise<string> {
  const ai = clientFor(s);
  const { chat } = await models(s);
  try {
    const resp: any = await ai.models.generateContent({
      model: chat,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: mime, data: audio.toString('base64') } },
            {
              text:
                lang === 'ar'
                  ? 'اكتب نص هذا التسجيل الصوتي حرفياً كما قيل (قد يكون بالعامية المصرية أو الفصحى). اكتب النص فقط بلا أي إضافة.'
                  : 'Transcribe this audio exactly. Output only the words spoken.',
            },
          ],
        },
      ],
    });
    return String(resp?.text || '').trim();
  } catch (err) {
    throw toProviderError(err);
  }
}

/** For the status line: which models were chosen. */
export async function geminiModels(s: Settings) {
  return models(s);
}
