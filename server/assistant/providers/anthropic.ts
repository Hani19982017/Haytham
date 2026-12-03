/**
 * Claude through the Anthropic Messages API: Anthropic itself, or any gateway
 * that speaks the same API (ANTHROPIC_API_KEY + ANTHROPIC_BASE_URL, and
 * optionally ANTHROPIC_MODEL). With no model set, the gateway's own model
 * list decides, preferring a fast, strong Claude model.
 */
import crypto from 'crypto';
import type { AssistantTool, ChatTurn } from '../types.js';
import type { ChatProvider, ToolExecutor } from './provider.js';
import { ProviderError } from './provider.js';

export interface AnthropicSettings {
  apiKey: string;
  baseUrl: string;
  model?: string;
}

const API_VERSION = '2023-06-01';
const MAX_ROUNDS = 8;
const MAX_TOKENS = 2048;
// A gateway on a free host may take most of a minute to wake up.
const TIMEOUT_MS = 90_000;

/** Tried in this order when ANTHROPIC_MODEL is not set (a dated id like claude-sonnet-5-5-2026… also counts). */
export const PREFERRED_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-sonnet-4-0'];

type AuthStyle = 'x-api-key' | 'bearer';
const authStyles = new Map<string, AuthStyle>();
const modelLists = new Map<string, { at: number; ids: string[] }>();
const workingModel = new Map<string, string>();
const LIST_TTL = 6 * 3600_000;
const LIST_RETRY = 10 * 60_000;

const keyOf = (s: AnthropicSettings) => `${s.baseUrl}|${crypto.createHash('sha1').update(s.apiKey).digest('hex').slice(0, 12)}`;

function headers(s: AnthropicSettings, style: AuthStyle): Record<string, string> {
  const h: Record<string, string> = { 'anthropic-version': API_VERSION, 'Content-Type': 'application/json' };
  if (style === 'bearer') h.Authorization = `Bearer ${s.apiKey}`;
  else h['x-api-key'] = s.apiKey;
  return h;
}

function errorText(data: any, status: number): string {
  return String(data?.error?.message || data?.message || data?.raw || `HTTP ${status}`).slice(0, 300);
}

