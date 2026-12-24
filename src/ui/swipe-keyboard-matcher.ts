/** Ranks dictionary words against a swipe path for <swipe-keyboard>. One dictionary per page: initMatcher replaces it. */

export interface KeyPosition {
  cx: number;
  cy: number;
}

export interface PathPoint {
  x: number;
  y: number;
  t?: number;
}

export type KeyPositions = Record<string, KeyPosition>;
export type KeyProximity = Record<string, number>;

const ADJACENT: Record<string, string[]> = {
  q: ["w", "a"],
  w: ["q", "e", "a", "s"],
  e: ["w", "r", "s", "d"],
  r: ["e", "t", "d", "f"],
  t: ["r", "y", "f", "g"],
  y: ["t", "u", "g", "h"],
  u: ["y", "i", "h", "j"],
  i: ["u", "o", "j", "k"],
  o: ["i", "p", "k", "l"],
  p: ["o", "l"],
  a: ["q", "w", "s", "z"],
  s: ["a", "w", "e", "d", "z", "x"],
  d: ["s", "e", "r", "f", "x", "c"],
  f: ["d", "r", "t", "g", "c", "v"],
  g: ["f", "t", "y", "h", "v", "b"],
  h: ["g", "y", "u", "j", "b", "n"],
  j: ["h", "u", "i", "k", "n", "m"],
  k: ["j", "i", "o", "l", "m"],
  l: ["k", "o", "p"],
  z: ["a", "s", "x"],
  x: ["z", "s", "d", "c"],
  c: ["x", "d", "f", "v"],
  v: ["c", "f", "g", "b"],
  b: ["v", "g", "h", "n"],
  n: ["b", "h", "j", "m"],
  m: ["n", "j", "k"],
};

// Reference-path state
let anchorIndex: Map<string, string[]> | null = null; // "fl" -> [word, ...] in dictionary order
let freqRank: Map<string, number> = new Map();
let wordCollapsed: Map<string, string> | null = null; // word -> runs-collapsed word

// Fast-path state — flat typed arrays over the indexed words (length >= 2).
const BUCKET_DIM = 32;
let fWords: string[] = []; // idx -> word string (shared with anchorIndex)
let fCollapsed: string[] = []; // idx -> collapsed string (shared with wordCollapsed)
let fCodes = new Uint8Array(0); // collapsed letter codes, all words packed
let fCodeOff = new Int32Array(0); // Int32Array(N+1): word idx -> [start, end) in fCodes
let fMask = new Int32Array(0); // Int32Array(N): unique-letter bitmask
let fUniqueCount = new Uint8Array(0); // Uint8Array(N): popcount(fMask)
let fBucketOff = new Int32Array(0); // Int32Array(1025): (first, last) pair -> [start, end)
let fBucketData: Int32Array | null = null; // word indices per pair, dictionary order
let fStamp = new Int32Array(0); // per-query dedup stamps
let fQueryId = 0;

const lastMatchStats = { candidates: 0, filtered: 0, scored: 0 };

export function getLastMatchStats(): Readonly<typeof lastMatchStats> {
  return { ...lastMatchStats };
}

function collapseRuns(w: string): string {
  let out = w[0];
  for (let i = 1; i < w.length; i++) {
    if (w[i] !== w[i - 1]) out += w[i];
  }
  return out;
}

function popcount32(v: number): number {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  v = (v + (v >>> 4)) & 0x0f0f0f0f;
  return (v * 0x01010101) >>> 24;
}

