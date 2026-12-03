/**
 * Any service that speaks the OpenAI Chat Completions API with tools:
 * OpenAI itself, OpenRouter, Groq, DeepSeek, a local distributor, Gemini's
 * OpenAI-compatible endpoint… (AI_BASE_URL + AI_API_KEY + AI_MODEL).
 */
import type { AssistantTool, ChatTurn } from '../types.js';
import type { ChatProvider, ToolExecutor } from './provider.js';
import { ProviderError } from './provider.js';

interface Settings {
  apiKey: string;
  baseUrl: string;
  model: string;
}

const MAX_ROUNDS = 8;
const TIMEOUT_MS = 60_000;

async function post(s: Settings, path: string, body: unknown): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${s.baseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 300) };
    }
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || data?.raw || `HTTP ${res.status}`;
      throw new ProviderError(String(msg).slice(0, 300), res.status);
    }
    return data;
  } catch (err: any) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(err?.name === 'AbortError' ? 'timeout' : String(err?.message || err), 0);
  } finally {
    clearTimeout(timer);
  }
}

export function openAiProvider(s: Settings): ChatProvider {
  return {
    name: 'openai-compatible',
    model: s.model,
    async chat(system: string, history: ChatTurn[], message: string, tools: AssistantTool[], exec: ToolExecutor): Promise<string> {
      const messages: any[] = [
        { role: 'system', content: system },
        ...history.map(h => ({ role: h.role, content: h.text })),
        { role: 'user', content: message },
      ];
      const toolDefs = tools.map(t => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const data = await post(s, '/chat/completions', {
          model: s.model,
          messages,
          tools: toolDefs,
          tool_choice: 'auto',
        });
        const msg = data?.choices?.[0]?.message;
        if (!msg) throw new ProviderError('empty response', 502);
        const calls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        if (!calls.length) return String(msg.content || '');
        messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: calls });
        for (const call of calls) {
          let args: any = {};
          try {
            args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
          } catch {
            args = {};
          }
          const result = await exec(String(call.function?.name || ''), args);
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
      // Too many rounds: ask once more without tools for the answer.
      const data = await post(s, '/chat/completions', { model: s.model, messages: [...messages, { role: 'user', content: 'أجب الآن بما لديك.' }] });
      return String(data?.choices?.[0]?.message?.content || '');
    },
  };
}

/** Text to speech on the same service (OpenAI: /audio/speech). Returns audio bytes and type. */
export async function openAiSpeech(
  s: Settings & { ttsModel: string; ttsVoice: string },
  text: string,
  lang: 'ar' | 'en'
): Promise<{ audio: Buffer; mime: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const body: any = { model: s.ttsModel, voice: s.ttsVoice, input: text, response_format: 'mp3' };
    if (/gpt-4o/i.test(s.ttsModel)) {
      body.instructions =
        lang === 'ar'
          ? 'تحدّث بالعربية الفصحى الواضحة بصوت رجل هادئ وواثق، بنبرة مرشد أكاديمي ودود، وبإيقاع معتدل.'
          : 'Speak in a calm, confident, friendly male voice, like an academic advisor, at a moderate pace.';
    }
    const res = await fetch(`${s.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new ProviderError(`speech HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    const audio = Buffer.from(await res.arrayBuffer());
    return { audio, mime: res.headers.get('content-type') || 'audio/mpeg' };
  } finally {
    clearTimeout(timer);
  }
}

/** Speech to text on the same service (OpenAI: /audio/transcriptions). */
export async function openAiTranscribe(s: Settings & { sttModel: string }, audio: Buffer, mime: string, lang: 'ar' | 'en'): Promise<string> {
  const form = new FormData();
  const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm';
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `speech.${ext}`);
  form.append('model', s.sttModel);
  form.append('language', lang);
  const res = await fetch(`${s.baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.apiKey}` },
    body: form,
  });
  if (!res.ok) throw new ProviderError(`transcribe HTTP ${res.status}`, res.status);
  const data: any = await res.json();
  return String(data?.text || '').trim();
}
