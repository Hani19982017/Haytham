import type { AssistantTool, ChatTurn } from '../types.js';

/** Runs one tool call and returns what the model should see. */
export type ToolExecutor = (name: string, args: any) => Promise<unknown>;

export interface ChatProvider {
  name: string;
  model?: string;
  /** Talks with the model (calling tools as it asks) and returns its final text. */
  chat(system: string, history: ChatTurn[], message: string, tools: AssistantTool[], exec: ToolExecutor): Promise<string>;
}

export class ProviderError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
  }
}
