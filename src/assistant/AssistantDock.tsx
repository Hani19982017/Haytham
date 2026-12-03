import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Mic,
  SendHorizontal,
  X,
  Volume2,
  VolumeX,
  RotateCcw,
  Square,
  Check,
  Loader2,
  MousePointer2,
  Database,
  AlertCircle,
  Sparkles,
  ShieldCheck,
  Play,
} from 'lucide-react';
import { useAssistant } from './AssistantProvider.js';
import { AiOrb } from './AiOrb.js';
import { Markdown } from './Markdown.js';
import { getLevel, canRecognise, canRecord, speak } from './voice.js';
import { useLanguage } from '../context/LanguageContext.js';
import type { ChatMessage, ConfirmCard, Step } from './types.js';

const spring = { type: 'spring' as const, stiffness: 420, damping: 32, mass: 0.8 };

/** Reveal the answer progressively, like it is being written. */
function useReveal(text: string, enabled: boolean): string {
  const [n, setN] = useState(enabled ? 0 : text.length);
  useEffect(() => {
    if (!enabled || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setN(text.length);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const total = Math.min(1400, 250 + text.length * 7);
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / total);
      setN(Math.round(text.length * (1 - Math.pow(1 - p, 2))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, enabled]);
  return text.slice(0, n);
}

const LevelBars: React.FC<{ bars?: number }> = ({ bars = 18 }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const kids = () => Array.from(ref.current?.children || []) as HTMLElement[];
    const tick = () => {
      const lvl = getLevel();
      const t = performance.now() / 1000;
      kids().forEach((k, i) => {
        const wave = 0.35 + 0.65 * Math.abs(Math.sin(t * 6 + i * 0.7));
        k.style.transform = `scaleY(${Math.max(0.12, Math.min(1, lvl * 1.6 * wave + 0.08))})`;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div ref={ref} className="assistant-levels" aria-hidden="true">
      {Array.from({ length: bars }).map((_, i) => (
        <span key={i} />
      ))}
    </div>
  );
};

const StepRow: React.FC<{ s: Step }> = ({ s }) => {
  const Icon = s.kind === 'screen' ? MousePointer2 : Database;
  return (
    <motion.li layout initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={spring} className={`assistant-step is-${s.state}`}>
      <span className="assistant-step-icon">
        {s.state === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : s.state === 'done' ? <Check className="h-3.5 w-3.5" /> : s.state === 'error' ? <AlertCircle className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
      </span>
      <span className="min-w-0">
        <span className="block truncate">{s.label}</span>
        {s.detail && <span className="block text-[11px] text-signal-600">{s.detail}</span>}
      </span>
    </motion.li>
  );
};

const ConfirmView: React.FC<{ c: ConfirmCard; onYes: () => void; onNo: () => void }> = ({ c, onYes, onNo }) => {
  const { t } = useLanguage();
  return (
    <motion.div initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className={`assistant-confirm ${c.danger ? 'is-danger' : ''} is-${c.state}`}>
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="font-bold leading-6">{c.title}</p>
      </div>
      {c.lines.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-[12.5px] leading-6 text-ink-700">
          {c.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {c.state === 'pending' && (
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={onYes} className="btn btn-primary btn-sm" data-assistant-confirm>
            <Check aria-hidden="true" />
            {t('تأكيد التنفيذ', 'Confirm')}
          </button>
          <button type="button" onClick={onNo} className="btn btn-ghost btn-sm">
            {t('إلغاء', 'Cancel')}
          </button>
          <span className="ms-auto text-[11px] text-ink-500">{t('أو قل «نعم» أو «لا»', 'or say “yes” / “no”')}</span>
        </div>
      )}
      {c.state === 'running' && (
        <p className="mt-2 flex items-center gap-2 text-[12.5px] text-ink-600">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('جارٍ التنفيذ…', 'Working…')}
        </p>
      )}
      {(c.state === 'done' || c.state === 'failed' || c.state === 'cancelled') && (
        <p className={`mt-2 text-[12.5px] font-semibold ${c.state === 'done' ? 'text-sign-600' : 'text-ink-500'}`}>
          {c.state === 'cancelled' ? t('أُلغي.', 'Cancelled.') : c.result}
        </p>
      )}
    </motion.div>
  );
};

const Bubble: React.FC<{ m: ChatMessage; isLast: boolean }> = ({ m, isLast }) => {
  const a = useAssistant();
  const { t, language } = useLanguage();
  const shown = useReveal(m.text, m.role === 'assistant' && isLast && !m.error);
  if (m.role === 'user') {
    return (
      <motion.div initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="assistant-bubble is-user">
        {m.viaVoice && <Mic className="me-1 inline h-3.5 w-3.5 opacity-80" aria-label={t('بالصوت', 'by voice')} />}
        {m.text}
      </motion.div>
    );
  }
  const steps = m.steps || [];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring} className={`assistant-bubble is-bot ${m.error ? 'is-error' : ''}`}>
      {m.status && <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-caution-600"><AlertCircle className="h-3.5 w-3.5" />{m.status}</p>}
      {steps.length > 0 && (
        <ol className="assistant-steps">
          <AnimatePresence initial={false}>
            {steps.map(s => (
              <StepRow key={s.id} s={s} />
            ))}
          </AnimatePresence>
        </ol>
      )}
      {m.pending && !m.text ? (
        <div className="assistant-typing" aria-label={t('يفكر…', 'Thinking…')}>
          <span />
          <span />
          <span />
        </div>
      ) : (
        <Markdown text={shown} />
      )}
      {(m.confirms || []).map(c => (
        <ConfirmView key={c.token} c={c} onYes={() => a.confirm(m.id, c.token)} onNo={() => a.cancelConfirm(m.id, c.token)} />
      ))}
      {!m.pending && (m.notice || m.speech) && (
        <div className="mt-2 flex items-end gap-2">
          {m.notice && <p className="min-w-0 flex-1 text-[11px] leading-5 text-ink-500">{m.notice}</p>}
          {m.speech && (
            <button
              type="button"
              className="assistant-replay ms-auto shrink-0 whitespace-nowrap"
              onClick={() => speak(m.speech!, language === 'en' ? 'en' : 'ar', a.status?.voice === 'server')}
              title={t('استمع للرد', 'Play the answer')}
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              {t('استمع', 'Listen')}
            </button>
          )}
        </div>
      )}
    </motion.div>
  );
};

const Welcome: React.FC = () => {
  const a = useAssistant();
  const { t } = useLanguage();
  const examples = a.status?.examples?.length ? a.status.examples : [t('ماذا تستطيع أن تفعل؟', 'What can you do?')];
  return (
    <div className="flex flex-col items-center px-2 pb-2 pt-4 text-center">
      <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...spring, delay: 0.05 }}>
        <AiOrb size={104} state={a.orb} />
      </motion.div>
      <motion.h3 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }} className="mt-2 text-[18px] font-extrabold text-ink-950">
        {t('أهلاً، أنا Smart Advisor', 'Hi, I’m Smart Advisor')}
      </motion.h3>
      <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18 }} className="mt-1 max-w-[34ch] text-[13px] leading-6 text-ink-600">
        {t('اسألني بصوتك أو بالكتابة: أبحث وأحلل، وأفتح الصفحات وأشير لك عليها، وأنفّذ المهام بعد موافقتك.', 'Ask by voice or text: I look things up, open pages and point at them, and do tasks after you approve.')}
      </motion.p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {examples.slice(0, 6).map((ex, i) => (
          <motion.button
            key={ex}
            type="button"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring, delay: 0.22 + i * 0.05 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => a.send(ex)}
            className="assistant-chip"
          >
            {ex}
          </motion.button>
        ))}
      </div>
    </div>
  );
};

