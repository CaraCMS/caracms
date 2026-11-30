// Media library Delete, the editor's route (`POST /_caracms/media/delete`) called directly on the
// in-memory bucket (CARACMS_MEDIA=memory) and, for the refusal in local mode on a real bucket,
// an S3 bucket behind a stubbed fetch: media library checks 17, 19, 20, 22c, 23, 25, 25b, 26, 27, 28,
// 29, 29a, 30 and 34a (and 34, the CLI's lack of a delete). The live-mode checks (21, 22, 22a, 22b)
// are in media-delete-live.test.ts; the bucket makes and the library's caches in media-delete-bucket.test.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDraftsStore, PublishedUnknown, type DraftsStore } from '../src/editor/server/drafts-store.ts';
import type { MediaContext } from '../src/editor/server/media/handler.ts';
import { memoryMedia } from '../src/editor/server/media/memory.ts';
import { DELETE_LOCAL_MESSAGE, MEDIA_NAME_HEADER, type MediaDeleteRefusal, type MediaImagesResponse, type MediaUploadResponse } from '../src/editor/types.ts';
import { fileAddress } from '../src/files.ts';
import { handleFileRequest } from '../src/files-route.ts';
import { memoryLimiter } from '../src/forms/rate-limit.ts';
import { filesSource } from '../src/content.ts';
import {
	A,
	B,
	C,
	call,
	D,
	deleteLines,
	deleteRequest,
	E,
	F,
	getRequest,
	MEMORY,
	MENU,
	ORIGIN,
	RATE,
	root,
	site,
	type DeleteAnswer,
} from './helpers/media-delete-site.ts';

const mem = memoryMedia();
beforeEach(() => mem.reset());

let log: string[] = [];
beforeEach(() => {
	log = [];
});

const local = (extra: Partial<MediaContext> = {}): MediaContext => ({ site, store: localDraftsStore(site), mode: 'local', person: null, env: MEMORY, production: false, log: (l) => log.push(l), ...extra });
const aoife = { email: 'aoife@example.com', name: 'Aoife' };

