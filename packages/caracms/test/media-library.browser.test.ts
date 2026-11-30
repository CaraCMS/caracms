// The media library on the stage, and Delete, in a real browser (media library checks 1, 3, 8 to 10,
// 17, 18, 20, 25 and the picker staying in the sidebar; the server side has its own unit tests,
// media-delete-*.test.ts). A throwaway copy of the demo under `astro dev` (helpers/dev-site.ts, the
// pinned fixture's content) with the in-memory bucket and fake Mux (CARACMS_MEDIA=memory), so nothing
// here touches a real bucket or Mux. The thumbnails' host (https://img.test) is answered locally with
// a blank pixel (helpers/media-library-site.ts).
//
//   node --test --experimental-strip-types test/media-library.browser.test.ts
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { browserSkip, startDevSite, type DevSite } from './helpers/dev-site.ts';
import { FREE, seedBase, thumbnailsOffline, USED } from './helpers/media-library-site.ts';
import { memoryMedia } from '../src/editor/server/media/memory.ts';

const SIDE = '#side';
const STAGE = '[data-library-stage]';
const LIST = `${STAGE} [data-lib-list]`;
const VISIT = 'content/pages/visit.json';
const DOC = '[data-pane-level="document"]';
const BLOCK = '[data-pane-level="block"]';

const tile = (key: string) => `${STAGE} [data-id="${key}"]`;
const modifier = 'ControlOrMeta' as const;

/** Site-wide → Media from wherever the editor is, then wait for the library's first tiles. */
async function openMedia(page: Page) {
	if (!(await page.isVisible(`${SIDE} .media-row`))) await page.click(`${SIDE} .lv >> nth=0`);
	await page.click(`${SIDE} .media-row`);
	await page.waitForSelector(`${SIDE} [data-media-mode="browse"]`);
	await page.waitForSelector(STAGE);
	await page.waitForSelector(`${LIST} [data-id]`);
}
/** What the grid lists, by name. */
const names = (page: Page) => page.$$eval(`${LIST} [data-id]`, (els) => els.map((e) => (e.querySelector('.lt-nm, .lf-nm b')?.textContent ?? '').trim()));
const selected = (page: Page) => page.$$eval(`${LIST} [aria-selected="true"]`, (els) => els.map((e) => e.getAttribute('data-id')!));
const click = (page: Page, key: string, modifiers: ('Shift' | typeof modifier)[] = []) => page.click(tile(key), { modifiers });
const several = (page: Page) => page.locator(`${SIDE} [data-lib-several]`);
const sized = async (locator: Locator) => (await locator.boundingBox())!;

/** Delete from the sidebar, then the confirm. */
async function deleteSelected(page: Page) {
	await page.click(`${SIDE} [data-act="media-delete"]`);
	await page.waitForSelector('[data-dialog="media-delete"]');
	await page.click('[data-act="media-delete-go"]');
}

