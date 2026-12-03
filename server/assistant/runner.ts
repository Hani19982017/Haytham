import type { AssistantCaller, AssistantEvent, ChatTurn, Lang, LoopbackApi, ToolContext } from './types.js';
import { ToolError } from './types.js';
import { aiSettings } from './config.js';
import { toolsFor, toolByName, runUiTool } from './tools.js';
import { signAction } from './actions.js';
import { systemPrompt, splitReply } from './prompt.js';
import { localAnswer } from './local.js';
import { speakNumbers } from './spoken.js';
import { speakable } from './speech.js';
import type { ChatProvider, ToolExecutor } from './providers/provider.js';
import { ProviderError } from './providers/provider.js';
import { openAiProvider } from './providers/openai.js';
import { geminiProvider } from './providers/gemini.js';
import { anthropicProvider } from './providers/anthropic.js';

const MAX_TOOL_CALLS = 14;
const MAX_RESULT_CHARS = 14_000;

/** Keep tool results small enough for the model (long lists are cut). */
function clip(value: unknown): unknown {
  const json = JSON.stringify(value ?? null);
  if (json.length <= MAX_RESULT_CHARS) return value;
  if (Array.isArray(value)) return { items: value.slice(0, 25), note: `cut: ${value.length} items in total` };
  if (value && typeof value === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(value as any)) out[k] = Array.isArray(v) ? v.slice(0, 25) : v;
    if (JSON.stringify(out).length <= MAX_RESULT_CHARS) return out;
  }
  return { note: 'result cut to fit', preview: json.slice(0, MAX_RESULT_CHARS) };
}

function safeClip(value: unknown): unknown {
  try {
    return clip(value);
  } catch {
    return { note: 'result too long', preview: JSON.stringify(value).slice(0, MAX_RESULT_CHARS) };
  }
}

export function providerFor(): ChatProvider | null {
  const s = aiSettings();
  if (s.provider === 'anthropic' && s.anthropic) return anthropicProvider(s.anthropic);
  if (s.provider === 'openai' && s.openai) return openAiProvider(s.openai);
  if (s.provider === 'gemini' && s.gemini) return geminiProvider(s.gemini);
  return null;
}

export interface RunOptions {
  caller: AssistantCaller;
  lang: Lang;
  message: string;
  history: ChatTurn[];
  currentPath: string;
  api: LoopbackApi;
  emit: (e: AssistantEvent) => void;
}

/** Answer one message: talk with the AI service (or the local rules), run tools, stream events. */
export async function runAssistant(o: RunOptions): Promise<void> {
  const { caller, lang, emit } = o;
  let seq = 0;
  const ctx: ToolContext = {
    caller,
    lang,
    api: o.api,
    emit,
    memo: new Map(),
    currentPath: o.currentPath,
    stepSeq: () => `s${++seq}`,
  };
  let calls = 0;
  const exec: ToolExecutor = async (name, rawArgs) => {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    if (++calls > MAX_TOOL_CALLS) return { error: 'Too many steps for one answer; answer with what you have.' };
    const tool = toolByName(caller.role, name);
    if (!tool) return { error: lang === 'ar' ? `هذا الإجراء (${name}) ليس من صلاحيات دورك.` : `"${name}" is not available for this role.` };
    const id = ctx.stepSeq();
    let label = name;
    try {
      label = tool.label(args, lang, caller.role);
    } catch {
      /* keep the name */
    }
    try {
      if (tool.kind === 'ui') {
        const action = await runUiTool(tool, args, ctx);
        emit({ type: 'ui', id, action, label });
        return { ok: true, shown_on_screen: true };
      }
      emit({ type: 'step', id, label, state: 'running' });
      if (tool.kind === 'write') {
        const p = await tool.propose!(args, ctx);
        if ('error' in p) {
          emit({ type: 'step', id, label, state: 'error', detail: p.error });
          return { error: p.error };
        }
        const { token, expiresAt } = signAction({ u: caller.id, t: tool.name, r: p.request, doneAr: p.doneAr, doneEn: p.doneEn, afterPage: p.afterPage });
        emit({ type: 'step', id, label, state: 'done' });
        emit({ type: 'confirm', token, titleAr: p.titleAr, titleEn: p.titleEn, lines: p.lines, danger: p.danger, expiresAt });
        return {
          status: 'waiting_for_user_confirmation',
          summary: lang === 'ar' ? p.titleAr : p.titleEn,
          details: p.lines,
          note: 'Not done yet: the user must press Confirm in the card (or say yes).',
        };
      }
      const result = await tool.run!(args, ctx);
      emit({ type: 'step', id, label, state: 'done' });
      return safeClip(result);
    } catch (err: any) {
      const message = err instanceof ToolError ? err.message : lang === 'ar' ? 'تعذّر تنفيذ هذه الخطوة.' : 'This step failed.';
      if (!(err instanceof ToolError)) console.warn('[Assistant] tool failed', name, err?.message || err);
      emit({ type: 'step', id, label, state: 'error', detail: message });
      return { error: message };
    }
  };

  const provider = providerFor();
  if (provider) {
    emit({ type: 'meta', provider: provider.name, model: provider.model, mode: 'ai' });
    try {
      const raw = await provider.chat(systemPrompt(caller, lang, o.currentPath), o.history.slice(-12), o.message, toolsFor(caller.role), exec);
      const { text, speech } = splitReply(raw);
      if (text) {
        emit({ type: 'final', text, speech: speakNumbers(speakable(speech), lang), mode: 'ai' });
        return;
      }
      throw new ProviderError('empty answer', 502);
    } catch (err: any) {
      const status = err instanceof ProviderError ? err.status : 0;
      console.warn(`[Assistant] AI service failed (${provider.name} ${provider.model || ''}, status ${status}): ${err?.message || err}`);
      emit({
        type: 'status',
        text:
          lang === 'ar'
            ? status === 429
              ? 'خدمة الذكاء الاصطناعي مشغولة (انتهت الحصة مؤقتاً)، أكمل لك بالوضع المحلي.'
              : status === 401 || status === 403
                ? 'مفتاح خدمة الذكاء الاصطناعي غير مقبول، أكمل لك بالوضع المحلي.'
                : 'تعذّر الوصول لخدمة الذكاء الاصطناعي، أكمل لك بالوضع المحلي.'
            : 'The AI service is unavailable; continuing in local mode.',
      });
      ctx.memo.clear();
    }
  } else {
    emit({ type: 'meta', provider: 'local', mode: 'local' });
  }

  const answer = await localAnswer(o.message, ctx, exec);
  emit({
    type: 'final',
    text: answer.text,
    speech: speakNumbers(speakable(answer.speech), lang),
    mode: 'local',
    notice: provider ? undefined : lang === 'ar' ? 'الوضع المحلي: أفهم الطلبات الشائعة فقط. أضف مفتاح خدمة ذكاء اصطناعي لفهم أي طلب.' : 'Local mode: common requests only.',
  });
}
