// Media library Delete in live mode, on the in-memory GitHub (MemoryBackend) and the in-memory bucket, never
// a real one: what the published copy and other editors' autosaves keep from being deleted. Checks 21, 22,
// 22a and 22b (the compare with `main` unavailable, a document that can't be read) and 20/23 as the live
// store sees them. The route itself is media-delete-route.test.ts.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { MediaContext } from '../src/editor/server/media/handler.ts';
import { memoryMedia } from '../src/editor/server/media/memory.ts';
import type { MediaDeleteRefusal, OpenedDocument } from '../src/editor/types.ts';
import { MemoryBackend } from '../src/live/backend.ts';
import { createLiveEditor, type LiveEditor } from '../src/live/editor.ts';
import { Tracker } from '../src/live/github.ts';
import type { Person } from '../src/live/messages.ts';
import type { LiveSettings } from '../src/live/mode.ts';
import { memoryRedis } from '../src/live/redis.ts';
import { createLiveRuntime, siteFiles } from '../src/live/runtime.ts';
import { DEFAULT_TIMINGS } from '../src/live/timings.ts';
import { A, B, C, call, D, deleteLines, deleteRequest, E, F, getRequest, MEMORY, ORIGIN, site, type DeleteAnswer } from './helpers/media-delete-site.ts';
import type { MediaImagesResponse } from '../src/editor/types.ts';

const aoife: Person = { email: 'aoife@example.com', name: 'Aoife' };
const ciaran: Person = { email: 'ciaran@example.com', name: 'Ciaran' };
const TAB_AOIFE = 'tab-aoife-0001';
const TAB_CIARAN = 'tab-ciaran-0001';

const settings: LiveSettings = {
	github: { kind: 'memory' },
	redisUrl: null,
	secret: 's'.repeat(32),
	allow: [],
	webhookSecret: null,
	railway: null,
	backup: null,
	runningCommit: null,
	timings: { ...DEFAULT_TIMINGS },
	production: false,
};

const mem = memoryMedia();
beforeEach(() => mem.reset());

interface World {
	ed: LiveEditor;
	backend: MemoryBackend;
	clock: { t: number };
	log: string[];
	prefix: string;
	ctx: (person?: Person | null) => MediaContext;
	del: (keys: string[], person?: Person) => ReturnType<typeof call<DeleteAnswer & MediaDeleteRefusal>>;
}

/**
 * A live editor on the in-memory GitHub, the site's files as `main` and `drafts`, and the keys in the in-memory bucket.
 * `prepare`, when given, seeds `drafts` beside `main` and runs before the editor starts (to make `drafts` differ).
 */
async function world(extra: Record<string, string> = {}, prepare?: (backend: MemoryBackend, prefix: string) => void): Promise<World> {
	const clock = { t: Date.parse('2026-11-30T10:00:00Z') };
	const backend = new MemoryBackend(new Tracker(() => clock.t), { now: () => clock.t });
	const files = await siteFiles(site);
	const prefix = files.find((f) => f.path.endsWith('content/pages/index.json'))!.path.replace('content/pages/index.json', '');
	backend.seed([...files, ...Object.entries(extra).map(([path, contents]) => ({ path: `${prefix}${path}`, contents }))], { drafts: prepare !== undefined });
	prepare?.(backend, prefix);
	const rt = await createLiveRuntime({ site, settings, backend, redis: memoryRedis({ now: () => clock.t }), now: () => clock.t, log: () => {}, runningCommit: () => null });
	const ed = await createLiveEditor(rt, { log: () => {}, sleep: async () => {}, schedule: () => () => {} });
	for (const key of [A, B, C, D, E, F]) mem.bucket.seed(key, { w: 10, h: 10 });
	const log: string[] = [];
	const ctx = (person: Person | null = aoife): MediaContext => ({ site, store: ed.store, mode: 'live', person, env: MEMORY, production: false, log: (l) => log.push(l) });
	return { ed, backend, clock, log, prefix, ctx, del: (keys, person = aoife) => call(deleteRequest(keys), ctx(person)) };
}

