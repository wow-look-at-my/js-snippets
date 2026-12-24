/** On-screen QWERTY keyboard as a <swipe-keyboard> custom element. Swipe a word or tap keys, and it types into `field`. */

import CSS_TEXT from './swipe-keyboard.css';
import { onFirstListener } from './listener-watch.ts';
import { adoptShadowStyles } from './shadow-styles.ts';
import { loadWordsCached } from './swipe-keyboard-dictionary.ts';
import type { LoadProgress } from './swipe-keyboard-dictionary.ts';
import { domTextSink, KeyboardSession } from './swipe-keyboard-field.ts';
import FREQ from './swipe-keyboard-frequency.ts';
import { BOTTOM_ROW, GestureTracker, isLetterKey, LETTER_ROWS } from './swipe-keyboard-gesture.ts';
import { findMatches, initMatcher } from './swipe-keyboard-matcher.ts';
import type { KeyPositions, PathPoint } from './swipe-keyboard-matcher.ts';
import { upgradeProperties } from './upgrade-properties.ts';

export type SwipeKeyboardField = HTMLInputElement | HTMLTextAreaElement;
export type SwipeKeyboardStatus = 'loading' | 'ready' | 'error';

const TAP_TEXT: Record<string, string> = { ' ': ' ', Enter: '\n', '.': '.', ',': ',' };
const TRAIL_WIDTH = 3.5;
const FADE_PER_FRAME = 0.06;
const RETRY_MS = 5_000;

let indexedWords: string[] | null = null;