const seedAll = () => {
	for (const key of [A, B, C, D, E, F]) mem.bucket.seed(key, { w: 10, h: 10 });
	mem.bucket.seed(RATE, { name: 'Rates.pdf' }, new TextEncoder().encode('%PDF-1.7\n'));
	mem.bucket.seed(MENU, { name: 'Menu.pdf' }, new TextEncoder().encode('%PDF-1.7\n'));
};
const deleteCalls = () => mem.bucket.calls.filter((c) => c.startsWith('delete:'));
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A JPEG header (no pixels: the server never decodes), a comment byte to vary the bytes. */
function jpeg(w: number, h: number, salt = 0): Uint8Array {
	return Uint8Array.from([0xff, 0xd8, 0xff, 0xfe, 0, 3, salt & 0xff, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}
const upload = (bytes: Uint8Array, name: string) =>
	new Request(`${ORIGIN}/_caracms/media/upload`, { method: 'POST', headers: { origin: ORIGIN, [MEDIA_NAME_HEADER]: encodeURIComponent(name), 'content-type': 'image/jpeg' }, body: bytes as BodyInit });

describe('the listing says what can be deleted (media library Decisions 12a, 16a)', () => {
	test('in-memory media: canDelete is true, an upload-shaped key is deletable and an odd one is not', async () => {
		seedAll();
		mem.bucket.seed('uploads/old-import/photo.jpg', { w: 1, h: 1 });
		mem.bucket.seed('uploads/AAAAAAAAAAAA/upper.jpg', { w: 1, h: 1 });
		const r = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.equal(r.status, 200);
		assert.equal(r.body.canDelete, true);
		const byKey = new Map([...r.body.images, ...r.body.files].map((e) => [e.key, e.deletable]));
		assert.equal(byKey.get(A), true);
		assert.equal(byKey.get(RATE), true, 'a file too');
		assert.equal(byKey.get('uploads/old-import/photo.jpg'), false, 'check 25b: it lists, with no Delete');
		assert.equal(byKey.get('uploads/AAAAAAAAAAAA/upper.jpg'), false);
	});
});

describe('Delete on an unused key (check 17)', () => {
	test('it is gone from the bucket and from a fresh listing by the same server, which had listed it before', async () => {
		seedAll();
		const before = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.ok(before.body.images.some((i) => i.key === C));
		const r = await call<DeleteAnswer>(deleteRequest([C]), local());
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual(r.body, { deleted: [C], kept: [] });
		assert.equal(mem.bucket.objects.has(C), false);
		assert.deepEqual(deleteCalls(), [`delete:${C}`]);
		const after = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.equal(after.body.images.some((i) => i.key === C), false, 'the listing was kept for 60 s, and a delete expires it');
		assert.ok(after.body.images.some((i) => i.key === A), 'what stays still lists');
		assert.equal(r.res.headers.get('cache-control'), 'private, no-store');
	});
});

describe('the same bytes again after a delete (check 19)', () => {
	test('stored again, under the same key when the name is the same', async () => {
		const bytes = jpeg(640, 480, 7);
		const first = await call<MediaUploadResponse>(upload(bytes, 'Harbour Wall.jpg'), local());
		assert.equal(first.status, 201);
		const key = first.body.image.key;
		assert.equal(key, `uploads/${sha256(bytes).slice(0, 12)}/harbour-wall.jpg`);
		const gone = await call<DeleteAnswer>(deleteRequest([key]), local());
		assert.deepEqual(gone.body.deleted, [key]);
		assert.equal(mem.bucket.objects.has(key), false);
		const again = await call<MediaUploadResponse>(upload(bytes, 'Harbour Wall.jpg'), local());
		assert.equal(again.status, 201, 'written again, not "already there"');
		assert.equal(again.body.created, true);
		assert.equal(again.body.image.key, key);
		assert.ok(mem.bucket.objects.has(key));
		// And the library lists it once more (its metadata was forgotten, then read afresh).
		const listed = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.ok(listed.body.images.some((i) => i.key === key));
	});
});

describe('a key something uses is refused by the server (checks 20, 23)', () => {
	test('an image on a page: kept as used, naming the documents; the bucket is never asked', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([B]), local());
		assert.equal(r.status, 200);
		assert.deepEqual(r.body.deleted, []);
		assert.equal(r.body.kept.length, 1);
		const kept = r.body.kept[0]!;
		assert.equal(kept.key, B);
		assert.equal(kept.reason, 'used');
		assert.deepEqual(kept.usedIn?.map((u) => `${u.collection}/${u.path}`).sort(), ['case-studies/kiln', 'pages/about']);
		assert.match(kept.message, /^Still used on /);
		assert.match(kept.message, /About/);
		assert.equal(mem.bucket.objects.has(B), true);
		assert.deepEqual(deleteCalls(), []);
	});

	test('a file a page links to is used too', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([RATE]), local());
		assert.deepEqual(r.body.deleted, []);
		assert.equal(r.body.kept[0]!.reason, 'used');
		assert.deepEqual(r.body.kept[0]!.usedIn?.map((u) => u.title), ['Home']);
		assert.equal(mem.bucket.objects.has(RATE), true);
	});

	test('the listing agrees: the same keys show their documents in usedIn', async () => {
		seedAll();
		const r = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.deepEqual(r.body.images.find((i) => i.key === A)!.usedIn.map((u) => u.title), ['Home']);
		assert.deepEqual(r.body.images.find((i) => i.key === C)!.usedIn, []);
	});
});

