/**
 * The media library's states for the visual pass's check, run by mockup-diff.ts beside the others
 * (`--ml`): the states of packages/caracms/test/mockups/media-library.html (hash `#grid`, `#one`, …) against /admin in
 * the same state, in local mode on the in-memory bucket and Mux (two in live mode). Their accepted differences, each
 * with its reason, are `ALLOW_ML`. Ours are `ml-<the mockup's id>`.
 *
 * The mockup draws the new screen only; the old browse states of the library in m2-editor.html (`#library`,
 * `#library-image`, `#library-unused`, `#library-empty`, `#library-upload`, `#library-clips`, `#library-files`,
 * `#file`) describe the screen this replaced and are not compared any more. The picker's states (`#library-pick`,
 * `#library-pick-images`, `#library-picked-alt`, `#link-pick`) are untouched (mockup-diff-m5b.ts).
 *
 * What's compared is computed style by class path, as everywhere in the diff: the sample library below has the mockup's
 * names, sizes and mix (used, unused, odd key, processing and failed clips, files) so the same kinds of element are
 * there, but not its exact pictures: the editor's tiles show a blank pixel (the memory host answers one), and what is
 * "used" is what the throwaway copy's content names (the six pictures the fixture uses stand in for the mockup's used
 * ones).
 */
import { createHash } from 'node:crypto';
import type { Page } from 'playwright-core';
import { memoryMedia } from '../src/editor/server/media/memory.ts';
import { fileAddress } from '../src/files.ts';
import type { DevSite } from './helpers/dev-site.ts';
import { eventually } from './helpers/live-site.ts';
import type { Allow, Ctx, Root, State } from './mockup-diff.ts';
import { LIB, CLIP } from './mockup-diff-m5b.ts';

const SHOWN = '.side-level:not([hidden])';
const SIDE = '#side';
const DOCS = '[data-pane-level="documents"]';
const STAGE = '[data-library-stage]';
const LIST = `${STAGE} [data-lib-list]`;
const ROOTS_ML: Root[] = ['side', 'stage', 'toast', 'modal'];

// ─── The sample library (the mockup's own, as far as the editor can show it) ────

const hash12 = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const extOf = (n: string) => (/\.(\w+)$/.exec(n)?.[1] ?? '').toLowerCase().replace('jpeg', 'jpg');
const keyFor = (name: string) => `uploads/${hash12(name)}/${slug(name.replace(/\.\w+$/, ''))}.${extOf(name)}`;
/** "2026-11-30 10:31" as the mockup writes it, an ISO time in the editor's own zone-free terms. */
const iso = (when: string) => `${when.replace(' ', 'T')}:00Z`;

