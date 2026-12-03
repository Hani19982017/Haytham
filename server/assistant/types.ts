import type { UserRole } from '../../src/types/index.js';

export type Lang = 'ar' | 'en';

export interface AssistantCaller {
  id: string;
  email: string;
  nameAr: string;
  nameEn: string;
  role: UserRole;
  studentId?: string;
  advisorId?: string;
  instructorId?: string;
}

/** One message of the conversation as the browser keeps it. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** What the screen agent in the browser should do (it moves the on-screen pointer). */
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

/** Events streamed to the browser (one JSON object per line). */
export type AssistantEvent =
  | { type: 'meta'; provider: string; model?: string; mode: 'ai' | 'local' }
  | { type: 'status'; text: string }
  | { type: 'step'; id: string; label: string; state: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'ui'; id: string; action: UiAction; label: string }
  | {
      type: 'confirm';
      token: string;
      titleAr: string;
      titleEn: string;
      lines: string[];
      danger?: boolean;
      expiresAt: number;
    }
  | { type: 'final'; text: string; speech: string; mode: 'ai' | 'local'; notice?: string }
  | { type: 'error'; message: string };

export type JsonSchema = {
  type: 'object';
  properties: Record<string, any>;
  required?: string[];
};

export interface ToolContext {
  caller: AssistantCaller;
  lang: Lang;
  api: LoopbackApi;
  emit: (event: AssistantEvent) => void;
  /** Per-request cache, e.g. the students list used by several tools. */
  memo: Map<string, Promise<any>>;
  /** The page the user is looking at (route path). */
  currentPath: string;
  stepSeq: () => string;
}

export interface LoopbackApi {
  get<T = any>(path: string): Promise<T>;
  send<T = any>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
}

export interface PendingRequest {
  method: 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
}

/** A change the assistant wants to make; it runs only after the user confirms. */
export interface ProposedChange {
  titleAr: string;
  titleEn: string;
  lines: string[];
  request: PendingRequest;
  /** Shown/spoken after it ran. */
  doneAr: string;
  doneEn: string;
  danger?: boolean;
  /** Pages to refresh or open after it ran. */
  afterPage?: string;
}

export interface AssistantTool {
  name: string;
  kind: 'read' | 'write' | 'ui';
  /** Who may use it; the API checks again when it runs. */
  roles: UserRole[] | 'all';
  description: string;
  parameters: JsonSchema;
  /** Step label shown while it runs ("البحث عن الطلاب…"). */
  label: (args: any, lang: Lang, role: UserRole) => string;
  run?: (args: any, ctx: ToolContext) => Promise<unknown>;
  propose?: (args: any, ctx: ToolContext) => Promise<ProposedChange | { error: string }>;
  ui?: (args: any, ctx: ToolContext) => UiAction | null;
}

export class ToolError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