describe('a bulk delete judges each key on its own (check 25)', () => {
	test('five keys, two used: three deleted in one bucket call, two kept with their reasons', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([A, C, B, D, E]), local());
		assert.equal(r.status, 200);
		assert.deepEqual([...r.body.deleted].sort(), [C, D, E]);
		assert.deepEqual(
			r.body.kept.map((k) => [k.key, k.reason]).sort(),
			[
				[A, 'used'],
				[B, 'used'],
			],
		);
		assert.match(r.body.kept.find((k) => k.key === A)!.message, /Still used on Home\./);
		assert.deepEqual(deleteCalls(), [`delete:${C},${D},${E}`], 'one call, with only the three');
		for (const key of [A, B]) assert.ok(mem.bucket.objects.has(key), key);
		for (const key of [C, D, E]) assert.equal(mem.bucket.objects.has(key), false, key);
		// Each key is in exactly one list.
		assert.equal(new Set([...r.body.deleted, ...r.body.kept.map((k) => k.key)]).size, 5);
	});

	test('the same key twice in a request counts once', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([C, C, A, A]), local());
		assert.deepEqual(r.body.deleted, [C]);
		assert.deepEqual(r.body.kept.map((k) => k.key), [A]);
		assert.deepEqual(deleteCalls(), [`delete:${C}`]);
	});

	test('a request of 100 keys goes through the bucket in one call', async () => {
		const keys = Array.from({ length: 100 }, (_, i) => `uploads/${i.toString(16).padStart(12, '0')}/n${i}.jpg`);
		for (const key of keys) mem.bucket.seed(key, { w: 1, h: 1 });
		const r = await call<DeleteAnswer>(deleteRequest(keys), local());
		assert.equal(r.body.deleted.length, 100);
		assert.equal(deleteCalls().length, 1);
		assert.equal(mem.bucket.objects.size, 0);
	});
});

describe('a key that is not the upload shape (checks 25b, 27)', () => {
	const ODD = ['uploads/old-import/photo.jpg', 'uploads/AAAAAAAAAAAA/upper.jpg', 'uploads/../x', 'sites/abc/uploads/aaaaaaaaaaaa/harbour.jpg', 'pbReady0001', 'uploads/aaaaaaaaaaaa/a%2Fb.jpg', 'uploads/aaaaaaaaaaaa/.hidden.jpg'];

	test('selected among others: the others go, the odd ones are kept as odd-key, and the bucket never hears of them', async () => {
		seedAll();
		mem.bucket.seed('uploads/old-import/photo.jpg', { w: 1, h: 1 });
		const r = await call<DeleteAnswer>(deleteRequest([C, 'uploads/old-import/photo.jpg', D]), local());
		assert.deepEqual([...r.body.deleted].sort(), [C, D]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [['uploads/old-import/photo.jpg', 'odd-key']]);
		assert.match(r.body.kept[0]!.message, /wasn't uploaded through the library/);
		assert.deepEqual(deleteCalls(), [`delete:${C},${D}`]);
		assert.ok(mem.bucket.objects.has('uploads/old-import/photo.jpg'));
	});

	test('alone, each is answered as kept without any bucket call (and without reading where things are used)', async () => {
		seedAll();
		mem.bucket.calls.length = 0;
		const r = await call<DeleteAnswer>(deleteRequest(ODD), local());
		assert.equal(r.status, 200);
		assert.deepEqual(r.body.deleted, []);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), ODD.map((k) => [k, 'odd-key']));
		assert.deepEqual(mem.bucket.calls, []);
		assert.equal(deleteLines(log).length, 1);
	});

	test('a request refused whole (an empty list, too many keys, not strings, not JSON) never reaches the bucket', async () => {
		seedAll();
		mem.bucket.calls.length = 0;
		for (const keys of [[], Array.from({ length: 101 }, (_, i) => `uploads/${i.toString(16).padStart(12, '0')}/n.jpg`), [C, 7], 'uploads/cccccccccccc/spare.jpg', null]) {
			const r = await call<{ error: string }>(deleteRequest(keys), local());
			assert.equal(r.status, 400, JSON.stringify(keys).slice(0, 40));
			assert.match(r.body.error, /1 to 100 keys/);
		}
		assert.equal((await call(deleteRequest(null, { body: 'not json' }), local())).status, 400);
		assert.equal((await call(deleteRequest(null, { contentType: 'text/plain', body: '{"keys":[]}' }), local())).status, 415);
		assert.deepEqual(mem.bucket.calls, []);
		assert.ok(mem.bucket.objects.has(C));
	});

	test('another origin (or a cross-site fetch) is refused (403) before the bucket is called; a GET is a 405', async () => {
		seedAll();
		mem.bucket.calls.length = 0;
		const cross = await call<{ error: string }>(deleteRequest([C], { origin: 'https://evil.test' }), local());
		assert.equal(cross.status, 403);
		assert.ok(cross.body.error);
		const crossSite = new Request(`${ORIGIN}/_caracms/media/delete`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body: JSON.stringify({ keys: [C] }) });
		assert.equal((await call(crossSite, local())).status, 403);
		assert.equal((await call(deleteRequest([C], { method: 'GET' }), local())).status, 405);
		assert.deepEqual(mem.bucket.calls, []);
		assert.ok(mem.bucket.objects.has(C));
	});
});

