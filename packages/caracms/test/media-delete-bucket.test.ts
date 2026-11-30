// Media library Delete, below the route: the key rule (Decision 16a), the bucket seam's `delete` in the S3 and
// in-memory makes (Decision 17; the cloud's is in cloud-media.test.ts, against its fake cloud) and the
// library's caches around it (Decision 17a): checks 17 (the library's part), 28, 29, 29a and 29b.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BucketError, MemoryBucket, s3Bucket, type Bucket } from '../src/editor/server/media/bucket.ts';
import { deletableKey, Library, LISTING_TTL_MS, type MediaUses } from '../src/editor/server/media/library.ts';
import { MEMORY_MEDIA } from '../src/media.ts';
import { A, B, C, D, E } from './helpers/media-delete-site.ts';

const NO_USES: MediaUses = { images: new Map(), clips: new Map(), files: new Map() };
const meta = (extra: Record<string, unknown> = {}) => ({ w: 1, h: 1, name: 'a.jpg', by: null, contentType: 'image/jpeg', lastModified: '2026-11-30T10:00:00.000Z', size: 3, ...extra });

describe('deletableKey: the upload shape, as CaraCMS Cloud has it (media library Decision 16a)', () => {
	test('an upload\'s own key', () => {
		for (const key of ['uploads/0123456789ab/harbour-wall.jpg', 'uploads/aaaaaaaaaaaa/rates.pdf', 'uploads/aaaaaaaaaaaa/a.b.c.png', 'uploads/aaaaaaaaaaaa/mark.svg', 'uploads/aaaaaaaaaaaa/x.heic', 'uploads/aaaaaaaaaaaa/xxxxxxxx.12345678']) {
			assert.equal(deletableKey(key), true, key);
		}
		assert.equal(deletableKey(`uploads/aaaaaaaaaaaa/${'n'.repeat(200)}.jpg`), true, 'a 200-character name');
	});

	test('anything else is not', () => {
		const refused: [string, string][] = [
			['uploads/../x', 'a parent segment'],
			['uploads/aaaaaaaaaaaa/../x.jpg', 'a parent segment inside'],
			['sites/abc/uploads/aaaaaaaaaaaa/harbour.jpg', 'a sites/ prefix'],
			['/uploads/aaaaaaaaaaaa/harbour.jpg', 'a leading slash'],
			['uploads/AAAAAAAAAAAA/harbour.jpg', 'upper-case hex'],
			['uploads/aaaaaaaaaaa/harbour.jpg', 'eleven hex'],
			['uploads/aaaaaaaaaaaaa/harbour.jpg', 'thirteen hex'],
			['uploads/gggggggggggg/harbour.jpg', 'not hex'],
			['uploads/aaaaaaaaaaaa/harbour', 'no extension'],
			['uploads/aaaaaaaaaaaa/harbour.', 'an empty extension'],
			['uploads/aaaaaaaaaaaa/harbour.abcdefghi', 'a 9-letter extension'],
			['uploads/aaaaaaaaaaaa/harbour.JPG', 'an upper-case extension'],
			['uploads/aaaaaaaaaaaa/my harbour.jpg', 'a space in the name'],
			['uploads/aaaaaaaaaaaa/my\tharbour.jpg', 'a tab in the name'],
			['uploads/aaaaaaaaaaaa/my harbour.jpg', 'a no-break space in the name'],
			['uploads/aaaaaaaaaaaa/.hidden.jpg', 'a leading dot'],
			['uploads/aaaaaaaaaaaa/.jpg', 'a name that is only a dot'],
			['uploads/aaaaaaaaaaaa/a%2Fb.jpg', 'a percent sign'],
			['uploads/aaaaaaaaaaaa/a\\b.jpg', 'a backslash'],
			['uploads/aaaaaaaaaaaa/a\u0000b.jpg', 'a control character'],
			['uploads/aaaaaaaaaaaa/a\u007fb.jpg', 'DEL'],
			['uploads/aaaaaaaaaaaa/a/b.jpg', 'a slash in the name'],
			['uploads/aaaaaaaaaaaa/', 'no name'],
			['uploads/aaaaaaaaaaaa', 'no name or slash'],
			['uploads/old-import/photo.jpg', 'a hash that is not hex'],
			['', 'empty'],
			['pbReady0001', 'a clip\'s playback id'],
			[`uploads/aaaaaaaaaaaa/${'n'.repeat(201)}.jpg`, 'a 201-character name'],
		];
		for (const [key, why] of refused) assert.equal(deletableKey(key), false, `${why}: ${JSON.stringify(key)}`);
	});

	test('the name is counted in characters, not bytes', () => {
		assert.equal(deletableKey(`uploads/aaaaaaaaaaaa/${'é'.repeat(200)}.jpg`), true);
		assert.equal(deletableKey(`uploads/aaaaaaaaaaaa/${'é'.repeat(201)}.jpg`), false);
	});
});

