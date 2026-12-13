// Connect Claude, in a real browser (what a look at the screen can't see): the person menu
// to the setup page, making a key that is shown once and fills the steps, a reload that shows
// only the label and last four, ending a key behind its confirm, the page drawn whole when
// opened by its address, the cloud being away (and Try again), and leaving by Back or Esc.
// A live site on the in-memory GitHub with a local stand-in for CaraCMS Cloud's key routes
// (helpers/key-cloud-site.ts), never a real cloud or repo.
//
//   node --test --experimental-strip-types test/connect-claude.browser.test.ts
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { browserSkip } from './helpers/dev-site.ts';
import { startKeyCloudSite, type KeyCloudSite } from './helpers/key-cloud-site.ts';
import { AOIFE, cookieFor, eventually, openAdmin, signedIn } from './helpers/live-site.ts';

let live: KeyCloudSite;
let browser: Browser;
let key = '';

const STAGE = '[data-stage="connect"]';
const problems = (page: Page) => {
	const seen: string[] = [];
	page.on('pageerror', (error) => seen.push(`pageerror: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) seen.push(`console: ${message.text()}`);
		if (/hydrat/i.test(message.text())) seen.push(`hydration: ${message.text()}`);
	});
	return seen;
};
const copyButtons = (page: Page) => page.$$eval(`${STAGE} [data-connect="how"] .cx-card .btn`, (buttons) => buttons.filter((b) => /Copy/.test(b.textContent ?? '')).map((b) => !(b as HTMLButtonElement).disabled));
const rows = (page: Page) => page.$$eval(`${STAGE} [data-connect="keys"] .cx-k:not(.head)`, (els) => els.map((e) => ({ id: e.getAttribute('data-key'), text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })));

describe('Connect Claude', { skip: browserSkip }, () => {
	before(async () => {
		live = await startKeyCloudSite('connect-claude');
		browser = await chromium.launch();
	});
	after(async () => {
		await browser?.close();
		await live?.close();
	});

	test('the person menu opens Connect Claude at /admin/connect; a key made there is shown once and fills the steps, with Copy switched on', async () => {
		const { site } = live;
		const context = await signedIn(browser, site, AOIFE);
		await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site.origin });
		const page = await openAdmin(context, site);
		const errors = problems(page);
		await page.click('[data-slot="account"]');
		await page.click('[data-pop="account"] [data-act="connect"]');
		await page.waitForSelector(STAGE);
		assert.equal(new URL(page.url()).pathname, '/admin/connect');
		assert.equal(await page.getAttribute(STAGE, 'data-connect-state'), 'ready');
		// Before a key: the steps are all there, "your key" stands where it goes, and what would hold it can't be copied.
		assert.ok((await page.$$(`${STAGE} .cx-ph`)).length >= 3, 'the placeholder stands in each place the key goes');
		const before = await copyButtons(page);
		assert.ok(before.length >= 3);
		assert.equal(before.every((enabled) => !enabled), true, 'every Copy that would hold the key is off');
		assert.match((await page.textContent(`${STAGE} [data-connect="how"]`)) ?? '', /claude mcp add --transport http .*--header "Authorization: Bearer your key"/);
		assert.equal(await page.isDisabled(`${STAGE} [data-act="make-key"]`), true, 'Make a key waits for a label');

		await page.fill('#cx-label', 'walk');
		await page.click(`${STAGE} [data-act="make-key"]`);
		await page.waitForSelector(`${STAGE} [data-connect="new-key"]`);
		key = ((await page.textContent(`${STAGE} [data-connect="new-key"] code`)) ?? '').trim();
		assert.match(key, /^cek_[A-Za-z0-9_-]{43}$/);
		assert.equal((await page.$$(`${STAGE} .cx-ph`)).length, 0, 'no "your key" is left');
		const text = (await page.textContent(`${STAGE} [data-connect="how"]`)) ?? '';
		assert.ok(text.includes(`Authorization: Bearer ${key}`), 'the Claude Code command holds it');
		assert.ok(text.includes(`"Authorization": "Bearer ${key}"`), 'so does the .mcp.json form');
		const enabled = await copyButtons(page);
		assert.equal(enabled.every(Boolean), true, 'every Copy is on');
		// Copy puts the whole command on the clipboard.
		await page.click(`${STAGE} [data-connect="how"] .cx-pre [data-act="copy"]`);
		await eventually(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes(`Bearer ${key}"`), 5000, 'the command on the clipboard');
		// It is in the list already, as a new one, and the server holds a hash.
		assert.equal((await rows(page)).length, 1);
		assert.equal(live.cloud.rows.length, 1);
		assert.equal(live.cloud.rows[0]!.hash.includes(key), false);
		assert.deepEqual(errors, []);
		// Done: the key's text goes from the page for good.
		await page.click(`${STAGE} [data-act="key-done"]`);
		await page.waitForSelector(`${STAGE} [data-connect="make"]`);
		assert.equal((await page.content()).includes(key), false);
		await context.close();
	});

	test('reloading shows only the key\'s label and last four characters, never the key', async () => {
		const { site } = live;
		const context = await signedIn(browser, site, AOIFE);
		const page = await context.newPage();
		const answers: string[] = [];
		page.on('response', async (response) => {
			if (response.url().includes('/_caracms/connector')) answers.push(await response.text().catch(() => ''));
		});
		await page.goto(`${site.origin}/admin/connect`);
		await page.waitForSelector(`${STAGE} [data-connect="keys"]`);
		const [row] = await rows(page);
		assert.ok(row);
		assert.match(row.text, /walk/);
		assert.ok(row.text.includes(`…${key.slice(-4)}`), row.text);
		assert.equal(row.text.includes(key), false);
		assert.match(row.text, /Today/, 'made today');
		assert.match(row.text, /Not yet/, 'never used');
		assert.equal((await page.content()).includes(key), false, 'the page has no trace of it');
		assert.equal(answers.some((a) => a.includes(key)), false, 'nor does anything the server sent');
		assert.equal((await page.$$(`${STAGE} .cx-ph`)).length >= 3, true, 'the steps are back to "your key"');
		await context.close();
	});

	test('End asks first: Cancel changes nothing; End key ends it, the row says so, and the key stops working', async () => {
		const { site } = live;
		const context = await signedIn(browser, site, AOIFE);
		const page = await openAdmin(context, site, '/admin/connect');
		const call = (withKey: string) => fetch(`${site.origin}/_caracms/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${withKey}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
		assert.equal((await call(key)).status, 200, 'the key works to begin with');
		await page.click(`${STAGE} [data-act="end-key"]`);
		const dialog = '[role="alertdialog"]';
		await page.waitForSelector(dialog);
		const said = (await page.textContent(dialog)) ?? '';
		assert.match(said, /End “walk”\?/);
		assert.match(said, /within a minute/);
		assert.ok(said.includes(`…${key.slice(-4)}`));
		assert.match(said, /can’t be undone/);
		await page.click(`${dialog} .btn:has-text("Cancel")`);
		await page.waitForSelector(dialog, { state: 'detached' });
		assert.equal(live.cloud.rows[0]!.endedAt, null, 'Cancel ended nothing');
		assert.equal((await page.$$(`${STAGE} [data-act="end-key"]`)).length, 1);
		await page.click(`${STAGE} [data-act="end-key"]`);
		await page.click(`${dialog} [data-act="end-key-confirm"]`);
		await page.waitForSelector(dialog, { state: 'detached' });
		await eventually(async () => (await rows(page))[0]?.text.includes('Ended'), 8000, 'the row saying Ended');
		assert.equal((await page.$$(`${STAGE} [data-act="end-key"]`)).length, 0, 'an ended key has no End');
		assert.notEqual(live.cloud.rows[0]!.endedAt, null, 'the cloud has it ended');
		assert.match((await page.textContent(`${STAGE} [data-connect="keys"] .n`)) ?? '', /0 working · 1 ended/);
		assert.equal((await call(key)).status, 401, 'ending forgets it on this server at once');
		await context.close();
	});

	test('opened by its address, the page draws whole from the server with its keys and no hydration error', async () => {
		const { site } = live;
		const c = cookieFor(site, AOIFE);
		// The server's own HTML, before any script runs: no loading state, the keys already in it.
		const html = await (await fetch(`${site.origin}/admin/connect`, { headers: { cookie: `${c.name}=${c.value}` } })).text();
		assert.match(html, /data-connect-state="ready"/);
		assert.match(html, /Add it to Claude/);
		assert.match(html, /Your keys/);
		assert.match(html, /<b>walk<\/b>/);
		assert.match(html, /<title>Connect Claude · /);
		assert.equal(html.includes(key), false);
		// And in the browser, a reload on that address.
		const context = await signedIn(browser, site, AOIFE);
		const page = await context.newPage();
		const errors = problems(page);
		await page.goto(`${site.origin}/admin/connect`);
		await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
		await page.waitForSelector(`${STAGE} [data-connect="keys"]`);
		await page.reload();
		await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
		await page.waitForSelector(`${STAGE} [data-connect="keys"]`);
		assert.equal(await page.getAttribute(STAGE, 'data-connect-state'), 'ready');
		assert.equal((await rows(page)).length, 1);
		await page.waitForTimeout(500);
		assert.deepEqual(errors, [], 'nothing in the console');
		await context.close();
	});

	test('with the cloud away the page says keys can\'t be shown or made, the editor carries on, and Try again brings the keys back', async () => {
		const { site } = live;
		live.setCloud('down');
		const context = await signedIn(browser, site, AOIFE);
		try {
			const page = await openAdmin(context, site, '/admin/connect');
			await page.waitForSelector(`${STAGE} [data-connect="unavailable"]`);
			assert.match((await page.textContent(`${STAGE} [data-connect="unavailable"]`)) ?? '', /can’t be shown or made just now/);
			assert.match((await page.textContent(`${STAGE} [data-connect="unavailable"]`)) ?? '', /The editor itself works as usual/);
			assert.equal((await page.$$(`${STAGE} [data-connect="make"]`)).length, 0, 'no Make a key to press');
			assert.equal((await page.$$(`${STAGE} [data-connect="how"]`)).length, 0);
			// Try again while it is still away: still the same note, nothing breaks.
			await page.click(`${STAGE} [data-act="retry"]`);
			await page.waitForSelector(`${STAGE} [data-connect="unavailable"]`);
			live.setCloud('up');
			await page.click(`${STAGE} [data-act="retry"]`);
			await page.waitForSelector(`${STAGE} [data-connect="make"]`);
			assert.equal(await page.getAttribute(STAGE, 'data-connect-state'), 'ready');
			assert.equal((await rows(page)).length, 1, 'the keys are back');
		} finally {
			live.setCloud('up');
			await context.close();
		}
	});

	test("when the cloud answers a refusal of its own the page shows its sentence, not that the cloud isn't answering", async () => {
		const { site } = live;
		const sentence = "This site's team is switched off. Ask CaraCMS to switch it back on.";
		live.cloud.state = { error: 'team_off', message: sentence, status: 403 };
		const context = await signedIn(browser, site, AOIFE);
		try {
			const page = await openAdmin(context, site, '/admin/connect');
			await page.waitForSelector(`${STAGE} [data-connect="unavailable"]`);
			const note = (await page.textContent(`${STAGE} [data-connect="unavailable"]`)) ?? '';
			assert.ok(note.includes(sentence), note);
			assert.doesNotMatch(note, /isn’t answering/);
			assert.match(note, /The editor itself works as usual/);
			live.setCloud('up');
			await page.click(`${STAGE} [data-act="retry"]`);
			await page.waitForSelector(`${STAGE} [data-connect="make"]`);
		} finally {
			live.setCloud('up');
			await context.close();
		}
	});

	test('Back and Esc both leave the page for the document it was opened over', async () => {
		const { site } = live;
		const context = await signedIn(browser, site, AOIFE);
		const page = await openAdmin(context, site, '/admin/connect');
		await page.waitForSelector(`${STAGE} [data-connect="keys"]`);
		await page.click(`${STAGE} [data-act="connect-back"]`);
		await page.waitForSelector(STAGE, { state: 'detached' });
		assert.notEqual(new URL(page.url()).pathname, '/admin/connect');
		assert.ok(new URL(page.url()).pathname.startsWith('/admin'));
		// Opened again from the menu, Esc does the same.
		await page.click('[data-slot="account"]');
		await page.click('[data-pop="account"] [data-act="connect"]');
		await page.waitForSelector(STAGE);
		assert.equal(new URL(page.url()).pathname, '/admin/connect');
		await page.keyboard.press('Escape');
		await page.waitForSelector(STAGE, { state: 'detached' });
		assert.notEqual(new URL(page.url()).pathname, '/admin/connect');
		await context.close();
	});
});