describe('signed out in live mode (check 26)', () => {
	test('401, and nothing is removed or even looked up', async () => {
		seedAll();
		mem.bucket.calls.length = 0;
		const r = await call<{ code: string }>(deleteRequest([C]), local({ mode: 'live', person: null }));
		assert.equal(r.status, 401);
		assert.equal(r.body.code, 'signed-out');
		assert.deepEqual(mem.bucket.calls, []);
		assert.ok(mem.bucket.objects.has(C));
		assert.deepEqual(deleteLines(log), []);
	});
});

describe('a key that is already gone (check 28)', () => {
	test('answers as deleted, not as an error', async () => {
		const r = await call<DeleteAnswer>(deleteRequest([C]), local());
		assert.equal(r.status, 200);
		assert.deepEqual(r.body, { deleted: [C], kept: [] });
	});
});

describe('the bucket cannot be reached, or times out (check 29)', () => {
	test('unreachable: 502 try-again, nothing reported as deleted, and the key is still listed', async () => {
		seedAll();
		await call(getRequest('images'), local());
		mem.bucket.failDelete = 'unreachable';
		const r = await call<MediaDeleteRefusal & { deleted?: unknown }>(deleteRequest([C, D]), local());
		assert.equal(r.status, 502);
		assert.equal(r.body.code, 'try-again');
		assert.match(r.body.error, /Try again in a moment/);
		assert.equal(r.body.deleted, undefined);
		assert.ok(mem.bucket.objects.has(C) && mem.bucket.objects.has(D));
		const listed = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.ok(listed.body.images.some((i) => i.key === C), 'the bucket kept it, so the listing does');
		assert.deepEqual(deleteLines(log).filter((l) => /: deleted /.test(l)), [], 'no "deleted" line is written when nothing is known to have gone');
		assert.ok(log.some((l) => l.includes('the bucket wasn\'t reached')));
	});

	test('the answer is lost on the way back (it did go): 502 try-again, and the next listing shows the key gone', async () => {
		seedAll();
		await call(getRequest('images'), local());
		mem.bucket.failDelete = 'timeout-after';
		const r = await call<MediaDeleteRefusal>(deleteRequest([C]), local());
		assert.equal(r.status, 502);
		assert.equal(r.body.code, 'try-again');
		assert.equal(mem.bucket.objects.has(C), false);
		const listed = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.equal(listed.body.images.some((i) => i.key === C), false, 'the bucket\'s truth');
		// Asking again finds it gone: deleted, not an error (check 28).
		const again = await call<DeleteAnswer>(deleteRequest([C]), local());
		assert.deepEqual(again.body.deleted, [C]);
	});

	test('the bucket keeps some of them: those come back kept with reason bucket, the others deleted', async () => {
		seedAll();
		mem.bucket.failDelete = [D];
		const r = await call<DeleteAnswer>(deleteRequest([C, D, E]), local());
		assert.equal(r.status, 200);
		assert.deepEqual([...r.body.deleted].sort(), [C, E]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[D, 'bucket']]);
		assert.match(r.body.kept[0]!.message, /Try again in a moment/);
		assert.ok(mem.bucket.objects.has(D));
	});
});