/** The mockup's images, newest first: [name, w, h, KB, uploaded, who (w, s, or none)]. */
const IMAGES: [string, number, number, number, string, 'w' | 's' | null][] = [
	['front-door-resized.jpg', 2000, 1500, 1180, '2026-11-30 10:31', 'w'],
	['IMG_4519.HEIC', 3024, 4032, 2950, '2026-11-30 09:58', 'w'],
	['IMG_4518.HEIC', 3024, 4032, 3010, '2026-11-30 09:57', 'w'],
	['IMG_4524.HEIC', 3024, 4032, 2880, '2026-11-30 08:43', 'w'],
	['IMG_4523.HEIC', 3024, 4032, 2910, '2026-11-30 08:42', 'w'],
	['IMG_4522.HEIC', 3024, 4032, 2860, '2026-11-30 08:41', 'w'],
	['kitchen-03.jpg', 4000, 3000, 5240, '2026-11-29 16:40', 's'],
	['kitchen-02.jpg', 4000, 3000, 4870, '2026-11-29 16:38', 's'],
	['kitchen-01.jpg', 4000, 3000, 5010, '2026-11-29 16:37', 's'],
	['team-photo.jpg', 3600, 2400, 3420, '2026-11-27 11:20', 'w'],
	['garden-room-dusk.jpg', 4032, 3024, 3760, '2026-11-25 14:09', 'w'],
	['garden-room-night.jpg', 4032, 3024, 3890, '2026-11-25 14:07', 'w'],
	['garden-room-interior.jpg', 4032, 3024, 4120, '2026-11-25 14:06', 'w'],
	['garden-room-exterior.jpg', 4032, 3024, 4410, '2026-11-25 14:05', 'w'],
	['loft-stairs.jpg', 2000, 3000, 1880, '2026-11-20 09:15', 's'],
	['loft-after.jpg', 3000, 2000, 2310, '2026-11-20 09:13', 's'],
	['loft-before.jpg', 3000, 2000, 2090, '2026-11-20 09:12', 's'],
	['IMG_4471.HEIC', 3024, 4032, 2870, '2026-11-18 17:02', 'w'],
	['IMG_4470.HEIC', 3024, 4032, 2790, '2026-11-18 17:01', 'w'],
	['IMG_4466.HEIC', 3024, 4032, 3150, '2026-11-18 16:55', 'w'],
	['front-door.jpg', 4032, 3024, 6420, '2026-11-12 10:12', 'w'],
	['bathroom-tiles-detail.jpg', 2400, 2400, 1730, '2026-11-10 12:31', 's'],
	['bathroom-after.jpg', 3000, 2250, 2620, '2026-11-10 12:30', 's'],
	['bathroom-before.jpg', 3000, 2250, 2440, '2026-11-10 12:29', 's'],
	['planting-plan.png', 2400, 1700, 410, '2026-11-06 09:40', 'w'],
	['garden-path.jpg', 3600, 2400, 3020, '2026-11-06 09:35', 'w'],
	['decking-oiled.jpg', 3600, 2400, 2980, '2026-11-06 09:33', 'w'],
	['screenshot-2026-11-02.png', 2880, 1800, 910, '2026-11-02 18:12', 'w'],
	['hero-banner.jpg', 5000, 2200, 7820, '2026-11-02 10:05', 'w'],
	['floor-plan-first.png', 2400, 1700, 362, '2026-10-28 15:20', 's'],
	['floor-plan-ground.png', 2400, 1700, 381, '2026-10-28 15:19', 's'],
	['extension-side-view.jpg', 4032, 3024, 4300, '2026-10-24 11:44', 's'],
	['roof-lights.jpg', 4032, 3024, 3700, '2026-10-24 11:40', 's'],
	['skylight-from-below.jpg', 3024, 4032, 3100, '2026-10-24 11:38', 's'],
	['headshot-03.jpg', 2000, 2500, 1450, '2026-10-15 13:05', 'w'],
	['headshot-02.jpg', 2000, 2500, 1390, '2026-10-15 13:04', 'w'],
	['headshot-01.jpg', 2000, 2500, 1410, '2026-10-15 13:03', 'w'],
	['workshop-tools.jpg', 3600, 2400, 3300, '2026-10-09 16:10', 'w'],
	['workshop-bench.jpg', 3600, 2400, 3510, '2026-10-09 16:08', 'w'],
	['timber-stack.jpg', 3000, 2000, 2700, '2026-10-09 16:02', 'w'],
	['paint-samples.jpg', 2400, 1800, 1620, '2026-10-01 10:20', 's'],
	['window-seat.jpg', 3000, 2000, 2260, '2026-09-22 14:40', 's'],
	['living-room-wide.jpg', 5000, 2800, 6100, '2026-09-22 14:38', 's'],
	['porch-evening.jpg', 3600, 2400, 2950, '2026-09-14 19:22', 'w'],
	['staircase-detail.jpg', 2400, 3600, 2410, '2026-09-14 11:02', 'w'],
	['hallway-tiles.jpg', 2400, 2400, 1960, '2026-09-02 09:15', 's'],
	['radiator-cover.jpg', 2400, 1800, 1340, '2026-09-02 09:12', 's'],
	['boot-room-bench.jpg', 3000, 2000, 2210, '2026-08-19 15:30', 's'],
	['utility-room.jpg', 3000, 2000, 2180, '2026-08-19 15:28', 's'],
	['brick-wall-texture.jpg', 3000, 2000, 3880, '2026-08-05 12:00', 'w'],
	['door-handle-closeup.jpg', 2400, 1600, 980, '2026-08-05 11:58', 'w'],
	['site-visit-05.jpg', 4032, 3024, 4100, '2026-07-21 10:19', 'w'],
	['site-visit-04.jpg', 4032, 3024, 4080, '2026-07-21 10:17', 'w'],
	['site-visit-03.jpg', 4032, 3024, 4020, '2026-07-21 10:15', 'w'],
	['site-visit-02.jpg', 4032, 3024, 3990, '2026-07-21 10:12', 'w'],
	['site-visit-01.jpg', 4032, 3024, 4060, '2026-07-21 10:10', 'w'],
	['office-exterior.jpg', 4032, 3024, 3820, '2026-07-02 09:30', 'w'],
	['map.png', 1600, 1200, 424, '2026-07-02 09:25', 'w'],
	['award-certificate.jpg', 2480, 3508, 1210, '2026-06-20 16:45', 'w'],
	['hero-banner-old.jpg', 5000, 2200, 8140, '2026-06-14 10:00', 'w'],
	['team-photo-2025.jpg', 3000, 2000, 2610, '2025-12-12 12:00', 'w'],
	['van-side.jpg', 3600, 2400, 2890, '2025-11-03 08:40', 'w'],
	['before-after-collage.jpg', 3000, 1500, 2320, '2025-10-15 14:00', 'w'],
	['favicon.png', 512, 512, 18, '2025-09-01 09:00', null],
	['logo-white.svg', 240, 80, 6, '2025-09-01 09:00', null],
	['logo.svg', 240, 80, 6, '2025-09-01 09:00', null],
];
/** An old import's key under `uploads/` that isn't of the upload shape (Decision 16a). */
const ODD_KEY = 'uploads/old-site/header-photo.jpg';
/** The pictures the pinned fixture's content uses, standing in for the mockup's used ones (what the library lists as Used is what the content names). */
const USED_AS: Record<string, string> = {
	'kitchen-01.jpg': LIB.harbour, // Visit and Site Settings: used on 2
	'kitchen-02.jpg': LIB.bench,
	'front-door-resized.jpg': LIB.shopfront,
	'team-photo.jpg': LIB.glaze,
	'garden-room-interior.jpg': LIB.kiln,
	'garden-room-exterior.jpg': LIB.spinning,
	'logo.svg': LIB.mark,
};
/** The mockup's files: [name, type, KB, uploaded, who]. */
const FILES: [string, number, string, 'w' | 's'][] = [
	['price-list.pdf', 241, '2026-11-26 10:02', 'w'],
	['floor-plan-garden-room.pdf', 2140, '2026-11-25 14:20', 'w'],
	['brochure-2026.pdf', 8420, '2026-11-03 16:30', 's'],
	['booking-form.docx', 64, '2026-10-20 14:10', 's'],
	['care-guide-oiled-wood.pdf', 1210, '2026-10-09 16:20', 'w'],
	['terms-and-conditions.pdf', 182, '2026-09-12 10:00', 'w'],
	['quote-template.xlsx', 38, '2026-08-14 12:30', 's'],
	['survey-results.csv', 12, '2026-07-30 17:05', 's'],
	['opening-hours.pdf', 48, '2026-06-01 09:00', 'w'],
	['intro-slides.pptx', 5620, '2026-05-19 10:40', 'w'],
	['press-pack.zip', 22400, '2026-04-02 15:00', 'w'],
	['accessibility-statement.pdf', 96, '2026-03-10 09:30', 'w'],
	['brochure-2025.pdf', 7910, '2025-02-11 11:00', 's'],
	['price-list-2025.pdf', 236, '2025-01-08 09:15', 'w'],
];
const FILE_TYPES: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip' };
const who = (c: 'w' | 's' | null) => (c === 'w' ? 'niamh@example.com' : c === 's' ? 'second@example.com' : undefined);

