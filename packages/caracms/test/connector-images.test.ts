// The connector's pictures: finding what the media library holds, seeing a small copy, and
// the one-time upload link (its page, its limits, its rules, what it can't do). In-process,
// on the in-memory media library (shared by the process: each test names its files apart).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { sniffImage } from '../src/editor/server/media/sniff.ts';
import { isResizable } from '../src/media.ts';
import { storeUpload } from '../src/editor/server/media/upload.ts';
import { images as imagesSide } from '../src/editor/server/media/handler.ts';
import { UPLOAD_LINK_FILES } from '../src/connector/upload-link.ts';
import { connectorWorld, pngOf, tool, type ConnectorWorld } from './helpers/connector-world.ts';
import type { CreateSite } from './helpers/create-site.ts';
import { makeMoveSite } from './helpers/move-site.ts';

const AOIFE = 'aoife@example.com';
const CIARAN = 'ciaran@example.com';

let s: CreateSite;
before(() => {
	s = makeMoveSite({ repoPath: 'starter' });
});
after(() => s.cleanup());

let colour = Math.floor(Math.random() * 15_000_000);
/** A picture no other test has sent: the library is the process's. */
const fresh = () => {
	colour += 1;
	return pngOf(2, 2, [(colour >> 16) & 255, (colour >> 8) & 255, colour & 255]);
};
const stamp = `${process.pid}${Date.now().toString(36)}`;
const wait = (ms = 12) => new Promise((resolve) => setTimeout(resolve, ms));

const send = (w: ConnectorWorld, link: string, body: Uint8Array, name: string, method = 'POST') => w.connector.upload(new Request(link, { method, body: new Uint8Array(body), headers: { 'x-caracms-file-name': name } }));
const linkFor = async (w: ConnectorWorld, key: string) => (await tool(w, key, 'caracms_upload_link')).value.link as string;

