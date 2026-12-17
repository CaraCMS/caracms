// The SEO screen, live mode: a copy of the demo under `astro dev` on the in-memory GitHub
// (helpers/live-site.ts), never a real repo, one browser context per person. The tests share
// one site, so each works on its own pages.
//
//   check 6, 7, 9   Apply saves drafts under this tab's locks (main is untouched, the waiting count rises by the documents that weren't waiting), and lets its locks go
//   check 8, 9      a page someone else is editing is read-only with who has it; a page this person has in another tab isn't; a lock taken after loading refuses the whole Apply, names the page, and "Apply the other…" goes through with the rest
//   check 10        a page changed on the live site since it was typed over refuses the Apply: the row is flagged, nothing is written, Review shows the newer value
//   check 13        a session that ended keeps the edits: Apply is refused as signed out, and after signing in again they are still there
//
//   node --test --experimental-strip-types test/seo-screen-live.browser.test.ts
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { browserSkip } from './helpers/dev-site.ts';
import { AOIFE, CIARAN, cookieFor, eventually, keepState, openAdmin, runtime, signedIn, startLiveSite, type LiveSite } from './helpers/live-site.ts';
import { BAR, changedRows, input, PANE, reviewText, row, SCREEN, waitForTable } from './helpers/seo-screen.ts';

const TIMINGS = { sweepIdleMs: 1500, sweepTickMs: 500, sweepCapMs: 10_000, lockLapseMs: 20_000, mainCheckMs: 1000, historyMs: 500, deploymentReadMs: 500, pollMs: 1000 };
const DOC = '[data-pane-level="document"]';

let live: LiveSite;
let browser: Browser;

const bar = (page: Page, act: string) => page.click(`${BAR} [data-act="${act}"]`);
const draft = async (file: string) => (await runtime()).git.read(file) ?? '';
/** A draft once the sweep has committed it (an Apply's autosaves land a moment before). */
const drafted = (file: string, pattern: RegExp, what?: string) => eventually(async () => pattern.test(await draft(file)), 15_000, what ?? `${file} to hold ${pattern}`);
/** A draft after the sweep has had time to commit anything that was going to be: for what must NOT have been written. */
const later = async (file: string) => {
	await new Promise((r) => setTimeout(r, 2500));
	return draft(file);
};
const waiting = async () => (await runtime()).git.waiting().map((w) => w.file).sort();
const publishCount = (page: Page) => page.textContent('.pub[data-pub="waiting"] b').catch(() => null);

/** Open a page on its own and type a search title in its own SEO group: that takes the page's lock. */
async function holdPage(context: BrowserContext, path: string, title: string): Promise<Page> {
	const page = await openAdmin(context, live.site, `/admin/pages/${path}`);
	const group = page.locator(`${DOC} details.seo`);
	await group.waitFor();
	await group.locator('summary').click();
	await page.fill(`${DOC} details.seo input[data-path="title"]`, title);
	await eventually(async () => (await keepState(page)) === 'kept', 10_000, `${path}: Kept`);
	return page;
}

/** Apply from the review, and wait for the table to come back clear. */
async function applyAll(page: Page) {
	await bar(page, 'seo-review');
	await page.waitForSelector(`${PANE} [data-seo="review"]`);
	await bar(page, 'seo-apply');
	await eventually(async () => (await reviewText(page)) === 'No changes yet', 15_000, 'the Apply to land');
}

