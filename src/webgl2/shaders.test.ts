// Tests the GLSL files as text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join(import.meta.dirname, 'shaders');

test('every shader starts with #version, which GLSL allows only on the first line', () => {
  const files = readdirSync(folder).filter((f) => f.endsWith('.glsl'));
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.ok(readFileSync(join(folder, file), 'utf8').startsWith('#version 300 es\n'), file);
  }
});