describe('finding and seeing (acceptance 42, 43)', () => {
	test('42: the model can list library images by part of a name, by who uploaded them, newest first', async () => {
		const w = await connectorWorld(s);
		const aoife = w.cloud.issue(AOIFE);
		const ciaran = w.cloud.issue(CIARAN);
		const mine = await linkFor(w, aoife);
		const his = await linkFor(w, ciaran);
		for (const [link, name] of [[mine, `tide-${stamp}-one.png`], [his, `tide-${stamp}-two.png`], [mine, `tide-${stamp}-three.png`], [mine, `harbour-${stamp}.png`]] as const) {
			assert.equal((await send(w, link, fresh(), name)).status, 201, name);
			await wait();
		}
		const byName = await tool(w, aoife, 'caracms_list_media', { query: `tide-${stamp}` });
		assert.deepEqual(byName.value.images.map((i: any) => i.name), [`tide-${stamp}-three.png`, `tide-${stamp}-two.png`, `tide-${stamp}-one.png`], 'part of a name, newest first');
		assert.equal(byName.value.total, 3);
		const byWho = await tool(w, aoife, 'caracms_list_media', { query: stamp, by: CIARAN });
		assert.deepEqual(byWho.value.images.map((i: any) => [i.name, i.uploaded_by]), [[`tide-${stamp}-two.png`, CIARAN]]);
		const both = await tool(w, aoife, 'caracms_list_media', { query: `tide-${stamp}`, by: AOIFE.toUpperCase() });
		assert.deepEqual(both.value.images.map((i: any) => i.name), [`tide-${stamp}-three.png`, `tide-${stamp}-one.png`], 'the address matches in any case');
		const limited = await tool(w, aoife, 'caracms_list_media', { query: stamp, limit: 2 });
		assert.equal(limited.value.images.length, 2);
		assert.equal(limited.value.total, 4);
		assert.match(byName.value.images[0].key, /^uploads\/[0-9a-f]{12}\/.+\.png$/);
		assert.deepEqual([byName.value.images[0].width, byName.value.images[0].height], [2, 2]);
	});

	test('43: seeing a picture answers with a copy asked of the image host at most 1,024 pixels on its longest side, never the original\'s bytes; an SVG or a PDF answers with its name and type only', async () => {
		const asked: string[] = [];
		const copy = Buffer.from('a small copy, not the original');
		const w = await connectorWorld(s, {
			mediaFetch: (async (input: RequestInfo | URL) => {
				asked.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
				return new Response(new Uint8Array(copy), { headers: { 'content-type': 'image/webp' } });
			}) as typeof fetch,
		});
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const original = pngOf(40, 30, [10, 120, 200]);
		const png = (await (await send(w, link, original, `view-${stamp}.png`)).json()) as { key: string };
		const seen = await tool(w, key, 'caracms_view_image', { key: png.key });
		assert.equal(seen.error, false, seen.text);
		const image = seen.content.find((c: any) => c.type === 'image');
		assert.equal(image.mimeType, 'image/webp');
		assert.equal(Buffer.from(image.data, 'base64').equals(copy), true, 'the host\'s copy');
		assert.equal(Buffer.from(image.data, 'base64').equals(original), false, 'not the original\'s bytes');
		assert.equal(asked.length, 1);
		const url = new URL(asked[0]!);
		assert.ok(url.href.includes('1024'), asked[0]);
		assert.match(url.href, /fit/);
		assert.doesNotMatch(url.href, /(?:^|[^0-9])(?:1025|2048|4096)(?:[^0-9]|$)/);
		assert.deepEqual(JSON.parse(seen.content[0].text), { key: png.key, name: `view-${stamp}.png`, original_width: 40, original_height: 30 });
		// JPEG and WebP are copied the same way; an SVG, a GIF or a PDF never reaches the host.
		for (const name of ['photo.jpg', 'photo.jpeg', 'photo.webp', 'photo.png']) assert.equal(isResizable(`uploads/0123456789ab/${name}`), true, name);
		const svg = (await (await send(w, link, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'), `mark-${stamp}.svg`)).json()) as { key: string };
		const shownSvg = await tool(w, key, 'caracms_view_image', { key: svg.key });
		assert.equal(shownSvg.value.shown, false);
		assert.equal(shownSvg.value.name, `mark-${stamp}.svg`);
		assert.match(shownSvg.value.note, /can't be shown/);
		assert.equal(shownSvg.content.some((c: any) => c.type === 'image'), false);
		// A PDF is in the library through the editor's own upload, not the link.
		const side = imagesSide({ site: s.site, store: w.ed.store, mode: 'live', person: { email: AOIFE }, env: { CARACMS_MEDIA: 'memory' }, production: false });
		assert.ok(!(side instanceof Response));
		const pdf = await storeUpload(side.library.bucket, { bytes: Buffer.from(`%PDF-1.4\n%${stamp}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`), name: `menu-${stamp}.pdf`, by: AOIFE });
		side.library.added(pdf.key, pdf.meta);
		const shownPdf = await tool(w, key, 'caracms_view_image', { key: pdf.key });
		assert.equal(shownPdf.value.shown, false);
		assert.match(shownPdf.value.note, /file, not a picture/);
		assert.equal(shownPdf.content.some((c: any) => c.type === 'image'), false);
		assert.equal(asked.length, 1, 'neither of them was sent to the image host');
		assert.equal((await tool(w, key, 'caracms_view_image', { key: '../etc/passwd' })).error, true);
		assert.equal((await tool(w, key, 'caracms_view_image', { key: 'uploads/ffffffffffff/none.png' })).error, true);
	});

	test('43b: when the image host cannot make the small copy (it fails, or answers 502), the model is told the image itself is fine, not that something broke', async () => {
		for (const mediaFetch of [(async () => { throw new TypeError('fetch failed'); }) as typeof fetch, (async () => new Response('bad gateway', { status: 502 })) as typeof fetch]) {
			const w = await connectorWorld(s, { mediaFetch });
			const key = w.cloud.issue(AOIFE);
			const link = await linkFor(w, key);
			const png = (await (await send(w, link, fresh(), `nocopy-${stamp}.png`)).json()) as { key: string };
			const seen = await tool(w, key, 'caracms_view_image', { key: png.key });
			assert.equal(seen.error, true);
			assert.match(seen.text, /fine and safe in the media library/);
			assert.match(seen.text, /small copy/);
			assert.match(seen.text, /Try again in a minute, or carry on without seeing it/);
			assert.doesNotMatch(seen.text, /didn't work|fetch failed|502/);
		}
	});
});

describe('the upload link (acceptance 44 to 50)', () => {
	test('44: a link takes files for 15 minutes and at most 50 files; after either limit it answers that the link has ended', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const first = await tool(w, key, 'caracms_upload_link');
		assert.match(first.value.takes, /Up to 50 images/);
		assert.equal(first.value.good_until, new Date(w.clock.t + 15 * 60_000).toISOString());
		const link = first.value.link as string;
		for (let i = 0; i < UPLOAD_LINK_FILES; i++) assert.equal((await send(w, link, fresh(), `fifty-${stamp}-${i}.png`)).status, 201, `file ${i + 1}`);
		const over = await send(w, link, fresh(), `fifty-${stamp}-extra.png`);
		assert.equal(over.status, 410);
		assert.match(((await over.json()) as { error: string }).error, /link has ended/);
		assert.equal((await w.connector.upload(new Request(link))).status, 410, 'the drop page says so too');
		// And by time.
		const timed = await linkFor(w, key);
		assert.equal((await send(w, timed, fresh(), `timed-${stamp}.png`)).status, 201);
		w.clock.t += 15 * 60_000 + 1000;
		assert.equal((await send(w, timed, fresh(), `timed-${stamp}-late.png`)).status, 410);
		assert.equal((await w.connector.upload(new Request(timed))).status, 410);
		// A made-up link was never one.
		assert.equal((await send(w, link.replace(/[^/]+$/, 'a'.repeat(43)), fresh(), 'x.png')).status, 410);
		assert.equal((await send(w, link.replace(/[^/]+$/, 'short'), fresh(), 'x.png')).status, 410);
	});

	test('45: a person opening the link in a browser gets a plain page to drop files on, with no sign-in, that shows each file\'s result', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const page = await w.connector.upload(new Request(link, { headers: {} }));
		assert.equal(page.status, 200);
		assert.match(page.headers.get('content-type') ?? '', /text\/html/);
		assert.equal(page.headers.get('x-robots-tag'), 'noindex');
		assert.equal(page.headers.get('location'), null, 'no sign-in');
		const html = await page.text();
		assert.match(html, /Drop images here/);
		assert.match(html, /<input id="pick" type="file" accept="image\/\*" multiple>/);
		assert.match(html, /In the library/, 'it reports each file as it goes');
		assert.match(html, /X-Caracms-File-Name/);
		assert.ok(html.includes('up to <span id="left">50</span> more'));
		assert.doesNotMatch(html, new RegExp(AOIFE.replace('.', '\\.')), "it doesn't say whose link it is");
		assert.doesNotMatch(html, /cek_/);
	});

	test('46: an agent sending a file with curl, as raw bytes with its name in a header, gets back the file\'s library entry', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const shown = (await tool(w, key, 'caracms_upload_link')).value;
		assert.match(shown.with_a_shell, /curl -X POST --data-binary @photo\.jpg -H "X-Caracms-File-Name: photo\.jpg"/);
		const r = await send(w, link, pngOf(3, 2, [5, 6, 7]), encodeURIComponent(`café ${stamp}.png`));
		assert.equal(r.status, 201);
		const entry = (await r.json()) as any;
		assert.equal(entry.kind, 'image');
		assert.match(entry.key, /^uploads\/[0-9a-f]{12}\//);
		assert.equal(entry.name, `café ${stamp}.png`);
		assert.deepEqual([entry.w, entry.h, entry.by], [3, 2, AOIFE]);
		assert.equal(entry.usedIn.length, 0);
	});

	test('47: every file obeys the upload route\'s rules (type from the bytes, 40 MB, 50 megapixels, the same bytes stored once), is recorded as uploaded by the key\'s person, and a file that is not an image is refused', async () => {
		const w = await connectorWorld(s);
		const tag = `r47${stamp}`;
		const key = w.cloud.issue(CIARAN);
		const link = await linkFor(w, key);
		// Type from the bytes, not the name.
		const disguised = await send(w, link, fresh(), `really-a-picture-${tag}.txt`);
		assert.equal(disguised.status, 201);
		assert.match(((await disguised.json()) as { key: string }).key, /\.png$/);
		assert.equal((await send(w, link, Buffer.from('just some words'), `picture-${tag}.png`)).status, 415, 'a name that says png does not make it one');
		assert.equal((await send(w, link, Buffer.from(`%PDF-1.4\n${tag}\n%%EOF\n`), `doc-${tag}.pdf`)).status, 415, 'a PDF is a file, and this link takes pictures');
		assert.equal((await send(w, link, Buffer.alloc(0), 'empty.png')).status, 415, 'an empty file is no picture');
		// 40 MB.
		const huge = Buffer.concat([pngOf(2, 2, [1, 1, 1]), Buffer.alloc(40_000_001)]);
		const tooLarge = await send(w, link, huge, `huge-${tag}.png`);
		assert.equal(tooLarge.status, 413);
		assert.equal(((await tooLarge.json()) as { code: string }).code, 'too-large');
		// 50 megapixels: a header that claims 8,000 by 8,000.
		const wide = pngOf(2, 2, [2, 2, 2], { w: 8000, h: 8000 });
		assert.equal(sniffImage(wide).ok, true, 'sanity: the header alone is what is read');
		const pixels = await send(w, link, wide, `wide-${tag}.png`);
		assert.equal(pixels.status, 422);
		assert.equal(((await pixels.json()) as { code: string }).code, 'too-many-pixels');
		// The same bytes are stored once.
		const bytes = fresh();
		const one = await send(w, link, bytes, `twice-${tag}-a.png`);
		const two = await send(w, link, bytes, `twice-${tag}-b.png`);
		assert.deepEqual([one.status, two.status], [201, 200]);
		const [a, b] = [(await one.json()) as { key: string; by: string }, (await two.json()) as { key: string }];
		assert.equal(a.key, b.key);
		assert.equal(a.by, CIARAN, "recorded as the key's person");
		const listed = await tool(w, key, 'caracms_list_media', { query: tag });
		assert.equal(listed.value.images.filter((i: any) => i.key === a.key).length, 1);
		// None of the refused ones is in the library, and none counted against the link.
		assert.deepEqual(listed.value.images.map((i: any) => i.uploaded_by).filter((by: string) => by !== CIARAN), []);
		const left = await w.connector.upload(new Request(link));
		assert.match(await left.text(), /<span id="left">47<\/span>/, 'three files were kept (the repeat counts as one); every refusal gave its place back');
	});

	test('48: the link can only add files: it cannot list, read, delete or change anything', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const stored = (await (await send(w, link, fresh(), `kept-${stamp}.png`)).json()) as { key: string };
		for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
			const r = await w.connector.upload(new Request(link, { method, ...(method === 'PUT' || method === 'PATCH' ? { body: 'x' } : {}) }));
			assert.equal(r.status, 405, method);
		}
		const page = await (await w.connector.upload(new Request(link))).text();
		assert.equal(page.includes(stored.key), false, 'the page lists nothing already in the library');
		assert.equal(page.includes(`kept-${stamp}`), false);
		for (const extra of [`${link}/list`, `${link}/${stored.key}`, `${link}?key=${encodeURIComponent(stored.key)}`.replace(/\?.*/, '')]) {
			const r = await w.connector.upload(new Request(extra, { method: 'DELETE' }));
			assert.ok([405, 410].includes(r.status), extra);
		}
		assert.equal((await tool(w, key, 'caracms_list_media', { query: `kept-${stamp}` })).value.total, 1, 'still there');
		// And it opens nothing of the connector's: the token is no key.
		const token = link.split('/').pop()!;
		const asKey = await w.connector.mcp(new Request(`${new URL(link).origin}/_caracms/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' }));
		assert.equal(asKey.status, 401);
	});

	test('49: the link stops working when its person is taken off the site\'s editors, and works from either of two servers running at once', async () => {
		const w = await connectorWorld(s);
		const second = w.another();
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		assert.equal((await send(w, link, fresh(), `first-${stamp}.png`)).status, 201);
		const viaSecond = await second.upload(new Request(link, { method: 'POST', body: new Uint8Array(fresh()), headers: { 'x-caracms-file-name': `second-${stamp}.png` } }));
		assert.equal(viaSecond.status, 201, 'a link made by one server is taken by the other');
		assert.match(await (await second.upload(new Request(link))).text(), /<span id="left">48<\/span>/, 'and its count is shared');
		w.allow.splice(w.allow.indexOf(AOIFE), 1);
		assert.equal((await send(w, link, fresh(), `third-${stamp}.png`)).status, 410);
		assert.equal((await second.upload(new Request(link, { method: 'POST', body: new Uint8Array(fresh()), headers: { 'x-caracms-file-name': `fourth-${stamp}.png` } }))).status, 410);
		assert.equal((await w.connector.upload(new Request(link))).status, 410, 'the page too');
		w.allow.push(AOIFE);
		assert.equal((await send(w, link, fresh(), `fifth-${stamp}.png`)).status, 201, 'put back, the same link works again');
	});

	test('50: no more than two files from one link are taken in at the same moment; a third is told to try again', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const token = link.split('/').pop()!;
		const places = w.connector.uploads;
		const a = await places.enter(token);
		const b = await places.enter(token);
		assert.ok(typeof a === 'object' && typeof b === 'object');
		assert.equal(await places.enter(token), 'busy', 'the third');
		const refused = await send(w, link, fresh(), `busy-${stamp}.png`);
		assert.equal(refused.status, 429);
		assert.equal(refused.headers.get('retry-after'), '2');
		assert.match(((await refused.json()) as { error: string }).error, /Two files are already arriving/);
		// One finishes, and the next one is taken.
		await (a as { done(kept: boolean): Promise<void> }).done(true);
		assert.equal((await send(w, link, fresh(), `busy-${stamp}-again.png`)).status, 201);
		await (b as { done(kept: boolean): Promise<void> }).done(false);
		// A refused one gave its place back and its count.
		assert.match(await (await w.connector.upload(new Request(link))).text(), /<span id="left">48<\/span>/);
		// A burst of five at once: each is taken or told to try again, none is lost or half taken.
		const burst = await Promise.all(Array.from({ length: 5 }, (_, i) => send(w, link, fresh(), `burst-${stamp}-${i}.png`)));
		const statuses = burst.map((r) => r.status);
		assert.ok(statuses.every((st) => st === 201 || st === 429), statuses.join());
	});

	test('50b: three files arriving at the very same instant: two are taken in, only the third is told to try again', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const link = await linkFor(w, key);
		const token = link.split('/').pop()!;
		const places = w.connector.uploads;
		const [a, b, c] = await Promise.all([places.enter(token), places.enter(token), places.enter(token)]);
		const taken = [a, b, c].filter((x) => typeof x === 'object');
		assert.equal(taken.length, 2, JSON.stringify([a, b, c].map((x) => (typeof x === 'object' ? 'in' : x))));
		assert.deepEqual([a, b, c].filter((x) => typeof x === 'string'), ['busy']);
		for (const t of taken) await (t as { done(kept: boolean): Promise<void> }).done(false);
		assert.equal(typeof (await places.enter(token)), 'object', 'and the places were given back');
	});
});