describe('two requests for the same key at once (check 29a)', () => {
	test('make one bucket call; both are told it went', async () => {
		seedAll();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = mem.bucket.delete.bind(mem.bucket);
		let asked = 0;
		mem.bucket.delete = async (keys) => {
			asked++;
			await gate;
			return original(keys);
		};
		try {
			const first = call<DeleteAnswer>(deleteRequest([C]), local());
			// Let the first get to the bucket, and the second past its own checks to the wait.
			while (asked === 0) await new Promise((r) => setTimeout(r, 5));
			const second = call<DeleteAnswer>(deleteRequest([C]), local());
			await new Promise((r) => setTimeout(r, 100));
			release();
			const [one, two] = await Promise.all([first, second]);
			assert.deepEqual(one.body, { deleted: [C], kept: [] });
			assert.deepEqual(two.body, { deleted: [C], kept: [] });
			assert.equal(asked, 1, 'one call to the bucket');
		} finally {
			release();
			mem.bucket.delete = original;
		}
	});
});

describe('a file (check 30)', () => {
	const get = (path: string) => handleFileRequest(new Request(`http://site.test${path}`), { env: MEMORY, production: false, limiter: memoryLimiter({ max: 1_000_000 }), log: () => {} });

	test('an unused file is deleted, and its address answers 404 from the site\'s server afterwards', async () => {
		seedAll();
		const address = fileAddress(MENU);
		assert.equal((await get(address)).status, 200, 'it served before');
		const listed = await call<MediaImagesResponse>(getRequest('images'), local());
		const entry = listed.body.files.find((f) => f.key === MENU)!;
		assert.equal(entry.deletable, true);
		assert.deepEqual(entry.usedIn, []);
		const r = await call<DeleteAnswer>(deleteRequest([MENU]), local());
		assert.deepEqual(r.body, { deleted: [MENU], kept: [] });
		const res = await get(address);
		assert.equal(res.status, 404);
		assert.equal(await res.text(), 'Not found.\n');
	});

	test('a file with a link to it is refused, and still served', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([RATE]), local());
		assert.equal(r.body.kept[0]!.reason, 'used');
		assert.equal((await get(fileAddress(RATE))).status, 200);
	});
});

describe('local mode on a real bucket (check 22c)', () => {
	const S3 = { CARACMS_MEDIA_URL: 'https://img.example.com', IMGPROXY_KEY: 'aa', IMGPROXY_SALT: 'bb', S3_BUCKET: 'delete-route', S3_ENDPOINT: 'https://s3.example.com', S3_REGION: 'ams', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' };
	const seen: string[] = [];
	const stub: typeof fetch = async (input, init) => {
		const request = input instanceof Request ? input : new Request(input, init);
		seen.push(`${request.method} ${new URL(request.url).pathname}`);
		return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { status: 200 });
	};
	const ctx = () => local({ env: S3, fetch: stub });

	test('the listing says canDelete: false, and the route refuses with 403 local and the sentence; nothing is sent to the bucket', async () => {
		seen.length = 0;
		const listed = await call<MediaImagesResponse>(getRequest('images'), ctx());
		assert.equal(listed.status, 200, JSON.stringify(listed.body));
		assert.equal(listed.body.canDelete, false);
		const requestsToList = seen.length;
		const r = await call<MediaDeleteRefusal>(deleteRequest([C]), ctx());
		assert.equal(r.status, 403);
		assert.equal(r.body.code, 'local');
		assert.equal(r.body.error, DELETE_LOCAL_MESSAGE);
		assert.equal(r.body.error, 'Delete works in the live editor.');
		assert.equal(seen.length, requestsToList, 'not even a read');
		assert.ok(!seen.some((s) => s.startsWith('DELETE')));
		assert.deepEqual(deleteLines(log), []);
	});

	test('an empty body is refused as local too (the mode is checked before the body)', async () => {
		const r = await call<MediaDeleteRefusal>(deleteRequest([]), ctx());
		assert.equal(r.status, 403);
		assert.equal(r.body.code, 'local');
	});

	test('on in-memory media, local mode deletes (and says it can)', async () => {
		seedAll();
		const listed = await call<MediaImagesResponse>(getRequest('images'), local());
		assert.equal(listed.body.canDelete, true);
		const r = await call<DeleteAnswer>(deleteRequest([C]), local());
		assert.deepEqual(r.body.deleted, [C]);
	});

	test('live mode on a real bucket can delete: the listing says so', async () => {
		const listed = await call<MediaImagesResponse>(getRequest('images'), local({ env: S3, fetch: stub, mode: 'live', person: aoife }));
		assert.equal(listed.body.canDelete, true);
	});
});