const Composer: React.FC = () => {
  const a = useAssistant();
  const { t } = useLanguage();
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  const voiceAvailable = canRecognise() || (!!a.status?.transcribe && canRecord());

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, el.scrollHeight)}px`;
  }, [text]);

  useEffect(() => {
    if (a.open && !a.listening) setTimeout(() => ta.current?.focus(), 120);
  }, [a.open, a.listening]);

  const submit = () => {
    if (!text.trim()) return;
    a.send(text);
    setText('');
  };

  if (a.listening) {
    return (
      <div className="assistant-composer is-listening">
        <button type="button" onClick={a.cancelListening} className="assistant-icon-btn" aria-label={t('إلغاء', 'Cancel')}>
          <X className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">
          <LevelBars />
          <p className="mt-1 truncate text-center text-[13px] text-ink-700">{a.interim || t('أستمع إليك… تكلّم الآن', 'Listening… speak now')}</p>
        </div>
        <button type="button" onClick={a.stopListening} className="assistant-send is-on" aria-label={t('إنهاء والإرسال', 'Done')}>
          <Check className="h-5 w-5" />
        </button>
      </div>
    );
  }

  return (
    <div className="assistant-composer">
      <textarea
        ref={ta}
        rows={1}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={t('اكتب طلبك… مثلاً: شوف ظروف الطالب عمر', 'Ask anything… e.g. how is Omar doing?')}
        aria-label={t('رسالة إلى المساعد', 'Message to the assistant')}
        className="assistant-input"
        data-assistant-input
      />
      {voiceAvailable && (
        <motion.button whileTap={{ scale: 0.9 }} type="button" onClick={a.startListening} className="assistant-mic" aria-label={t('تحدّث', 'Speak')} title={t('تحدّث بصوتك', 'Speak')}>
          <Mic className="h-5 w-5" />
        </motion.button>
      )}
      <motion.button
        whileTap={{ scale: 0.9 }}
        type="button"
        onClick={a.busy ? a.stopEverything : submit}
        className={`assistant-send ${text.trim() || a.busy ? 'is-on' : ''}`}
        aria-label={a.busy ? t('إيقاف', 'Stop') : t('إرسال', 'Send')}
      >
        {a.busy ? <Square className="h-4 w-4" /> : <SendHorizontal className="h-5 w-5 rtl:-scale-x-100" />}
      </motion.button>
    </div>
  );
};

const Panel: React.FC = () => {
  const a = useAssistant();
  const { t } = useLanguage();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [a.messages]);
  const modeText = a.status
    ? a.status.mode === 'ai'
      ? t('متصل بالذكاء الاصطناعي', 'AI connected')
      : t('الوضع المحلي', 'Local mode')
    : t('جارٍ الاتصال…', 'Connecting…');
  return (
    <motion.section
      key="panel"
      role="dialog"
      aria-label={t('المساعد الذكي Smart Advisor', 'Smart Advisor assistant')}
      initial={{ opacity: 0, y: 24, scale: 0.94, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
      exit={{ opacity: 0, y: 24, scale: 0.94, filter: 'blur(6px)' }}
      transition={spring}
      className="assistant-panel"
      data-assistant-ui
    >
      <header className="assistant-head">
        <div className="assistant-head-glow" aria-hidden="true" />
        <span data-assistant-orb className="relative">
          <AiOrb size={46} state={a.orb} />
        </span>
        <div className="relative min-w-0 flex-1">
          <p className="text-[15.5px] font-extrabold leading-6 text-white"><span dir="ltr">Smart Advisor</span></p>
          <p className="flex items-center gap-1.5 text-[11.5px] text-white/75">
            <span className={`assistant-dot ${a.status?.mode === 'ai' ? 'is-ai' : ''}`} />
            {a.listening ? t('يستمع…', 'Listening…') : a.busy ? t('يعمل على طلبك…', 'Working…') : modeText}
          </p>
        </div>
        <div className="relative flex items-center gap-1">
          <button type="button" onClick={a.toggleVoice} className="assistant-head-btn" title={a.voiceOn ? t('كتم صوت الردود', 'Mute replies') : t('تشغيل صوت الردود', 'Speak replies')} aria-pressed={a.voiceOn}>
            {a.voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button type="button" onClick={a.clear} className="assistant-head-btn" title={t('محادثة جديدة', 'New chat')}>
            <RotateCcw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => a.setOpen(false)} className="assistant-head-btn" title={t('إغلاق (Esc)', 'Close (Esc)')}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>
      <div ref={list} className="assistant-body" aria-live="polite">
        {a.messages.length === 0 ? (
          <Welcome />
        ) : (
          <div className="flex flex-col gap-3">
            {a.messages.map((m, i) => (
              <Bubble key={m.id} m={m} isLast={i === a.messages.length - 1} />
            ))}
          </div>
        )}
      </div>
      <Composer />
    </motion.section>
  );
};

const AgentBar: React.FC = () => {
  const a = useAssistant();
  const { t } = useLanguage();
  const show = a.agentActive || (!a.open && !!a.caption);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="agentbar"
          initial={{ opacity: 0, y: 30, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 30, scale: 0.9 }}
          transition={spring}
          className="assistant-agentbar no-print"
          data-assistant-ui
          role="status"
        >
          <span data-assistant-orb>
            <AiOrb size={40} state={a.orb} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-route-300">
              <Sparkles className="h-3 w-3" />
              {a.agentActive ? t('Smart Advisor يعمل على شاشتك', 'Smart Advisor is working on your screen') : t('Smart Advisor يتحدث', 'Smart Advisor is speaking')}
            </p>
            <p className="truncate text-[13.5px] font-semibold text-white">{a.agentActive ? a.agentLabel : a.caption}</p>
          </div>
          <button type="button" onClick={a.stopEverything} className="assistant-agentbar-stop" title={t('إيقاف', 'Stop')}>
            <Square className="h-3.5 w-3.5" />
          </button>
          {!a.agentActive && (
            <button type="button" onClick={() => a.setOpen(true)} className="assistant-agentbar-stop" title={t('فتح المحادثة', 'Open chat')}>
              <Sparkles className="h-3.5 w-3.5" />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const Launcher: React.FC = () => {
  const a = useAssistant();
  const { t } = useLanguage();
  const [fresh, setFresh] = useState(() => {
    try {
      return localStorage.getItem('assistant_seen') !== '1';
    } catch {
      return false;
    }
  });
  const openIt = (voice: boolean) => {
    try {
      localStorage.setItem('assistant_seen', '1');
    } catch {
      /* ignore */
    }
    setFresh(false);
    a.setOpen(true);
    if (voice) a.startListening();
  };
  const voiceAvailable = canRecognise() || (!!a.status?.transcribe && canRecord());
  return (
    <motion.div
      key="launcher"
      initial={{ opacity: 0, y: 30, scale: 0.8 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 30, scale: 0.8 }}
      transition={spring}
      className="assistant-launcher no-print"
      data-assistant-ui
    >
      {fresh && <span className="assistant-launcher-halo" aria-hidden="true" />}
      <AnimatePresence>
        {a.peek && (
          <motion.button
            type="button"
            key="peek"
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={spring}
            onClick={() => openIt(false)}
            className="assistant-peek"
          >
            <span className="line-clamp-3">{a.peek}</span>
            <span className="assistant-peek-more">{t('اضغط لعرض الرد كاملاً', 'Tap to see the full answer')}</span>
          </motion.button>
        )}
      </AnimatePresence>
      <motion.button type="button" whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={() => openIt(false)} className="assistant-launcher-main" aria-label={t('افتح المساعد الذكي (Ctrl+J)', 'Open the assistant (Ctrl+J)')}>
        <span data-assistant-orb>
          <AiOrb size={38} state={a.orb} />
        </span>
        <span className="flex flex-col items-start leading-tight">
          <span className="text-[14px] font-extrabold text-white">Smart Advisor</span>
          <span className="text-[11px] text-white/70">{t('اسأل مساعدك الذكي · Ctrl+J', 'Ask your AI assistant · Ctrl+J')}</span>
        </span>
      </motion.button>
      {voiceAvailable && (
        <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }} onClick={() => openIt(true)} className="assistant-launcher-mic" aria-label={t('تحدّث مع Smart Advisor', 'Talk to Smart Advisor')} title={t('تحدّث مع Smart Advisor', 'Talk to Smart Advisor')}>
          <Mic className="h-5 w-5" />
        </motion.button>
      )}
    </motion.div>
  );
};

export const AssistantDock: React.FC = () => {
  const a = useAssistant();
  useEffect(() => {
    if (!a.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (a.listening) a.cancelListening();
        else a.setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [a.open, a.listening, a]);
  return (
    <>
      <AnimatePresence mode="wait">{a.open ? <Panel key="panel" /> : !a.agentActive && !a.caption ? <Launcher key="launcher" /> : null}</AnimatePresence>
      <AgentBar />
    </>
  );
};