/** One request; when the key is refused as x-api-key, try it once as a Bearer token (some gateways want that). */
async function request(s: AnthropicSettings, method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<any> {
  const id = keyOf(s);
  const first = authStyles.get(id) || 'x-api-key';
  const send = async (style: AuthStyle) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${s.baseUrl}${path}`, {
        method,
        headers: headers(s, style),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text.slice(0, 300) };
      }
      return { res, data };
    } catch (err: any) {
      throw new ProviderError(err?.name === 'AbortError' ? 'timeout' : String(err?.message || err), 0);
    } finally {
      clearTimeout(timer);
    }
  };
  let { res, data } = await send(first);
  if ((res.status === 401 || res.status === 403) && first === 'x-api-key') {
    const second = await send('bearer');
    if (second.res.ok) authStyles.set(id, 'bearer');
    if (second.res.ok || ![401, 403].includes(second.res.status)) ({ res, data } = second);
  }
  if (!res.ok) throw new ProviderError(errorText(data, res.status), res.status);
  return data;
}

/** The gateway's models (cached); an empty list when it cannot say. */
export async function listModels(s: AnthropicSettings, timeoutMs = 60_000): Promise<string[]> {
  const id = keyOf(s);
  const hit = modelLists.get(id);
  if (hit && Date.now() - hit.at < (hit.ids.length ? LIST_TTL : LIST_RETRY)) return hit.ids;
  let ids: string[] = [];
  try {
    const data = await request(s, 'GET', '/v1/models?limit=100', undefined, timeoutMs);
    const items: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    ids = items.map(m => String(m?.id || m?.name || '')).filter(Boolean);
  } catch {
    ids = [];
  }
  modelLists.set(id, { at: Date.now(), ids });
  return ids;
}

/** Models to try, best first. */
export function rankModels(available: string[], preferred = PREFERRED_MODELS): string[] {
  if (!available.length) return preferred;
  const pick = (p: string) => available.find(id => id === p) || available.find(id => id.startsWith(`${p}-`));
  const ranked = preferred.map(pick).filter((m): m is string => !!m);
  const claude = available.filter(id => /claude/i.test(id) && !ranked.includes(id));
  const byFamily = (re: RegExp) => claude.filter(id => re.test(id)).sort().reverse();
  const rest = [...byFamily(/sonnet/i), ...byFamily(/haiku/i), ...byFamily(/opus/i), ...claude.filter(id => !/sonnet|haiku|opus/i.test(id))];
  const out = [...ranked, ...rest.filter((m, i) => rest.indexOf(m) === i)];
  return out.length ? out : available;
}

/** Wake the gateway and learn its models in the background (the chat panel calls status when it opens). */
export function warmUp(s: AnthropicSettings): void {
  if (s.model) return;
  void listModels(s).catch(() => undefined);
}

/** The model in use, when known. */
export function currentModel(s: AnthropicSettings): string | undefined {
  return s.model || workingModel.get(keyOf(s));
}

/** Chat history in the shape the Messages API wants: starts with the user, roles alternate. */
export function toMessages(history: ChatTurn[], message: string): { role: 'user' | 'assistant'; content: any }[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const turn of [...history, { role: 'user' as const, text: message }]) {
    const text = String(turn.text || '').trim();
    if (!text) continue;
    const role = turn.role === 'assistant' ? 'assistant' : 'user';
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

const isModelError = (err: unknown) =>
  err instanceof ProviderError && (err.status === 404 || (err.status === 400 && /model/i.test(err.message)));

export function anthropicProvider(s: AnthropicSettings): ChatProvider {
  const provider: ChatProvider = {
    name: 'anthropic',
    model: currentModel(s),
    async chat(system: string, history: ChatTurn[], message: string, tools: AssistantTool[], exec: ToolExecutor): Promise<string> {
      const id = keyOf(s);
      const messages = toMessages(history, message);
      const toolDefs = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
      const base = { max_tokens: MAX_TOKENS, system, tools: toolDefs };

      // First call: find a model the gateway accepts (then keep it).
      let model = currentModel(s) || '';
      let data: any;
      const candidates = model ? [model] : rankModels(await listModels(s));
      let lastErr: unknown;
      for (const m of candidates.slice(0, 4)) {
        try {
          data = await request(s, 'POST', '/v1/messages', { ...base, model: m, messages });
          model = m;
          lastErr = undefined;
          break;
        } catch (err) {
          lastErr = err;
          if (!isModelError(err) || s.model) throw err;
        }
      }
      if (lastErr || !data) throw lastErr || new ProviderError('no model answered', 502);
      if (!s.model) workingModel.set(id, model);
      provider.model = model;

      for (let round = 0; ; round++) {
        const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
        const text = blocks.filter(b => b?.type === 'text').map(b => String(b.text || '')).join('');
        const uses = blocks.filter(b => b?.type === 'tool_use');
        if (!uses.length) {
          if (!text && data?.stop_reason !== 'end_turn' && data?.stop_reason !== 'max_tokens') throw new ProviderError('empty response', 502);
          return text;
        }
        messages.push({ role: 'assistant', content: blocks });
        const results: any[] = [];
        for (const use of uses) {
          const result: any = await exec(String(use.name || ''), use.input && typeof use.input === 'object' ? use.input : {});
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            content: JSON.stringify(result ?? null),
            ...(result && typeof result === 'object' && 'error' in result ? { is_error: true } : {}),
          });
        }
        if (round + 1 >= MAX_ROUNDS) {
          // Too many rounds: ask for the answer with what it has, without more tools.
          results.push({ type: 'text', text: 'أجب الآن بما لديك دون أدوات إضافية.' });
          messages.push({ role: 'user', content: results });
          const last = await request(s, 'POST', '/v1/messages', { ...base, model, messages, tool_choice: { type: 'none' } }).catch(() => null);
          const blocksOut: any[] = Array.isArray(last?.content) ? last.content : [];
          return blocksOut.filter(b => b?.type === 'text').map(b => String(b.text || '')).join('') || text;
        }
        messages.push({ role: 'user', content: results });
        data = await request(s, 'POST', '/v1/messages', { ...base, model, messages });
      }
    },
  };
  return provider;
}