export function initMatcher(words: string[], frequencyMap?: Map<string, number>): void {
  anchorIndex = new Map();
  freqRank = frequencyMap || new Map();
  wordCollapsed = new Map();

  fWords = [];
  fCollapsed = [];
  const bucketCount = new Int32Array(BUCKET_DIM * BUCKET_DIM);
  let codeTotal = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < 2) continue;
    const collapsed = collapseRuns(w);
    fWords.push(w);
    fCollapsed.push(collapsed);
    wordCollapsed.set(w, collapsed);
    codeTotal += collapsed.length;
    bucketCount[(w.charCodeAt(0) - 97) * BUCKET_DIM + (w.charCodeAt(w.length - 1) - 97)]++;

    const key = w[0] + w[w.length - 1];
    let list = anchorIndex.get(key);
    if (!list) {
      list = [];
      anchorIndex.set(key, list);
    }
    list.push(w);
  }

  const n = fWords.length;
  fCodes = new Uint8Array(codeTotal);
  fCodeOff = new Int32Array(n + 1);
  fMask = new Int32Array(n);
  fUniqueCount = new Uint8Array(n);
  fStamp = new Int32Array(n);
  fQueryId = 0;
  fBucketOff = new Int32Array(BUCKET_DIM * BUCKET_DIM + 1);
  for (let b = 0; b < BUCKET_DIM * BUCKET_DIM; b++) {
    fBucketOff[b + 1] = fBucketOff[b] + bucketCount[b];
  }
  fBucketData = new Int32Array(fBucketOff[BUCKET_DIM * BUCKET_DIM]);
  const bucketFill = Int32Array.from(fBucketOff.subarray(0, BUCKET_DIM * BUCKET_DIM));
  let codePos = 0;
  for (let i = 0; i < n; i++) {
    const w = fWords[i];
    const collapsed = fCollapsed[i];
    fCodeOff[i] = codePos;
    let mask = 0;
    for (let k = 0; k < collapsed.length; k++) {
      const c = collapsed.charCodeAt(k) - 97;
      fCodes[codePos++] = c;
      mask |= 1 << c;
    }
    fMask[i] = mask;
    fUniqueCount[i] = popcount32(mask);
    fBucketData[bucketFill[(w.charCodeAt(0) - 97) * BUCKET_DIM + (w.charCodeAt(w.length - 1) - 97)]++] = i;
  }
  fCodeOff[n] = codePos;
}

// ── LCS ───────────────────────────────────────────────────────────────────────

// Reference LCS over strings (also used verbatim by a later stage's anchor score).
function lcs(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = Math.max(curr[j - 1], prev[j]);
      }
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }
  return prev[n];
}

// Same DP over byte arrays with reusable scratch rows (identical integers,
// no per-call allocation). `a` is the touched-key codes, `b` a slice of fCodes.
let lcsRowA = new Uint16Array(64);
let lcsRowB = new Uint16Array(64);
function lcsBytes(aCodes: Uint8Array, m: number, bCodes: Uint8Array, bStart: number, n: number): number {
  if (n + 1 > lcsRowA.length) {
    lcsRowA = new Uint16Array(n + 1);
    lcsRowB = new Uint16Array(n + 1);
  }
  let prev = lcsRowA;
  let curr = lcsRowB;
  prev.fill(0, 0, n + 1);
  for (let i = 1; i <= m; i++) {
    const ac = aCodes[i - 1];
    curr[0] = 0;
    for (let j = 1; j <= n; j++) {
      if (ac === bCodes[bStart + j - 1]) {
        curr[j] = prev[j - 1] + 1;
      } else {
        const left = curr[j - 1];
        const up = prev[j];
        curr[j] = left > up ? left : up;
      }
    }
    const t = prev;
    prev = curr;
    curr = t;
  }
  return prev[n];
}

// ── Shared geometry helpers (used identically by both paths) ─────────────────

interface XY {
  x: number;
  y: number;
}

