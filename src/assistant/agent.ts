/**
 * The screen agent: does what the assistant decided on the real page, the way
 * a person would, so the user sees it happen — the pointer moves to the
 * navigation and clicks it, types in the search box, presses a filter, rings a
 * row, opens a student's record. Buttons that save or change data are clicked
 * only after the user agrees in the chat.
 */
import type { UiAction } from './types.js';
import type { UserRole } from '../types/index.js';
import { getPathFromTab } from '../components/common/navigation.js';
import { normalizeArabic, CHANGING_WORDS } from './text.js';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- the pointer

interface LayerEls {
  pointer: HTMLDivElement;
  ripple: HTMLDivElement;
  ring: HTMLDivElement;
  note: HTMLDivElement;
  trail: HTMLDivElement;
}

let els: LayerEls | null = null;
let pos = { x: -200, y: -200 };
let ringFollow = 0;
let ringTimer: ReturnType<typeof setTimeout> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;

function place(x: number, y: number) {
  pos = { x, y };
  if (els) els.pointer.style.transform = `translate(${x - 3}px, ${y - 2}px)`;
}

export const cursor = {
  attach(e: LayerEls) {
    els = e;
    place(pos.x, pos.y);
  },
  detach() {
    els = null;
  },

  /** Show the pointer, starting from the assistant's orb. */
  appear() {
    if (!els) return;
    if (hideTimer) clearTimeout(hideTimer);
    if (els.pointer.classList.contains('is-on')) return;
    const orb = document.querySelector('[data-assistant-orb]')?.getBoundingClientRect();
    place(orb ? orb.left + orb.width / 2 : window.innerWidth / 2, orb ? orb.top + orb.height / 2 : window.innerHeight - 60);
    els.pointer.classList.add('is-on');
  },

  hideSoon(ms = 2600) {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      els?.pointer.classList.remove('is-on');
    }, ms);
  },

  async moveTo(x: number, y: number) {
    if (!els) return;
    const from = { ...pos };
    const dx = x - from.x;
    const dy = y - from.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 2 || reduced()) {
      place(x, y);
      return;
    }
    const duration = Math.max(380, Math.min(950, dist * 0.9));
    // A gentle arc, like a hand moving across the screen.
    const nx = -dy / dist;
    const ny = dx / dist;
    const bend = Math.min(140, dist * 0.2) * (dy > 0 ? 1 : -1);
    const cx = from.x + dx / 2 + nx * bend;
    const cy = from.y + dy / 2 + ny * bend;
    const frames: Keyframe[] = [];
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const bx = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * cx + t * t * x;
      const by = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * cy + t * t * y;
      frames.push({ transform: `translate(${bx - 3}px, ${by - 2}px)` });
      if (i % 3 === 0 && i > 0 && i < steps) spawnTrail(bx, by, (t * duration) / 1.15);
    }
    const anim = els.pointer.animate(frames, { duration, easing: 'cubic-bezier(.45,.05,.2,1)', fill: 'forwards' });
    try {
      await anim.finished;
    } catch {
      /* cancelled */
    }
    place(x, y);
    anim.cancel();
  },

  async click() {
    if (!els) return;
    els.ripple.style.transform = `translate(${pos.x - 22}px, ${pos.y - 22}px)`;
    els.ripple.classList.remove('is-on');
    void els.ripple.offsetWidth;
    els.ripple.classList.add('is-on');
    const arrow = els.pointer.querySelector('svg');
    arrow?.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.78)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
    await sleep(reduced() ? 60 : 220);
  },

  /** Ring an element (following it while the page scrolls) with an optional note. */
  point(el: Element, noteText?: string, ms = 6500) {
    if (!els) return;
    const ring = els.ring;
    els.note.textContent = noteText || '';
    els.note.style.display = noteText ? '' : 'none';
    cancelAnimationFrame(ringFollow);
    if (ringTimer) clearTimeout(ringTimer);
    const follow = () => {
      const r = el.getBoundingClientRect();
      const pad = 6;
      ring.style.transform = `translate(${r.left - pad}px, ${r.top - pad}px)`;
      ring.style.width = `${r.width + pad * 2}px`;
      ring.style.height = `${r.height + pad * 2}px`;
      ringFollow = requestAnimationFrame(follow);
    };
    follow();
    ring.classList.remove('is-on');
    void ring.offsetWidth;
    ring.classList.add('is-on');
    ringTimer = setTimeout(() => cursor.clearRing(), ms);
  },

  clearRing() {
    cancelAnimationFrame(ringFollow);
    els?.ring.classList.remove('is-on');
  },
};

