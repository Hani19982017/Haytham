import { axiosClient } from '../services/axiosClient.js';
import type { AssistantEvent, AssistantStatus } from './types.js';

const API_BASE = import.meta.env.VITE_API_URL ? `${String(import.meta.env.VITE_API_URL).replace(/\/$/, '')}/api/v1` : '/api/v1';

const token = () => {
  try {
    return localStorage.getItem('auth_token') || '';
  } catch {
    return '';
  }
};

/** Status of the assistant; also refreshes an expired sign-in (through axios) before a stream starts. */
export async function getAssistantStatus(lang: 'ar' | 'en'): Promise<AssistantStatus> {
  const res = await axiosClient.get('/assistant/status', { params: { lang } });
  return res.data;
}

/**
 * Send one message and receive the answer as a stream of events (one JSON per
 * line), so the steps, the on-screen actions and the confirmation cards show
 * while the assistant is still working.
 */
export async function streamChat(
  body: { message: string; history: { role: 'user' | 'assistant'; text: string }[]; path: string; lang: 'ar' | 'en' },
  onEvent: (e: AssistantEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const send = () =>
    fetch(`${API_BASE}/assistant/chat`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify(body),
      signal,
    });
  let res = await send();
  if (res.status === 401) {
    // Refresh the sign-in once (the axios client knows how), then try again.
    await getAssistantStatus(body.lang).catch(() => null);
    res = await send();
  }
  if (!res.ok || !res.body) {
    let message = '';
    try {
      const data = await res.json();
      message = body.lang === 'ar' ? data.messageAr || data.error : data.messageEn || data.error;
    } catch {
      /* not JSON */
    }
    throw new Error(message || `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* skip a broken line */
      }
    }
  }
  const rest = buffer.trim();
  if (rest) {
    try {
      onEvent(JSON.parse(rest));
    } catch {
      /* ignore */
    }
  }
}

export async function confirmAction(tokenValue: string, lang: 'ar' | 'en'): Promise<{ success: boolean; message: string; afterPage: string | null; tool?: string }> {
  try {
    const res = await axiosClient.post('/assistant/confirm', { token: tokenValue, lang });
    return res.data;
  } catch (err: any) {
    const d = err?.response?.data;
    return { success: false, message: d?.message || (lang === 'ar' ? d?.messageAr : d?.messageEn) || (lang === 'ar' ? 'تعذّر التنفيذ.' : 'Failed.'), afterPage: null };
  }
}

/** The assistant's voice for a text, or null when the browser should read it itself. */
export async function fetchSpeech(text: string, lang: 'ar' | 'en', signal?: AbortSignal): Promise<Blob | null> {
  try {
    const res = await fetch(`${API_BASE}/assistant/speech`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ text, lang }),
      signal,
    });
    if (res.status !== 200) return null;
    const blob = await res.blob();
    return blob.size > 1000 ? blob : null;
  } catch {
    return null;
  }
}

export async function transcribeAudio(wav: Blob, lang: 'ar' | 'en'): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/assistant/transcribe?lang=${lang}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': wav.type || 'audio/wav', Authorization: `Bearer ${token()}` },
      body: wav,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return String(data?.text || '').trim() || null;
  } catch {
    return null;
  }
}
