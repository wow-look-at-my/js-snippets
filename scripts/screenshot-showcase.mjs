// Capture the showcase gallery's live <timeline-view> for the README.

import { finish, openGallery } from './gallery-browser.mjs';

const out = process.argv[3] ?? 'docs/timeline-view.png';
/** Long enough for the gallery's generator to fill the window with spans, waits, pips and lazily-loaded history. */
const SETTLE_MS = Number(process.env.SHOWCASE_SETTLE_MS ?? 9000);

const { browser, page, errors } = await openGallery('', { viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
// The gallery's live feed generates data on a timer.
await page.waitForTimeout(SETTLE_MS);

const el = await page.$('#main');
if (!el) {
	console.error('no #main <timeline-view> in the gallery — did the build succeed?');
	process.exit(1);
}
await el.screenshot({ path: out });
console.log(`wrote ${out}`);
await finish(browser, errors, []);