function spawnTrail(x: number, y: number, delay: number) {
  if (!els) return;
  const host = els.trail;
  setTimeout(() => {
    const dot = document.createElement('span');
    dot.className = 'agent-trail-dot';
    dot.style.transform = `translate(${x - 4}px, ${y - 4}px)`;
    host.appendChild(dot);
    setTimeout(() => dot.remove(), 650);
  }, delay);
}

// ---------------------------------------------------------------- finding things on the page

function isVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.closest('[data-assistant-ui]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
}

const textOf = (el: Element) =>
  normalizeArabic(((el as HTMLElement).getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').slice(0, 240));

/** Look inside an open dialog first, otherwise the page. */
function scopes(): ParentNode[] {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(d => isVisible(d) && !d.closest('[data-assistant-ui]'));
  return dialogs.length ? [dialogs[dialogs.length - 1], document] : [document];
}

function bestByText(selector: string, label: string, maxLen = 160): HTMLElement | null {
  const want = normalizeArabic(label);
  if (!want) return null;
  for (const scope of scopes()) {
    let best: HTMLElement | null = null;
    let bestScore = 0;
    for (const el of Array.from(scope.querySelectorAll(selector))) {
      if (!isVisible(el)) continue;
      const ai = (el.getAttribute('data-ai') || '').toLowerCase();
      if (ai && ai === label.toLowerCase()) return el;
      const text = textOf(el);
      if (!text || text.length > maxLen) continue;
      let score = 0;
      if (text === want) score = 100;
      else if (text.startsWith(want)) score = 85;
      else if (text.includes(want)) score = 70;
      else if (want.length >= 4 && want.includes(text) && text.length >= 4) score = 55;
      if (!score) continue;
      score -= Math.min(30, Math.abs(text.length - want.length) / 4);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) return best;
  }
  return null;
}

const CLICKABLE = '[data-ai], button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="radio"], summary, label';
const POINTABLE = 'h1, h2, h3, h4, th, td, button, label, p, span, dt, dd, li, strong, [data-ai], [role="tab"], .panel';

function findSearchInput(): HTMLInputElement | null {
  for (const scope of scopes()) {
    const marked = Array.from(scope.querySelectorAll<HTMLInputElement>('[data-ai="search"]')).find(isVisible);
    if (marked) return marked;
    const typed = Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="search"]')).find(isVisible);
    if (typed) return typed;
    const byHint = Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')).find(
      i => isVisible(i) && /ابحث|بحث|search/i.test(i.placeholder || i.getAttribute('aria-label') || '')
    );
    if (byHint) return byHint;
  }
  return null;
}

async function waitFor<T>(find: () => T | null | undefined, timeout = 4000, every = 120): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = find();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

async function bringIntoView(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const margin = 90;
  if (r.top < margin || r.bottom > window.innerHeight - margin || r.left < 0 || r.right > window.innerWidth) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: reduced() ? 'auto' : 'smooth' });
    await sleep(reduced() ? 50 : 480);
  }
}

async function moveToEl(el: HTMLElement, where: 'center' | 'start' = 'center') {
  await bringIntoView(el);
  const r = el.getBoundingClientRect();
  const rtl = document.documentElement.dir === 'rtl';
  const x = where === 'start' ? (rtl ? r.right - Math.min(40, r.width / 3) : r.left + Math.min(40, r.width / 3)) : r.left + r.width / 2;
  await cursor.moveTo(x, r.top + r.height / 2);
}

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function typeInto(input: HTMLInputElement, text: string) {
  input.focus();
  setNativeValue(input, '');
  if (reduced()) {
    setNativeValue(input, text);
    return;
  }
  let v = '';
  for (const ch of text) {
    v += ch;
    setNativeValue(input, v);
    await sleep(38 + Math.random() * 30);
  }
}

async function waitForPage(path: string) {
  await waitFor(() => (window.location.pathname === path ? true : null), 3000, 60);
  await sleep(250);
  // until the page's loading spinner is gone
  await waitFor(() => (document.querySelector('#app-shell-main [data-loading]') ? null : true), 4000, 120);
  await sleep(reduced() ? 50 : 350);
}

// ---------------------------------------------------------------- actions

export interface AgentEnv {
  role: UserRole;
  lang: 'ar' | 'en';
  navigate: (path: string) => void;
  /** Ask the user before clicking a button that changes data. */
  confirmClick: (label: string) => Promise<boolean>;
  download: (action: Extract<UiAction, { kind: 'download' }>) => Promise<void>;
}

export interface ActionResult {
  ok: boolean;
  detail?: string;
}