function samplePath(points: XY[], n: number): XY[] {
  if (points.length <= 1) return points.slice();
  const out: XY[] = [];
  const totalLen = pathLength(points);
  if (totalLen === 0) return [points[0]];
  const step = totalLen / (n - 1);
  let dist = 0;
  let pi = 0;
  out.push({ x: points[0].x, y: points[0].y });
  for (let s = 1; s < n - 1; s++) {
    const target = s * step;
    while (pi < points.length - 1) {
      const dx = points[pi + 1].x - points[pi].x;
      const dy = points[pi + 1].y - points[pi].y;
      const segLen = Math.sqrt(dx * dx + dy * dy);
      if (dist + segLen >= target) {
        const t = (target - dist) / segLen;
        out.push({
          x: points[pi].x + dx * t,
          y: points[pi].y + dy * t,
        });
        break;
      }
      dist += segLen;
      pi++;
    }
  }
  out.push({ x: points[points.length - 1].x, y: points[points.length - 1].y });
  return out;
}

function pathLength(points: XY[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    len += Math.sqrt(dx * dx + dy * dy);
  }
  return len;
}

function wordToIdealPath(word: string, keyPos: KeyPositions): XY[] {
  const pts: XY[] = [];
  for (const ch of word) {
    const p = keyPos[ch];
    if (p) pts.push({ x: p.cx, y: p.cy });
  }
  return pts;
}

function pathDistance(a: XY[], b: XY[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 9999;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const dx = a[i].x - b[i].x;
    const dy = a[i].y - b[i].y;
    sum += Math.sqrt(dx * dx + dy * dy);
  }
  return sum / n;
}

// ── SHARK²: shape-normalized path comparison ──────────────────────────────────

function normalizePath(points: XY[]): XY[] {
  if (points.length < 2) return points;
  let cx = 0,
    cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;

  let maxR = 0;
  for (const p of points) {
    const dx = p.x - cx,
      dy = p.y - cy;
    const r = dx * dx + dy * dy;
    if (r > maxR) maxR = r;
  }
  const scale = Math.sqrt(maxR) || 1;

  return points.map((p) => ({
    x: (p.x - cx) / scale,
    y: (p.y - cy) / scale,
  }));
}

function shapeDistance(a: XY[], b: XY[]): number {
  const na = normalizePath(a);
  const nb = normalizePath(b);
  return pathDistance(na, nb);
}

// ── Endpoint distance ─────────────────────────────────────────────────────────

