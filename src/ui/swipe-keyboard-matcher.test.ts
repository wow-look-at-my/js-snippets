// Oracle test: seeded gestures over the real dictionary, through the shipped layout, tracker and loader.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadDictionary, loadWordsCached } from "./swipe-keyboard-dictionary.ts";
import { findMatches, findMatchesReference, initMatcher } from "./swipe-keyboard-matcher.ts";
import FREQ from "./swipe-keyboard-frequency.ts";
import { computeQwertyLayout, GestureTracker } from "./swipe-keyboard-gesture.ts";
import { KeyboardSession } from "./swipe-keyboard-field.ts";
import type { TextSink } from "./swipe-keyboard-field.ts";

const KEY_W = 42,
  KEY_H = 56,
  GAP = 5;
const keyPositions = computeQwertyLayout(KEY_W, KEY_H, GAP);
const keyRadius = Math.min(KEY_W, KEY_H) * 0.55;

// Gesture simulator: seeded noise, and smoothed steering between the letter keys of the word.
let seed = 1;
function rand(): number {
  seed = (seed * 1664525 + 1013904223) & 0x7fffffff;
  return seed / 0x7fffffff;
}
function gauss(): number {
  const u1 = rand(),
    u2 = rand();
  return Math.sqrt(-2 * Math.log(u1 + 0.0001)) * Math.cos(2 * Math.PI * u2);
}

interface Gesture {
  gesture: GestureTracker;
  word: string;
}

function makeGesture(word: string, accuracy: number): GestureTracker {
  const tracker = new GestureTracker(keyPositions, keyRadius);
  const inaccuracy = 1 - accuracy;
  const letters = [...word].filter((ch, i, arr) => i === 0 || ch !== arr[i - 1]);
  const wps = letters.map((ch) => {
    const p = keyPositions[ch];
    return {
      x: p.cx + gauss() * keyRadius * inaccuracy * 1.5,
      y: p.cy + gauss() * keyRadius * inaccuracy * 1.0,
    };
  });

  let x = wps[0].x,
    y = wps[0].y;
  let vx = 0,
    vy = 0;
  let wi = 1;
  let noiseX = 0,
    noiseY = 0;
  const SPEED = keyRadius * 0.4;
  const ARRIVE_DIST = keyRadius * 0.3;
  const STEER = 0.12 + inaccuracy * 0.1;
  let t = 0;

  tracker.record(x, y, t);
  let guard = 0;
  while (wi < wps.length && guard++ < 5000) {
    const target = wps[wi];
    const dx = target.x - x,
      dy = target.y - y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < ARRIVE_DIST) {
      wi++;
      continue;
    }
    vx += ((dx / dist) * SPEED - vx) * STEER;
    vy += ((dy / dist) * SPEED - vy) * STEER;
    x += vx;
    y += vy;
    noiseX = noiseX * 0.94 + gauss() * keyRadius * 0.02 * (1 + inaccuracy * 2);
    noiseY = noiseY * 0.94 + gauss() * keyRadius * 0.02 * (1 + inaccuracy * 2);
    t += 16;
    tracker.record(x + noiseX, y + noiseY, t);
  }
  return tracker;
}

const WORDS = ["hello", "world", "keyboard", "through"];
const ACCURACIES = [0.9, 0.7];
const gestures: Gesture[] = [];

before(async () => {
  const wordsBin = await readFile(new URL("./swipe-keyboard-words.bin", import.meta.url));
  globalThis.fetch = (() =>
    Promise.resolve(new Response(new Uint8Array(wordsBin)))) as typeof globalThis.fetch;

  // The shipped loader + decoder, driven through the fetch seam.
  const words = await loadDictionary("words.bin");
  assert.ok(words.length > 300000, `dictionary decoded (${words.length} words)`);
  initMatcher(words, FREQ);

  for (const w of WORDS) {
    for (const acc of ACCURACIES) {
      seed = (w.charCodeAt(0) * 7919 + w.length * 104729 + Math.round(acc * 100)) & 0x7fffffff;
      gestures.push({ gesture: makeGesture(w, acc), word: w });
    }
    // A perfect gesture per word pins the top-1 behavior.
    seed = (w.charCodeAt(0) * 7919 + w.length * 104729 + 100) & 0x7fffffff;
    gestures.push({ gesture: makeGesture(w, 1.0), word: w });
  }
});

test("fast path is byte-identical to the reference oracle on every gesture", () => {
  for (const { gesture, word } of gestures) {
    const g = gesture;
    const run = () =>
      findMatches(g.touchedKeys, g.path, keyPositions, g.proximity, g.anchors());
    const fast = run();
    const ref = findMatchesReference(g.touchedKeys, g.path, keyPositions, g.proximity, g.anchors());
    assert.deepEqual(fast, ref, `identical top-5 for "${word}"`);
    assert.deepEqual(run(), fast, `repeat call is stable for "${word}"`);
  }
});

test("a perfect swipe resolves its word as the top suggestion", () => {
  for (const w of WORDS) {
    seed = (w.charCodeAt(0) * 7919 + w.length * 104729 + 100) & 0x7fffffff;
    const g = makeGesture(w, 1.0);
    const matches = findMatches(g.touchedKeys, g.path, keyPositions, g.proximity, g.anchors());
    assert.equal(matches[0], w, `perfect swipe for "${w}" resolves top-1 (got ${matches.join(", ")})`);
  }
});

test("every noisy gesture finds its word within the top-5 suggestions", () => {
  for (const { gesture, word } of gestures) {
    const matches = findMatches(
      gesture.touchedKeys,
      gesture.path,
      keyPositions,
      gesture.proximity,
      gesture.anchors(),
    );
    assert.ok(matches.includes(word), `"${word}" in [${matches.join(", ")}]`);
  }
});

test("the cached loader fetches a URL one time, and tries again after a failure", async (t) => {
  const real = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  let calls = 0;
  let up = false;
  globalThis.fetch = (() => {
    calls++;
    // One word, "a": the count, then one edge that ends a word and is the last sibling.
    return Promise.resolve(up ? new Response(new Uint8Array([1, 0, 0, 0, 0xa0])) : new Response("", { status: 503 }));
  }) as typeof globalThis.fetch;

  await assert.rejects(loadWordsCached("https://words.test/a"), /503/);
  up = true;
  assert.deepEqual(await loadWordsCached("https://words.test/a"), ["a"]);
  assert.deepEqual(await loadWordsCached("https://words.test/a"), ["a"]);
  assert.equal(calls, 2);
});

test("a swipe-resolved word is routed into the focused field's model", () => {
  // Full path end to end: real dictionary + matcher resolve a real swipe.
  seed = ("hello".charCodeAt(0) * 7919 + "hello".length * 104729 + 100) & 0x7fffffff;
  const g = makeGesture("hello", 1.0);
  const matches = findMatches(g.touchedKeys, g.path, keyPositions, g.proximity, g.anchors());

  let value = "";
  let caret = 0;
  const sink: TextSink = {
    getValue: () => value,
    getSelectionStart: () => caret,
    getSelectionEnd: () => caret,
    replace: (v, c) => {
      value = v;
      caret = c;
    },
  };
  const session = new KeyboardSession(sink);
  session.acceptWord(matches[0]);
  assert.equal(value, matches[0] + " ");
  assert.equal(caret, value.length);
});
