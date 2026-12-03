import express, { Router, Request, Response } from 'express';
import type { AssistantCaller, AssistantEvent, ChatTurn, Lang } from '../assistant/types.js';
import { createLoopbackApi } from '../assistant/loopback.js';
import { runAssistant, providerFor } from '../assistant/runner.js';
import { verifyAction, markUsed } from '../assistant/actions.js';
import { synthesize, transcribe, serverVoiceReady, serverTranscribeReady } from '../assistant/speech.js';
import { warmUp } from '../assistant/providers/anthropic.js';
import { speakNumbers } from '../assistant/spoken.js';
import { aiSettings } from '../assistant/config.js';
import { examples } from '../assistant/local.js';
import { ToolError } from '../assistant/types.js';

/**
 * The AI assistant (Smart Advisor):
 *   GET  /assistant/status      which service answers, examples for this role
 *   POST /assistant/chat        one message → a stream of events (NDJSON: steps, screen actions, confirmations, answer)
 *   POST /assistant/confirm     run a change the user confirmed (signed token from the chat)
 *   POST /assistant/speech      text → the assistant's voice (audio), or 204 to use the browser's voice
 *   POST /assistant/transcribe  recorded speech → text (when the browser cannot recognise speech itself)
 */

const WINDOW_MS = 10 * 60 * 1000;
const LIMITS = { chat: 40, speech: 80, transcribe: 40 };
const hits = new Map<string, number[]>();

function allowed(kind: keyof typeof LIMITS, userId: string): boolean {
  const key = `${kind}:${userId}`;
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
  if (list.length >= LIMITS[kind]) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  return true;
}

const langOf = (v: unknown): Lang => (v === 'en' ? 'en' : 'ar');
const originOf = (req: Request) => `http://127.0.0.1:${req.socket.localPort}`;

function cleanHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t: any) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && t.text.trim())
    .slice(-16)
    .map((t: any) => ({ role: t.role, text: String(t.text).slice(0, 3000) }));
}

export function createAssistantRouter(getCaller: (req: Request) => AssistantCaller | null): Router {
  const router = Router();

  router.get('/status', (req: Request, res: Response) => {
    const caller = getCaller(req);
    if (!caller) return res.status(401).json({ error: 'UNAUTHORIZED' });
    const s = aiSettings();
    const provider = providerFor();
    const lang = langOf(req.query.lang);
    // The panel asks for the status when it opens: wake a sleeping gateway now, before the first question.
    if (provider?.name === 'anthropic' && s.anthropic) warmUp(s.anthropic);
    return res.json({
      mode: provider ? 'ai' : 'local',
      provider: provider?.name || 'local',
      model: provider?.model || (provider?.name === 'gemini' ? s.gemini?.model : null) || null,
      voice: serverVoiceReady() ? 'server' : 'browser',
      transcribe: serverTranscribeReady(),
      examples: examples({ caller, lang } as any),
    });
  });

  router.post('/chat', async (req: Request, res: Response) => {
    const caller = getCaller(req);
    if (!caller) return res.status(401).json({ error: 'UNAUTHORIZED' });
    const message = String(req.body?.message || '').trim().slice(0, 1500);
    if (!message) return res.status(400).json({ error: 'EMPTY', messageAr: 'اكتب سؤالك أولاً.', messageEn: 'Type a message first.' });
    const lang = langOf(req.body?.lang);
    if (!allowed('chat', caller.id)) {
      return res.status(429).json({ error: 'RATE_LIMIT', messageAr: 'طلبات كثيرة متتالية؛ انتظر قليلاً ثم حاول.', messageEn: 'Too many requests; wait a little.' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    // (req 'close' fires as soon as the request body is read; the response's
    // 'close' is the one that tells the browser went away.)
    let open = true;
    res.on('close', () => {
      open = false;
    });
    const emit = (e: AssistantEvent) => {
      if (!open) return;
      try {
        res.write(`${JSON.stringify(e)}\n`);
      } catch {
        open = false;
      }
    };
    try {
      await runAssistant({
        caller,
        lang,
        message,
        history: cleanHistory(req.body?.history),
        currentPath: String(req.body?.path || '').slice(0, 200),
        api: createLoopbackApi(originOf(req), String(req.headers.authorization || '')),
        emit,
      });
    } catch (err: any) {
      console.error('[Assistant] chat failed:', err?.message || err);
      emit({ type: 'error', message: lang === 'ar' ? 'حدث خطأ غير متوقع، حاول مرة أخرى.' : 'Something went wrong; try again.' });
    } finally {
      res.end();
    }
  });

  router.post('/confirm', async (req: Request, res: Response) => {
    const caller = getCaller(req);
    if (!caller) return res.status(401).json({ error: 'UNAUTHORIZED' });
    const lang = langOf(req.body?.lang);
    let action;
    try {
      action = verifyAction(String(req.body?.token || ''), caller.id);
    } catch (err: any) {
      const expired = err?.message === 'EXPIRED';
      const used = err?.message === 'ALREADY_USED';
      return res.status(400).json({
        error: err?.message || 'BAD_TOKEN',
        messageAr: expired ? 'انتهت مهلة التأكيد؛ اطلبها من جديد.' : used ? 'نُفّذت هذه العملية من قبل.' : 'تعذّر التحقق من العملية.',
        messageEn: expired ? 'This confirmation expired; ask again.' : used ? 'Already done.' : 'Could not verify the action.',
      });
    }
    markUsed(action);
    try {
      const api = createLoopbackApi(originOf(req), String(req.headers.authorization || ''));
      const result = await api.send(action.r.method, action.r.path, action.r.body);
      return res.json({
        success: true,
        message: lang === 'ar' ? action.doneAr : action.doneEn,
        afterPage: action.afterPage || null,
        tool: action.t,
        result: result && typeof result === 'object' ? { messageAr: (result as any).messageAr, messageEn: (result as any).messageEn } : null,
      });
    } catch (err: any) {
      const message = err instanceof ToolError ? err.message : lang === 'ar' ? 'تعذّر تنفيذ العملية.' : 'The action failed.';
      return res.status(err instanceof ToolError && err.status >= 400 ? err.status : 500).json({ success: false, message });
    }
  });

  router.post('/speech', async (req: Request, res: Response) => {
    const caller = getCaller(req);
    if (!caller) return res.status(401).json({ error: 'UNAUTHORIZED' });
    if (!allowed('speech', caller.id)) return res.status(204).end();
    const lang = langOf(req.body?.lang);
    const out = await synthesize(speakNumbers(String(req.body?.text || ''), lang), lang);
    if (!out) return res.status(204).end();
    res.setHeader('Content-Type', out.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Voice-Engine', out.engine);
    return res.send(out.audio);
  });

  router.post('/transcribe', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '8mb' }), async (req: Request, res: Response) => {
    const caller = getCaller(req);
    if (!caller) return res.status(401).json({ error: 'UNAUTHORIZED' });
    if (!allowed('transcribe', caller.id)) return res.status(429).json({ error: 'RATE_LIMIT' });
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 1000) return res.status(400).json({ error: 'NO_AUDIO' });
    const mime = String(req.headers['content-type'] || 'audio/wav').split(';')[0];
    const text = await transcribe(body, mime, langOf(req.query.lang));
    if (text === null) return res.status(503).json({ error: 'NO_SERVICE', messageAr: 'تحويل الصوت إلى نص غير متاح الآن.', messageEn: 'Speech-to-text is not available now.' });
    return res.json({ text });
  });

  return router;
}