/** Indexing the full dictionary is slow, so a keyboard that is shown again reuses the index. */
function indexWords(words: string[]): void {
  if (indexedWords === words) return;
  initMatcher(words, FREQ);
  indexedWords = words;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function makeRow(keys: { key: string; label: string; cls: string }[]): HTMLElement {
  const row = make('div', 'row');
  for (const { key, label, cls } of keys) {
    const el = make('div', `key ${cls}`, label);
    el.dataset.key = key;
    row.append(el);
  }
  return row;
}

/** The keyboard element. Auto-registered as `<swipe-keyboard>` when this module loads, unless that tag is taken. */
export class SwipeKeyboardElement extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private barEl = make('div', 'bar');
  private dismissEl = make('button', 'chip dismiss', '\u2304');
  private surfaceEl = make('div', 'surface');
  private keysEl = make('div', 'keys');
  private trailEl = make('canvas', 'trail');
  private sizeWatch = new ResizeObserver(() => this.measure());

  private target: SwipeKeyboardField | null = null;
  private session: KeyboardSession | null = null;
  private ownWords: string[] | null = null;
  private hint = '';
  private suggestions: string[] = [];
  private keyCenters: KeyPositions = {};
  private keyRadius = 20;
  private gesture: GestureTracker | null = null;
  private fadeFrame = 0;
  private loadRun = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    super();
    adoptShadowStyles(this.root, CSS_TEXT);
    const letterRows = LETTER_ROWS.map((row) => row.map((letter) => ({ key: letter, label: letter, cls: '' })));
    this.keysEl.append(...[...letterRows, BOTTOM_ROW].map(makeRow));
    this.surfaceEl.append(this.keysEl, this.trailEl);
    this.dismissEl.type = 'button';
    this.dismissEl.hidden = true;
    this.dismissEl.setAttribute('aria-label', 'hide keyboard');
    this.root.append(this.barEl, this.surfaceEl);

    // The text field must keep the focus while the user types here.
    this.root.addEventListener('mousedown', (e) => e.preventDefault());
    this.barEl.addEventListener('pointerdown', (e) => this.barPressed(e));
    this.surfaceEl.addEventListener('pointerdown', (e) => this.pressed(e));
    this.surfaceEl.addEventListener('pointermove', (e) => this.moved(e));
    this.surfaceEl.addEventListener('pointerup', () => this.released());
    this.surfaceEl.addEventListener('pointercancel', () => this.released());
    onFirstListener(this, 'dismiss', () => {
      this.dismissEl.hidden = false;
    });
  }

  /** The field that receives the text. Null makes the keys do nothing. */
  get field(): SwipeKeyboardField | null {
    return this.target;
  }
  set field(el: SwipeKeyboardField | null) {
    if (el === this.target) return;
    this.target = el;
    this.session = el && new KeyboardSession(domTextSink(el));
    this.showSuggestions([]);
  }

  /** A dictionary to use in place of the one that `words-url` names: lower-case a-z words. */
  get words(): string[] | null {
    return this.ownWords;
  }
  set words(words: string[] | null) {
    this.ownWords = words;
    if (this.isConnected) void this.load();
  }

  /** Dictionary state, reflected to the `status` attribute. Keys type in every state. A swipe needs `ready`. */
  get status(): SwipeKeyboardStatus {
    return (this.getAttribute('status') as SwipeKeyboardStatus | null) ?? 'loading';
  }

  connectedCallback(): void {
    upgradeProperties(this, SwipeKeyboardElement.prototype);
    this.sizeWatch.observe(this.surfaceEl);
    this.measure();
    void this.load();
  }

  disconnectedCallback(): void {
    this.sizeWatch.disconnect();
    this.loadRun++;
    clearTimeout(this.retryTimer);
    cancelAnimationFrame(this.fadeFrame);
    this.gesture = null;
  }

  private async load(): Promise<void> {
    const run = ++this.loadRun;
    clearTimeout(this.retryTimer);
    this.setStatus('loading', 'loading dictionary');
    // The page can set `words` in the task that connects the element. The fetch must not start before that.
    await Promise.resolve();
    if (run !== this.loadRun) return;
    const url = this.getAttribute('words-url') ?? new URL('./swipe-keyboard-words.bin', import.meta.url).href;
    try {
      const words = this.ownWords ?? (await loadWordsCached(url, (p) => this.progress(p)));
      if (run !== this.loadRun) return;
      indexWords(words);
    } catch (err) {
      if (run !== this.loadRun) return;
      console.error('<swipe-keyboard>: no dictionary, so only taps type', err);
      this.setStatus('error', 'no dictionary: tap to type');
      this.retryTimer = setTimeout(() => void this.load(), RETRY_MS);
      return;
    }
    this.setStatus('ready', 'swipe or tap to type');
  }

  private progress(p: LoadProgress): void {
    if (p.phase !== 'download') return;
    this.setStatus('loading', `loading dictionary ${Math.min(100, Math.round((p.loaded / p.total) * 100))}%`);
  }

  private setStatus(status: SwipeKeyboardStatus, hint: string): void {
    this.setAttribute('status', status);
    this.hint = hint;
    if (this.suggestions.length === 0) this.showSuggestions([]);
  }

  private showSuggestions(words: string[]): void {
    this.suggestions = words;
    const chips = words.map((word) => {
      const chip = make('button', 'chip word', word);
      chip.type = 'button';
      return chip;
    });
    this.barEl.replaceChildren(...(chips.length ? chips : [make('span', 'hint', this.hint)]), this.dismissEl);
  }

  /** Pointer and key positions are both viewport pixels, so a transform on an ancestor does not separate them. */
  private measure(): void {
    const box = this.surfaceEl.getBoundingClientRect();
    const centers: KeyPositions = {};
    for (const el of this.keysEl.querySelectorAll<HTMLElement>('.key')) {
      const key = el.dataset.key ?? '';
      if (!isLetterKey(key)) continue;
      const r = el.getBoundingClientRect();
      centers[key] = { cx: r.left + r.width / 2 - box.left, cy: r.top + r.height / 2 - box.top };
      this.keyRadius = Math.min(r.width, r.height) * 0.55;
    }
    this.keyCenters = centers;

    // CSS sizes the canvas. A style size from `box` would apply the transform a second time.
    const dpr = window.devicePixelRatio || 1;
    this.trailEl.width = box.width * dpr;
    this.trailEl.height = box.height * dpr;
    this.trailEl.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private keyAt(e: PointerEvent): string | null {
    return this.root.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.key')?.dataset.key ?? null;
  }

  private barPressed(e: PointerEvent): void {
    e.preventDefault();
    const chip = (e.target as Element).closest('.chip');
    if (!chip) return;
    if (chip === this.dismissEl) {
      this.dispatchEvent(new CustomEvent('dismiss', { bubbles: true, composed: true }));
      return;
    }
    this.session?.acceptWord(chip.textContent ?? '');
    this.showSuggestions([]);
  }

  private pressed(e: PointerEvent): void {
    if (e.button !== 0 || this.gesture) return;
    e.preventDefault();
    const key = this.keyAt(e);
    if (!key) return;
    this.showSuggestions([]);
    if (key === 'Backspace') {
      this.session?.backspace();
      return;
    }
    if (key in TAP_TEXT) {
      this.session?.insertText(TAP_TEXT[key]);
      return;
    }

    cancelAnimationFrame(this.fadeFrame);
    this.surfaceEl.setPointerCapture(e.pointerId);
    this.gesture = new GestureTracker(this.keyCenters, this.keyRadius);
    this.record(e);
    // The key under the finger starts the word, even when the center of another key is nearer.
    this.gesture.touchedKeys[0] = key;
    this.activate(key);
  }

  private moved(e: PointerEvent): void {
    if (!this.gesture) return;
    e.preventDefault();
    this.activate(this.record(e));
  }

  private released(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    for (const el of this.keysEl.querySelectorAll('.active')) el.classList.remove('active');
    this.fadeTrail(g.path);
    if (g.touchedKeys.length === 1) {
      this.session?.insertText(g.touchedKeys[0]);
      return;
    }
    const matches = findMatches(g.touchedKeys, g.path, this.keyCenters, g.proximity, g.anchors());
    if (matches.length > 0) this.session?.acceptWord(matches[0]);
    this.showSuggestions(matches);
  }

  private record(e: PointerEvent): string | null {
    const g = this.gesture;
    if (!g) return null;
    const box = this.surfaceEl.getBoundingClientRect();
    const key = g.record(e.clientX - box.left, e.clientY - box.top, performance.now());
    this.drawTrail(g.path, 1);
    return key;
  }

  private activate(key: string | null): void {
    if (key) this.keysEl.querySelector(`[data-key="${key}"]`)?.classList.add('active');
  }

  private drawTrail(path: PathPoint[], opacity: number): void {
    const g = this.trailEl.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, this.trailEl.width, this.trailEl.height);
    g.strokeStyle = getComputedStyle(this).getPropertyValue('--swipe-keyboard-trail');
    g.lineCap = 'round';
    g.lineWidth = TRAIL_WIDTH;
    for (let i = 1; i < path.length; i++) {
      g.globalAlpha = opacity * (0.2 + 0.8 * (i / path.length));
      g.beginPath();
      g.moveTo(path[i - 1].x, path[i - 1].y);
      g.lineTo(path[i].x, path[i].y);
      g.stroke();
    }
  }

  private fadeTrail(path: PathPoint[]): void {
    let opacity = 1;
    const step = (): void => {
      opacity = Math.max(0, opacity - FADE_PER_FRAME);
      this.drawTrail(opacity > 0 ? path : [], opacity);
      if (opacity > 0) this.fadeFrame = requestAnimationFrame(step);
    };
    this.fadeFrame = requestAnimationFrame(step);
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('swipe-keyboard')) {
  customElements.define('swipe-keyboard', SwipeKeyboardElement);
}
