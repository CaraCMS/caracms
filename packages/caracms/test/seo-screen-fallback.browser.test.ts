// The SEO screen on sites whose config changes the fallback title (checks 2 and 19), and on a
// big one (check 17). Each site is a copy of the demo (helpers/dev-site.ts), local mode.
//
//   check 2, 19   on a site with its own `titleSeparator`, and on one with `titleFallback: 'site'`, the greyed title in each Pages row and the placeholder in the page's own SEO group are the page's rendered `<title>`; a blank brand name too
//   check 17      a site with 300 entries in one collection opens the screen without a request per row
//
//   node --test --experimental-strip-types test/seo-screen-fallback.browser.test.ts
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { browserSkip, demoContent, startDevSite, type DevSite } from './helpers/dev-site.ts';
import { input, SCREEN, servedTitle, waitForTable } from './helpers/seo-screen.ts';

const ENTRIES = 300;
const DOC = '[data-pane-level="document"]';

let browser: Browser;
let separated: DevSite;
let siteWide: DevSite;

/** The site's config with one more setting in `defineSite({`. */
const withSetting = (line: string) => (root: string) => {
	const file = join(root, 'caracms.config.ts');
	const text = readFileSync(file, 'utf8');
	if (!text.includes('export default defineSite({\n')) throw new Error("the fixture's config has changed: update withSetting");
	writeFileSync(file, text.replace('export default defineSite({\n', `export default defineSite({\n\t${line}\n`));
};

/** 300 more entries in the Journal collection, copies of one of the demo's. */
function manyEntries(root: string) {
	const template = readFileSync(join(demoContent, 'journal/notes-from-the-ridge.json'), 'utf8');
	for (let i = 1; i <= ENTRIES; i++) {
		const title = `Entry number ${i}`;
		writeFileSync(join(root, `content/journal/entry-${String(i).padStart(3, '0')}.json`), template.replace('"title": "Notes from the Ridge"', `"title": "${title}"`));
	}
}

async function open(site: DevSite, path: string): Promise<Page> {
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	page.on('pageerror', (error) => console.error('[page]', error.message));
	await page.goto(site.origin + path);
	await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
	return page;
}

/** What the table says each Pages row's title is (its own, or the greyed fallback), by address. */
async function tableTitles(page: Page): Promise<Record<string, { own: string; fallback: string }>> {
	return page.$$eval(`${SCREEN} [data-seo-group="pages"] [data-row]`, (rows) =>
		Object.fromEntries(
			rows.map((r) => {
				const cell = r.querySelector<HTMLInputElement>('[data-seo-input="title"]')!;
				return [r.querySelector('.ad')!.textContent!.trim(), { own: cell.value, fallback: cell.placeholder }];
			}),
		),
	);
}

/** The page's own SEO group: its title's placeholder. */
async function groupPlaceholder(site: DevSite, path: string): Promise<string> {
	const page = await open(site, `/admin/pages/${path}`);
	await page.locator(`${DOC} details.seo summary`).click();
	const placeholder = await page.getAttribute(`${DOC} details.seo input[data-path="title"]`, 'placeholder');
	await page.close();
	return placeholder ?? '';
}

/** Every Pages row: its greyed title (or its own) is the `<title>` the site serves, and the per-page group says the same. */
async function everyRowMatchesTheHead(site: DevSite, mode: string) {
	const page = await open(site, '/admin/seo');
	await waitForTable(page);
	const titles = await tableTitles(page);
	const addresses = Object.keys(titles);
	assert.ok(addresses.includes('/') && addresses.includes('/about') && addresses.includes('/contact'), `${mode}: the pages are there (${addresses.join(' ')})`);
	for (const [address, { own, fallback }] of Object.entries(titles)) {
		assert.equal(await servedTitle(site, address), own || fallback, `${mode}: ${address} renders ${own ? 'its own title' : 'the greyed fallback'}`);
	}
	await page.close();
	// The per-page group's placeholder, for Home and for a page, is the same text.
	assert.equal(await groupPlaceholder(site, 'index'), titles['/']!.fallback, `${mode}: Home's group`);
	assert.equal(await groupPlaceholder(site, 'about'), titles['/about']!.fallback, `${mode}: About's group`);
	return titles;
}

