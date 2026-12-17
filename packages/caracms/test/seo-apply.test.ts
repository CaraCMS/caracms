// The SEO screen's Apply (seo-apply.ts), in both stores: only the named parts of `seo` are
// written, each compared with the value it was typed over first; an untouched document's bytes
// and Site Settings' other keys stay; live mode lands whole under this tab's locks, refuses
// naming every held page, and lets go of the locks it took.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { resolveSite, type SiteConfig } from '../src/config.ts';
import { filesSource, listDocuments } from '../src/content.ts';
import { localDraftsStore } from '../src/editor/server/drafts-store.ts';
import { handleSeoApply, seoChanges } from '../src/editor/server/seo-apply.ts';
import { MemoryBackend } from '../src/live/backend.ts';
import { createLiveEditor, type LiveEditor } from '../src/live/editor.ts';
import { Tracker } from '../src/live/github.ts';
import type { Person } from '../src/live/messages.ts';
import type { LiveSettings } from '../src/live/mode.ts';
import { memoryRedis } from '../src/live/redis.ts';
import { createLiveRuntime, siteFiles } from '../src/live/runtime.ts';
import { DEFAULT_TIMINGS } from '../src/live/timings.ts';
import { SETTINGS_PATH } from '../src/reserved.ts';
import { makeCreateSite, type CreateSite } from './helpers/create-site.ts';
import { siteRoot, variant } from './helpers/site.ts';

const aoife: Person = { email: 'aoife@example.com', name: 'Aoife' };
const ciaran: Person = { email: 'ciaran@example.com', name: 'Ciarán' };
const ORIGIN = 'http://site.test';
const TAB_A = 'tab-aoife-1';
const TAB_A2 = 'tab-aoife-2';
const TAB_C = 'tab-ciaran-1';
const settings: LiveSettings = { github: { kind: 'memory' }, redisUrl: null, secret: 's'.repeat(32), allow: [], webhookSecret: null, railway: null, backup: null, runningCommit: null, timings: { ...DEFAULT_TIMINGS }, production: false };

const SETTINGS_TEXT = '{\n  "title": "Site Settings",\n  "editors": ["aoife@example.com", "ciaran@example.com"],\n  "seo": {\n    "title": "The site",\n    "image": { "key": "uploads/0123456789ab/share.jpg", "w": 1200, "h": 630, "focal": [0.3, 0.6] }\n  },\n  "redirects": [\n    { "from": "/old", "to": "/about" }\n  ]\n}\n';
const SET = { collection: 'settings', path: SETTINGS_PATH };

const sites: CreateSite[] = [];
const site = () => {
	const s = makeCreateSite({ repoPath: 'starter', link: false, files: { 'content/settings/site.json': SETTINGS_TEXT } });
	sites.push(s);
	return s;
};
let settingsFile = '';
before(async () => {
	const s = site();
	settingsFile = (await listDocuments(s.site)).find((d) => d.collection === 'settings')!.file;
});
after(() => sites.forEach((s) => s.cleanup()));
/** A site whose Site Settings (wherever the fixture keeps it) has SEO defaults, sign-in lists and a redirect. */
const world = async () => {
	const s = makeCreateSite({ repoPath: 'starter', link: false, files: { [settingsFile]: SETTINGS_TEXT } });
	sites.push(s);
	return s;
};

