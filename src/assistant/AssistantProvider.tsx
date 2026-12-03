import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.js';
import { useLanguage } from '../context/LanguageContext.js';
import { api } from '../services/api.js';
import type { AssistantEvent, AssistantStatus, ChatMessage, ConfirmCard, OrbState, Step, UiAction } from './types.js';
import { confirmAction, getAssistantStatus, streamChat } from './stream.js';
import { cursor, runAction } from './agent.js';
import { listen, speak, stopSpeaking, unlockAudio, type Listening, type Speaking } from './voice.js';

const uid = () => Math.random().toString(36).slice(2, 10);
// (\b does not work next to Arabic letters, so the word's end is spelled out.)
const END = '(?:$|[\\s،,.!؟?])';
const YES = new RegExp(`^(نعم|ايوه|أيوه|ايوة|أيوة|اه|آه|أكد|اكد|أكّد|تمام|موافق|اوك|أوك|ok|okay|yes|yeah|confirm|نفذ|نفّذ|اعمل|اعملها|يلا)${END}`, 'i');
const NO = new RegExp(`^(لا|لأ|الغ|ألغ|الغي|ألغي|إلغاء|الغاء|cancel|no|stop|بلاش)${END}`, 'i');

interface AssistantApi {
  open: boolean;
  setOpen: (v: boolean) => void;
  messages: ChatMessage[];
  busy: boolean;
  agentActive: boolean;
  agentLabel: string;
  orb: OrbState;
  listening: boolean;
  interim: string;
  voiceOn: boolean;
  toggleVoice: () => void;
  status: AssistantStatus | null;
  send: (text: string, opts?: { viaVoice?: boolean }) => void;
  startListening: () => void;
  stopListening: () => void;
  cancelListening: () => void;
  confirm: (messageId: string, token: string) => void;
  cancelConfirm: (messageId: string, token: string) => void;
  stopEverything: () => void;
  clear: () => void;
  caption: string;
  /** First lines of an answer that arrived while the chat was closed. */
  peek: string | null;
}

const Ctx = createContext<AssistantApi | null>(null);
export const useAssistant = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAssistant outside AssistantProvider');
  return v;
};

const readPref = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
};

