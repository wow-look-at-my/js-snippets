// Dictionary loader for the swipe keyboard,.js).
import { downloadFile } from "../api.ts";

export interface LoadProgress {
  phase: "download" | "decode" | "done";
  loaded: number;
  total: number;
  words?: number;
  ms?: number;
}

export async function loadDictionary(
  url: string,
  onProgress?: (p: LoadProgress) => void,
): Promise<string[]> {
  const res = await downloadFile(url);
  const total = parseInt(res.headers.get("content-length") || "0", 10);
  const body = res.body;
  let data: Uint8Array;
  if (body) {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      if (onProgress && total) {
        onProgress({ phase: "download", loaded, total });
      }
    }
    data = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
  } else {
    // No streaming body (older engines): one read, no download progress.
    data = new Uint8Array(await res.arrayBuffer());
  }

  if (onProgress) onProgress({ phase: "decode", loaded: 0, total: data.length });
  const t0 = performance.now();
  const words = decompress(data);
  const dt = performance.now() - t0;
  if (onProgress) onProgress({ phase: "done", loaded: data.length, total: data.length, words: words.length, ms: dt });
  return words;
}

// decompress walks the packed trie.
export function decompress(data: Uint8Array): string[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint32(0, true);
  const result: string[] = new Array(count);
  let wi = 0;
  let pos = 4;
  const stack: number[] = [];

  function walk(): void {
    while (pos < data.length) {
      const b = data[pos++];
      stack.push((b & 0x1f) + 97);
      if (b & 0x20) result[wi++] = String.fromCharCode(...stack);
      if (b & 0x40) walk();
      stack.pop();
      if (b & 0x80) return;
    }
  }

  walk();
  return result;
}

// Module-level cache: the dictionary loads once per page even if the keyboard is hidden and re-shown.
let wordsPromise: Promise<string[]> | null = null;

// loadWordsCached fetches and decodes the dictionary at most once. The URL is
// passed per call so tests can point at a fixture. In the app it is the
// bundled /assets/words.bin served beside app.js.
export function loadWordsCached(url: string, onProgress?: (p: LoadProgress) => void): Promise<string[]> {
  if (!wordsPromise) {
    wordsPromise = loadDictionary(url, onProgress).catch((err) => {
      // A failed fetch must not poison the cache: retry on the next show.
      wordsPromise = null;
      throw err;
    });
  }
  return wordsPromise;
}