function request(tab: string, body: unknown) {
	return new Request(`${ORIGIN}/_caracms/seo`, { method: 'POST', headers: { origin: ORIGIN, 'x-caracms-tab': tab, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
async function call(res: Promise<Response>) {
	const r = await res;
	return { status: r.status, body: (await r.json()) as Record<string, any> };
}

describe('local: the SEO Apply', () => {
	const apply = (s: CreateSite, changes: unknown[]) => call(handleSeoApply(request(TAB_A, { changes }), localDraftsStore(s.site)));

	test('writes the named parts, and only the changed files', async () => {
		const s = await world();
		const home = s.read('content/pages/index.json');
		const answer = await apply(s, [
			{ collection: 'pages', path: 'about', title: { from: '', to: '  About us  ' }, description: { from: '', to: 'Who we are.' } },
			{ collection: 'pages', path: 'index', title: { from: '', to: '' } },
		]);
		assert.equal(answer.status, 200, JSON.stringify(answer.body));
		assert.deepEqual(answer.body.applied, [{ collection: 'pages', path: 'about' }]);
		assert.deepEqual(JSON.parse(s.read('content/pages/about.json')).seo, { title: 'About us', description: 'Who we are.' });
		assert.equal(s.read('content/pages/index.json'), home, 'a document with no change is never written');
	});

	test('clearing the last part removes `seo` from the file', async () => {
		const s = await world();
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } }])).status, 200);
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', title: { from: 'About us', to: '' } }])).status, 200);
		assert.equal(Object.hasOwn(JSON.parse(s.read('content/pages/about.json')), 'seo'), false);
	});

	test('the defaults row writes Site Settings\' seo and nothing else in the file', async () => {
		const s = await world();
		const answer = await apply(s, [{ ...SET, description: { from: '', to: 'A site about things.' } }]);
		assert.equal(answer.status, 200, JSON.stringify(answer.body));
		const after = s.read(settingsFile);
		assert.equal(after, SETTINGS_TEXT.replace('"title": "The site",\n', '"title": "The site",\n    "description": "A site about things.",\n'));
	});

	test('a part changed elsewhere refuses the whole Apply and names the row; another part of the same page is no refusal', async () => {
		const s = await world();
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', title: { from: '', to: 'First' }, description: { from: '', to: 'Kept.' } }])).status, 200);
		const before = s.read('content/pages/about.json');
		const refusedAnswer = await apply(s, [
			{ collection: 'pages', path: 'about', title: { from: '', to: 'Second' } },
			{ collection: 'case-studies', path: 'high-street-coffee', title: { from: '', to: 'Coffee' } },
			{ collection: 'pages', path: 'no-such-page', title: { from: '', to: 'X' } },
		]);
		assert.equal(refusedAnswer.status, 409, JSON.stringify(refusedAnswer.body));
		assert.equal(refusedAnswer.body.code, 'changed');
		assert.deepEqual(refusedAnswer.body.rows.map((r: any) => [r.path, r.parts, !!r.gone]), [['about', ['title'], false], ['no-such-page', ['title'], true]]);
		assert.equal(s.read('content/pages/about.json'), before);
		assert.equal(Object.hasOwn(JSON.parse(s.read('content/case-studies/high-street-coffee.json')), 'seo'), false, 'nothing was written');
		// The title only: the description someone else set stays.
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', title: { from: 'First', to: 'Second' } }])).status, 200);
		assert.deepEqual(JSON.parse(s.read('content/pages/about.json')).seo, { title: 'Second', description: 'Kept.' });
	});

	test('an image\'s focal point survives a change to the title; a new image replaces it whole', async () => {
		const s = await world();
		assert.equal((await apply(s, [{ ...SET, title: { from: 'The site', to: 'Our site' } }])).status, 200);
		assert.deepEqual(JSON.parse(s.read(settingsFile)).seo.image, { key: 'uploads/0123456789ab/share.jpg', w: 1200, h: 630, focal: [0.3, 0.6] });
		const to = { key: 'uploads/ba9876543210/new.jpg', w: 800, h: 600 };
		assert.equal((await apply(s, [{ ...SET, image: { from: 'uploads/0123456789ab/share.jpg', to } }])).status, 200);
		assert.deepEqual(JSON.parse(s.read(settingsFile)).seo.image, to);
		assert.equal((await apply(s, [{ ...SET, image: { from: 'uploads/ba9876543210/new.jpg', to: null } }])).status, 200);
		assert.deepEqual(JSON.parse(s.read(settingsFile)).seo, { title: 'Our site' });
	});

	test('a picked image keeps the focal point it was picked with', async () => {
		const s = await world();
		const to = { key: 'uploads/ba9876543210/new.jpg', w: 800, h: 600, focal: [0.2, 0.8] };
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', image: { from: null, to } }])).status, 200);
		assert.deepEqual(JSON.parse(s.read('content/pages/about.json')).seo.image, to);
	});

	test('a shared block, a bad body and a line break are refused', async () => {
		const s = await world();
		assert.equal((await apply(s, [{ collection: 'shared', path: 'footer', title: { from: '', to: 'X' } }])).status, 409);
		assert.equal((await apply(s, [])).status, 400);
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about' }])).status, 400);
		assert.equal((await apply(s, [{ collection: 'pages', path: 'about', title: { from: '', to: 'a\nb' } }])).status, 400);
	});
});

