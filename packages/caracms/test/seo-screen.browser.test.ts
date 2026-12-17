// The SEO screen, local mode: a throwaway copy of the demo (helpers/dev-site.ts), each test
// starting from the pinned demo content. Checks that are only about how the screen looks aren't
// here (the visual pass has them); the server's rules are in seo-apply.test.ts.
//
//   check 1, 21       the rows: pages, then each addressed collection, no shared block or address-less entry; an unreadable one is read-only
//   check 3, 20       typing marks the cell, the row, the button's count and the pane's list; typing it back clears them; a trailing space isn't a change and stays in the box
//   check 4           a row's revert; Cancel asks, and dropping clears everything
//   check 11          leaving by opening a document asks; a reload brings the edits back, flagged when their value moved, dropped and named when their page went
//   check 12, 2       the defaults row changes the greyed fallbacks below at once; Apply writes Site Settings' `seo` and nothing else in that file
//   filters           the filters, the text filter, rows staying put while typed in, the review showing every row, Back restoring the filter
//   checks 4-7, 14, 16  Review → Apply writes only `seo` to the changed files, the marks clear, a cleared part drops `seo`, an over-limit title still applies, the page's own group shows it
//   check 10          a part changed on disk since it was typed over: nothing is written, the row is flagged, Review shows the newer value; another part changed on disk is no refusal
//   check 18          Apply settles the open document first: the next keystroke in it doesn't write the old SEO back
//
//   node --test --experimental-strip-types test/seo-screen.browser.test.ts
import assert from 'node:assert/strict';
import { cpSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { browserSkip, demoContent, startDevSite, type DevSite } from './helpers/dev-site.ts';
import { BAR, changedFiles, changedRows, contentFiles, DEFAULTS, DOCS, input, json, listed, openSeoScreen, PANE, reviewText, row, rowIds, SCREEN, servedTitle, typeAtEnd, waitForTable } from './helpers/seo-screen.ts';

let site: DevSite;
let browser: Browser;
const DOC = '[data-pane-level="document"]';
const INTRO = '[data-pane-level="block"] [data-ff="intro"] textarea';

async function open(path = '/admin'): Promise<Page> {
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	page.on('pageerror', (error) => console.error('[page]', error.message));
	await page.goto(site.origin + path);
	await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
	return page;
}

async function eventually<T>(check: () => T | Promise<T>, timeout = 10000, what = 'the condition'): Promise<T> {
	const end = Date.now() + timeout;
	let last: unknown;
	while (Date.now() < end) {
		try {
			const value = await check();
			if (value) return value;
		} catch (error) {
			last = error;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`timed out waiting for ${what}${last ? `: ${String(last)}` : ''}`);
}

/** The screen, loaded straight onto its address. */
async function screen(): Promise<Page> {
	const page = await open('/admin/seo');
	await waitForTable(page);
	return page;
}

const placeholder = (page: Page, id: string, part: 'title' | 'description') => page.getAttribute(input(id, part), 'placeholder');
const bar = async (page: Page, act: string) => page.click(`${BAR} [data-act="${act}"]`);
const write = (file: string, text: string) => writeFileSync(join(site.root, file), text);
const dialog = (label: string) => `[data-dialog="${label}"]`;

describe('the SEO screen, local mode', { skip: browserSkip }, () => {
	before(async () => {
		site = await startDevSite('seo-screen');
		browser = await chromium.launch();
	});
	beforeEach(() => {
		rmSync(join(site.root, 'content'), { recursive: true, force: true });
		cpSync(demoContent, join(site.root, 'content'), { recursive: true });
	});
	after(async () => {
		await browser?.close();
		await site?.close();
	});

	test('the way in (check 1): a row under Site-wide opens it; every addressed document has a row, and shared blocks and Site Settings are not rows', async () => {
		write('content/pages/garbled.json', '{ "title": "Garbled", "blocks": [ ');
		write('content/pages/untitled.json', '{ "blocks": [] }\n');
		const page = await open();
		if (!(await page.isVisible(DOCS))) await page.click('.side-level:not([hidden]) .lv >> nth=0');
		assert.equal(((await page.textContent(`${DOCS} [data-act="open-seo"]`)) ?? '').trim(), 'SEO');
		await openSeoScreen(page);
		assert.equal(new URL(page.url()).pathname, '/admin/seo');
		const groups = await page.$$eval(`${SCREEN} [data-seo-group]`, (els) => els.map((e) => ({ id: (e as HTMLElement).dataset.seoGroup, rows: [...e.querySelectorAll('[data-row]')].map((r) => (r as HTMLElement).dataset.row) })));
		assert.equal(groups[0]!.id, 'defaults', 'the site defaults first');
		assert.deepEqual(groups[0]!.rows, [DEFAULTS]);
		assert.equal(groups[1]!.id, 'pages', 'then Pages');
		const pages = groups[1]!.rows;
		for (const id of ['pages/index', 'pages/about', 'pages/about/team', 'pages/contact', 'pages/journal', 'pages/services/branding', 'pages/visit', 'pages/work']) assert.ok(pages.includes(id), `${id} has a row`);
		// Then each collection that has an address: its entries, and only those.
		const rest = groups.slice(2);
		assert.deepEqual(rest.map((g) => g.id), ['journal', 'case-studies']);
		assert.deepEqual(rest[0]!.rows.sort(), ['journal/a-new-home-for-the-studio', 'journal/notes-from-the-ridge', 'journal/type-that-holds-its-lines']);
		assert.equal(rest[1]!.rows.length, 6);
		const all = groups.flatMap((g) => g.rows);
		assert.ok(!all.some((id) => id!.startsWith('shared/')), 'no shared block');
		assert.equal(all.filter((id) => id!.startsWith('settings/')).length, 1, 'Site Settings only as the defaults row');
		assert.equal(await page.locator(`${SCREEN} [data-row]`).count(), all.length);

		// Check 21: a page that can't be read, or has no title, has a row: read-only, with its warning.
		for (const id of ['pages/garbled', 'pages/untitled']) {
			assert.ok(pages.includes(id), `${id} has a row`);
			assert.equal(await page.locator(`${row(id)} [data-seo-warning]`).count(), 1, `${id}: its warning`);
			assert.equal(await page.locator(`${row(id)} [data-seo-input]`).count(), 0, `${id}: no input`);
			assert.equal(await page.locator(`${row(id)} [data-act="pick-image"]`).count(), 0, `${id}: no picker`);
		}
		assert.match((await page.textContent(`${row('pages/untitled')} [data-seo-warning]`)) ?? '', /\S/);
		await page.close();
	});

	test('check 3, 20: typing marks the cell, the row, the button and the pane; typing the value back clears all four; a trailing space is no change and stays in the box', async () => {
		const page = await screen();
		assert.equal(await reviewText(page), 'No changes yet');
		assert.equal(await page.isDisabled(`${BAR} [data-act="seo-review"]`), true);
		assert.equal(((await page.textContent(`${BAR} [data-act="seo-cancel"]`)) ?? '').trim(), 'Close', 'nothing to cancel yet');
		assert.match((await page.textContent(`${PANE} .side-body`)) ?? '', /None yet/);

		await page.fill(input('pages/contact', 'title'), 'Contact the studio today');
		assert.deepEqual(await changedRows(page), ['pages/contact']);
		assert.equal(await page.locator(`${row('pages/contact')} [data-part="title"].is-changed`).count(), 1, 'the cell');
		assert.equal(await page.locator(`${row('pages/contact')} [data-part="description"].is-changed`).count(), 0, 'not the other cell');
		assert.match((await page.textContent(`${row('pages/contact')} .sr`)) ?? '', /Changed, not applied/);
		assert.equal(await reviewText(page), 'Review 1 change…');
		assert.match((await page.textContent(`${BAR} [data-seo-unapplied]`)) ?? '', /1 unapplied/);
		assert.deepEqual(await listed(page), ['/contact']);
		assert.match((await page.textContent(`${PANE} .schg li`)) ?? '', /Search title/i);

		// Two parts of one page, and a part of another: the button counts pages.
		await page.fill(input('pages/contact', 'description'), 'Write to us.');
		await page.fill(input('pages/about', 'description'), 'Six people, one long table.');
		assert.equal(await reviewText(page), 'Review 2 changes…');
		assert.deepEqual((await listed(page)).sort(), ['/about', '/contact']);

		// Typing the original back: the mark, the dot, the count and the list entry go (the other part stays).
		await page.fill(input('pages/contact', 'title'), 'Contact the studio');
		assert.equal(await page.locator(`${row('pages/contact')} [data-part="title"].is-changed`).count(), 0);
		assert.deepEqual((await changedRows(page)).sort(), ['pages/about', 'pages/contact'], 'its description is still changed');
		await page.fill(input('pages/contact', 'description'), 'Write to the studio, or drop by 4 Example Lane.');
		assert.deepEqual(await changedRows(page), ['pages/about']);
		assert.equal(await reviewText(page), 'Review 1 change…');
		assert.deepEqual(await listed(page), ['/about']);
		await page.fill(input('pages/about', 'description'), '');
		assert.deepEqual(await changedRows(page), []);
		assert.equal(await reviewText(page), 'No changes yet');
		assert.equal(await page.locator(`${BAR} [data-seo-unapplied]`).count(), 0);
		assert.deepEqual(await listed(page), []);

		// Check 20: a space typed at the end of an existing value stays in the box, marks nothing, and the next letters follow it.
		const title = input('pages/contact', 'title');
		await typeAtEnd(page, title, ' ');
		assert.equal(await page.inputValue(title), 'Contact the studio ', 'the space stays in the box');
		assert.deepEqual(await changedRows(page), [], 'and marks nothing');
		assert.equal(await reviewText(page), 'No changes yet');
		await page.keyboard.type('us');
		assert.equal(await page.inputValue(title), 'Contact the studio us', 'not joined');
		assert.deepEqual(await changedRows(page), ['pages/contact']);
		// Backspace to the end of the old value and a space: back to the original, nothing changed, the space kept.
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		assert.equal(await page.inputValue(title), 'Contact the studio ');
		assert.deepEqual(await changedRows(page), []);
		// An empty cell: a space alone is no change either.
		const blank = input('pages/about', 'title');
		await typeAtEnd(page, blank, ' ');
		assert.equal(await page.inputValue(blank), ' ');
		assert.deepEqual(await changedRows(page), []);
		assert.equal(await reviewText(page), 'No changes yet');
		await page.close();
	});

	test('check 4: a row\'s revert puts it back; Cancel asks first, "Keep editing" keeps everything, and dropping clears it', async () => {
		const page = await screen();
		await page.fill(input('pages/about', 'title'), 'About the studio');
		await page.fill(input('pages/work', 'description'), 'Selected work.');
		await page.fill(input('pages/contact', 'title'), 'Contact the studio today');
		assert.equal(await reviewText(page), 'Review 3 changes…');

		await page.click(`${row('pages/work')} [data-act="revert"]`);
		assert.deepEqual((await changedRows(page)).sort(), ['pages/about', 'pages/contact']);
		assert.equal(await page.inputValue(input('pages/work', 'description')), '');
		assert.equal(await reviewText(page), 'Review 2 changes…');
		// The pane's own revert does the same.
		await page.click(`${PANE} .schg li:has-text("/contact") [data-act="revert"]`);
		assert.equal(await page.inputValue(input('pages/contact', 'title')), 'Contact the studio');
		assert.deepEqual(await changedRows(page), ['pages/about']);

		await page.fill(input('pages/work', 'title'), 'Our work');
		await bar(page, 'seo-cancel');
		await page.waitForSelector(dialog('seo-leave'));
		assert.match((await page.textContent(dialog('seo-leave'))) ?? '', /Drop 2 changes\?/);
		await page.click(`${dialog('seo-leave')} [data-act="leave-stay"]`);
		assert.equal(await page.locator(dialog('seo-leave')).count(), 0);
		assert.equal(await reviewText(page), 'Review 2 changes…', 'Keep editing keeps them');
		await bar(page, 'seo-cancel');
		await page.click(`${dialog('seo-leave')} [data-act="leave-go"]`);
		assert.equal(await page.locator(dialog('seo-leave')).count(), 0);
		assert.deepEqual(await changedRows(page), []);
		assert.equal(await reviewText(page), 'No changes yet');
		assert.equal(await page.inputValue(input('pages/about', 'title')), '');
		assert.equal(new URL(page.url()).pathname, '/admin/seo', 'Cancel stays on the screen');
		assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('caracms:seo:')).length), 0, 'nothing kept in the tab either');
		await page.close();
	});

	test('check 11: leaving with unapplied edits asks first, by opening a document, by the trail, and by the browser\'s Back', async () => {
		// Reached from the editor, so the browser has an entry to go Back to.
		const page = await open();
		await openSeoScreen(page);
		await page.fill(input('pages/about', 'title'), 'About the studio');

		// Opening a document (the defaults row's Site Settings link).
		await page.click(`${SCREEN} [data-act="open-settings"]`);
		await page.waitForSelector(dialog('seo-leave'));
		await page.click(`${dialog('seo-leave')} [data-act="leave-stay"]`);
		assert.equal(new URL(page.url()).pathname, '/admin/seo', 'still here');
		assert.equal(await page.inputValue(input('pages/about', 'title')), 'About the studio', 'with the edit');

		// The pane's back arrow to the documents.
		await page.click(`${PANE} [aria-label="Back to documents"]`);
		await page.waitForSelector(dialog('seo-leave'));
		await page.keyboard.press('Escape');
		assert.equal(await page.locator(dialog('seo-leave')).count(), 0);
		assert.equal(new URL(page.url()).pathname, '/admin/seo');

		// The browser's Back: it stays, and asks.
		await page.goBack();
		await page.waitForSelector(dialog('seo-leave'));
		await page.click(`${dialog('seo-leave')} [data-act="leave-stay"]`);
		assert.equal(await page.inputValue(input('pages/about', 'title')), 'About the studio');

		// Going on: the document opens and the edits are gone.
		await page.click(`${SCREEN} [data-act="open-settings"]`);
		await page.waitForSelector(dialog('seo-leave'));
		await page.click(`${dialog('seo-leave')} [data-act="leave-go"]`);
		await page.waitForSelector(`${DOC} .presets`);
		assert.notEqual(new URL(page.url()).pathname, '/admin/seo');
		assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('caracms:seo:')).length), 0);
		await page.close();
	});

	test('check 11: a reload brings the edits back, marked', async () => {
		const page = await screen();
		await page.fill(input('pages/about', 'title'), 'About the studio');
		await page.fill(input('pages/work', 'description'), 'Selected work.');
		await page.fill(input(DEFAULTS, 'description'), 'A studio in the hills.');
		assert.equal(await reviewText(page), 'Review 3 changes…');
		await page.reload();
		await waitForTable(page);
		await eventually(async () => (await reviewText(page)) === 'Review 3 changes…', 10000, 'the edits back after the reload');
		assert.deepEqual((await changedRows(page)).sort(), [DEFAULTS, 'pages/about', 'pages/work'].sort());
		assert.equal(await page.inputValue(input('pages/about', 'title')), 'About the studio');
		assert.equal(await page.inputValue(input('pages/work', 'description')), 'Selected work.');
		assert.equal(await page.locator(`${row('pages/about')} [data-part="title"].is-changed`).count(), 1);
		assert.deepEqual((await listed(page)).sort(), ['/about', '/work', 'Site defaults']);
		assert.equal(await page.locator('[data-seo-flag]').count(), 0, 'nothing flagged: nothing moved');
		await page.close();
	});

	test('check 11: after a reload, an edit whose value has since changed elsewhere comes back flagged, and one whose page is gone is dropped and named', async () => {
		const page = await screen();
		await page.fill(input('pages/contact', 'title'), 'Contact us here');
		await page.fill(input('pages/work', 'description'), 'Selected work.');
		await page.fill(input('pages/visit', 'title'), 'Come and visit');
		assert.equal(await reviewText(page), 'Review 3 changes…');
		// Elsewhere: Contact's title is changed on disk, Visit goes.
		const contact = site.read('content/pages/contact.json');
		write('content/pages/contact.json', contact.replace('"title": "Contact the studio"', '"title": "Contact, as changed elsewhere"'));
		unlinkSync(join(site.root, 'content/pages/visit.json'));
		await page.reload();
		await waitForTable(page);
		await eventually(async () => (await page.locator('[data-note="seo-dropped"]').count()) === 1, 10000, 'the dropped note');
		assert.match((await page.textContent('[data-note="seo-dropped"]')) ?? '', /\/visit/);
		assert.deepEqual((await changedRows(page)).sort(), ['pages/contact', 'pages/work']);
		assert.equal(await page.locator(`${row('pages/contact')} [data-seo-flag]`).count(), 1, 'Contact is flagged');
		assert.match((await page.textContent(`${row('pages/contact')} [data-seo-flag]`)) ?? '', /search title changed elsewhere/);
		assert.equal(await page.locator(`${row('pages/work')} [data-seo-flag]`).count(), 0, 'Work is not');
		assert.equal(await page.inputValue(input('pages/contact', 'title')), 'Contact us here', 'what was typed is kept');
		// Review shows the newer value as the old one.
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		const old = (await page.textContent(`${PANE} [data-review-row="pages/contact"] .old`)) ?? '';
		assert.equal(old.trim(), 'Contact, as changed elsewhere');
		await page.close();
	});

	test('check 12, 2: the defaults row\'s typing changes the greyed fallbacks below at once; Apply writes Site Settings\' `seo` and nothing else in that file', async () => {
		const FILE = 'content/site-settings.json';
		const before = contentFiles(site);
		const text = before[FILE]!;
		const page = await screen();
		// The fallbacks as the site has them: Home's title follows the defaults row, a page's doesn't; a description follows it.
		assert.equal(await placeholder(page, 'pages/index', 'title'), 'Sample studio, a small design studio');
		assert.equal(await placeholder(page, 'pages/about', 'title'), 'About · CaraCMS');
		assert.equal(await placeholder(page, 'pages/about', 'description'), 'Identities, websites and print for people within an hour of the studio.');

		await page.fill(input(DEFAULTS, 'title'), 'Studio in the hills');
		await page.fill(input(DEFAULTS, 'description'), 'A new default description.');
		// At once, before anything is applied.
		assert.equal(await placeholder(page, 'pages/index', 'title'), 'Studio in the hills');
		assert.equal(await placeholder(page, 'pages/about', 'description'), 'A new default description.');
		assert.equal(await placeholder(page, 'pages/work', 'description'), 'A new default description.');
		assert.equal(await placeholder(page, 'pages/about', 'title'), 'About · CaraCMS', 'a page-and-brand title doesn\'t follow the defaults');
		// A row's own description doesn't change; and emptying the defaults' description leaves nothing to fall back to.
		assert.equal(await placeholder(page, 'pages/contact', 'description'), 'A new default description.');
		await page.fill(input(DEFAULTS, 'description'), '');
		assert.equal(await placeholder(page, 'pages/about', 'description'), 'None: search engines pick their own text');
		await page.fill(input(DEFAULTS, 'description'), 'A new default description.');
		assert.deepEqual(await changedRows(page), [DEFAULTS]);

		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		assert.match((await page.textContent(`${PANE} .srv-lead`)) ?? '', /The site defaults change/);
		assert.match((await page.textContent(`${PANE} [data-seo="what-apply"]`)) ?? '', /writes these to the site.s content files/);
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 10000, 'the marks to clear');

		const after = contentFiles(site);
		assert.deepEqual(changedFiles(before, after), [FILE], 'only Site Settings is written');
		const now = after[FILE]!;
		const seoAt = (t: string) => t.indexOf('  "seo": {');
		const endAt = (t: string) => t.indexOf('\n  },\n', seoAt(t)) + 6;
		assert.equal(now.slice(0, seoAt(now)), text.slice(0, seoAt(text)), 'everything before seo is the same bytes');
		assert.equal(now.slice(endAt(now)), text.slice(endAt(text)), 'everything after seo is the same bytes');
		const seo = json(site, FILE).seo;
		assert.equal(seo.title, 'Studio in the hills');
		assert.equal(seo.description, 'A new default description.');
		assert.deepEqual(seo.image, { key: 'uploads/3f9a1c07b2e4/harbour-wall.jpg', w: 4000, h: 2667, focal: [0.4, 0.3] }, 'the image and its focal point are untouched');
		// The head: Home's title is the new default.
		assert.equal(await servedTitle(site, '/'), 'Studio in the hills');
		await page.close();
	});

	test('the filters: only the rows that match; a row stays while it is typed in; the review shows every row and Back brings the filter back', async () => {
		const page = await screen();
		const shown = () => rowIds(page);
		const pressed = (id: string) => page.getAttribute(`${SCREEN} [data-filter="${id}"]`, 'aria-pressed');
		const all = await shown();
		assert.ok(all.includes(DEFAULTS), 'the defaults row shows under All');
		assert.equal(await pressed('all'), 'true');

		// "No description of its own": Contact has one, so it isn't here; the defaults row isn't either.
		await page.click(`${SCREEN} [data-filter="no-desc"]`);
		assert.equal(await pressed('no-desc'), 'true');
		const noDesc = await shown();
		assert.ok(!noDesc.includes('pages/contact'), 'Contact has a description of its own');
		assert.ok(!noDesc.includes(DEFAULTS), 'the defaults row shows only under All and a matching text filter');
		assert.ok(noDesc.includes('pages/about') && noDesc.includes('pages/work'));
		assert.equal(noDesc.length, all.length - 2);

		// Fill a missing description: its row stays put (and so does the filter's choice of rows).
		await page.fill(input('pages/about', 'description'), 'Six people, one long table.');
		assert.deepEqual(await shown(), noDesc, 'nothing vanishes under the cursor');
		await page.fill(input('pages/work', 'title'), 'Our work');

		// Review: every row, whatever was filtered, and the filters stand aside.
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		assert.deepEqual(await shown(), all, 'the review shows every row');
		assert.equal(await page.locator(`${SCREEN}[data-seo-mode="review"] [data-seo-input]`).count(), 0, 'read-only in the review');
		assert.equal(await page.isDisabled(`${SCREEN} [data-filter="no-title"]`), true);
		assert.equal(await pressed('all'), 'true', 'the head shows none set');

		// Back: the filter as it was, with the same rows.
		await bar(page, 'seo-back');
		await page.waitForSelector(`${SCREEN}[data-seo-mode="table"]`);
		assert.equal(await pressed('no-desc'), 'true');
		assert.deepEqual(await shown(), noDesc);
		assert.equal(await reviewText(page), 'Review 2 changes…', 'the edits are all still there');

		// "No search title of its own" and "Over the limit" choose again, so the rows are worked out afresh.
		await page.click(`${SCREEN} [data-filter="no-title"]`);
		const noTitle = await shown();
		assert.ok(!noTitle.includes('pages/contact') && !noTitle.includes('pages/work'), 'Work has a typed title now, Contact its own');
		await page.fill(input('pages/about', 'title'), 'About the studio, a small design studio on a quiet street');
		await page.fill(input('pages/about', 'title'), `${'About the studio and a very long title. '.repeat(2)}`);
		await page.click(`${SCREEN} [data-filter="over"]`);
		assert.deepEqual(await shown(), ['pages/about'], 'only the page over the limit');
		await page.click(`${SCREEN} [data-filter="all"]`);

		// The text filter: address, page name or search title; the defaults row shows under a matching one.
		await page.fill(`${SCREEN} [data-seo-find]`, 'team');
		assert.deepEqual(await shown(), ['pages/about/team']);
		await page.fill(`${SCREEN} [data-seo-find]`, 'contact the');
		assert.deepEqual(await shown(), ['pages/contact'], 'a search title matches');
		await page.fill(`${SCREEN} [data-seo-find]`, 'defaults');
		assert.deepEqual(await shown(), [DEFAULTS]);
		await page.fill(`${SCREEN} [data-seo-find]`, 'zzz');
		assert.equal(await page.locator(`${SCREEN} .seo-none`).count(), 1, 'and an empty one says so');
		await page.close();
	});

	test('checks 4-7, 14, 16: Review → Apply writes only `seo` to the changed files and clears the marks; a cleared part drops `seo`; an over-limit title still applies; the page\'s own group shows it', async () => {
		const before = contentFiles(site);
		const page = await screen();
		// About: a title and a description. Contact: both of its parts cleared (check 5). Work: a title over 60.
		const long = 'Our work: identities, websites and print for people within an hour';
		assert.ok(long.length > 60);
		await page.fill(input('pages/about', 'title'), 'About the studio');
		await page.fill(input('pages/about', 'description'), 'Six people, one long table.');
		await page.fill(input('pages/contact', 'title'), '');
		await page.fill(input('pages/contact', 'description'), '');
		await page.fill(input('pages/work', 'title'), long);
		assert.equal(await page.locator(`${row('pages/work')} [data-part="title"].is-over .sc-warn`).count(), 1, 'check 14: the amber note');
		assert.match((await page.textContent(`${row('pages/work')} [data-part="title"] .cnt`)) ?? '', new RegExp(`${long.length} / 60`));
		assert.equal(await reviewText(page), 'Review 3 changes…');
		assert.match((await page.textContent(`${PANE} .schg li:has-text("/contact") .what`)) ?? '', /search title cleared and search description cleared/i);

		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		assert.deepEqual((await page.$$eval(`${PANE} [data-review-row]`, (els) => els.map((e) => (e as HTMLElement).dataset.reviewRow))).sort(), ['pages/about', 'pages/contact', 'pages/work']);
		assert.equal(((await page.textContent(`${BAR} [data-act="seo-apply"]`)) ?? '').trim(), 'Apply 3 changes');
		// Nothing is written by reviewing.
		assert.deepEqual(changedFiles(before, contentFiles(site)), []);
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 10000, 'the marks to clear');
		await eventually(async () => (await changedRows(page)).length === 0);
		assert.equal(await page.locator(`${SCREEN}[data-seo-mode="table"]`).count(), 1, 'back on the table');
		assert.equal(await page.locator(`${BAR} [data-seo-unapplied]`).count(), 0);
		assert.deepEqual(await listed(page), []);

		// Only the three changed documents were written, and each only in its `seo`.
		const after = contentFiles(site);
		assert.deepEqual(changedFiles(before, after), ['content/pages/about.json', 'content/pages/contact.json', 'content/pages/work.json']);
		const was = (file: string) => JSON.parse(before[file]!) as Record<string, unknown>;
		const without = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'seo'));
		for (const f of ['about', 'contact', 'work']) {
			const file = `content/pages/${f}.json`;
			assert.deepEqual(without(json(site, file)), without(was(file)), `${f}: nothing but seo changed`);
			assert.deepEqual(Object.keys(json(site, file)).filter((k) => k !== 'seo'), Object.keys(was(file)).filter((k) => k !== 'seo'), `${f}: the keys keep their order`);
		}
		assert.deepEqual(json(site, 'content/pages/about.json').seo, { title: 'About the studio', description: 'Six people, one long table.' });
		assert.deepEqual(json(site, 'content/pages/work.json').seo, { title: long }, 'over the limit still applies');
		assert.ok(!Object.hasOwn(json(site, 'content/pages/contact.json'), 'seo'), 'check 5: nothing set, no seo key');
		// Contact's file is its old text with the seo block gone: the same bytes otherwise.
		const contactBefore = before['content/pages/contact.json']!;
		assert.equal(after['content/pages/contact.json'], contactBefore.replace(/,\n {2}"seo": \{[^}]*\}\n/, '\n'));

		// The table now has them as its own values; the cleared Contact falls back.
		assert.equal(await page.inputValue(input('pages/about', 'title')), 'About the studio');
		assert.equal(await page.inputValue(input('pages/contact', 'title')), '');
		assert.equal(await placeholder(page, 'pages/contact', 'title'), 'Contact · CaraCMS');
		// The page's head (check 5, 7).
		assert.equal(await servedTitle(site, '/about'), 'About the studio');
		assert.equal(await servedTitle(site, '/contact'), 'Contact · CaraCMS');

		// Check 16: the page's own group shows the new values and still edits them.
		const doc = await open('/admin/pages/about');
		const group = doc.locator(`${DOC} details.seo`);
		await group.waitFor();
		await group.locator('summary').click();
		assert.equal(await doc.inputValue(`${DOC} details.seo input[data-path="title"]`), 'About the studio');
		assert.equal(await doc.inputValue(`${DOC} details.seo textarea[data-path="description"]`), 'Six people, one long table.');
		await doc.fill(`${DOC} details.seo input[data-path="title"]`, 'About us');
		await eventually(() => json(site, 'content/pages/about.json').seo?.title === 'About us', 10000, 'the group writes its title');
		assert.equal(json(site, 'content/pages/about.json').seo.description, 'Six people, one long table.');
		await doc.close();
		await page.close();
	});

	test('check 10: a part changed on disk since it was typed over refuses the whole Apply, flags the row and shows the newer value; a change to another part of the same page is no refusal', async () => {
		const page = await screen();
		await page.fill(input('pages/contact', 'title'), 'Contact, typed here');
		await page.fill(input('pages/about', 'description'), 'About, typed here.');
		await page.fill(input('pages/work', 'title'), 'Work, typed here');
		// Elsewhere: Contact's title (the part typed over) is changed; About gets a title (a part not typed in this table); Work is left alone.
		const aboutBefore = site.read('content/pages/about.json');
		write('content/pages/contact.json', site.read('content/pages/contact.json').replace('"title": "Contact the studio"', '"title": "Contact, changed on disk"'));
		const about = JSON.parse(aboutBefore) as Record<string, unknown>;
		write('content/pages/about.json', `${JSON.stringify({ ...about, seo: { title: 'About, changed on disk' } }, null, 2)}\n`);
		const snapshot = contentFiles(site);

		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		await bar(page, 'seo-apply');
		await page.waitForSelector('[data-note="seo-changed"]');
		assert.match((await page.textContent('[data-note="seo-changed"]')) ?? '', /nothing was applied/);
		assert.deepEqual(changedFiles(snapshot, contentFiles(site)), [], 'nothing was written, not even the rows that could have been');
		// The table re-read: Contact is flagged, About and Work are not; the edits are all still there; the review is up again.
		await page.waitForSelector(`${SCREEN} [data-seo-flag]`);
		assert.deepEqual(await page.$$eval(`${SCREEN} [data-seo-flag]`, (els) => els.map((e) => e.closest('[data-row]')!.getAttribute('data-row'))), ['pages/contact']);
		assert.equal(await page.locator(`${SCREEN}[data-seo-mode="review"]`).count(), 1);
		assert.equal(await page.locator(`${PANE} [data-review-row]`).count(), 3, 'every edit is still there');
		assert.equal(((await page.textContent(`${PANE} [data-review-row="pages/contact"] .old`)) ?? '').trim(), 'Contact, changed on disk', 'the newer value is the old one');
		assert.equal(await page.locator(`${PANE} [data-review-row="pages/about"] .chip.select`).count(), 0);
		assert.equal(await page.locator(`${PANE} [data-review-row="pages/contact"] .chip.select`).count(), 1, 'Changed elsewhere');

		// Apply again, now that it has been looked at: it goes through, and About's title from elsewhere survives.
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 10000, 'the second Apply to land');
		assert.deepEqual(json(site, 'content/pages/contact.json').seo, { title: 'Contact, typed here', description: 'Write to the studio, or drop by 4 Example Lane.' });
		assert.deepEqual(json(site, 'content/pages/about.json').seo, { title: 'About, changed on disk', description: 'About, typed here.' }, 'the part changed elsewhere is untouched by the part typed here');
		assert.deepEqual(json(site, 'content/pages/work.json').seo, { title: 'Work, typed here' });
		assert.equal(await page.locator(`${SCREEN} [data-seo-flag]`).count(), 0, 'no flags once applied');
		await page.close();
	});

	test('check 18: with /about open and its text edited, applying a new title for /about from the table doesn\'t get overwritten by the next keystroke in the page', async () => {
		const FILE = 'content/pages/about.json';
		const page = await open('/admin/pages/about');
		await page.click('.brow-main >> nth=0');
		await page.waitForSelector(INTRO);
		await page.fill(INTRO, 'Six people, one long table, and a second sentence.');
		await eventually(() => /a second sentence/.test(site.read(FILE)), 10000, 'the first edit kept');
		assert.ok(!Object.hasOwn(json(site, FILE), 'seo'));

		await openSeoScreen(page);
		await page.fill(input('pages/about', 'title'), 'About, from the table');
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 10000, 'the Apply to land');
		assert.equal(json(site, FILE).seo.title, 'About, from the table');

		// Back to /about, and a keystroke in a block: the title is still the applied one.
		await page.click(`${PANE} [aria-label="Back to documents"]`);
		await page.click(`${DOCS} [data-doc="pages/about"]`);
		await page.waitForSelector(`${DOC} .brow-main`);
		await page.click('.brow-main >> nth=0');
		await page.waitForSelector(INTRO);
		await page.fill(INTRO, 'Six people, one long table, and a third sentence.');
		await eventually(() => /a third sentence/.test(site.read(FILE)), 10000, 'the second edit kept');
		assert.equal(json(site, FILE).seo.title, 'About, from the table', 'the applied title survives the typing');
		await page.close();
	});

	test('check 18: the same for Site Settings and the defaults row', async () => {
		const FILE = 'content/site-settings.json';
		const page = await open('/admin/settings');
		await page.waitForSelector(`${DOC} .presets[role="radiogroup"]`);
		await page.click(`${DOC} .presets .preset[data-hex="#6e2f72"]`);
		await eventually(() => /#6e2f72/i.test(site.read(FILE)), 10000, 'the accent kept');

		await openSeoScreen(page);
		await page.fill(input(DEFAULTS, 'title'), 'Defaults, from the table');
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 10000, 'the Apply to land');
		assert.equal(json(site, FILE).seo.title, 'Defaults, from the table');
		assert.match(site.read(FILE), /#6e2f72/i, 'the accent typed before is still there');

		// Back to Site Settings through the table's link, and another change there.
		await page.click(`${SCREEN} [data-act="open-settings"]`);
		await page.waitForSelector(`${DOC} .presets[role="radiogroup"]`);
		await page.click(`${DOC} .presets .preset[data-hex="#2e2a24"]`);
		await eventually(() => /#2e2a24/i.test(site.read(FILE)), 10000, 'the second accent kept');
		assert.equal(json(site, FILE).seo.title, 'Defaults, from the table', 'the applied defaults survive the typing');
		await page.close();
	});
});
