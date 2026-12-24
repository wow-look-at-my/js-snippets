/** Gallery section: <swipe-keyboard>. */
import '../src/ui/swipe-keyboard.ts';
import type { SwipeKeyboardElement } from '../src/ui/swipe-keyboard.ts';

const WORDS = ['hello', 'help', 'world', 'word', 'swipe', 'type', 'through', 'though'];

export function mountSwipeKeyboardDemo(): void {
  const field = document.getElementById('demo-swipe-field') as HTMLTextAreaElement | null;
  for (const id of ['demo-swipe', 'demo-swipe-scaled', 'demo-swipe-light']) {
    const kb = document.getElementById(id) as SwipeKeyboardElement | null;
    if (!kb) continue;
    kb.field = field;
    kb.words = WORDS;
    if (id === 'demo-swipe-light') continue;
    kb.addEventListener('dismiss', () => {
      kb.hidden = true;
      setTimeout(() => (kb.hidden = false), 1_000);
    });
  }
}
