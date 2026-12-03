import type { LoopbackApi } from './types.js';
import { ToolError } from './types.js';

/**
 * The assistant reads and changes data through the app's own API, with the
 * signed-in user's token. So it can never see or do more than the user could
 * on the pages themselves: every permission check of the API applies to it.
 */
export function createLoopbackApi(origin: string, authorization: string): LoopbackApi {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${origin}/api/v1${path}`, {
      method,
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
        'x-assistant': '1',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 300) };
    }
    if (!res.ok) {
      const message = data?.messageAr || data?.messageEn || data?.error || `HTTP ${res.status}`;
      throw new ToolError(String(message), res.status);
    }
    return data;
  };
  return {
    get: path => call('GET', path),
    send: (method, path, body) => call(method, path, body),
  };
}