const request = (path: string, body: unknown, tab: string) =>
	new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-caracms-tab': tab }, body: JSON.stringify(body) });

/** One editor's edit of one document, as an autosave (not yet on `drafts`: the sweep does that). */
async function edit(w: World, collection: string, path: string, change: (doc: Record<string, unknown>) => void, person = aoife, tab = TAB_AOIFE) {
	const opened = (await w.ed.store.read(collection, path)) as OpenedDocument<never>;
	const document = JSON.parse(JSON.stringify(opened.document)) as Record<string, unknown>;
	change(document);
	const res = await w.ed.write(request('/_caracms/write', { file: opened.entry.file, base: opened.text, document }, tab), person);
	assert.equal(res.status, 200, await res.clone().text());
}
const clearHero = (doc: Record<string, unknown>) => {
	(doc.blocks as { data: Record<string, unknown> }[])[0]!.data.media = null;
};
const publish = async (w: World) => {
	const res = await w.ed.publish(request('/_caracms/publish', {}, TAB_AOIFE), aoife);
	const body = (await res.json()) as { result: string };
	assert.equal(res.status, 200, JSON.stringify(body));
	assert.equal(body.result, 'published');
};

describe('the published copy keeps an image (checks 21 and 22a)', () => {
	test('check 21: removed from the page in drafts but still on the published page: refused as published; after Publish it can be deleted', async () => {
		const w = await world();
		await edit(w, 'pages', 'index', clearHero);
		await w.ed.sweep.tick(); // the autosave is committed to `drafts`
		const listed = await call<MediaImagesResponse>(getRequest('images'), w.ctx());
		assert.deepEqual(listed.body.images.find((i) => i.key === A)!.usedIn, [], 'the listing says Unused: it reads the drafts');
		const refused = await w.del([A]);
		assert.equal(refused.status, 200, JSON.stringify(refused.body));
		assert.deepEqual(refused.body.deleted, []);
		assert.equal(refused.body.kept[0]!.reason, 'published');
		assert.match(refused.body.kept[0]!.message, /^Still on the published site, on Home\. Publish first, then delete it\.$/);
		assert.deepEqual(refused.body.kept[0]!.usedIn?.map((u) => u.title), ['Home']);
		assert.ok(mem.bucket.objects.has(A));
		assert.equal(mem.bucket.calls.filter((c) => c.startsWith('delete:')).length, 0);

		await publish(w);
		const after = await w.del([A]);
		assert.deepEqual(after.body, { deleted: [A], kept: [] });
		assert.equal(mem.bucket.objects.has(A), false);
	});

	test('check 22a: cleared from a slot whose edit is Kept but not yet committed to drafts, and still on main: refused as published', async () => {
		const w = await world();
		await edit(w, 'pages', 'index', clearHero); // an autosave only: the sweep has not run
		assert.equal(w.backend.file('drafts', `${w.prefix}content/pages/index.json`)!.includes(A), true, 'drafts still names it');
		const listed = await call<MediaImagesResponse>(getRequest('images'), w.ctx());
		assert.deepEqual(listed.body.images.find((i) => i.key === A)!.usedIn, [], 'the autosave shows it unused');
		const refused = await w.del([A, C]);
		assert.deepEqual(refused.body.deleted, [C]);
		assert.deepEqual(refused.body.kept.map((k) => [k.key, k.reason]), [[A, 'published']]);
		assert.ok(mem.bucket.objects.has(A));
	});

	test('an image added to a page in drafts is used there; one on neither side is deleted', async () => {
		const w = await world();
		await edit(w, 'pages', 'index', (doc) => {
			(doc.blocks as { data: Record<string, unknown> }[])[0]!.data.media = { key: C, alt: 'New' };
		});
		const r = await w.del([C, D]);
		assert.deepEqual(r.body.deleted, [D]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[C, 'used']]);
	});
});

