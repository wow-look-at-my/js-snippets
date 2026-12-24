// Headless Chromium for the check, capture and bench scripts.

import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// playwright is preinstalled globally, and Node's ESM resolver ignores NODE_PATH. A CI job with its own Chrome installs playwright-core.
const req = createRequire(import.meta.url);
function playwright() {
	try {
		return req('playwright');
	} catch {
		return req('playwright-core');
	}
}
export const { chromium } = playwright();

export const fileURL = (path) => pathToFileURL(resolve(path)).href;

/** An array that collects the console errors and the page errors of `page`. */
export function watchErrors(page) {
	const errors = [];
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});
	page.on('pageerror', (e) => errors.push(String(e)));
	return errors;
}

/** Opens the built gallery at `hash`. The first script argument names another file. */
export async function openGallery(hash, pageOptions) {
	const browser = await chromium.launch();
	const page = await browser.newPage(pageOptions);
	const errors = watchErrors(page);
	await page.goto(fileURL(process.argv[2] ?? 'showcase/dist/index.html') + hash, { waitUntil: 'load' });
	return { browser, page, errors };
}

/** Closes the browser and exits 1 when a check failed. A page error means that the checks ran against a broken page. */
export async function finish(browser, errors, failures) {
	await browser.close();
	if (errors.length > 0) console.error(`page errors:\n  ${errors.slice(0, 5).join('\n  ')}`);
	if (failures.length > 0) console.error(`FAILED:\n  ${failures.join('\n  ')}`);
	if (errors.length + failures.length > 0) process.exit(1);
	console.log('\nall checks passed');
}