describe('the SEO screen: fallbacks that follow the site\'s config, and a big site', { skip: browserSkip }, () => {
	before(async () => {
		separated = await startDevSite('seo-screen-separator', { edit: (root) => (withSetting("titleSeparator: ' | ',")(root), manyEntries(root)) });
		siteWide = await startDevSite('seo-screen-sitewide', { edit: withSetting("titleFallback: 'site',") });
		browser = await chromium.launch();
	});
	after(async () => {
		await browser?.close();
		await separated?.close();
		await siteWide?.close();
	});

	test('check 2, 19: with its own titleSeparator, every greyed title and the page group\'s placeholder are the rendered <title>', async () => {
		const titles = await everyRowMatchesTheHead(separated, 'separator');
		assert.equal(titles['/about']!.fallback, 'About | CaraCMS', 'the separator is the config\'s');
		assert.equal(titles['/']!.fallback, 'Sample studio, a small design studio', "Home: Site Settings' title, no separator");
		assert.equal(titles['/contact']!.own, 'Contact the studio', "a page with its own title shows it, not the fallback");
	});

	test("check 2, 19: with titleFallback 'site', every page's greyed title is the site's, as Home's is", async () => {
		const titles = await everyRowMatchesTheHead(siteWide, 'site');
		assert.equal(titles['/about']!.fallback, 'Sample studio, a small design studio');
		assert.equal(titles['/']!.fallback, titles['/about']!.fallback);
	});

	test("check 2, 19: the defaults row's title is every fallback in 'site' mode, as typed, before it is applied", async () => {
		const page = await open(siteWide, '/admin/seo');
		await waitForTable(page);
		await page.fill(input('settings/site-settings', 'title'), 'Studio in the hills');
		assert.equal(await page.getAttribute(input('pages/about', 'title'), 'placeholder'), 'Studio in the hills');
		assert.equal(await page.getAttribute(input('pages/about/team', 'title'), 'placeholder'), 'Studio in the hills');
		await page.close();
	});

	test('check 2: with no brand name, a page falls back to its own title and Home to the document title, and the head says the same', async () => {
		const file = join(separated.root, 'content/site-settings.json');
		const was = readFileSync(file, 'utf8');
		try {
			const settings = JSON.parse(was) as { brand?: { name?: string }; seo?: { title?: string } };
			delete settings.brand!.name;
			delete settings.seo!.title;
			writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
			const titles = await everyRowMatchesTheHead(separated, 'no brand name');
			assert.equal(titles['/about']!.fallback, 'About', 'no brand name: no separator');
			assert.equal(titles['/']!.fallback, 'Home');
		} finally {
			writeFileSync(file, was);
		}
	});

	test('check 17: 300 entries in one collection: the screen opens with a row for each and no request per row', async () => {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		const requests: string[] = [];
		page.on('request', (r) => requests.push(new URL(r.url()).pathname + new URL(r.url()).search));
		await page.goto(separated.origin + '/admin/seo');
		await waitForTable(page);
		await page.waitForSelector(`${SCREEN} [data-seo-group="journal"]`);
		assert.equal(await page.locator(`${SCREEN} [data-seo-group="journal"] [data-row]`).count(), ENTRIES + 3, 'a row for every entry');
		// A little time for anything per row to show itself.
		await new Promise((r) => setTimeout(r, 1500));
		const perRow = requests.filter((u) => /entry-\d{3}|Entry%20number|journal\//.test(u) && !/\.(css|js|woff2?)(\?|$)/.test(u));
		assert.deepEqual(perRow, [], 'nothing asks for an entry by name');
		const editorCalls = requests.filter((u) => u.startsWith('/_caracms/') || u.startsWith('/admin'));
		assert.ok(editorCalls.length < 20, `${editorCalls.length} calls to the editor's own routes: ${editorCalls.slice(0, 20).join(' ')}`);
		// Typing in one of them is as cheap as anywhere.
		await page.fill(input('journal/entry-150', 'title'), 'Entry one hundred and fifty');
		assert.match((await page.textContent('[data-seo-bar] [data-seo-unapplied]')) ?? '', /1 unapplied/);
		await page.close();
	});
});
