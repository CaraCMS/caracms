// What the SEO screen's browser tests share: the hooks in its markup, opening it, and reading a
// copy of the demo's content files. Kept apart from dev-site.ts and live-site.ts: a change to
// those picks nearly every browser file (test/pick.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Page } from 'playwright-core';
import type { DevSite } from './dev-site.ts';

export const DOCS = '[data-pane-level="documents"]';
export const PANE = '[data-pane-level="seo"]';
export const SCREEN = '[data-seo-screen]';
export const BAR = '[data-seo-bar]';
/** A row of the table, by its document's id (`pages/about`; the site defaults are `settings/site-settings`). */
export const row = (id: string) => `${SCREEN} [data-row="${id}"]`;
/** A row's cell input for a part. */
export const input = (id: string, part: 'title' | 'description') => `${row(id)} [data-seo-input="${part}"]`;
export const DEFAULTS = 'settings/site-settings';

/** Every file under the site's `content/`, by path: its text. */
export function contentFiles(site: DevSite): Record<string, string> {
	const out: Record<string, string> = {};
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) walk(path);
			else out[relative(site.root, path)] = readFileSync(path, 'utf8');
		}
	};
	walk(join(site.root, 'content'));
	return out;
}

/** The files whose text differs between two snapshots (added, removed or changed). */
export function changedFiles(before: Record<string, string>, after: Record<string, string>): string[] {
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f]).sort();
}

/** The screen, from wherever the editor is: back to the documents level if needed, then the "SEO" row under Site-wide. */
export async function openSeoScreen(page: Page): Promise<void> {
	if (!(await page.isVisible(DOCS))) await page.click('.side-level:not([hidden]) .lv >> nth=0');
	await page.click(`${DOCS} [data-act="open-seo"]`);
	await waitForTable(page);
}

/** The table has rows (the listing is read, and any kept edits are back). */
export async function waitForTable(page: Page): Promise<void> {
	await page.waitForSelector(`${SCREEN} [data-row]`);
	await page.waitForSelector(`${BAR} [data-act="seo-review"]`);
}

/** The ids of the rows on show, in order. */
export const rowIds = (page: Page) => page.$$eval(`${SCREEN} [data-row]`, (els) => els.map((e) => (e as HTMLElement).dataset.row!));

/** The ids of the rows marked as changed. */
export const changedRows = (page: Page) => page.$$eval(`${SCREEN} .seorow.is-changed`, (els) => els.map((e) => (e as HTMLElement).dataset.row!));

/** The bar's Review button text ("Review 2 changes…", "No changes yet"). */
export const reviewText = async (page: Page) => ((await page.textContent(`${BAR} [data-act="seo-review"]`)) ?? '').trim();

/** The pane's running list of changed rows: their addresses. */
export const listed = (page: Page) => page.$$eval(`${PANE} .schg li .ad`, (els) => els.map((e) => e.textContent?.trim() ?? ''));

/** Put the caret at the end of an input and type, key by key (spaces at the end included). */
export async function typeAtEnd(page: Page, selector: string, text: string): Promise<void> {
	await page.focus(selector);
	await page.keyboard.press('End');
	await page.keyboard.type(text);
}

/** The text of a page's `<title>` as the site serves it. */
export async function servedTitle(site: DevSite, path: string): Promise<string> {
	const response = await fetch(site.origin + path);
	const html = await response.text();
	const title = /<title[^>]*>([\s\S]*?)<\/title>/.exec(html);
	if (!title) throw new Error(`${path}: no <title> (status ${response.status})`);
	return title[1]!.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

/** A document's JSON, from the copy. */
export const json = (site: DevSite, file: string) => JSON.parse(site.read(file)) as Record<string, any>;