describe('another editor\'s autosave counts as use (check 22)', () => {
	test('an image named only in a second editor\'s autosave is refused as used, naming the page', async () => {
		const w = await world();
		await edit(w, 'pages', 'about', (doc) => {
			const gallery = (doc.blocks as { data: { images: unknown[] } }[])[0]!.data;
			gallery.images.push({ key: E, alt: 'New' });
		}, ciaran, TAB_CIARAN);
		const r = await w.del([E, F], aoife);
		assert.deepEqual(r.body.deleted, [F]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[E, 'used']]);
		assert.deepEqual(r.body.kept[0]!.usedIn?.map((u) => u.title), ['About']);
		assert.ok(mem.bucket.objects.has(E));
	});

	test('check 23 in live mode: a key a page uses, sent straight to the route, is refused; each delete leaves its log line (check 34a)', async () => {
		const w = await world();
		const r = await w.del([A, B]);
		assert.deepEqual(r.body.deleted, []);
		assert.deepEqual(r.body.kept.map((k) => k.reason), ['used', 'used']);
		assert.deepEqual(deleteLines(w.log), ['[caracms] media delete by aoife@example.com: deleted none; kept uploads/aaaaaaaaaaaa/harbour.jpg (used), uploads/bbbbbbbbbbbb/kiln.png (used)']);
	});
});

describe('where things are used cannot be known: nothing is removed (check 22b)', () => {
	const refused = (r: Awaited<ReturnType<World['del']>>) => {
		assert.equal(r.status, 503, JSON.stringify(r.body));
		assert.equal(r.body.code, 'try-again');
		assert.equal(r.body.error, "Couldn't check where these are used just now, so nothing was deleted. Try again in a moment.");
	};
	const nothingRemoved = () => {
		assert.equal(mem.bucket.calls.filter((c) => c.startsWith('delete:')).length, 0);
		for (const key of [A, B, C, D, E, F]) assert.ok(mem.bucket.objects.has(key), key);
	};

	test('the compare with main cannot be made (GitHub is out of reach once the minute\'s throttle is over)', async () => {
		const w = await world();
		const fine = await w.del([F]);
		assert.deepEqual(fine.body.deleted, [F], 'it works while GitHub answers');
		w.clock.t += DEFAULT_TIMINGS.mainCheckMs + 1;
		w.backend.beforeRequest = async () => {
			throw new Error('GitHub is down');
		};
		const r = await w.del([C, D]);
		refused(r);
		w.backend.beforeRequest = null;
		assert.equal(mem.bucket.objects.has(C) && mem.bucket.objects.has(D), true);
		assert.equal(mem.bucket.calls.filter((c) => c.startsWith('delete:')).length, 1, 'only the first, good one');
		assert.ok(w.log.some((l) => l.includes('refused, nothing removed') && l.includes('the check against main failed')), w.log.join('\n'));
		// And once GitHub is back, the same request goes through.
		const back = await w.del([C, D]);
		assert.deepEqual([...back.body.deleted].sort(), [C, D]);
	});

	test('main cannot be read for the files that differ', async () => {
		const w = await world();
		await edit(w, 'pages', 'index', clearHero);
		w.backend.beforeRequest = async (endpoint) => {
			if (endpoint === 'graphql readFiles') throw new Error('GitHub read failed');
		};
		const r = await w.del([C]);
		refused(r);
		assert.ok(w.log.some((l) => l.includes("main couldn't be read")), w.log.join('\n'));
		w.backend.beforeRequest = null;
		assert.ok(mem.bucket.objects.has(C));
	});

	test('main moves between the compare and the read, once: the check is made again and the delete goes through on the new main', async () => {
		const w = await world();
		let moved = 0;
		w.backend.beforeRequest = async (endpoint) => {
			if (endpoint === 'graphql readHeads' && moved++ === 0) w.backend.push('main', { [`${w.prefix}content/pages/elsewhere.json`]: JSON.stringify({ title: 'Elsewhere', blocks: [] }) });
		};
		const r = await w.del([C]);
		w.backend.beforeRequest = null;
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual(r.body.deleted, [C]);
		assert.ok(moved >= 2, 'it looked again');
	});

	test('main keeps moving: refused, since a delete on a stale compare could remove a picture the new main uses', async () => {
		const w = await world();
		let n = 0;
		w.backend.beforeRequest = async (endpoint) => {
			if (endpoint === 'graphql readHeads') w.backend.push('main', { [`${w.prefix}content/pages/elsewhere.json`]: JSON.stringify({ title: `Elsewhere ${n++}`, blocks: [] }) });
		};
		const r = await w.del([C]);
		w.backend.beforeRequest = null;
		refused(r);
		assert.ok(w.log.some((l) => l.includes('main has moved since the compare')), w.log.join('\n'));
		assert.ok(mem.bucket.objects.has(C));
	});

	test('a document in the drafts that is not JSON', async () => {
		const w = await world({ 'content/pages/broken.json': '{"title": ' });
		const r = await w.del([C]);
		refused(r);
		// On both sides; the published copy is read first (it refreshes the copy the drafts are read from).
		assert.ok(w.log.some((l) => l.includes('published:') && l.includes('broken')), w.log.join('\n'));
		const kept = await w.del(['uploads/../x']);
		assert.equal(kept.status, 200, 'an odd key alone is still answered');
		assert.ok(mem.bucket.objects.has(C));
	});

	test('a document in another collection that is not JSON', async () => {
		const w = await world({ 'content/case-studies/draft-notes.json': 'not json at all' });
		refused(await w.del([D]));
		nothingRemoved();
	});
});

