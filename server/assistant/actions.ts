import crypto from 'crypto';
import type { PendingRequest } from './types.js';

/**
 * A change the assistant proposed travels to the browser as a signed token and
 * comes back when the user presses "Confirm". The server runs exactly the
 * request in the token, only for the user it was made for, and only for a few
 * minutes. Nothing can be changed by editing the token (HMAC-SHA256).
 */
const SECRET = `${process.env.JWT_SECRET || 'university-secure-academic-secret-key-2026'}::assistant-actions`;
const TTL_MS = 10 * 60 * 1000;

export interface SignedAction {
  /** user id */
  u: string;
  /** tool name */
  t: string;
  r: PendingRequest;
  doneAr: string;
  doneEn: string;
  afterPage?: string;
  /** expiry (ms) */
  e: number;
  /** nonce */
  n: string;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8');
const sign = (body: string) => crypto.createHmac('sha256', SECRET).update(body).digest('base64url');

export function signAction(a: Omit<SignedAction, 'e' | 'n'>, now = Date.now()): { token: string; expiresAt: number } {
  const payload: SignedAction = { ...a, e: now + TTL_MS, n: crypto.randomBytes(8).toString('hex') };
  const body = b64(JSON.stringify(payload));
  return { token: `${body}.${sign(body)}`, expiresAt: payload.e };
}

/** Each token is used once (kept in memory until it expires). */
const used = new Map<string, number>();

export function verifyAction(token: string, userId: string, now = Date.now()): SignedAction {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) throw new Error('BAD_TOKEN');
  const expected = sign(body);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('BAD_SIGNATURE');
  const payload = JSON.parse(unb64(body)) as SignedAction;
  if (payload.u !== userId) throw new Error('WRONG_USER');
  if (payload.e < now) throw new Error('EXPIRED');
  if (used.has(payload.n)) throw new Error('ALREADY_USED');
  return payload;
}

export function markUsed(action: SignedAction): void {
  used.set(action.n, action.e);
  const now = Date.now();
  for (const [n, e] of used) if (e < now) used.delete(n);
}
