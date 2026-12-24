// Gesture math for the swipe keyboard — pure, DOM-free functions.js) so both the Preact component and the node tests run the same code.

import type { KeyPositions, PathPoint } from "./matcher.ts";

// QWERTY layout; row index doubles as the vertical band and row offsets
// stagger the home rows like a physical keyboard.
export const LETTER_ROWS: string[][] = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m"],
];

export interface KeyDef {
  key: string;
  label: string;
  cls: string;
}

export const BOTTOM_ROW: KeyDef[] = [
  { key: ",", label: ",", cls: "punct-key" },
  { key: "Enter", label: "⏎", cls: "enter-key" },
  { key: " ", label: "space", cls: "space-key" },
  { key: ".", label: ".", cls: "punct-key" },
  { key: "Backspace", label: "⌫", cls: "backspace-key" },
];

// isLetterKey reports whether a data-key value is a single letter key (as
// opposed to space, punctuation, Enter, Backspace).
export function isLetterKey(k: string | null | undefined): boolean {
  return !!k && k.length === 1 && k >= "a" && k <= "z";
}

// Returns null when no keys are measured yet.
export function nearestLetterKey(
  keyPositions: KeyPositions,
  keyRadius: number,
  lx: number,
  ly: number,
): { key: string; proximity: number } | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const k in keyPositions) {
    const p = keyPositions[k];
    const dx = lx - p.cx;
    const dy = ly - p.cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < bestDist) {
      bestDist = d;
      best = k;
    }
  }
  if (!best) return null;
  const proximity = Math.max(0, 1 - bestDist / (keyRadius * 2));
  return { key: best, proximity };
}

// extractAnchors finds the "anchor" letters of a swipe path — the keys where
// the finger turned sharply (>45°) or dwelled. This is plus the first and
// last touched keys. Anchors feed the matcher's subsequence score.
export function extractAnchors(path: PathPoint[], keyPositions: KeyPositions, keyRadius: number): string[] {
  if (path.length < 3) return [];
  const anchors: string[] = [];
  const ANGLE_THRESH = Math.PI / 4; // Many degrees
  const DWELL_DIST = keyRadius * 0.6;
  const DWELL_TIME = 40; // ms

  // Always include first and last points
  const firstHit = nearestLetterKey(keyPositions, keyRadius, path[0].x, path[0].y);
  if (firstHit) anchors.push(firstHit.key);

  const SKIP = Math.max(1, Math.floor(path.length / 80));

  for (let i = SKIP; i < path.length - SKIP; i += SKIP) {
    const prev = path[i - SKIP];
    const curr = path[i];
    const next = path[i + SKIP];

    // Turn detection: angle between incoming and outgoing vectors
    const ax = curr.x - prev.x;
    const ay = curr.y - prev.y;
    const bx = next.x - curr.x;
    const by = next.y - curr.y;
    const magA = Math.sqrt(ax * ax + ay * ay);
    const magB = Math.sqrt(bx * bx + by * by);
    if (magA > 1 && magB > 1) {
      const dot = ax * bx + ay * by;
      const cos = dot / (magA * magB);
      const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
      if (angle > ANGLE_THRESH) {
        const hit = nearestLetterKey(keyPositions, keyRadius, curr.x, curr.y);
        if (hit) anchors.push(hit.key);
        continue;
      }
    }

    // Dwell detection: pointer stayed near same spot
    if (curr.t && prev.t) {
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const dt = curr.t - prev.t;
      if (dist < DWELL_DIST && dt > DWELL_TIME) {
        const hit = nearestLetterKey(keyPositions, keyRadius, curr.x, curr.y);
        if (hit) anchors.push(hit.key);
      }
    }
  }

  const lastHit = nearestLetterKey(keyPositions, keyRadius, path[path.length - 1].x, path[path.length - 1].y);
  if (lastHit) anchors.push(lastHit.key);

  // Deduplicate consecutive
  const deduped: string[] = [];
  for (const k of anchors) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== k) deduped.push(k);
  }
  return deduped;
}

// GestureTracker is the accumulated state of one in-flight swipe. The raw
// path, the ordered distinct keys the finger passed nearest to, and each
// key's best proximity. The UI (PointerEvent plumbing) and the tests (the
// seeded gesture simulator) both drive it through record(). The gesture
// → (touchedKeys, proximity) reduction is shared shipped code, not
// re-implemented in tests.
export class GestureTracker {
  readonly path: PathPoint[] = [];
  readonly touchedKeys: string[] = [];
  readonly proximity: Record<string, number> = {};
  private lastTouchedKey: string | null = null;
  private readonly keyPositions: KeyPositions;
  private readonly keyRadius: number;

  constructor(keyPositions: KeyPositions, keyRadius: number) {
    this.keyPositions = keyPositions;
    this.keyRadius = keyRadius;
  }

  // record appends one pointer sample (keyboard-local coordinates, optional
  // timestamp for dwell detection) and folds it into the touched-key set.
  record(x: number, y: number, t?: number): string | null {
    const pt: PathPoint = { x, y, t };
    this.path.push(pt);
    const hit = nearestLetterKey(this.keyPositions, this.keyRadius, x, y);
    if (hit && hit.key !== this.lastTouchedKey) {
      this.touchedKeys.push(hit.key);
      this.lastTouchedKey = hit.key;
    }
    if (hit) {
      const prev = this.proximity[hit.key] ?? 0;
      if (hit.proximity > prev) this.proximity[hit.key] = hit.proximity;
    }
    return hit ? hit.key : null;
  }

  // anchors extracts turn/dwell anchors over the recorded path.
  anchors(): string[] {
    return extractAnchors(this.path, this.keyPositions, this.keyRadius);
  }
}

// Used by the tests to synthesize realistic key positions; the live
// component measures the real DOM instead.
export function computeQwertyLayout(keyW: number, keyH: number, gap: number): KeyPositions {
  const ROW_OFFSET = [0, 0.5, 1.5];
  const keyPositions: KeyPositions = {};
  for (let r = 0; r < LETTER_ROWS.length; r++) {
    for (let c = 0; c < LETTER_ROWS[r].length; c++) {
      keyPositions[LETTER_ROWS[r][c]] = {
        cx: (ROW_OFFSET[r] + c) * (keyW + gap) + keyW / 2,
        cy: r * (keyH + gap) + keyH / 2,
      };
    }
  }
  return keyPositions;
}