describe('where things are used cannot be known: nothing is removed (check 22b, route side)', () => {
	/** A live-mode store over the site's own files, with `published` of the test's choosing. */
	const storeWith = (published: DraftsStore['published'], source?: DraftsStore['source']): DraftsStore => {
		const base = localDraftsStore(site);
		return { ...base, published, ...(source ? { source } : {}) };
	};
	const ctx = (store: DraftsStore) => local({ mode: 'live', person: aoife, store });
	/** A readable published copy with nothing in it. */
	const emptyMain = async () => filesSource(root, () => new Map());
	const refused = async (store: DraftsStore) => {
		seedAll();
		mem.bucket.calls.length = 0;
		const r = await call<MediaDeleteRefusal>(deleteRequest([C, D]), ctx(store));
		assert.equal(r.status, 503);
		assert.equal(r.body.code, 'try-again');
		assert.equal(r.body.error, "Couldn't check where these are used just now, so nothing was deleted. Try again in a moment.");
		assert.deepEqual(deleteCalls(), []);
		assert.ok(mem.bucket.objects.has(C) && mem.bucket.objects.has(D));
		assert.ok(log.some((l) => l.includes('refused, nothing removed')), log.join('\n'));
		assert.deepEqual(deleteLines(log).filter((l) => l.includes(': deleted')), []);
	};
	test('the compare with main is unavailable (the store says it cannot tell)', async () => {
		await refused(storeWith(async () => Promise.reject(new PublishedUnknown('there is no compare with main'))));
	});

	test('a document on the published side is not JSON', async () => {
		await refused(storeWith(async () => filesSource(root, () => new Map([['content/pages/broken.json', '{not json']]))));
	});

	test('a document on the drafts side is not JSON', async () => {
		const broken = filesSource(root, () => new Map([['content/pages/broken.json', '{"title": ']]));
		await refused(storeWith(emptyMain, async () => broken));
	});

	test('a document that cannot be read on either side', async () => {
		const unreadable = { ...filesSource(root, () => new Map([['content/pages/gone.json', '{}']])), readText: async () => Promise.reject(new Error('EIO')) };
		await refused(storeWith(async () => unreadable as never));
		await refused(storeWith(emptyMain, async () => unreadable as never));
	});

	test('a source whose folder cannot be listed', async () => {
		const broken = { ...filesSource(root, () => new Map()), listJson: async () => Promise.reject(new Error('EIO')) };
		await refused(storeWith(async () => broken as never));
	});

	test('in live mode, no published copy at all (null): refused', async () => {
		await refused(storeWith(async () => null));
	});

	test('in local mode, published null (the local store has none) and everything readable: the same request goes through', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([C, D]), local({ store: storeWith(async () => null) }));
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual([...r.body.deleted].sort(), [C, D]);
	});

	test('in live mode, a readable published copy and readable drafts: the same request goes through', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest([C, D]), ctx(storeWith(emptyMain)));
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual([...r.body.deleted].sort(), [C, D]);
	});

	test('an odd key alone is answered before anything is read, so an unreadable published copy does not matter', async () => {
		seedAll();
		const r = await call<DeleteAnswer>(deleteRequest(['uploads/../x']), ctx(storeWith(async () => Promise.reject(new PublishedUnknown('no')))));
		assert.equal(r.status, 200);
		assert.equal(r.body.kept[0]!.reason, 'odd-key');
	});
});