/** The key an item has in the sample library, by its name in the mockup. */
export const keyOfName = (name: string): string => {
	if (name === 'header-photo.jpg') return ODD_KEY;
	return USED_AS[name] ?? keyFor(name);
};

/** Empty the memory bucket and Mux, then seed the mockup's library. */
export function seedMediaLibrary(): void {
	const media = memoryMedia();
	media.reset();
	for (const [name, w, h, kb, when, by] of IMAGES) media.bucket.seed(keyOfName(name), { w, h, name, uploadedAt: iso(when), size: kb * 1000 + 412, ...(who(by) ? { by: who(by)! } : {}) });
	media.bucket.seed(ODD_KEY, { w: 2400, h: 1200, name: 'header-photo.jpg', uploadedAt: '2024-03-04T10:00:00Z', size: 1_940_000 });
	for (const [name, kb, when, by] of FILES) media.bucket.seed(keyFor(name), { name, uploadedAt: iso(when), size: kb * 1000 + 211, by: who(by)!, contentType: FILE_TYPES[extOf(name)] });
	const clip = (title: string, duration: number, createdAt: string, extra: Record<string, unknown> = {}) => media.mux.seedClip({ title, duration, createdAt: iso(createdAt), ...extra });
	clip('drone-roof.mp4', 20, '2026-11-30 14:50', { playbackId: 'dronecliproof01', status: 'preparing', mp4: 'preparing' });
	clip('site-walkthrough.mp4', 102, '2026-11-22 11:00', { playbackId: CLIP.kiln });
	clip('timelapse-build.mov', 38, '2026-11-08 18:20', { playbackId: CLIP.firing });
	clip('hero-loop.mp4', 12, '2026-10-30 09:10', { playbackId: 'heroloopclip0001' });
	clip('interview-short.mov', 134, '2026-09-15 15:45', { playbackId: 'interviewclip0001', w: 1080, h: 1350 });
	clip('old-promo.avi', 0, '2026-06-02 12:00', { playbackId: null, status: 'errored', mp4: 'none', error: { type: 'invalid_input', messages: ['no video track'] } });
}