test('a collection a page holds lists its own seo (its address comes later, from its holder), so an Apply compares with what was shown', async () => {
	const collections = {
		pages: { kind: 'sections', folder: 'content/pages', urlBase: '/', nested: true },
		journal: { kind: 'sections', folder: 'content/journal', heldBy: 'pages' },
	};
	const held = resolveSite(variant({ collections } as unknown as Partial<SiteConfig>), siteRoot);
	const page = (title: string, extra: Record<string, unknown> = {}) => JSON.stringify({ title, ...extra, blocks: [] }, null, 2) + '\n';
	const files = new Map([
		['content/pages/index.json', page('Home')],
		['content/pages/journal.json', page('Journal', { holds: 'journal' })],
		['content/journal/first-post.json', page('First post', { seo: { title: 'Its own title' } })],
	]);
	const source = filesSource(siteRoot, () => files);
	const all = await listDocuments(held, undefined, source);
	const post = all.find((e) => e.collection === 'journal')!;
	assert.equal(post.url, '/journal/first-post');
	assert.deepEqual(post.seo, { title: 'Its own title' });
	const changes = await seoChanges(held, { changes: [{ collection: 'journal', path: 'first-post', title: { from: post.seo!.title!, to: 'New' } }] }, all, (f) => source.readText(join(held.root, f)));
	assert.deepEqual(JSON.parse(changes[0]!.text).seo, { title: 'New' });
});