describe('a field named "key" or "video" hides nothing beside or under it', () => {
	for (const [field, value] of [
		['video', 'https://example.com/watch'],
		['key', 'SKU-1'],
	] as const) {
		test(`a case study with a text field named "${field}": its cover still counts, in the listing and for Delete`, async () => {
			const doc = { title: 'Film', [field]: value, cover: { key: C, alt: '' }, summary: 'A story' };
			const w = await world({ 'content/case-studies/film.json': JSON.stringify(doc) });
			const listed = await call<MediaImagesResponse>(getRequest('images'), w.ctx());
			assert.deepEqual(listed.body.images.find((i) => i.key === C)!.usedIn.map((u) => u.title), ['Film'], 'the listing says it is used');
			const r = await w.del([C, D]);
			assert.equal(r.status, 200, JSON.stringify(r.body));
			assert.deepEqual(r.body.deleted, [D]);
			assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[C, 'used']]);
			assert.ok(mem.bucket.objects.has(C));
		});
	}

	test('an image nested under an image-shaped value still counts; the first alt text in document order is kept', async () => {
		const doc = { title: 'Nested', cover: { key: E, alt: 'Outer', extra: { key: F, alt: 'Inner' } }, summary: 's' };
		const w = await world({ 'content/case-studies/nested.json': JSON.stringify(doc) });
		const listed = await call<MediaImagesResponse>(getRequest('images'), w.ctx());
		assert.equal(listed.body.images.find((i) => i.key === E)!.alt, 'Outer');
		assert.deepEqual(listed.body.images.find((i) => i.key === F)!.usedIn.map((u) => u.title), ['Nested']);
		const r = await w.del([F]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[F, 'used']]);
		assert.ok(mem.bucket.objects.has(F));
	});
});