function dist2d(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx,
    dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

// ── a later stage: full scoring of the finalists (shared by both
// paths) ────────────.

interface Finalist {
  word: string;
  collapsed: string;
  score: number;
}

function scoreFinalists(
  finalists: Finalist[],
  path: PathPoint[],
  keyPositions: KeyPositions,
  prox: KeyProximity,
  anchorKeys: string[],
): string[] {
  const N_SAMPLES = 20;
  const sampledPath = path.length >= 2 ? samplePath(path, N_SAMPLES) : null;
  const kbWidth = estimateKbWidth(keyPositions);
  const swipeStart = path[0];
  const swipeEnd = path[path.length - 1];

  // A letter's nearest path point depends only on the swipe path and that key's centre — not on the word asking.
  const letterNearest = new Map<string, { bestDist: number; bestT: number }>();
  const nearestOnPath = (ch: string, kc: KeyPosition) => {
    let e = letterNearest.get(ch);
    if (!e) {
      let bestDist = Infinity,
        bestT = 0;
      for (let si = 0; si < path.length; si++) {
        const d = dist2d(path[si].x, path[si].y, kc.cx, kc.cy);
        if (d < bestDist) {
          bestDist = d;
          bestT = si / (path.length - 1 || 1);
        }
      }
      e = { bestDist, bestT };
      letterNearest.set(ch, e);
    }
    return e;
  };

  const scored: { word: string; score: number }[] = [];
  for (const { word, collapsed, score: preScore } of finalists) {
    let score = preScore;
    const ideal = wordToIdealPath(word, keyPositions);

    if (sampledPath && kbWidth > 0 && ideal.length >= 2) {
      const sampledIdeal = samplePath(ideal, N_SAMPLES);

      const locDist = pathDistance(sampledPath, sampledIdeal);
      score += Math.max(0, 30 - (locDist / kbWidth) * 60);

      const shapeDist = shapeDistance(sampledPath, sampledIdeal);
      score += Math.max(0, 25 - shapeDist * 30);

      let letterScore = 0;
      for (let li = 0; li < collapsed.length; li++) {
        const kc = keyPositions[collapsed[li]];
        if (!kc) continue;
        const expectedT = li / (collapsed.length - 1 || 1);
        const { bestDist, bestT } = nearestOnPath(collapsed[li], kc);
        const posDiff = Math.abs(expectedT - bestT);
        const proxNorm = Math.max(0, 1 - bestDist / (kbWidth * 0.15));
        letterScore += proxNorm * (1 - posDiff);
      }
      score += (letterScore / collapsed.length) * 20;
    }

    if (swipeStart && swipeEnd && ideal.length >= 2) {
      const startDist = dist2d(swipeStart.x, swipeStart.y, ideal[0].x, ideal[0].y);
      const endDist = dist2d(swipeEnd.x, swipeEnd.y, ideal[ideal.length - 1].x, ideal[ideal.length - 1].y);
      const avgEndDist = (startDist + endDist) / 2;
      score += Math.max(0, 15 - (avgEndDist / kbWidth) * 30);
    }

    const unique = new Set(word);
    let proxSum = 0;
    for (const ch of unique) {
      proxSum += prox[ch] ?? 0;
    }
    score += (proxSum / unique.size) * 10;

    if (anchorKeys.length >= 2) {
      const anchorStr = anchorKeys.join("");
      const anchorLcs = lcs(anchorStr, collapsed);
      score += (anchorLcs / anchorKeys.length) * 15;
    }

    const rank = freqRank.get(word);
    if (rank !== undefined) {
      score += Math.max(0, 8 - rank / 600);
    }

    scored.push({ word, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 5).map((s) => s.word);
}

// ── Fast path ─────────────────────────────────────────────────────────────────

const TOP_K = 50;
const topScore = new Float64Array(TOP_K);
const topIdx = new Int32Array(TOP_K);
let touchScratch = new Uint8Array(256);

export function findMatches(
  touchedKeys: string[],
  path: PathPoint[],
  keyPositions: KeyPositions,
  proximity?: KeyProximity,
  anchors?: string[],
): string[] {
  if (!fBucketData || touchedKeys.length === 0) return [];
  const prox = proximity || {};
  const anchorKeys = anchors || [];

  const first = touchedKeys[0];
  const last = touchedKeys[touchedKeys.length - 1];

  // Touched keys as codes + unique-letter bitmask
  const m = touchedKeys.length;
  if (m > touchScratch.length) touchScratch = new Uint8Array(m);
  const tCodes = touchScratch;
  let touchedMask = 0;
  for (let i = 0; i < m; i++) {
    const c = touchedKeys[i].charCodeAt(0) - 97;
    tCodes[i] = c;
    touchedMask |= 1 << c;
  }

  const stamp = ++fQueryId;
  let topLen = 0;
  let kth = -Infinity;
  let nCandidates = 0;
  let nFiltered = 0;
  let nScored = 0;

  const startKeys = [first, ...(ADJACENT[first] || [])];
  const endKeys = [last, ...(ADJACENT[last] || [])];
  for (const start of startKeys) {
    const sc = start.charCodeAt(0) - 97;
    for (const end of endKeys) {
      const ec = end.charCodeAt(0) - 97;
      const pair = sc * BUCKET_DIM + ec;
      const data: Int32Array = fBucketData;
      const from = fBucketOff[pair];
      const to = fBucketOff[pair + 1];
      for (let k = from; k < to; k++) {
        const wi = data[k];
        if (fStamp[wi] === stamp) continue;
        fStamp[wi] = stamp;
        nCandidates++;

        const hits = popcount32(fMask[wi] & touchedMask);
        if (!(hits / fUniqueCount[wi] >= 0.3)) continue;
        nFiltered++;

        const off = fCodeOff[wi];
        const clen = fCodeOff[wi + 1] - off;

        if (topLen === TOP_K) {
          let bound = 0;
          for (let q = off; q < off + clen; q++) {
            bound += (touchedMask >>> fCodes[q]) & 1;
          }
          if (bound > m) bound = m;
          if ((bound / clen) * 30 <= kth) continue;
        }

        nScored++;
        const subLen = lcsBytes(tCodes, m, fCodes, off, clen);
        const score = (subLen / clen) * 30;
        if (topLen === TOP_K && score <= kth) continue;

        // Insert after all entries with score >= new score (== stable descending sort order).
        let pos = topLen < TOP_K ? topLen : TOP_K - 1;
        while (pos > 0 && topScore[pos - 1] < score) pos--;
        const lastSlot = topLen < TOP_K ? topLen : TOP_K - 1;
        for (let s = lastSlot; s > pos; s--) {
          topScore[s] = topScore[s - 1];
          topIdx[s] = topIdx[s - 1];
        }
        topScore[pos] = score;
        topIdx[pos] = wi;
        if (topLen < TOP_K) topLen++;
        if (topLen === TOP_K) kth = topScore[TOP_K - 1];
      }
    }
  }

  lastMatchStats.candidates = nCandidates;
  lastMatchStats.filtered = nFiltered;
  lastMatchStats.scored = nScored;

  const finalists: Finalist[] = [];
  for (let k = 0; k < topLen; k++) {
    const wi = topIdx[k];
    finalists.push({ word: fWords[wi], collapsed: fCollapsed[wi], score: topScore[k] });
  }
  return scoreFinalists(finalists, path, keyPositions, prox, anchorKeys);
}

// ── Reference path (the original implementation, kept as the oracle) ─────────

export function findMatchesReference(
  touchedKeys: string[],
  path: PathPoint[],
  keyPositions: KeyPositions,
  proximity?: KeyProximity,
  anchors?: string[],
): string[] {
  if (!anchorIndex || touchedKeys.length === 0) return [];
  const prox = proximity || {};
  const anchorKeys = anchors || [];
  const collapsedMap: Map<string, string> = wordCollapsed ?? new Map();

  const first = touchedKeys[0];
  const last = touchedKeys[touchedKeys.length - 1];
  const touchedSet = new Set(touchedKeys);

  const candidateSet = new Set<string>();
  const startKeys = [first, ...(ADJACENT[first] || [])];
  const endKeys = [last, ...(ADJACENT[last] || [])];
  for (const start of startKeys) {
    for (const end of endKeys) {
      const list = anchorIndex.get(start + end);
      if (list) {
        for (const w of list) candidateSet.add(w);
      }
    }
  }

  let candidates = [...candidateSet];

  candidates = candidates.filter((w) => {
    const unique = new Set(w);
    let hits = 0;
    for (const ch of unique) {
      if (touchedSet.has(ch)) hits++;
    }
    return hits / unique.size >= 0.3;
  });

  const touchedStr = touchedKeys.join("");
  const preScored: { word: string; score: number }[] = [];
  for (const word of candidates) {
    const collapsed = collapsedMap.get(word) ?? word;
    const subLen = lcs(touchedStr, collapsed);
    preScored.push({ word, score: (subLen / collapsed.length) * 30 });
  }

  preScored.sort((a, b) => b.score - a.score);
  const finalists: Finalist[] = preScored.slice(0, 50).map(({ word, score }) => ({
    word,
    collapsed: collapsedMap.get(word) ?? word,
    score,
  }));

  return scoreFinalists(finalists, path, keyPositions, prox, anchorKeys);
}

function estimateKbWidth(keyPos: KeyPositions): number {
  let minX = Infinity,
    maxX = -Infinity;
  for (const k in keyPos) {
    if (keyPos[k].cx < minX) minX = keyPos[k].cx;
    if (keyPos[k].cx > maxX) maxX = keyPos[k].cx;
  }
  return maxX - minX || 300;
}