describe('the SEO screen, live mode', { skip: browserSkip }, () => {
	before(async () => {
		live = await startLiveSite('seo-screen-live', { CARACMS_TIMINGS: JSON.stringify(TIMINGS) });
		browser = await chromium.launch();
	});
	after(async () => {
		await browser?.close();
		await live?.close();
	});

	test('checks 6, 7, 9: Apply saves drafts, not the live site; only the changed documents wait; the count rises by the ones that weren\'t waiting; no lock is left behind', async () => {
		const { site } = live;
		const aoife = await signedIn(browser, site, AOIFE);
		const page = await openAdmin(aoife, site, '/admin/seo');
		await waitForTable(page);
		const rt = await runtime();
		const startWaiting = await waiting();
		const mainAbout = rt.backend.file('main', 'starter/content/pages/about.json');
		const mainContact = rt.backend.file('main', 'starter/content/pages/contact.json');

		await page.fill(input('pages/about', 'title'), 'About, from the table');
		await page.fill(input('pages/contact', 'description'), 'Contact, from the table.');
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		assert.match((await page.textContent(`${PANE} [data-seo="what-apply"]`)) ?? '', /Apply saves these as drafts\. They go live when you publish\./);
		assert.deepEqual(await waiting(), startWaiting, 'reviewing writes nothing');
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 15_000, 'the Apply to land');
		await drafted('content/pages/about.json', /"title": "About, from the table"/, 'drafts have About');
		await drafted('content/pages/contact.json', /Contact, from the table\./, 'drafts have Contact');
		assert.equal(rt.backend.file('main', 'starter/content/pages/about.json'), mainAbout, 'main is untouched: no Publish');
		assert.equal(rt.backend.file('main', 'starter/content/pages/contact.json'), mainContact);
		await eventually(async () => (await waiting()).length === startWaiting.length + 2, 15_000, 'two more waiting');
		assert.deepEqual((await waiting()).filter((f) => !startWaiting.includes(f)), ['content/pages/about.json', 'content/pages/contact.json'], 'only the changed documents wait');
		await eventually(async () => /\b2 waiting/.test((await publishCount(page)) ?? ''), 15_000, 'the Publish button counting two');
		assert.match((await page.textContent('#toast-root')) ?? '', /Applied: 2 pages\. They go live when you publish\./);

		// A second Apply: About is waiting already, Home isn't: the count rises by one.
		await page.fill(input('pages/about', 'description'), 'About, a description.');
		await page.fill(input('pages/index', 'description'), 'Home, a description.');
		await applyAll(page);
		await eventually(async () => (await waiting()).length === startWaiting.length + 3, 15_000, 'one more waiting');
		await eventually(async () => /\b3 waiting/.test((await publishCount(page)) ?? ''), 15_000, 'the Publish button counting three');
		await drafted('content/pages/about.json', /About, a description\./);
		await drafted('content/pages/about.json', /"title": "About, from the table"/, 'the first Apply\'s title stays');
		assert.ok(!(await waiting()).includes('content/pages/work.json'), 'a document with no change was never written');

		// No lock is left behind: a second person can write to a page this tab applied at once.
		const ciaran = await signedIn(browser, site, CIARAN);
		const other = await holdPage(ciaran, 'contact', 'Contact, from Ciaran');
		assert.equal(await other.locator('[data-note="locked"]').count(), 0, 'Ciaran was never locked out of it');
		await drafted('content/pages/contact.json', /Contact, from Ciaran/);
		await ciaran.close();
		await aoife.close();
	});

	test('checks 8, 9: a page someone else is editing is read-only with who; this person\'s own other tab isn\'t; a lock taken after loading refuses the whole Apply, names the page, and "Apply the other…" goes through with the rest', async () => {
		const { site } = live;
		const aoife = await signedIn(browser, site, AOIFE);
		const ciaran = await signedIn(browser, site, CIARAN);
		const page = await openAdmin(aoife, site, '/admin/seo');
		await waitForTable(page);

		// Type in three rows before anyone takes a lock.
		await page.fill(input('pages/about/team', 'title'), 'Team, from the table');
		await page.fill(input('pages/work', 'description'), 'Work, from the table.');
		await page.fill(input('pages/visit', 'title'), 'Visit, from the table');
		assert.equal(await reviewText(page), 'Review 3 changes…');
		const teamBefore = await draft('content/pages/about/team.json');

		// Ciaran takes Work; Aoife has Visit open in another tab.
		const ciaranTab = await holdPage(ciaran, 'work', 'Work, from Ciaran');
		const aoifeTab = await openAdmin(aoife, site, '/admin/pages/visit');
		await aoifeTab.locator(`${DOC} details.seo`).waitFor();
		await aoifeTab.locator(`${DOC} details.seo summary`).click();
		await aoifeTab.fill(`${DOC} details.seo textarea[data-path="description"]`, 'Visit, from the other tab.');
		await eventually(async () => (await keepState(aoifeTab)) === 'kept', 10_000, 'Visit in the other tab: Kept');

		// Check 8: Work is read-only with Ciaran's name (its edit stays marked); Visit, held by this person in another tab, is not.
		await eventually(async () => (await page.locator(`${row('pages/work')} [data-seo-held]`).count()) === 1, 15_000, 'Work to show as held');
		assert.match((await page.textContent(`${row('pages/work')} [data-seo-held]`)) ?? '', /ciaran is editing/i);
		assert.equal(await page.locator(`${row('pages/work')} [data-seo-input]`).count(), 0, 'read-only');
		assert.equal(await page.locator(`${row('pages/work')} [data-act="pick-image"]`).count(), 0);
		assert.equal(await page.locator(`${row('pages/work')}.is-changed`).count(), 1, 'its edit is still marked');
		assert.equal(await page.locator(`${row('pages/visit')} [data-seo-held]`).count(), 0, 'not read-only: it is this person\'s own');
		assert.equal(await page.locator(`${row('pages/visit')} [data-seo-input]`).count(), 2);
		// A row nobody has is read-only for nobody.
		assert.equal(await page.locator(`${row('pages/services/websites')} [data-seo-input]`).count(), 2);

		// Check 9: Apply writes nothing, names Work and Ciaran, and offers to go on without it.
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		await bar(page, 'seo-apply');
		await page.waitForSelector('[data-note="seo-lock"]');
		const lock = (await page.textContent('[data-note="seo-lock"]')) ?? '';
		assert.match(lock, /ciaran/i);
		assert.match(lock, /\/work/);
		assert.match(lock, /nothing was applied/i);
		assert.equal(await later('content/pages/about/team.json'), teamBefore, 'nothing was written, not even the rows that were free');
		assert.doesNotMatch(await draft('content/pages/work.json'), /Work, from the table/);
		assert.equal(((await page.textContent(`${BAR} [data-act="seo-apply-rest"]`)) ?? '').trim(), 'Apply the other 2');

		await bar(page, 'seo-apply-rest');
		await eventually(async () => (await page.locator(`${SCREEN}[data-seo-mode="table"]`).count()) === 1, 15_000, 'back on the table');
		await drafted('content/pages/about/team.json', /Team, from the table/);
		await drafted('content/pages/visit.json', /"title": "Visit, from the table"/);
		await drafted('content/pages/visit.json', /Visit, from the other tab\./, 'the other tab\'s description is not rewritten');
		assert.doesNotMatch(await later('content/pages/work.json'), /Work, from the table/, 'the held row was left alone');
		// The held row stays marked as unapplied, and can be reverted.
		assert.deepEqual(await changedRows(page), ['pages/work']);
		assert.equal(await reviewText(page), 'Review 1 change…');
		assert.match((await page.textContent('#toast-root')) ?? '', /Applied: 2 pages\..* 1 still waiting here\./);
		await page.click(`${row('pages/work')} [data-act="revert"]`);
		assert.deepEqual(await changedRows(page), []);
		assert.equal(await reviewText(page), 'No changes yet');

		// This tab holds no lock it didn't hold before: Ciaran can write Team at once.
		const teamTab = await holdPage(ciaran, 'about/team', 'Team, from Ciaran');
		assert.equal(await teamTab.locator('[data-note="locked"]').count(), 0);
		await ciaranTab.close();
		await teamTab.close();
		await aoifeTab.close();
		await aoife.close();
		await ciaran.close();
	});

	test('check 10: a page changed on the live site since it was typed over refuses the Apply: nothing is written, the row is flagged, and Review shows the newer value as the old one', async () => {
		const { site } = live;
		const aoife = await signedIn(browser, site, AOIFE);
		const page = await openAdmin(aoife, site, '/admin/seo');
		await waitForTable(page);
		const rt = await runtime();

		await page.fill(input('pages/services/websites', 'title'), 'Websites, from the table');
		await page.fill(input('pages/services/print', 'title'), 'Print, from the table');
		const printBefore = await draft('content/pages/services/print.json');

		// A developer changes Websites' title on main; the editor picks it up.
		const FILE = 'starter/content/pages/services/websites.json';
		const text = rt.backend.file('main', FILE)!;
		const next = `${JSON.stringify({ ...(JSON.parse(text) as object), seo: { title: 'Websites, changed on main' } }, null, 2)}\n`;
		rt.backend.push('main', { [FILE]: next });
		await eventually(async () => /Websites, changed on main/.test(await draft('content/pages/services/websites.json')), 15_000, 'the change on main to reach the drafts layer');

		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);
		await bar(page, 'seo-apply');
		await page.waitForSelector('[data-note="seo-changed"]');
		assert.equal(await later('content/pages/services/print.json'), printBefore, 'nothing was applied: Print was free but not written');
		assert.doesNotMatch(await later('content/pages/services/websites.json'), /Websites, from the table/);
		await page.waitForSelector(`${SCREEN} [data-seo-flag]`);
		assert.deepEqual(await page.$$eval(`${SCREEN} [data-seo-flag]`, (els) => els.map((e) => e.closest('[data-row]')!.getAttribute('data-row'))), ['pages/services/websites']);
		assert.equal(((await page.textContent(`${PANE} [data-review-row="pages/services/websites"] .old`)) ?? '').trim(), 'Websites, changed on main');
		assert.equal(await page.locator(`${PANE} [data-review-row]`).count(), 2, 'both edits are still there');

		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 15_000, 'the second Apply to land');
		await drafted('content/pages/services/websites.json', /"title": "Websites, from the table"/);
		await drafted('content/pages/services/print.json', /"title": "Print, from the table"/);
		await aoife.close();
	});

	test('check 13: a session that ended keeps the edits: Apply is refused as signed out, and after signing in again they are still there and go through', async () => {
		const { site } = live;
		const aoife = await signedIn(browser, site, AOIFE);
		const page = await openAdmin(aoife, site, '/admin/seo');
		await waitForTable(page);
		await page.fill(input('pages/services/branding', 'title'), 'Branding, from the table');
		await bar(page, 'seo-review');
		await page.waitForSelector(`${PANE} [data-seo="review"]`);

		await aoife.clearCookies();
		await bar(page, 'seo-apply');
		await page.waitForSelector('[data-note="seo-failed"], [data-note="seo-refused"]');
		assert.match((await page.textContent('[data-note^="seo-"]')) ?? '', /Nothing was applied/);
		await eventually(async () => (await page.locator('[data-modal="signed-out"]').count()) === 1, 10_000, '"You\'ve been signed out"');
		assert.doesNotMatch(await later('content/pages/services/branding.json'), /Branding, from the table/);
		assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('caracms:seo:')).length), 1, 'the edits are kept in the tab');
		assert.equal(await page.locator(`${PANE} [data-review-row="pages/services/branding"]`).count(), 1);

		// Signing in again (the cookie comes back): the edits are still there, and Apply now goes through.
		await aoife.addCookies([cookieFor(site, AOIFE)]);
		await eventually(async () => (await page.locator('[data-modal="signed-out"]').count()) === 0, 15_000, 'the signed-out modal to go');
		assert.equal(await page.locator(`${PANE} [data-review-row="pages/services/branding"]`).count(), 1, 'still there');
		await bar(page, 'seo-apply');
		await eventually(async () => (await reviewText(page)) === 'No changes yet', 15_000, 'the Apply to land');
		await drafted('content/pages/services/branding.json', /"title": "Branding, from the table"/);
		await aoife.close();
	});
});