describe('the media library on the stage, and Delete (local, in-memory media)', { skip: browserSkip }, () => {
	let site: DevSite;
	let browser: Browser;
	const open = async (path = '/admin') => {
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await thumbnailsOffline(context);
		const page = await context.newPage();
		page.on('pageerror', (error) => console.error('[page]', error.message));
		await page.goto(site.origin + path, { timeout: 90000 });
		await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
		return page;
	};

	before(async () => {
		process.env.CARACMS_MEDIA = 'memory';
		seedBase();
		site = await startDevSite('media-library');
		browser = await chromium.launch();
	});
	after(async () => {
		await browser?.close();
		await site?.close();
		memoryMedia().reset();
		delete process.env.CARACMS_MEDIA;
	});

	test('check 1 and 3: Site-wide → Media is the library where the preview was, with no dimmed page, and the sidebar is the summary', async () => {
		seedBase();
		const page = await open();
		await openMedia(page);
		assert.match((await page.getAttribute('#stage', 'class'))!, /\bis-lib\b/);
		assert.equal(await page.locator('[data-stage-aside]').count(), 0, 'no dimmed page behind it');
		for (const frame of await page.locator('#stage iframe').all()) assert.equal(await frame.isVisible(), false, 'the preview is not showing');
		const stage = await sized(page.locator('#stage'));
		const library = await sized(page.locator(STAGE));
		assert.ok(library.width >= stage.width - 2 && library.height >= stage.height - 2, 'the library fills the stage');
		assert.equal(await page.isVisible(`${SIDE} [data-lib-summary]`), true, 'the sidebar stays, as the summary');
		const count = (name: string) => page.textContent(`${SIDE} [data-lib-tab="${name}"] .cnt`);
		assert.equal(await count('images'), '12');
		assert.equal(await count('clips'), '3');
		assert.equal(await count('files'), '2');
		assert.equal((await page.textContent(`${SIDE} [data-lib-stored] b`))!.trim(), '22 MB');
		assert.deepEqual((await names(page)).slice(0, 3), ['blue-door-resized.jpg', 'Blue-Door.jpg', 'photo-10.jpg']);
		await page.context().close();
	});

	test('checks 8 to 10: a click selects one (its level in the sidebar); ⌘-click selects several, with the count and the total size', async () => {
		seedBase();
		const page = await open();
		await openMedia(page);
		await click(page, USED.harbour);
		const item = page.locator(`${SIDE} [data-media-item]`);
		await item.waitFor();
		assert.equal(await page.getAttribute(tile(USED.harbour), 'aria-selected'), 'true');
		const text = (await item.textContent())!;
		assert.match(text, /harbour-wall\.jpg/);
		assert.match(text, /4000 × 2667/);
		assert.match(text, /6 MB/);
		// Two more, newest-first: blue-door-resized (300 KB) and photo-10 (400 KB).
		await click(page, FREE.blueDoorResized);
		await click(page, FREE.photo10, [modifier]);
		await several(page).waitFor();
		assert.equal(await several(page).getAttribute('data-lib-several'), '2');
		assert.deepEqual(new Set(await selected(page)), new Set([FREE.blueDoorResized, FREE.photo10]));
		const panel = (await several(page).textContent())!;
		assert.match(panel, /2 images/);
		assert.match(panel, /700 KB in all/);
		await page.context().close();
	});

	test('checks 17 and 18: Delete on an unused image asks first; Cancel removes nothing; confirming removes its tile', async () => {
		seedBase();
		const page = await open();
		await openMedia(page);
		await click(page, FREE.sketch);
		await page.click(`${SIDE} [data-act="media-delete"]`);
		const dialog = page.locator('[data-dialog="media-delete"]');
		await dialog.waitFor();
		assert.match((await dialog.textContent())!, /Delete sketch-wall\.jpg\?/);
		await page.click('[data-act="media-delete-cancel"]');
		await dialog.waitFor({ state: 'detached' });
		assert.ok(memoryMedia().bucket.objects.has(FREE.sketch), 'Cancel deleted nothing');
		assert.equal(await page.locator(tile(FREE.sketch)).count(), 1);
		await deleteSelected(page);
		await page.waitForSelector(tile(FREE.sketch), { state: 'detached' });
		assert.equal(memoryMedia().bucket.objects.has(FREE.sketch), false);
		await page.waitForSelector('#toast-root .toast >> text=Deleted sketch-wall.jpg');
		await page.context().close();
	});

	test('check 20: an image the listing shows as used has Delete disabled, with the reason', async () => {
		seedBase();
		const page = await open();
		await openMedia(page);
		await click(page, USED.harbour);
		const button = page.locator(`${SIDE} [data-act="media-delete"]`);
		await button.waitFor();
		assert.equal(await button.isDisabled(), true);
		assert.match((await page.textContent(`${SIDE} [data-why="used"]`))!, /Used on 1 page and Site Settings\. Remove it there first\./);
		await button.click({ force: true }).catch(() => {});
		assert.equal(await page.locator('[data-dialog="media-delete"]').count(), 0);
		assert.ok(memoryMedia().bucket.objects.has(USED.harbour));
		await page.context().close();
	});

	test('check 25: five selected, two used server-side but listed Unused: three go, two stay listed and selected with the note', async () => {
		seedBase();
		const saved = site.read(VISIT);
		const page = await open();
		await openMedia(page);
		const five = [FREE.blueDoorResized, FREE.blueDoor, FREE.photo10, FREE.photo2, FREE.sketch];
		await click(page, five[0]!);
		for (const key of five.slice(1)) await click(page, key, [modifier]);
		await several(page).waitFor();
		assert.equal(await several(page).getAttribute('data-lib-several'), '5');
		assert.match((await several(page).textContent())!, /Delete 5…/);
		// Two of them are placed in Visit after the library listed them (its list is older than that).
		try {
			const doc = JSON.parse(saved) as { blocks: Record<string, any>[] };
			doc.blocks[3]!.media = { key: FREE.photo10, alt: 'Placed a moment ago', w: 1000, h: 800 };
			doc.blocks[4]!.images.push({ key: FREE.blueDoor, alt: 'Placed too', w: 1600, h: 1200 });
			site.write(VISIT, `${JSON.stringify(doc, null, 2)}\n`);
			await deleteSelected(page);
			await page.waitForSelector('[data-dialog="media-delete"]', { state: 'detached' });
			await page.waitForSelector(`${SIDE} [data-delete-result]`);
			const result = (await page.textContent(`${SIDE} [data-delete-result]`))!;
			assert.match(result, /3 deleted\. 2 kept/);
			assert.match(result, /photo-10\.jpg/);
			assert.match(result, /Blue-Door\.jpg/);
			assert.equal(await page.locator(`${SIDE} [data-kept="used"]`).count(), 2, 'each with its reason');
			assert.deepEqual(new Set(await selected(page)), new Set([FREE.photo10, FREE.blueDoor]));
			assert.equal(await several(page).getAttribute('data-lib-several'), '2');
			const bucket = memoryMedia().bucket.objects;
			assert.equal(bucket.has(FREE.photo10) && bucket.has(FREE.blueDoor), true, 'the two used are still stored');
			assert.equal(bucket.has(FREE.blueDoorResized) || bucket.has(FREE.photo2) || bucket.has(FREE.sketch), false, 'the other three went');
		} finally {
			site.write(VISIT, saved);
		}
		await page.context().close();
	});

	test('a slot’s Choose… still opens the picker in the sidebar, with its Show unused switch', async () => {
		seedBase();
		const page = await open('/admin/pages/visit');
		// A gallery's Add image: images only.
		await page.click(`${DOC} .blist .brow-main >> nth=4`);
		await page.waitForSelector(`${BLOCK} .field-frame`);
		await page.click(`${BLOCK} [data-ff="images"] .list-foot .linkbtn`);
		await page.waitForSelector(`${SIDE} [data-media-mode="pick"]`);
		assert.equal(await page.locator(STAGE).count(), 0, 'the picker is not the stage library');
		assert.equal(await page.isVisible(`${SIDE} [data-act="lib-unused"]`), true, 'its Show unused switch');
		await page.waitForSelector(`${SIDE} .mtile[data-key]`); // with its tiles
		await page.context().close();
	});
});