export async function runAction(action: UiAction, env: AgentEnv): Promise<ActionResult> {
  const T = (ar: string, en: string) => (env.lang === 'ar' ? ar : en);
  cursor.appear();
  switch (action.kind) {
    case 'open_page': {
      const path = getPathFromTab(action.page);
      const link = document.querySelector<HTMLElement>(`[data-ai-nav="${action.page}"]`);
      if (window.location.pathname === path) {
        if (isVisible(link)) {
          await moveToEl(link);
          cursor.point(link, undefined, 1800);
        }
        return { ok: true };
      }
      if (isVisible(link)) {
        link.scrollIntoView({ block: 'nearest', inline: 'center' });
        await moveToEl(link);
        await cursor.click();
        link.click();
      } else env.navigate(path);
      await waitForPage(path);
      return { ok: true };
    }
    case 'search': {
      const input = await waitFor(findSearchInput, 3500);
      if (!input) return { ok: false, detail: T('لا يوجد مربع بحث في هذه الصفحة.', 'No search box on this page.') };
      await moveToEl(input, 'start');
      await cursor.click();
      await typeInto(input, action.text);
      await sleep(450);
      return { ok: true };
    }
    case 'click': {
      const el = await waitFor(() => bestByText(CLICKABLE, action.target), 3500);
      if (!el) return { ok: false, detail: T(`لم أجد «${action.target}» في الصفحة.`, `“${action.target}” is not on the page.`) };
      await moveToEl(el);
      const label = ((el.innerText || el.getAttribute('aria-label') || action.target) as string).trim().slice(0, 60);
      if (CHANGING_WORDS.test(label) && !el.hasAttribute('data-ai-safe')) {
        cursor.point(el, T('بانتظار موافقتك', 'Waiting for you'), 60000);
        const yes = await env.confirmClick(label);
        cursor.clearRing();
        if (!yes) return { ok: false, detail: T('لم أضغط عليه بناءً على طلبك.', 'Not clicked, as you asked.') };
      }
      await cursor.click();
      el.click();
      await sleep(650);
      return { ok: true };
    }
    case 'highlight': {
      const el = await waitFor(() => bestByText(POINTABLE, action.target, 400), 3000);
      if (!el) return { ok: false, detail: T(`لم أجد «${action.target}» في الصفحة.`, `“${action.target}” is not on the page.`) };
      await moveToEl(el);
      cursor.point(el, action.note);
      await sleep(900);
      return { ok: true };
    }
    case 'open_student': {
      const listPage = env.role === 'PROCESS_OFFICER' ? 'process-records' : 'advisor-students';
      const listPath = getPathFromTab(listPage);
      if (window.location.pathname !== listPath) {
        const r = await runAction({ kind: 'open_page', page: listPage }, env);
        if (!r.ok) return r;
      }
      const rowSel = `[data-ai-student="${CSS.escape(action.studentId)}"]`;
      let row = await waitFor(() => Array.from(document.querySelectorAll<HTMLElement>(rowSel)).find(isVisible), 1200);
      if (!row && action.name) {
        await runAction({ kind: 'search', text: action.name }, env);
        row = await waitFor(() => Array.from(document.querySelectorAll<HTMLElement>(rowSel)).find(isVisible), 3000);
      }
      if (!row) return { ok: false, detail: T('لم يظهر الطالب في القائمة.', 'The student is not in the list.') };
      await moveToEl(row);
      cursor.point(row, action.name, 4000);
      await sleep(700);
      const open = row.querySelector<HTMLElement>('[data-ai="transcript"]');
      if (isVisible(open)) {
        await moveToEl(open);
        await cursor.click();
        cursor.clearRing();
        open.click();
        await sleep(900);
        // point at the GPA in the record that opened
        const gpa = await waitFor(() => bestByText(POINTABLE, env.lang === 'ar' ? 'المعدل التراكمي' : 'Cumulative GPA', 60), 1500);
        const box = gpa?.parentElement && isVisible(gpa.parentElement) ? gpa.parentElement : gpa;
        if (box) {
          await moveToEl(box);
          cursor.point(box, undefined, 3500);
        }
      }
      return { ok: true };
    }
    case 'download': {
      const btn = bestByText(CLICKABLE, 'Excel');
      if (btn) {
        await moveToEl(btn);
        await cursor.click();
      }
      try {
        await env.download(action);
        return { ok: true };
      } catch {
        return { ok: false, detail: T('تعذّر تنزيل الملف.', 'The download failed.') };
      }
    }
    default:
      return { ok: false };
  }
}