/** price-list.pdf is linked from a page (the mockup's: Services, twice): About's text, here. */
export function linkPriceList(site: DevSite): void {
	const file = 'content/pages/about.json';
	const doc = JSON.parse(site.read(file)) as { blocks: Record<string, any>[] };
	const block = doc.blocks.find((b) => typeof b.body === 'string')!;
	block.body = `${block.body}\n\n[Price list](${fileAddress(keyFor('price-list.pdf'))}) and [again](${fileAddress(keyFor('price-list.pdf'))}?download).`;
	site.write(file, `${JSON.stringify(doc, null, 2)}\n`);
}

// ─── Driving /admin ──────────────────────────────────────────────────────────

async function open(page: Page, origin: string, path = '/admin') {
	await page.goto(origin + path);
	await page.waitForSelector('#stage[data-painted="true"]', { timeout: 20000 });
	await page.evaluate(() => document.fonts.ready);
}
/** Site-wide → Media, the library on the stage with its tiles in. */
async function library(ctx: Ctx, options: { tiles?: boolean } = {}) {
	seedMediaLibrary();
	await open(ctx.page, ctx.site.origin);
	if (!(await ctx.page.isVisible(DOCS))) await ctx.page.click(`${SHOWN} .lv >> nth=0`);
	await ctx.page.click(`${SIDE} .media-row`);
	await ctx.page.waitForSelector(`${SIDE} [data-media-mode="browse"]`);
	await ctx.page.waitForSelector(STAGE);
	if (options.tiles !== false) await ctx.page.waitForSelector(`${LIST} [data-id]`);
}
const tile = (name: string) => `${STAGE} [data-id="${keyOfName(name)}"]`;
const pick = async (ctx: Ctx, name: string) => {
	await ctx.page.click(tile(name));
	await ctx.page.waitForSelector(`${SIDE} [data-media-item]`);
};
/** The first `n` the grid lists, selected the way a person would: the first, then Shift-click the last. */
async function pickFirst(ctx: Ctx, n: number) {
	const ids = await ctx.page.$$eval(`${LIST} [data-id]`, (els) => els.map((e) => e.getAttribute('data-id')!));
	await ctx.page.click(`${STAGE} [data-id="${ids[0]}"]`);
	await ctx.page.click(`${STAGE} [data-id="${ids[n - 1]}"]`, { modifiers: ['Shift'] });
	await ctx.page.waitForSelector(`${SIDE} [data-lib-several="${n}"]`);
}
const order = (ctx: Ctx, value: string) => ctx.page.selectOption(`${STAGE} [data-lib-order]`, value);
const show = (ctx: Ctx, value: string) => ctx.page.selectOption(`${STAGE} [data-lib-show]`, value);
const tab = (ctx: Ctx, name: string) => ctx.page.click(`${STAGE} [role="radio"][data-v="${name}"]`);
async function confirm(ctx: Ctx) {
	await ctx.page.click(`${SIDE} [data-act="media-delete"]`);
	await ctx.page.waitForSelector('[data-dialog="media-delete"]');
}
/** Uploads to the bucket wait (forever: the state is caught mid-upload). */
const holdUploads = (page: Page, except?: (name: string) => boolean) =>
	page.route('**/_caracms/media/upload', (route) => {
		const name = decodeURIComponent(route.request().headers()['x-caracms-file-name'] ?? '');
		if (except?.(name)) return route.continue();
		return new Promise(() => {});
	});
