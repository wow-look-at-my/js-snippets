// Browser check for <swipe-keyboard>: a swipe types its word, and the trail stays under the pointer, also under a scaled ancestor.
import { finish, openGallery } from './gallery-browser.mjs';

const TRAIL_SLACK_PX = 6;
const problems = [];

/** The painted trail, in viewport pixels: [left, top, right, bottom]. */
function paintedBox(id) {
	const canvas = document.getElementById(id).shadowRoot.querySelector('canvas');
	const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
	const xs = [];
	const ys = [];
	for (let i = 0; i < width * height; i++) {
		if (data[i * 4 + 3] < 20) continue;
		xs.push(i % width);
		ys.push(Math.floor(i / width));
	}
	const min = (v) => v.reduce((a, b) => Math.min(a, b), Infinity);
	const max = (v) => v.reduce((a, b) => Math.max(a, b), -Infinity);
	const r = canvas.getBoundingClientRect();
	const [sx, sy] = [r.width / width, r.height / height];
	return [r.left + min(xs) * sx, r.top + min(ys) * sy, r.left + max(xs) * sx, r.top + max(ys) * sy];
}

const { browser, page: tab, errors } = await openGallery('#swipe-keyboard', { viewport: { width: 1280, height: 1500 } });
const field = tab.locator('#demo-swipe-field');

const centerOf = async (id, key) => {
	const box = await tab.locator(`#${id} [data-key="${key}"]`).boundingBox();
	return [box.x + box.width / 2, box.y + box.height / 2];
};
const expectText = async (want, what) => {
	const got = await field.inputValue();
	if (got !== want) problems.push(`${what}: the field holds ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	await field.fill('');
};

for (const id of ['demo-swipe', 'demo-swipe-scaled']) {
	await tab.locator(`#${id}[status="ready"]`).waitFor();
	const stops = [];
	for (const key of 'helo') stops.push(await centerOf(id, key));
	await field.focus();
	await tab.mouse.move(...stops[0]);
	await tab.mouse.down();
	for (const stop of stops.slice(1)) await tab.mouse.move(...stop, { steps: 12 });
	const [xs, ys] = [stops.map((s) => s[0]), stops.map((s) => s[1])];
	const finger = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
	const painted = await tab.evaluate(paintedBox, id);
	if (painted.some((v, i) => !(Math.abs(v - finger[i]) <= TRAIL_SLACK_PX))) {
		problems.push(`${id}: the trail covers ${painted.map(Math.round)}, the pointer covered ${finger.map(Math.round)}`);
	}
	await tab.mouse.up();
	if (!(await field.evaluate((el) => el === document.activeElement))) problems.push(`${id}: the field lost the focus`);
	await expectText('hello ', `${id} swipe`);
}

if (await tab.locator('#demo-swipe-light .dismiss').isVisible()) problems.push('a dismiss button shows with no listener');
await tab.locator('#swipe-keyboard').screenshot({ path: 'showcase/dist/swipe-keyboard.png' });

// The dictionary fails to load. Not a gallery instance: its console error would fail every other check.
await tab.evaluate(() => {
	const kb = document.createElement('swipe-keyboard');
	kb.id = 'broken';
	kb.setAttribute('words-url', 'data:,');
	kb.field = document.getElementById('demo-swipe-field');
	document.getElementById('demo-swipe-light').replaceWith(kb);
});
await tab.locator('#broken[status="error"]').waitFor();
await tab.mouse.click(...(await centerOf('broken', 'a')));
await tab.mouse.click(...(await centerOf('broken', 'b')));
await expectText('ab', 'taps with no dictionary');

await tab.locator('#demo-swipe .dismiss').click();
if (await tab.locator('#demo-swipe').isVisible()) problems.push('the dismiss button did not fire its event');

await finish(browser, errors.filter((e) => !e.startsWith('<swipe-keyboard>: no dictionary')), problems);