describe('live: the SEO Apply', () => {
	async function live(): Promise<{ ed: LiveEditor; s: CreateSite; clock: { t: number } }> {
		const s = await world();
		const clock = { t: Date.parse('2026-12-16T10:00:00Z') };
		const backend = new MemoryBackend(new Tracker(() => clock.t), { now: () => clock.t });
		const redis = memoryRedis({ now: () => clock.t });
		backend.seed(await siteFiles(s.site));
		const rt = await createLiveRuntime({ site: s.site, settings, backend, redis, now: () => clock.t, log: () => {}, runningCommit: () => null });
		return { ed: await createLiveEditor(rt, { log: () => {}, sleep: async () => {}, schedule: () => () => {} }), s, clock };
	}
	const apply = (ed: LiveEditor, person: Person, tab: string, changes: unknown[]) => call(handleSeoApply(request(tab, { changes }), ed.store, { person }));
	async function type(ed: LiveEditor, person: Person, tab: string, collection: string, path: string, edit: (d: Record<string, any>) => void) {
		const opened = await ed.store.read(collection, path);
		const document = structuredClone(opened.document) as unknown as Record<string, any>;
		edit(document);
		const r = await ed.write(new Request(`${ORIGIN}/_caracms/write`, { method: 'POST', headers: { origin: ORIGIN, 'x-caracms-tab': tab, 'content-type': 'application/json' }, body: JSON.stringify({ file: opened.entry.file, base: opened.text, document }) }), person);
		assert.equal(r.status, 200, await r.clone().text());
	}
	/** The locks this tab still holds (one being let go, until the sweep commits its autosave, isn't held). */
	const locksOf = async (ed: LiveEditor, person: Person, tab: string) => {
		const r = await ed.status(new Request(`${ORIGIN}/_caracms/status`, { headers: { 'x-caracms-tab': tab } }), person);
		return ((await r.json()) as { locks: { file: string; releasing: boolean; mine: unknown }[] }).locks.filter((l) => l.mine && !l.releasing).map((l) => l.file);
	};

	test('stores drafts, and this tab holds no lock it didn\'t hold before', async () => {
		const { ed } = await live();
		const answer = await apply(ed, aoife, TAB_A, [
			{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } },
			{ ...SET, description: { from: '', to: 'A site.' } },
		]);
		assert.equal(answer.status, 200, JSON.stringify(answer.body));
		assert.equal(((await ed.store.read('pages', 'about')).document as { seo?: { title?: string } }).seo?.title, 'About us');
		assert.match((await ed.store.read('settings', SETTINGS_PATH)).text, /"description": "A site\."/);
		assert.deepEqual(await locksOf(ed, aoife, TAB_A), []);
	});

	test('a page open under the screen: the status poll naming it doesn\'t take back the lock Apply let go of', async () => {
		const { ed, clock } = await live();
		const { file } = (await ed.store.read('pages', 'about')).entry;
		const poll = () => ed.status(new Request(`${ORIGIN}/_caracms/status?file=${encodeURIComponent(file)}&input=0`, { headers: { 'x-caracms-tab': TAB_A } }), aoife);
		assert.equal((await apply(ed, aoife, TAB_A, [{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } }])).status, 200);
		for (let i = 0; i < 20; i++) {
			clock.t += 5_000;
			await poll();
			await ed.sweep.tick();
		}
		assert.equal(await ed.locks.read(file), null, 'the lock dropped once the sweep committed the change');
		await type(ed, ciaran, TAB_C, 'pages', 'about', (d) => (d.title = 'About (Ciarán)'));
	});

	test('a lock this tab held before Apply, from typing in the page, stays held', async () => {
		const { ed, clock } = await live();
		await type(ed, aoife, TAB_A, 'pages', 'about', (d) => (d.title = 'About (typed)'));
		const { file } = (await ed.store.read('pages', 'about')).entry;
		assert.equal((await apply(ed, aoife, TAB_A, [{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } }])).status, 200);
		clock.t += 5_000;
		await ed.status(new Request(`${ORIGIN}/_caracms/status?file=${encodeURIComponent(file)}&input=0`, { headers: { 'x-caracms-tab': TAB_A } }), aoife);
		const lock = (await ed.locks.read(file))!.lock;
		assert.equal(lock.tab, TAB_A);
		assert.equal(lock.releasing, null);
		assert.deepEqual(await locksOf(ed, aoife, TAB_A), [file]);
	});

	test('someone else editing a page refuses it all, naming every held page; the rest applies without them', async () => {
		const { ed } = await live();
		await type(ed, ciaran, TAB_C, 'pages', 'about', (d) => (d.title = 'About (Ciarán)'));
		const changes = [
			{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } },
			{ collection: 'case-studies', path: 'high-street-coffee', title: { from: '', to: 'Coffee' } },
		];
		const answer = await apply(ed, aoife, TAB_A, changes);
		assert.equal(answer.status, 409, JSON.stringify(answer.body));
		assert.equal(answer.body.code, 'locked');
		assert.deepEqual(answer.body.held.map((h: any) => [h.collection, h.path, h.person.email]), [['pages', 'about', ciaran.email]]);
		assert.equal(((await ed.store.read('case-studies', 'high-street-coffee')).document as { seo?: unknown }).seo, undefined, 'nothing was written');
		assert.deepEqual(await locksOf(ed, aoife, TAB_A), []);
		const rest = await apply(ed, aoife, TAB_A, changes.slice(1));
		assert.equal(rest.status, 200, JSON.stringify(rest.body));
	});

	test('a page this person has in another tab is taken over, not refused', async () => {
		const { ed } = await live();
		await type(ed, aoife, TAB_A2, 'pages', 'about', (d) => (d.title = 'About (mine)'));
		const answer = await apply(ed, aoife, TAB_A, [{ collection: 'pages', path: 'about', title: { from: '', to: 'About us' } }]);
		assert.equal(answer.status, 200, JSON.stringify(answer.body));
		const about = (await ed.store.read('pages', 'about')).document as { title: string; seo?: { title?: string } };
		assert.equal(about.title, 'About (mine)', "the other tab's saved edit stays");
		assert.equal(about.seo?.title, 'About us');
	});

	test('a part changed elsewhere since it was typed over refuses, with nothing stored and no lock kept', async () => {
		const { ed } = await live();
		// From this person's other tab: someone else's Apply would hold the page until the sweep commits it, and refuse as held.
		assert.equal((await apply(ed, aoife, TAB_A2, [{ collection: 'pages', path: 'about', title: { from: '', to: 'Theirs' } }])).status, 200);
		const answer = await apply(ed, aoife, TAB_A, [
			{ collection: 'pages', path: 'about', title: { from: '', to: 'Mine' } },
			{ collection: 'case-studies', path: 'high-street-coffee', title: { from: '', to: 'Coffee' } },
		]);
		assert.equal(answer.status, 409, JSON.stringify(answer.body));
		assert.equal(answer.body.code, 'changed');
		assert.deepEqual(answer.body.rows.map((r: any) => [r.path, r.parts]), [['about', ['title']]]);
		assert.equal(((await ed.store.read('pages', 'about')).document as { seo?: { title?: string } }).seo?.title, 'Theirs');
		assert.equal(((await ed.store.read('case-studies', 'high-street-coffee')).document as { seo?: unknown }).seo, undefined);
		assert.deepEqual(await locksOf(ed, aoife, TAB_A), []);
	});
});
