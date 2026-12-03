/**
 * Voice for the assistant:
 *  - listening: the browser's speech recognition (Chrome/Edge, Arabic «ar-EG»),
 *    or, where it is missing, a recording sent to the server to be written out;
 *  - speaking: the server's male Arabic voice (Gemini / OpenAI), or the
 *    browser's own Arabic voice (a male one when there is one);
 *  - a live sound level (0..1) that the animated orb follows.
 */
import { fetchSpeech, transcribeAudio } from './stream.js';

// ---------------------------------------------------------------- sound level bus

let level = 0;
let synthetic: number | null = null;
export const getLevel = () => (synthetic !== null ? 0.25 + 0.35 * Math.abs(Math.sin(performance.now() / 140)) * Math.random() : level);

let ctx: AudioContext | null = null;
function audioContext(): AudioContext | null {
  try {
    if (!ctx) ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Call from a click/tap so audio can play later without the browser blocking it. */
export function unlockAudio(): void {
  audioContext();
}

function followLevel(analyser: AnalyserNode, isOn: () => boolean): void {
  const data = new Uint8Array(analyser.fftSize);
  const tick = () => {
    if (!isOn()) {
      level = 0;
      return;
    }
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / data.length);
    level = level * 0.6 + Math.min(1, rms * 4.2) * 0.4;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- listening

const Recognition: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
export const canRecognise = () => !!Recognition;
export const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof (window as any).MediaRecorder !== 'undefined';

export interface ListenHandlers {
  lang: 'ar' | 'en';
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (code: string) => void;
  onEnd: () => void;
  /** Server can write recordings out (used when the browser has no recognition). */
  serverTranscribe: boolean;
}

export interface Listening {
  stop: () => void;
  cancel: () => void;
}

async function openMic(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    return null;
  }
}

export function listen(h: ListenHandlers): Listening {
  if (Recognition) return listenWithRecognition(h);
  if (h.serverTranscribe && canRecord()) return listenWithRecorder(h);
  setTimeout(() => {
    h.onError('unsupported');
    h.onEnd();
  }, 0);
  return { stop: () => {}, cancel: () => {} };
}

function listenWithRecognition(h: ListenHandlers): Listening {
  const rec = new Recognition();
  rec.lang = h.lang === 'ar' ? 'ar-EG' : 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let cancelled = false;
  let ended = false;
  let mic: MediaStream | null = null;
  let micOn = true;

  // A separate meter on the microphone, only for the animation.
  void openMic().then(stream => {
    if (!stream) return;
    if (ended) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    mic = stream;
    const ac = audioContext();
    if (!ac) return;
    const src = ac.createMediaStreamSource(stream);
    const analyser = ac.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    followLevel(analyser, () => micOn);
  });

  const finish = () => {
    if (ended) return;
    ended = true;
    micOn = false;
    mic?.getTracks().forEach(t => t.stop());
    if (!cancelled && finalText.trim()) h.onFinal(finalText.trim());
    h.onEnd();
  };

  rec.onresult = (e: any) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    h.onInterim((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e: any) => {
    const code = String(e?.error || 'error');
    if (code === 'aborted') return;
    if (code === 'network' && h.serverTranscribe && canRecord()) {
      // The browser's recognition needs Google's service; record and let our server write it instead.
      cancelled = true;
      ended = true;
      micOn = false;
      mic?.getTracks().forEach(t => t.stop());
      const fallback = listenWithRecorder(h);
      current.stop = fallback.stop;
      current.cancel = fallback.cancel;
      return;
    }
    if (code !== 'no-speech') h.onError(code);
  };
  rec.onend = finish;
  try {
    rec.start();
  } catch {
    setTimeout(() => {
      h.onError('start-failed');
      finish();
    }, 0);
  }
  const current: Listening = {
    stop: () => {
      try {
        rec.stop();
      } catch {
        finish();
      }
    },
    cancel: () => {
      cancelled = true;
      try {
        rec.abort();
      } catch {
        finish();
      }
    },
  };
  return current;
}

function listenWithRecorder(h: ListenHandlers): Listening {
  let stopped = false;
  let cancelled = false;
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  const chunks: Blob[] = [];
  let micOn = true;
  let heardSpeech = false;
  let quietSince = 0;

  const end = async () => {
    micOn = false;
    stream?.getTracks().forEach(t => t.stop());
    if (cancelled || !chunks.length) {
      h.onEnd();
      return;
    }
    h.onInterim(h.lang === 'ar' ? '… أكتب ما قلته' : '… transcribing');
    try {
      const wav = await toWav(new Blob(chunks, { type: chunks[0].type || 'audio/webm' }));
      const text = wav ? await transcribeAudio(wav, h.lang) : null;
      if (text) h.onFinal(text);
      else h.onError('transcribe-failed');
    } catch {
      h.onError('transcribe-failed');
    }
    h.onEnd();
  };

  void (async () => {
    stream = await openMic();
    if (!stream) {
      h.onError('not-allowed');
      h.onEnd();
      return;
    }
    if (stopped) {
      stream.getTracks().forEach(t => t.stop());
      h.onEnd();
      return;
    }
    const ac = audioContext();
    let analyser: AnalyserNode | null = null;
    if (ac) {
      analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(analyser);
      followLevel(analyser, () => micOn);
    }
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    recorder.onstop = () => void end();
    recorder.start(250);
    h.onInterim(h.lang === 'ar' ? 'أستمع…' : 'Listening…');
    const started = Date.now();
    // Stop by itself after a pause in speech, or after 15 seconds.
    const watch = () => {
      if (!micOn || !recorder || recorder.state !== 'recording') return;
      const now = Date.now();
      if (level > 0.12) {
        heardSpeech = true;
        quietSince = 0;
      } else if (heardSpeech && !quietSince) quietSince = now;
      if ((heardSpeech && quietSince && now - quietSince > 1500) || now - started > 15000) {
        recorder.stop();
        return;
      }
      setTimeout(watch, 120);
    };
    setTimeout(watch, 400);
  })();

  return {
    stop: () => {
      stopped = true;
      if (recorder && recorder.state === 'recording') recorder.stop();
    },
    cancel: () => {
      cancelled = true;
      stopped = true;
      if (recorder && recorder.state === 'recording') recorder.stop();
      else {
        micOn = false;
        stream?.getTracks().forEach(t => t.stop());
      }
    },
  };
}

/** Any recording → 16 kHz mono WAV (understood by every speech-to-text service). */
async function toWav(blob: Blob): Promise<Blob | null> {
  const ac = audioContext();
  if (!ac) return null;
  const decoded = await ac.decodeAudioData(await blob.arrayBuffer());
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const pcm = rendered.getChannelData(0);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const write = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Blob([buffer], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- speaking

export interface Speaking {
  stop: () => void;
  done: Promise<void>;
}

const MALE_HINT = /(hamed|shakir|naayf|maged|majed|tarik|tariq|omar|hamdan|bassel|rami|moaz|khalid|male|رجل)/i;

/**
 * Best voices first. Microsoft Edge offers natural male Arabic voices to web pages:
 * Hamed (Saudi, closest to Modern Standard Arabic), then Shakir (Egyptian).
 */
const PREFERRED_VOICES: Record<'ar' | 'en', RegExp[]> = {
  ar: [/hamed.*(natural|online)/i, /shakir.*(natural|online)/i, /(natural|online).*(hamed|shakir)/i],
  en: [/(andrew|guy|brian|christopher).*(natural|online)/i],
};

function pickBrowserVoice(lang: 'ar' | 'en'): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices();
  const own = voices.filter(v => v.lang?.toLowerCase().startsWith(lang));
  if (!own.length) return null;
  for (const re of PREFERRED_VOICES[lang]) {
    const hit = own.find(v => re.test(v.name));
    if (hit) return hit;
  }
  return own.find(v => MALE_HINT.test(v.name) && /natural|online|neural/i.test(v.name)) || own.find(v => MALE_HINT.test(v.name)) || own.find(v => /natural|online|neural/i.test(v.name)) || own[0];
}

if (typeof speechSynthesis !== 'undefined') {
  // Voices load asynchronously in Chrome.
  speechSynthesis.getVoices();
  speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
}

/** True when this browser has a voice for the language (to read without the server). */
export const browserCanSpeak = (lang: 'ar' | 'en') => !!pickBrowserVoice(lang);

let currentAudio: HTMLAudioElement | null = null;

export function stopSpeaking(): void {
  synthetic = null;
  level = 0;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

export function speak(text: string, lang: 'ar' | 'en', serverVoice: boolean, hooks: { onStart?: () => void } = {}): Speaking {
  stopSpeaking();
  let stopped = false;
  const ctrl = new AbortController();
  let resolveDone: () => void = () => {};
  const done = new Promise<void>(r => (resolveDone = r));
  const finish = () => {
    synthetic = null;
    level = 0;
    resolveDone();
  };

  void (async () => {
    const blob = serverVoice ? await fetchSpeech(text, lang, ctrl.signal) : null;
    if (stopped) return finish();
    if (blob) {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudio = audio;
      let on = true;
      const ac = audioContext();
      if (ac) {
        try {
          const src = ac.createMediaElementSource(audio);
          const analyser = ac.createAnalyser();
          analyser.fftSize = 1024;
          src.connect(analyser);
          analyser.connect(ac.destination);
          followLevel(analyser, () => on);
        } catch {
          synthetic = 1;
        }
      } else synthetic = 1;
      audio.onplay = () => hooks.onStart?.();
      audio.onended = audio.onerror = () => {
        on = false;
        URL.revokeObjectURL(url);
        if (currentAudio === audio) currentAudio = null;
        finish();
      };
      try {
        await audio.play();
      } catch {
        on = false;
        finish();
      }
      return;
    }
    const voice = pickBrowserVoice(lang);
    if (!voice || typeof speechSynthesis === 'undefined') return finish();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = lang === 'ar' ? 0.95 : 1;
    // A lower pitch when only a female voice is available.
    u.pitch = MALE_HINT.test(voice.name) ? 1 : 0.82;
    u.onstart = () => {
      synthetic = 1;
      hooks.onStart?.();
    };
    u.onend = u.onerror = () => finish();
    speechSynthesis.speak(u);
  })();

  return {
    stop: () => {
      stopped = true;
      ctrl.abort();
      stopSpeaking();
      finish();
    },
    done,
  };
}
