// Text-field model for the swipe keyboard.

// The minimal surface the keyboard needs from a focused text field.
export interface TextSink {
  getValue(): string;
  getSelectionStart(): number;
  getSelectionEnd(): number;
  // replace writes a new value and caret.
  replace(value: string, caret: number): void;
}

// applyInsertion is the "type text at the caret" operation: it splices text
// over the current selection and leaves the caret at its end.
export function applyInsertion(
  value: string,
  start: number,
  end: number,
  text: string,
): { value: string; caret: number } {
  const next = value.slice(0, start) + text + value.slice(end);
  return { value: next, caret: start + text.length };
}

// applyBackspace deletes the selection when there is one, otherwise the
// character before the caret (no-op at the first position).
export function applyBackspace(
  value: string,
  start: number,
  end: number,
): { value: string; caret: number } {
  if (start !== end) return { value: value.slice(0, start) + value.slice(end), caret: start };
  if (start === 0) return { value, caret: start };
  return { value: value.slice(0, start - 1) + value.slice(start), caret: start - 1 };
}

// KeyboardSession owns the swipe-keyboard editing state for one focused
// field: char/space/punct insertion, word-wise backspace, and the
// suggestion flow (a swiped word is inserted optimistically; picking a
// different suggestion replaces it; backspace right after a swipe removes
// the whole word). Ported from the output-panel logic in the scratchpad's
// swipe-keyboard.js, generalized over TextSink instead of one fixed element.
export class KeyboardSession {
  private lastInsertedWord: string | null = null;
  private readonly sink: TextSink;

  constructor(sink: TextSink) {
    this.sink = sink;
  }

  private splice(text: string): void {
    const r = applyInsertion(this.sink.getValue(), this.sink.getSelectionStart(), this.sink.getSelectionEnd(), text);
    this.sink.replace(r.value, r.caret);
  }

  // insertText types raw characters (letter taps, space, punctuation,
  // newline). Any pending suggestion is committed and forgotten.
  insertText(text: string): void {
    this.lastInsertedWord = null;
    this.splice(text);
  }

  // acceptWord commits a swipe-resolved word followed by a space. If the
  // action already inserted a suggestion, the new word replaces it in place
  // — this is how picking a suggestion chip after a swipe works.
  acceptWord(word: string): void {
    const suffix = this.lastInsertedWord !== null ? this.lastInsertedWord + " " : null;
    const value = this.sink.getValue();
    const caret = this.sink.getSelectionStart();
    if (suffix !== null && caret === this.sink.getSelectionEnd() && value.slice(0, caret).endsWith(suffix)) {
      const cut = caret - suffix.length;
      this.sink.replace(value.slice(0, cut) + word + " " + value.slice(caret), cut + word.length + 1);
    } else {
      this.splice(word + " ");
    }
    this.lastInsertedWord = word;
  }

  // backspace removes the just-accepted word wholesale when it is still the
  // tail before the caret. Otherwise it deletes the previous "word run" (back
  // to the space). This happens when the caret sits at a word boundary —
  // mirroring the scratchpad's word-wise delete — and a single char else.
  backspace(): void {
    const value = this.sink.getValue();
    let start = this.sink.getSelectionStart();
    const end = this.sink.getSelectionEnd();
    if (start !== end) {
      const r = applyBackspace(value, start, end);
      this.sink.replace(r.value, r.caret);
      this.lastInsertedWord = null;
      return;
    }

    const suffix = this.lastInsertedWord !== null ? this.lastInsertedWord + " " : null;
    if (suffix !== null && value.slice(0, start).endsWith(suffix)) {
      this.sink.replace(value.slice(0, start - suffix.length) + value.slice(start), start - suffix.length);
      this.lastInsertedWord = null;
      return;
    }
    this.lastInsertedWord = null;

    if (start === 0) return;
    // Word-wise delete when caret follows a space: drop the word in front
    // of that space (back to the boundary before it).
    if (value[start - 1] === " ") {
      const before = value.slice(0, start - 1);
      const trimmed = before.replace(/ +$/, "");
      const lastSpace = trimmed.lastIndexOf(" ");
      const cut = lastSpace >= 0 ? lastSpace + 1 : 0;
      this.sink.replace(value.slice(0, cut) + value.slice(start), cut);
      return;
    }
    start = start - 1;
    this.sink.replace(value.slice(0, start) + value.slice(end), start);
  }
}

// domTextSink adapts a focused <input>/<textarea>. Replace writes through the
// native setter. And then dispatches an `input` event so controlled
// components whose value lives in framework state. (the composer is one)
// observe the edit exactly as if the user had typed it.
export function domTextSink(el: HTMLInputElement | HTMLTextAreaElement): TextSink {
  return {
    getValue: () => el.value,
    getSelectionStart: () => el.selectionStart ?? el.value.length,
    getSelectionEnd: () => el.selectionEnd ?? el.value.length,
    replace(value: string, caret: number): void {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      try {
        el.setSelectionRange(caret, caret);
      } catch {
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText" }));
    },
  };
}