describe("GitHub's compare can't list its files (too many differ)", () => {
	// On drafts, About and the case study are deleted (waiting, not yet published): B is in neither on drafts, and still on main.
	const deleteOnDrafts = (backend: MemoryBackend, prefix: string) => {
		backend.push('drafts', { [`${prefix}content/pages/about.json`]: null, [`${prefix}content/case-studies/kiln.json`]: null });
		const compare = backend.compare.bind(backend);
		backend.compare = async (a: string, b: string) => ({ ...(await compare(a, b)), files: null }); // GitHub's 300-file cap
	};

	test('a picture only in documents deleted on drafts is still published: main is read whole', async () => {
		const w = await world({}, deleteOnDrafts);
		assert.ok(w.backend.file('main', `${w.prefix}content/pages/about.json`)!.includes(B), 'main still names it');
		const r = await w.del([B, C]);
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual(r.body.deleted, [C]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[B, 'published']]);
		assert.deepEqual([...r.body.kept[0]!.usedIn!.map((u) => u.title)].sort(), ['About', 'The kiln']);
		assert.ok(mem.bucket.objects.has(B));
	});

	test('main cannot be read whole: refused, nothing removed', async () => {
		const w = await world({}, deleteOnDrafts);
		w.backend.beforeRequest = async (endpoint) => {
			if (endpoint === 'GET /tarball/:ref') throw new Error('GitHub archive failed');
		};
		const r = await w.del([B, C]);
		w.backend.beforeRequest = null;
		assert.equal(r.status, 503, JSON.stringify(r.body));
		assert.equal(r.body.code, 'try-again');
		assert.ok(w.log.some((l) => l.includes("main couldn't be read")), w.log.join('\n'));
		assert.ok(mem.bucket.objects.has(B) && mem.bucket.objects.has(C));
	});
});

describe('drafts moved under the copy, inside the check\'s minute', () => {
	const aboutWith = (key: string) => JSON.stringify({ title: 'About', blocks: [{ type: 'gallery', heading: 'Around', images: [{ key: B, alt: 'A kiln' }, { key, alt: 'New' }] }] });

	test('another process committed a use to drafts: the copy is brought up to it and the picture is kept as used', async () => {
		const w = await world();
		assert.deepEqual((await w.del([F])).body.deleted, [F], 'a check has just been made');
		// Another server's sweep (or a push to drafts): About's gallery now holds C. Its autosave was never in this process's Redis.
		w.clock.t += 5_000;
		w.backend.push('drafts', { [`${w.prefix}content/pages/about.json`]: aboutWith(C) });
		const r = await w.del([C, D]);
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.deepEqual(r.body.deleted, [D]);
		assert.deepEqual(r.body.kept.map((k) => [k.key, k.reason]), [[C, 'used']]);
		assert.deepEqual(r.body.kept[0]!.usedIn?.map((u) => u.title), ['About']);
		assert.ok(mem.bucket.objects.has(C));
	});

	test('drafts keeps moving: refused, nothing removed', async () => {
		const w = await world();
		let n = 0;
		w.backend.beforeRequest = async (endpoint) => {
			if (endpoint === 'graphql readHeads') w.backend.push('drafts', { [`${w.prefix}content/pages/elsewhere-${n++}.json`]: JSON.stringify({ title: 'Elsewhere', blocks: [] }) });
		};
		const r = await w.del([C]);
		w.backend.beforeRequest = null;
		assert.equal(r.status, 503, JSON.stringify(r.body));
		assert.equal(r.body.code, 'try-again');
		assert.ok(w.log.some((l) => l.includes('drafts has moved past the copy')), w.log.join('\n'));
		assert.ok(mem.bucket.objects.has(C));
	});
});

describe('in live mode, no published copy is a refusal', () => {
	test('a store that answers null for the published copy: 503, nothing removed', async () => {
		const w = await world();
		const ctx: MediaContext = { ...w.ctx(), store: { ...w.ed.store, published: async () => null } };
		const r = await call<DeleteAnswer & MediaDeleteRefusal>(deleteRequest([C]), ctx);
		assert.equal(r.status, 503, JSON.stringify(r.body));
		assert.equal(r.body.code, 'try-again');
		assert.ok(w.log.some((l) => l.includes('refused, nothing removed') && l.includes('no published copy')), w.log.join('\n'));
		assert.ok(mem.bucket.objects.has(C));
	});
});