export const AssistantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const { language } = useLanguage();
  const lang: 'ar' | 'en' = language === 'en' ? 'en' : 'ar';
  const navigate = useNavigate();

  const [open, setOpenState] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [agentActive, setAgentActive] = useState(false);
  const [agentLabel, setAgentLabel] = useState('');
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [caption, setCaption] = useState('');
  const [voiceOn, setVoiceOn] = useState(() => readPref('assistant_voice', true));
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [peek, setPeek] = useState<string | null>(null);

  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const listenRef = useRef<Listening | null>(null);
  const speakRef = useRef<Speaking | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopActionsRef = useRef(false);
  const reopenAfterActions = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  const clickAsk = useRef<{ messageId: string; resolve: (yes: boolean) => void } | null>(null);

  const setOpen = useCallback((v: boolean) => {
    if (v) {
      unlockAudio();
      setPeek(null);
    }
    setOpenState(v);
  }, []);
  useEffect(() => {
    if (open) setPeek(null);
  }, [open]);

  // Each account starts with an empty conversation (nothing is kept between sign-ins).
  useEffect(() => {
    setMessages([]);
    setStatus(null);
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) return;
    let alive = true;
    getAssistantStatus(lang)
      .then(s => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, [currentUser?.id, lang]);

  const patch = useCallback((id: string, fn: (m: ChatMessage) => ChatMessage) => {
    setMessages(prev => prev.map(m => (m.id === id ? fn(m) : m)));
  }, []);

  const say = useCallback(
    (text: string) => {
      if (!voiceOn || !text) return;
      speakRef.current?.stop();
      setCaption(text);
      const s = speak(text, lang, status?.voice === 'server', { onStart: () => setSpeaking(true) });
      speakRef.current = s;
      void s.done.then(() => {
        if (speakRef.current === s) {
          setSpeaking(false);
          setCaption('');
        }
      });
    },
    [voiceOn, lang, status?.voice]
  );

  const download = useCallback(async (a: Extract<UiAction, { kind: 'download' }>) => {
    if (a.file === 'registration_followup') await api.downloadRegistrationOverview(a.stage ? { stage: a.stage } : {});
    else if (a.file === 'course_roster' && a.courseCode) await api.downloadCourseRoster(a.courseCode);
    else if (a.file === 'attendance_report' && a.offeringId) await api.downloadCourseAttendance(a.offeringId);
    else if (a.file === 'section_roster' && a.offeringId) await api.downloadSectionRoster(a.offeringId);
    else throw new Error('unknown file');
  }, []);

  /** The agent wants to press a button that changes data: ask in the chat first. */
  const confirmClickFor = useCallback(
    (messageId: string) => (label: string) =>
      new Promise<boolean>(resolve => {
        const token = `click:${uid()}`;
        clickAsk.current = { messageId, resolve };
        setAgentActive(false);
        setOpenState(true);
        patch(messageId, m => ({
          ...m,
          confirms: [
            ...(m.confirms || []),
            {
              token,
              title: lang === 'ar' ? `هل أضغط على «${label}»؟` : `Shall I press “${label}”?`,
              lines: [lang === 'ar' ? 'هذا الزر يحفظ أو يغيّر بيانات.' : 'This button saves or changes data.'],
              expiresAt: Date.now() + 10 * 60 * 1000,
              state: 'pending',
              clickTarget: label,
            },
          ],
        }));
        say(lang === 'ar' ? `هل أضغط على ${label}؟` : `Shall I press ${label}?`);
      }),
    [lang, patch, say]
  );

  const env = useCallback(
    (messageId: string) => ({
      role: currentUser!.role,
      lang,
      navigate: (path: string) => navigate(path),
      confirmClick: confirmClickFor(messageId),
      download,
    }),
    [currentUser, lang, navigate, confirmClickFor, download]
  );

  const send = useCallback(
    (raw: string, opts: { viaVoice?: boolean } = {}) => {
      const text = raw.trim();
      if (!text || !currentUser) return;
      unlockAudio();

      // "yes"/"no" answers a waiting confirmation instead of starting a new request.
      const waiting = [...messagesRef.current]
        .reverse()
        .flatMap(m => (m.confirms || []).filter(c => c.state === 'pending').map(c => ({ m, c })))[0];
      if (waiting && (YES.test(text) || NO.test(text))) {
        setMessages(prev => [...prev, { id: uid(), role: 'user', text, viaVoice: opts.viaVoice }]);
        if (YES.test(text)) confirmRef.current(waiting.m.id, waiting.c.token);
        else cancelRef.current(waiting.m.id, waiting.c.token);
        return;
      }

      // A new request replaces a click that was waiting for an answer.
      if (clickAsk.current) {
        const ask = clickAsk.current;
        clickAsk.current = null;
        ask.resolve(false);
        patch(ask.messageId, m => ({ ...m, confirms: (m.confirms || []).map(c => (c.clickTarget && c.state === 'pending' ? { ...c, state: 'cancelled' } : c)) }));
      }
      abortRef.current?.abort();
      speakRef.current?.stop();
      stopActionsRef.current = false;
      const history = messagesRef.current
        .filter(m => !m.pending && !m.error && m.text)
        .slice(-12)
        .map(m => ({ role: m.role, text: m.text }));
      const userMsg: ChatMessage = { id: uid(), role: 'user', text, viaVoice: opts.viaVoice };
      const id = uid();
      const reply: ChatMessage = { id, role: 'assistant', text: '', steps: [], confirms: [], pending: true };
      setMessages(prev => [...prev, userMsg, reply]);
      setBusy(true);
      setOpenState(true);

      let chain: Promise<void> = Promise.resolve();
      let usedScreen = false;
      const upsertStep = (s: Step) =>
        patch(id, m => {
          const steps = [...(m.steps || [])];
          const i = steps.findIndex(x => x.id === s.id);
          if (i >= 0) steps[i] = { ...steps[i], ...s };
          else steps.push(s);
          return { ...m, steps };
        });

      const onEvent = (e: AssistantEvent) => {
        switch (e.type) {
          case 'meta':
            patch(id, m => ({ ...m, mode: e.mode }));
            break;
          case 'status':
            patch(id, m => ({ ...m, status: e.text }));
            break;
          case 'step':
            upsertStep({ id: e.id, label: e.label, state: e.state, detail: e.detail, kind: 'data' });
            break;
          case 'ui':
            upsertStep({ id: e.id, label: e.label, state: 'waiting', kind: 'screen' });
            chain = chain.then(async () => {
              if (stopActionsRef.current) {
                upsertStep({ id: e.id, label: e.label, state: 'error', kind: 'screen', detail: lang === 'ar' ? 'أُوقف' : 'Stopped' });
                return;
              }
              if (!usedScreen) {
                usedScreen = true;
                reopenAfterActions.current = openRef.current;
                // Step aside so the page is visible while the pointer works.
                setOpenState(false);
              }
              setAgentActive(true);
              setAgentLabel(e.label);
              upsertStep({ id: e.id, label: e.label, state: 'running', kind: 'screen' });
              const r = await runAction(e.action, env(id));
              upsertStep({ id: e.id, label: e.label, state: r.ok ? 'done' : 'error', kind: 'screen', detail: r.detail });
            });
            break;
          case 'confirm':
            patch(id, m => ({
              ...m,
              confirms: [
                ...(m.confirms || []),
                { token: e.token, title: lang === 'ar' ? e.titleAr : e.titleEn, lines: e.lines, danger: e.danger, expiresAt: e.expiresAt, state: 'pending' },
              ],
            }));
            break;
          case 'final':
            patch(id, m => ({ ...m, text: e.text, speech: e.speech, notice: e.notice, mode: e.mode, pending: false, status: undefined }));
            say(e.speech);
            break;
          case 'error':
            patch(id, m => ({ ...m, text: e.message, pending: false, error: true }));
            break;
        }
      };

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      streamChat({ message: text, history, path: window.location.pathname, lang }, onEvent, ctrl.signal)
        .catch(err => {
          if (ctrl.signal.aborted) return;
          patch(id, m => ({
            ...m,
            pending: false,
            error: true,
            text: m.text || (err?.message && !/^HTTP/.test(err.message) ? err.message : lang === 'ar' ? 'تعذّر الاتصال بالمساعد. تأكد من الاتصال وحاول مرة أخرى.' : 'Could not reach the assistant.'),
          }));
        })
        .finally(async () => {
          setBusy(false);
          await chain;
          if (usedScreen) {
            setAgentActive(false);
            cursor.hideSoon();
            // A window the assistant opened (e.g. a transcript) stays in front; the answer waits by the button.
            const dialogOpen = Array.from(document.querySelectorAll('[role="dialog"]')).some(d => !d.closest('[data-assistant-ui]'));
            if (!dialogOpen && (reopenAfterActions.current || window.innerWidth >= 900)) setOpenState(true);
            else {
              const last = messagesRef.current.find(m => m.id === id);
              const plain = (last?.text || '').replace(/\*\*/g, '').replace(/^\s*[-•\d.)]+\s*/gm, '').replace(/\s+/g, ' ').trim();
              if (plain) setPeek(plain.slice(0, 220));
            }
          }
          patch(id, m => (m.pending ? { ...m, pending: false, text: m.text || (lang === 'ar' ? 'لم يصل رد.' : 'No answer.') } : m));
        });
    },
    [currentUser, lang, patch, say, env]
  );

  const runConfirm = useCallback(
    async (messageId: string, token: string) => {
      const card = messagesRef.current.find(m => m.id === messageId)?.confirms?.find(c => c.token === token);
      if (!card || card.state !== 'pending') return;
      const setCard = (c: Partial<ConfirmCard>) =>
        patch(messageId, m => ({ ...m, confirms: (m.confirms || []).map(x => (x.token === token ? { ...x, ...c } : x)) }));
      if (card.clickTarget) {
        setCard({ state: 'done', result: lang === 'ar' ? 'سأضغط عليه الآن.' : 'Pressing it now.' });
        const ask = clickAsk.current;
        clickAsk.current = null;
        ask?.resolve(true);
        return;
      }
      setCard({ state: 'running' });
      const r = await confirmAction(token, lang);
      setCard({ state: r.success ? 'done' : 'failed', result: r.message });
      setMessages(prev => [...prev, { id: uid(), role: 'assistant', text: r.message, error: !r.success }]);
      say(r.message);
      if (r.success) {
        window.dispatchEvent(new CustomEvent('assistant:data-changed'));
        if (r.afterPage) {
          setOpenState(false);
          setAgentActive(true);
          await runAction({ kind: 'open_page', page: r.afterPage }, env(messageId));
          setAgentActive(false);
          cursor.hideSoon();
          setOpenState(true);
        }
      }
    },
    [lang, patch, say, env]
  );

  const runCancel = useCallback(
    (messageId: string, token: string) => {
      patch(messageId, m => ({
        ...m,
        confirms: (m.confirms || []).map(x => (x.token === token && x.state === 'pending' ? { ...x, state: 'cancelled' } : x)),
      }));
      const card = messagesRef.current.find(m => m.id === messageId)?.confirms?.find(c => c.token === token);
      if (card?.clickTarget) {
        const ask = clickAsk.current;
        clickAsk.current = null;
        ask?.resolve(false);
      }
      const text = lang === 'ar' ? 'تم الإلغاء، لم يتغير شيء.' : 'Cancelled; nothing changed.';
      setMessages(prev => [...prev, { id: uid(), role: 'assistant', text }]);
      say(text);
    },
    [lang, patch, say]
  );

  const confirmRef = useRef(runConfirm);
  confirmRef.current = runConfirm;
  const cancelRef = useRef(runCancel);
  cancelRef.current = runCancel;

  const startListening = useCallback(() => {
    if (listenRef.current) return;
    unlockAudio();
    speakRef.current?.stop();
    stopSpeaking();
    setSpeaking(false);
    setOpenState(true);
    setInterim('');
    setListening(true);
    listenRef.current = listen({
      lang,
      serverTranscribe: !!status?.transcribe,
      onInterim: t => setInterim(t),
      onFinal: t => {
        setInterim('');
        send(t, { viaVoice: true });
      },
      onError: code => {
        const msg =
          code === 'not-allowed' || code === 'service-not-allowed'
            ? lang === 'ar'
              ? 'اسمح للمتصفح باستخدام الميكروفون (من أيقونة القفل بجوار العنوان) ثم حاول مرة أخرى.'
              : 'Allow the microphone for this site and try again.'
            : code === 'unsupported'
              ? lang === 'ar'
                ? 'هذا المتصفح لا يدعم التحدث للمساعد؛ استخدم Chrome أو Edge، أو اكتب سؤالك.'
                : 'This browser cannot take voice input; use Chrome or Edge, or type.'
              : lang === 'ar'
                ? 'لم أتمكن من سماعك جيداً، حاول مرة أخرى.'
                : 'I could not hear you; try again.';
        setMessages(prev => [...prev, { id: uid(), role: 'assistant', text: msg, error: true }]);
      },
      onEnd: () => {
        listenRef.current = null;
        setListening(false);
      },
    });
  }, [lang, send, status?.transcribe]);

  const stopListening = useCallback(() => listenRef.current?.stop(), []);
  const cancelListening = useCallback(() => {
    listenRef.current?.cancel();
    setInterim('');
  }, []);

  const stopEverything = useCallback(() => {
    stopActionsRef.current = true;
    abortRef.current?.abort();
    speakRef.current?.stop();
    stopSpeaking();
    listenRef.current?.cancel();
    setSpeaking(false);
    setCaption('');
    setBusy(false);
    setAgentActive(false);
    cursor.clearRing();
    cursor.hideSoon(200);
    const ask = clickAsk.current;
    clickAsk.current = null;
    ask?.resolve(false);
  }, []);

  const toggleVoice = useCallback(() => {
    setVoiceOn(v => {
      const next = !v;
      try {
        localStorage.setItem('assistant_voice', next ? '1' : '0');
      } catch {
        /* private mode */
      }
      if (!next) {
        speakRef.current?.stop();
        stopSpeaking();
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    stopEverything();
    setMessages([]);
  }, [stopEverything]);

  // Ctrl+J opens the assistant; Escape closes it (or stops it while it works).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault();
        setOpen(!openRef.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  useEffect(() => () => stopEverything(), [stopEverything]);

  const orb: OrbState = listening ? 'listening' : agentActive ? 'acting' : busy ? 'thinking' : speaking ? 'speaking' : 'idle';

  const value = useMemo<AssistantApi>(
    () => ({
      open,
      setOpen,
      messages,
      busy,
      agentActive,
      agentLabel,
      orb,
      listening,
      interim,
      voiceOn,
      toggleVoice,
      status,
      send,
      startListening,
      stopListening,
      cancelListening,
      confirm: (m, t) => void runConfirm(m, t),
      cancelConfirm: runCancel,
      stopEverything,
      clear,
      caption,
      peek,
    }),
    [open, setOpen, messages, busy, agentActive, agentLabel, orb, listening, interim, voiceOn, toggleVoice, status, send, startListening, stopListening, cancelListening, runConfirm, runCancel, stopEverything, clear, caption, peek]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};