describe('the S3 bucket\'s delete (media library Decision 17)', () => {
	const settings = { endpoint: 'https://s3.example.com', region: 'ams', bucket: 'media', accessKeyId: 'id', secretAccessKey: 'secret' };
	type Answer = number | 'throw' | (() => Promise<number>);
	/** A fetch that answers each DELETE by key, and records every request. */
	function stub(answers: Record<string, Answer> = {}, otherwise: Answer = 204) {
		const requests: { method: string; url: string; signed: boolean }[] = [];
		let inFlight = 0;
		let peak = 0;
		const fetchImpl: typeof fetch = async (input) => {
			const request = input as Request;
			const url = new URL(request.url);
			requests.push({ method: request.method, url: url.href, signed: /^AWS4-HMAC-SHA256 /.test(request.headers.get('authorization') ?? '') });
			const key = decodeURIComponent(url.pathname.replace(/^\/media\//, ''));
			const answer = answers[key] ?? otherwise;
			inFlight++;
			peak = Math.max(peak, inFlight);
			try {
				if (answer === 'throw') throw new TypeError('fetch failed');
				const status = typeof answer === 'function' ? await answer() : answer;
				return new Response(status === 204 || status === 404 ? (status === 404 ? '<Error><Code>NoSuchKey</Code></Error>' : null) : '<Error><Code>InternalError</Code></Error>', { status });
			} finally {
				inFlight--;
			}
		};
		return { fetchImpl, requests, peak: () => peak };
	}

	test('one signed DELETE per key, to its own address', async () => {
		const s = stub();
		const result = await s3Bucket(settings, s.fetchImpl).delete([A, B, C]);
		assert.deepEqual([...result.deleted].sort(), [A, B, C]);
		assert.deepEqual(result.kept, []);
		assert.equal(s.requests.length, 3, 'not one DeleteObjects call');
		assert.deepEqual(s.requests.map((r) => r.method), ['DELETE', 'DELETE', 'DELETE']);
		assert.deepEqual(s.requests.map((r) => r.url).sort(), [A, B, C].map((k) => `https://s3.example.com/media/${k}`).sort());
		assert.ok(s.requests.every((r) => r.signed));
	});

	test('204 and 404 are both "deleted" (check 28: already gone is deleted)', async () => {
		const s = stub({ [A]: 204, [B]: 404, [C]: 200 });
		const result = await s3Bucket(settings, s.fetchImpl).delete([A, B, C]);
		assert.deepEqual([...result.deleted].sort(), [A, B, C]);
		assert.deepEqual(result.kept, []);
	});

	test('a 500, or a refusal, keeps that key and deletes the rest', async () => {
		const s = stub({ [B]: 500, [D]: 403 });
		const result = await s3Bucket(settings, s.fetchImpl).delete([A, B, C, D]);
		assert.deepEqual([...result.deleted].sort(), [A, C]);
		assert.deepEqual([...result.kept].sort(), [B, D]);
	});

	test('every key answered with an error is kept, with no throw (the bucket was reached)', async () => {
		const result = await s3Bucket(settings, stub({}, 500).fetchImpl).delete([A, B]);
		assert.deepEqual(result.deleted, []);
		assert.deepEqual([...result.kept].sort(), [A, B]);
	});

	test('unreachable for all of them throws a BucketError, whose message is for the log', async () => {
		const s = stub({}, 'throw');
		await assert.rejects(s3Bucket(settings, s.fetchImpl).delete([A, B]), (e: unknown) => e instanceof BucketError && /unreachable/.test(e.message) && !e.message.includes('secret'));
		assert.equal(s.requests.length, 2);
	});

	test('unreachable for some: those are kept, what went is deleted', async () => {
		const result = await s3Bucket(settings, stub({ [B]: 'throw' }).fetchImpl).delete([A, B, C]);
		assert.deepEqual([...result.deleted].sort(), [A, C]);
		assert.deepEqual(result.kept, [B]);
	});

	test('an empty list makes no request', async () => {
		const s = stub();
		assert.deepEqual(await s3Bucket(settings, s.fetchImpl).delete([]), { deleted: [], kept: [] });
		assert.equal(s.requests.length, 0);
	});

	test('the 100 keys a request takes go out a few at a time, not all at once', async () => {
		const keys = Array.from({ length: 100 }, (_, i) => `uploads/${i.toString(16).padStart(12, '0')}/n.jpg`);
		const s = stub({}, async () => {
			await new Promise((r) => setTimeout(r, 2));
			return 204;
		});
		const result = await s3Bucket(settings, s.fetchImpl).delete(keys);
		assert.equal(result.deleted.length, 100);
		assert.ok(s.peak() > 1 && s.peak() <= 8, `peak ${s.peak()}`);
	});
});

describe('the in-memory bucket\'s delete and its failure switch', () => {
	const make = () => {
		const bucket = new MemoryBucket();
		for (const key of [A, B, C]) bucket.seed(key, { w: 1, h: 1 });
		return bucket;
	};

	test('removes the keys, whether they were there or not, and records the call', async () => {
		const bucket = make();
		const r = await bucket.delete([A, D]);
		assert.deepEqual(r, { deleted: [A, D], kept: [] });
		assert.deepEqual([...bucket.objects.keys()], [B, C]);
		assert.deepEqual(bucket.calls, [`delete:${A},${D}`]);
	});

	test('failDelete: unreachable throws and removes nothing; timeout-after removes all and throws; a list keeps those; each is used once', async () => {
		const bucket = make();
		bucket.failDelete = 'unreachable';
		await assert.rejects(bucket.delete([A]), BucketError);
		assert.ok(bucket.objects.has(A));
		bucket.failDelete = 'timeout-after';
		await assert.rejects(bucket.delete([A]), BucketError);
		assert.equal(bucket.objects.has(A), false);
		bucket.failDelete = [B];
		assert.deepEqual(await bucket.delete([B, C]), { deleted: [C], kept: [B] });
		assert.deepEqual(await bucket.delete([B]), { deleted: [B], kept: [] }, 'cleared after one use');
		bucket.failDelete = 'unreachable';
		bucket.clear();
		assert.equal(bucket.failDelete, null, 'clear() resets it');
	});
});

describe('the library after a delete (media library Decision 17a)', () => {
	const clock = () => {
		const c = { t: Date.parse('2026-11-30T10:00:00Z') };
		return { c, now: () => c.t };
	};
	const keysOf = async (library: Library) => (await library.images(MEMORY_MEDIA as never, NO_USES)).map((i) => i.key).sort();

	test('a delete expires the listing at once, and forgets the key\'s metadata (a key can come back with other bytes\' metadata)', async () => {
		const { c, now } = clock();
		const bucket = new MemoryBucket();
		const library = new Library(bucket, now);
		bucket.seed(A, { w: 1, h: 1 });
		bucket.seed(C, { w: 1, h: 1 });
		assert.deepEqual(await keysOf(library), [A, C]);
		const result = await library.remove([C]);
		assert.deepEqual(result, { deleted: [C], kept: [] });
		assert.deepEqual(await keysOf(library), [A], 'a fresh listing, inside the 60 s');
		assert.equal(bucket.calls.filter((c) => c.startsWith('list:')).length, 2);
		// Put it back with different metadata (an upload of the same bytes after a delete): the old metadata is not served.
		bucket.seed(C, { w: 99, h: 98 });
		c.t += LISTING_TTL_MS;
		const back = await library.images(MEMORY_MEDIA as never, NO_USES);
		assert.deepEqual(back.find((i) => i.key === C)!.w, 99);
	});

	test('check 28: removing a key that is not there is deleted', async () => {
		const library = new Library(new MemoryBucket());
		assert.deepEqual(await library.remove([C]), { deleted: [C], kept: [] });
	});

	test('check 29: when the bucket is not reached, remove throws what the bucket threw, and the library still forgets and expires', async () => {
		const { now } = clock();
		const bucket = new MemoryBucket();
		const library = new Library(bucket, now);
		bucket.seed(C, { w: 1, h: 1 });
		await keysOf(library);
		bucket.failDelete = 'unreachable';
		await assert.rejects(library.remove([C]), BucketError);
		const headsBefore = bucket.calls.filter((c) => c === `head:${C}`).length;
		assert.deepEqual(await keysOf(library), [C], 'it did not go, so the listing says so');
		assert.equal(bucket.calls.filter((c) => c === `head:${C}`).length, headsBefore + 1, 'its metadata was forgotten and read again');
	});

	test('check 29: when the answer is lost after the bucket removed it, remove throws and the next listing no longer has it', async () => {
		const { now } = clock();
		const bucket = new MemoryBucket();
		const library = new Library(bucket, now);
		bucket.seed(C, { w: 1, h: 1 });
		bucket.seed(A, { w: 1, h: 1 });
		await keysOf(library);
		bucket.failDelete = 'timeout-after';
		await assert.rejects(library.remove([C]), BucketError);
		assert.deepEqual(await keysOf(library), [A]);
	});

	test('keys the bucket keeps come back as kept, and are listed', async () => {
		const bucket = new MemoryBucket();
		const library = new Library(bucket);
		for (const key of [A, C, D]) bucket.seed(key, { w: 1, h: 1 });
		bucket.failDelete = [D];
		assert.deepEqual(await library.remove([C, D]), { deleted: [C], kept: [D] });
		assert.deepEqual(await keysOf(library), [A, D]);
	});

	test('check 29a: two removes of one key at once are one bucket call, and both are told it went', async () => {
		const bucket = new MemoryBucket();
		bucket.seed(C, { w: 1, h: 1 });
		bucket.seed(D, { w: 1, h: 1 });
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = bucket.delete.bind(bucket);
		bucket.delete = async (keys) => {
			await gate;
			return original(keys);
		};
		const library = new Library(bucket);
		const first = library.remove([C]);
		const second = library.remove([C, D]);
		release();
		const [one, two] = await Promise.all([first, second]);
		assert.deepEqual(one, { deleted: [C], kept: [] });
		assert.deepEqual([...two.deleted].sort(), [C, D]);
		assert.deepEqual(bucket.calls.filter((c) => c.startsWith('delete:')), [`delete:${C}`, `delete:${D}`], 'C once; D, which nobody else was removing, in its own call');
	});

	test('check 29a: the one that waited is told "kept" when the first call did not remove the key, and does not throw', async () => {
		const bucket = new MemoryBucket();
		bucket.seed(C, { w: 1, h: 1 });
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = bucket.delete.bind(bucket);
		bucket.delete = async (keys) => {
			await gate;
			return original(keys);
		};
		bucket.failDelete = [C];
		const library = new Library(bucket);
		const first = library.remove([C]);
		const second = library.remove([C]);
		release();
		assert.deepEqual(await first, { deleted: [], kept: [C] });
		assert.deepEqual(await second, { deleted: [], kept: [C] });
		assert.equal(bucket.calls.filter((c) => c.startsWith('delete:')).length, 1);
	});

	test('check 29b: a second server process stops listing a deleted key once its own 60 s listing has expired', async () => {
		const bucket = new MemoryBucket();
		for (const key of [A, C]) bucket.seed(key, { w: 1, h: 1 });
		const one = clock();
		const two = clock();
		const first = new Library(bucket, one.now);
		const second = new Library(bucket, two.now);
		assert.deepEqual(await keysOf(first), [A, C]);
		assert.deepEqual(await keysOf(second), [A, C], 'the second has C\'s metadata cached too');
		await first.remove([C]);
		assert.deepEqual(await keysOf(first), [A], 'the first has it at once');
		two.c.t += LISTING_TTL_MS - 1;
		assert.deepEqual(await keysOf(second), [A, C], 'still inside its 60 s');
		two.c.t += 1;
		assert.deepEqual(await keysOf(second), [A], 'a key is not carried forward because its metadata is cached');
	});

	test('an upload this process makes while a listing is on its way is in that listing; an upload from elsewhere that the listing missed is not', async () => {
		const bucket = new MemoryBucket();
		bucket.seed(A, { w: 1, h: 1 });
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const list = bucket.list.bind(bucket);
		bucket.list = async (prefix) => {
			const answer = await list(prefix);
			await gate; // the bucket has answered; the library has not heard yet
			return answer;
		};
		const library = new Library(bucket);
		const listing = keysOf(library);
		await new Promise((r) => setTimeout(r, 5));
		library.added(E, meta() as never);
		release();
		assert.deepEqual(await listing, [A, E]);
		assert.deepEqual(await keysOf(library), [A, E], 'and it stays after the listing lands');
	});

	test('a delete that runs while a listing is on its way: the answer leaves the key out, and the listing is not kept', async () => {
		const bucket = new MemoryBucket();
		for (const key of [A, C]) bucket.seed(key, { w: 1, h: 1 });
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const list = bucket.list.bind(bucket);
		let slow = true;
		bucket.list = async (prefix) => {
			const answer = await list(prefix); // taken before the delete: it still has C
			if (slow) await gate;
			return answer;
		};
		const library = new Library(bucket);
		const listing = keysOf(library);
		await new Promise((r) => setTimeout(r, 5));
		await library.remove([C]);
		slow = false;
		release();
		assert.deepEqual(await listing, [A], 'a key just deleted is not shown');
		const lists = bucket.calls.filter((c) => c.startsWith('list:')).length;
		assert.deepEqual(await keysOf(library), [A]);
		assert.equal(bucket.calls.filter((c) => c.startsWith('list:')).length, lists + 1, 'the stale listing was used once, not kept');
	});
});

describe('the seam', () => {
	test('every make has a delete', () => {
		const makes: Bucket[] = [new MemoryBucket(), s3Bucket({ endpoint: 'https://s3.example.com', region: 'ams', bucket: 'm', accessKeyId: 'a', secretAccessKey: 's' })];
		for (const bucket of makes) assert.equal(typeof bucket.delete, 'function');
	});
});
