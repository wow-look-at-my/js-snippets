// Tests for the text-editing model the swipe keyboard drives into the focused
// field.

import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBackspace, applyInsertion, KeyboardSession } from "./swipe-keyboard-field.ts";
import type { TextSink } from "./swipe-keyboard-field.ts";

function makeSink(initial = ""): { sink: TextSink; state: { value: string; caret: number } } {
  const state = { value: initial, caret: initial.length };
  const sink: TextSink = {
    getValue: () => state.value,
    getSelectionStart: () => state.caret,
    getSelectionEnd: () => state.caret,
    replace: (v, c) => {
      state.value = v;
      state.caret = c;
    },
  };
  return { sink, state };
}

test("applyInsertion splices at the caret and over a selection", () => {
  assert.deepEqual(applyInsertion("hello", 5, 5, "!"), { value: "hello!", caret: 6 });
  assert.deepEqual(applyInsertion("hello", 0, 5, "bye"), { value: "bye", caret: 3 });
  assert.deepEqual(applyInsertion("ab", 1, 1, "XY"), { value: "aXYb", caret: 3 });
});

test("applyBackspace deletes selection, then char, and is a no-op at 0", () => {
  assert.deepEqual(applyBackspace("hello", 5, 5), { value: "hell", caret: 4 });
  assert.deepEqual(applyBackspace("hello", 1, 4), { value: "ho", caret: 1 });
  assert.deepEqual(applyBackspace("hello", 0, 0), { value: "hello", caret: 0 });
  assert.deepEqual(applyBackspace("", 0, 0), { value: "", caret: 0 });
});

test("letter taps and punctuation insert into the field model at the caret", () => {
  const { sink, state } = makeSink();
  const session = new KeyboardSession(sink);
  session.insertText("h");
  session.insertText("i");
  session.insertText("\n");
  session.insertText("!");
  assert.equal(state.value, "hi\n!");
  assert.equal(state.caret, 4);
});

test("acceptWord inserts the word plus a trailing space", () => {
  const { sink, state } = makeSink("say ");
  const session = new KeyboardSession(sink);
  session.acceptWord("hello");
  assert.equal(state.value, "say hello ");
  assert.equal(state.caret, state.value.length);
});

test("picking a different suggestion replaces the previously accepted word in place", () => {
  const { sink, state } = makeSink();
  const session = new KeyboardSession(sink);
  session.acceptWord("hell");
  assert.equal(state.value, "hell ");
  session.acceptWord("hello");
  assert.equal(state.value, "hello ", "the second suggestion replaces, not appends");
  session.acceptWord("yellow");
  assert.equal(state.value, "yellow ");
});

test("backspace right after a swipe removes the whole accepted word", () => {
  const { sink, state } = makeSink("pre ");
  const session = new KeyboardSession(sink);
  session.acceptWord("world");
  session.backspace();
  assert.equal(state.value, "pre ");
});

test("backspace after committed text is word-wise at a space boundary", () => {
  const { sink, state } = makeSink();
  const session = new KeyboardSession(sink);
  session.insertText("the quick ");
  session.backspace();
  // Caret sits at a word boundary (trailing space): the whole previous word run is deleted, leaving "the ".
  assert.equal(state.value, "the ");
  session.backspace();
  assert.equal(state.value, "");
});

test("backspace mid-word deletes a single character", () => {
  const { sink, state } = makeSink();
  const session = new KeyboardSession(sink);
  session.insertText("abc");
  session.backspace();
  assert.equal(state.value, "ab");
});