describe('a document still on the published copy keeps its image (check 21, route side, with a stubbed published copy)', () => {
	test('drafts do not use it but the published copy does: kept as published, naming the document', async () => {
		seedAll();
		const store: DraftsStore = {
			...localDraftsStore(site),
			published: async () => filesSource(root, () => new Map([['content/pages/index.json', JSON.stringify({ title: 'Home', blocks: [{ type: 'hero', heading: 'Hi', media: { key: C, alt: 'Old' } }] })]])),
		};
		// The disk copy is the drafts here, and it doesn't name C.
		const r = await call<DeleteAnswer>(deleteRequest([C, D]), local({ mode: 'live', person: aoife, store }));
		assert.deepEqual(r.body.deleted, [D]);
		assert.equal(r.body.kept.length, 1);
		assert.equal(r.body.kept[0]!.key, C);
		assert.equal(r.body.kept[0]!.reason, 'published');
		assert.match(r.body.kept[0]!.message, /^Still on the published site, on Home\. Publish first, then delete it\.$/);
		assert.deepEqual(r.body.kept[0]!.usedIn?.map((u) => u.title), ['Home']);
		assert.ok(mem.bucket.objects.has(C));
	});
});

describe('one log line per delete (check 34a)', () => {
	test('who asked, what went and what was kept with why; local mode says local', async () => {
		seedAll();
		await call(deleteRequest([A, C]), local());
		const lines = deleteLines(log);
		assert.equal(lines.length, 1);
		assert.equal(lines[0], `[caracms] media delete by local: deleted ${C}; kept ${A} (used)`);
	});

	test('live mode names the signed-in address; two requests leave two lines', async () => {
		seedAll();
		// Live mode needs a published copy: the site's own files stand in for `main`.
		const base = localDraftsStore(site);
		const store: DraftsStore = { ...base, published: () => base.source() };
		await call(deleteRequest([D]), local({ mode: 'live', person: aoife, store }));
		await call(deleteRequest(['uploads/../x']), local({ mode: 'live', person: aoife, store }));
		const lines = deleteLines(log);
		assert.equal(lines.length, 2);
		assert.equal(lines[0], `[caracms] media delete by aoife@example.com: deleted ${D}`);
		assert.match(lines[1]!, /^\[caracms\] media delete by aoife@example\.com: asked 1, deleted none; kept uploads\/\.\.\/x \(odd-key\)$/);
	});
});

describe('the CLI has no delete (check 34)', () => {
	test('`caracms media` knows push and import; delete, remove and rm are unknown commands, and nothing in it sends a DELETE', async () => {
		const path = fileURLToPath(new URL('../bin/media.mjs', import.meta.url));
		const source = readFileSync(path, 'utf8');
		const { run } = (await import(path)) as { run: (argv: string[], io?: Record<string, unknown>) => Promise<number> };
		const sink = (lines: string[]) => ({ write: (s: string) => void lines.push(s) });
		for (const sub of ['delete', 'remove', 'rm', 'prune']) {
			const out: string[] = [];
			const err: string[] = [];
			const code = await run([sub, 'uploads/aaaaaaaaaaaa/harbour.jpg'], { env: {}, cwd: root, stdout: sink(out), stderr: sink(err) });
			assert.equal(code, 2, sub);
			assert.ok(err.join('').includes(`Unknown media command: ${sub}`), sub);
		}
		const help: string[] = [];
		await run(['help'], { env: {}, stdout: sink(help), stderr: sink([]) });
		assert.doesNotMatch(help.join(''), /delet|remov/i);
		assert.doesNotMatch(source, /method:\s*['"]DELETE['"]|\.delete\(/);
		assert.match(source, /Only GET \(a listing\), HEAD and PUT: nothing here deletes/);
		for (const known of ['push', 'import']) {
			const err: string[] = [];
			await run([known, '--no-such-flag'], { env: {}, cwd: root, stdout: sink([]), stderr: sink(err) });
			assert.ok(err.join('').includes('Unknown option'), `${known} is a command`);
		}
	});
});