/** A real picture: 2 × 2 pixels, so the server reads its size. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000000c4944415408d763f8cfc0f01f0005fe02fea7d6a4b60000000049454e44ae426082', 'hex');
const upload = (page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) => page.locator(`${STAGE} [data-lib-file]`).first().setInputFiles(files);

const base = { ml: true, roots: ROOTS_ML, setup: linkPriceList } as const;

export const STATES_ML: State[] = [
	{ ...base, id: 'ml-grid', mock: 'grid', ours: library },
	{
		...base,
		id: 'ml-one',
		mock: 'one',
		ours: async (ctx) => {
			await library(ctx);
			await pick(ctx, 'front-door.jpg');
		},
	},
	{
		...base,
		id: 'ml-several',
		mock: 'several',
		ours: async (ctx) => {
			await library(ctx);
			await pickFirst(ctx, 40);
		},
	},
	{
		...base,
		id: 'ml-files',
		mock: 'files',
		ours: async (ctx) => {
			await library(ctx);
			await tab(ctx, 'files');
			await ctx.page.waitForSelector(`${LIST} .lf[data-id]`);
		},
	},
	{
		...base,
		id: 'ml-confirm',
		mock: 'confirm',
		ours: async (ctx) => {
			await library(ctx);
			await pick(ctx, 'front-door.jpg');
			await confirm(ctx);
		},
	},
	{
		...base,
		id: 'ml-empty',
		mock: 'empty',
		ours: async (ctx) => {
			memoryMedia().reset();
			await open(ctx.page, ctx.site.origin);
			await ctx.page.click(`${SHOWN} .lv >> nth=0`);
			await ctx.page.click(`${SIDE} .media-row`);
			await ctx.page.waitForSelector(`${STAGE} [data-library-empty]`);
		},
	},
];

// ─── Accepted differences ─────────────────────────────────────────────────────
//
// Only what the mockup allows is listed: its sample content, its drawn pictures, and what a state needs a different way to
// be reached here. A difference in the design itself is not listed: it fails the run, and is the product's to fix.

const SAMPLE = "the mockup's sample content, not a difference in the design";
const PICTURES = "the mockup draws its pictures with CSS (.ph-in, no <img>, so no network); the editor shows the picture's own <img> (answered with a blank pixel here)";

export const ALLOW_ML: Allow[] = [
	// Shared with every group.
	{ kind: 'style', key: /./, mock: /rgb\(31, 47, 87\)/, ours: /rgb\(31, 58, 46\)/, reason: "the demo's own brand accent (its green) where the mockup has its sample navy: the accent's slots, which include .btn.ink and the on switch" },
	{ kind: 'style', key: /./, prop: /^box-shadow$/, mock: /oklab\(/, ours: /oklab\(/, reason: "an accent button's pressed edge is --edge-accent, a color-mix of the accent, which computes as oklab(…) from the mockup's navy and the demo's own green" },
	{ key: /rchip/, reason: "Recent is per browser (M3 Decision 20): a fresh browser lists only what it opened; the mockup's strip is a sample" },
	// The library takes the preview's place the way a flat collection's table does: the preview stays mounted under it, hidden.
	{ root: 'stage', kind: 'extra', key: /^\(root\) > div(\.boxed)?\.frame(\.on)?( > iframe)?$/, reason: "the preview stays mounted under the library, hidden (.stage.is-lib .frame { visibility: hidden }), as it does under a flat collection's table; the mockup's stage holds only the library" },
	{ key: /span\.(ph-in|in)\b|span\.ph-fade > span\.in|img\.ph-img/, reason: PICTURES },
	{ root: 'stage', kind: 'extra', key: /select\.ct-filter\.ct-order\.input$/, reason: "the Order select takes the collection table's own `.ct-order` (a max-width the mockup doesn't draw), so its key differs; its look is compared through the Show select, which has the same classes otherwise" },
	{ state: /^ml-(unused|confirm-several|bulk-result)$/, root: 'stage', key: /select\.ct-filter\.input$/, kind: 'missing', reason: "with the filter set the Show select takes the set wash (`.is-set`) and the Order select, keyed apart by `.ct-order`, is the plain one: the mockup's plain `select.ct-filter.input` key is the Order select there" },
	{ root: 'side', key: /div\.alt-used > (q|small)$/, reason: `${SAMPLE} (the mockup's picture has alt text; the demo's doesn't)` },
	{ root: 'side', key: /div\.file-acts > (button|a)\.btn\.ghost\.sm$/, reason: 'Open is a real link that opens the file in a new tab (<a href target=_blank>); the mockup draws a button' },
	{ root: 'side', key: /div\.uses > button\.drow > span\.meta(\.mono)?$/, reason: "the document's address sits in a .mono span inside .meta (MediaLevel.tsx, unchanged since the library's own level); the mockup puts .mono on the .meta itself" },
	// States reached another way.
	{ state: /^ml-refused-unsent$/, root: 'side', key: /^\(root\) > div\.side-body > div\.danger\.note$/, kind: 'extra', reason: "this tab really can't reach the server here (its writes are aborted, so it holds the unsent edits), so the sidebar's own offline note shows; the mockup's bar only says Keeping…" },
	{ state: /^ml-bulk-result$/, root: 'side', key: /sel-acts > button\.btn\.del\.sm( > svg\.i\.i-sm)?$|p\.del-why$|sel-list > button\.drow > span\.meta(\.used)?$/, reason: "after the delete the editor reads the listing again, so the two it kept now read Used (the server found them on a page): their Delete is off with its line under it; the mockup draws the listing as it was before" },
];
