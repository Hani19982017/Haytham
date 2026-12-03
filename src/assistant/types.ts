export type UiAction =
  | { kind: 'open_page'; page: string }
  | { kind: 'search'; text: string }
  | { kind: 'click'; target: string }
  | { kind: 'highlight'; target: string; note?: string }
  | { kind: 'open_student'; studentId: string; name?: string }
  | {
      kind: 'download';
      file: 'registration_followup' | 'section_roster' | 'course_roster' | 'attendance_report' | 'transcript';
      stage?: string;
      courseCode?: string;
      offeringId?: string;
      studentId?: string;
    };

export type AssistantEvent =
  | { type: 'meta'; provider: string; model?: string; mode: 'ai' | 'local' }
  | { type: 'status'; text: string }
  | { type: 'step'; id: string; label: string; state: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'ui'; id: string; action: UiAction; label: string }
  | { type: 'confirm'; token: string; titleAr: string; titleEn: string; lines: string[]; danger?: boolean; expiresAt: number }
  | { type: 'final'; text: string; speech: string; mode: 'ai' | 'local'; notice?: string }
  | { type: 'error'; message: string };

export interface Step {
  id: string;
  label: string;
  state: 'running' | 'done' | 'error' | 'waiting';
  detail?: string;
  kind: 'data' | 'screen';
}

export interface ConfirmCard {
  token: string;
  title: string;
  lines: string[];
  danger?: boolean;
  expiresAt: number;
  state: 'pending' | 'running' | 'done' | 'cancelled' | 'failed';
  result?: string;
  /** A click on a button that saves data, asked by the screen agent (not a server token). */
  clickTarget?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Spoken version (assistant). */
  speech?: string;
  steps?: Step[];
  confirms?: ConfirmCard[];
  notice?: string;
  status?: string;
  mode?: 'ai' | 'local';
  pending?: boolean;
  error?: boolean;
  viaVoice?: boolean;
}

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'acting';

export interface AssistantStatus {
  mode: 'ai' | 'local';
  provider: string;
  model: string | null;
  voice: 'server' | 'browser';
  transcribe: boolean;
  examples: string[];
}
