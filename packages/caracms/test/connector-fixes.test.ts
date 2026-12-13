// The connector's edges after review: a commit that fails after the save, rows that aren't
// there, a discard under someone's open tab, values saving would drop, Site Settings after a
// create, two servers writing as one tab, a change that throws, one-line titles, a key list
// that fails after a key was made, and the keys table's days.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { group, list, media, SITE_SETTINGS_FILE, text, type SiteConfig } from '../src/config.ts';
import { applyChanges } from '../src/connector/changes.ts';
import { tabOfKey } from '../src/connector/tools.ts';
import type { AnyDocument } from '../src/document.ts';
import { dayOf } from '../src/editor/client/connect/store.ts';
import { connectorWorld, ORIGIN, tool } from './helpers/connector-world.ts';
import { makeCreateSite, type CreateSite } from './helpers/create-site.ts';
import { makeMoveSiteConfig, MOVE_FILES } from './helpers/move-site.ts';

const me = { email: 'aoife@example.com' };

/** The move site, with a block holding a group, an image and a list of rows, on a page of its own. */
const extend = (c: SiteConfig): SiteConfig => {
	const moved = makeMoveSiteConfig(c);
	return {
		...moved,
		blocks: { ...moved.blocks, card: { component: 'Block.astro', fields: { place: group({ city: text(), street: text() }), photo: media({ only: 'image' }), team: list({ name: text(), role: text() }) } } },
	} as SiteConfig;
};
const CARD = '{\n  "title": "Card",\n  "blocks": [\n    { "type": "card", "place": { "city": "Old town", "street": "Main Street" }, "team": [{ "name": "Aoife", "role": "Owner" }] }\n  ]\n}\n';

let s: CreateSite;
before(() => {
	s = makeCreateSite({ repoPath: 'starter', link: false, extend, files: { ...MOVE_FILES, 'content/pages/card.json': CARD } });
});
after(() => s.cleanup());

const read = async (w: Awaited<ReturnType<typeof connectorWorld>>, key: string, collection: string, path: string) => (await tool(w, key, 'caracms_read_document', { collection, path })).value.content;

describe('the connector, after review', () => {
	test('a commit that fails after the save answers saved, leaves the lock releasing, and the change lands once', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const backend = w.backend as unknown as { commitOnBranch: (...args: unknown[]) => Promise<unknown> };
		const real = backend.commitOnBranch.bind(w.backend);
		let failing = true;
		backend.commitOnBranch = async (...args) => {
			if (failing) throw new Error('GitHub answered 502');
			return real(...args);
		};
		const first = await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'index', changes: [{ op: 'add_block', type: 'text', fields: { heading: 'Once' } }] });
		assert.equal(first.error, false, first.text);
		assert.equal(first.value.saved, true);
		assert.match(first.value.note, /don't send it again/);
		const lock = await w.ed.locks.read('content/pages/index.json');
		assert.ok(lock && lock.lock.releasing !== null, 'the lock is marked releasing, not left holding as if editing');
		failing = false;
		await w.ed.sweep.commitFiles(['content/pages/index.json']);
		const blocks = (await read(w, key, 'pages', 'index')).blocks as { heading?: string }[];
		assert.equal(blocks.filter((b) => b.heading === 'Once').length, 1);
	});

	test('a path naming a row that is not there is refused, and nothing is written past the end', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const r = await tool(w, key, 'caracms_update_document', { collection: 'case-studies', path: 'tiny', changes: [{ op: 'set', field: 'related.5', value: 'tiny' }] });
		assert.equal(r.error, true);
		assert.match(r.text, /related has 2 rows \(0 to 1\), so there is no row 5/i);
		assert.deepEqual((await read(w, key, 'case-studies', 'tiny')).related, ['high-street-coffee', 'nobody']);
		const nested = await tool(w, key, 'caracms_update_document', {
			collection: 'pages',
			path: 'card',
			changes: [
				{ op: 'set', block: 0, field: 'team.3.name', value: 'Ghost' },
				{ op: 'remove_row', block: 0, field: 'team', row: 4 },
				{ op: 'set', block: 0, field: 'team.0.role', value: 'Founder' },
			],
		});
		assert.equal(nested.error, false, nested.text);
		assert.deepEqual(nested.value.not_taken.map((n: { change: number }) => n.change), [0, 1]);
		assert.match(nested.value.not_taken[0].reason, /team has 1 rows \(0 to 0\), so there is no row 3/i);
		assert.deepEqual((await read(w, key, 'pages', 'card')).blocks[0].team, [{ name: 'Aoife', role: 'Founder' }]);
	});

	test("discard is refused while the key's own person has the document open in a browser tab", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const opened = await w.ed.store.read('pages', 'about');
		await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: { ...opened.document, title: 'Typing this now' } as AnyDocument }, { person: me, tab: 'browser-tab', release: false, seq: 1 });
		const r = await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'about' });
		assert.equal(r.error, true);
		assert.match(r.text, /being edited by you, in another tab, so its changes weren't discarded/);
		assert.equal((await w.ed.store.read('pages', 'about')).document.title, 'Typing this now');
	});

	test('values saving would drop are refused: a lockup of the wrong shape, an image with keys it has no place for, a decorative image given alt text', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const r = await tool(w, key, 'caracms_update_document', {
			collection: 'pages',
			path: 'card',
			changes: [
				{ op: 'add_block', type: 'hero', fields: { heading: { lines: 'Hello there' } } },
				{ op: 'set', block: 0, field: 'photo', value: { key: 'uploads/0123456789ab/cat.jpg', alt: 'A cat', caption: 'On the wall' } },
				{ op: 'set', block: 0, field: 'photo', value: { key: 'uploads/0123456789ab/cat.jpg', alt: 'A tabby', decorative: true } },
				{ op: 'set', block: 0, field: 'place', value: { city: 'New town' } },
			],
		});
		assert.equal(r.error, false, r.text);
		const why = Object.fromEntries(r.value.not_taken.map((n: { change: number; reason: string }) => [n.change, n.reason]));
		assert.match(why[0], /takes a list of lines of text/);
		assert.match(why[1], /has no "caption"/);
		assert.match(why[2], /wasn't kept as sent: saving it would drop "a", "tabby"/);
		assert.equal(why[3], undefined, 'a group given part of its fields is taken');
		const card = (await read(w, key, 'pages', 'card')).blocks[0];
		assert.deepEqual(card.place, { city: 'New town', street: 'Main Street' }, 'the sub-field left out keeps its value');
		assert.equal(card.photo ?? null, null);
	});

	test('the backstop refuses a change whose value the round trip drops, and keeps the rest', () => {
		const site = s.site;
		const c = site.collections['case-studies']!;
		const doc = { kind: 'fields', title: 'Tiny', data: { client: 'Old', related: [] } } as unknown as AnyDocument;
		const dropsClient = (d: AnyDocument) => ({ ...d, data: { ...(d as { data: Record<string, unknown> }).data, client: '' } }) as AnyDocument;
		const out = applyChanges(site, c, doc, [{ op: 'set', field: 'client', value: 'New client' }, { op: 'set', field: 'title', value: 'Tiny again' }], {}, dropsClient);
		assert.deepEqual(out.notTaken.map((n) => n.change), [0]);
		assert.match(out.notTaken[0]!.reason, /wasn't kept as sent: saving it would drop "new", "client"/);
		assert.equal(out.document.title, 'Tiny again');
		assert.equal((out.document as { data: Record<string, unknown> }).data.client, 'Old');
	});

	test('making a page at an address that redirected commits Site Settings and lets go of it', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const made = await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'old-visit', title: 'Old visit' });
		assert.equal(made.error, false, made.text);
		assert.equal(await w.ed.autosaves.get(SITE_SETTINGS_FILE), null, 'Site Settings is committed');
		assert.equal(await w.ed.locks.read(SITE_SETTINGS_FILE), null, 'and not left locked');
		const other = await w.ed.store.read('settings', 'site-settings');
		await w.ed.store.write({ file: other.entry.file, base: other.text, document: other.document }, { person: { email: 'ciaran@example.com' }, tab: 'ciaran-tab', release: false, seq: 1 });
	});

	test("two servers writing as one tab: a write landing between this one's read and write is read again, not replaced", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const tab = tabOfKey('key1');
		const store = w.ed.store as { read: typeof w.ed.store.read };
		const real = store.read.bind(w.ed.store);
		let reads = 0;
		store.read = async (collection, path) => {
			const r = await real(collection, path);
			// The other server's write, just after this call read the document to change it.
			if (collection === 'pages' && path === 'about' && ++reads === 2) {
				await w.ed.store.write({ file: r.entry.file, base: r.text, document: { ...r.document, title: 'From the other server' } as AnyDocument }, { person: me, tab, release: true, seq: null });
			}
			return r;
		};
		const r = await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'hidden', value: true }] });
		store.read = real;
		assert.equal(r.error, false, r.text);
		const now = await w.ed.store.read('pages', 'about');
		assert.equal(now.document.title, 'From the other server');
		assert.equal((now.document as { hidden?: boolean }).hidden, true);
	});

	test('two calls on one document sent together run in the order they came', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const set = (title: string) => tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: title }] });
		const answers = await Promise.all([set('First'), set('Second')]);
		assert.deepEqual(answers.map((a) => a.error), [false, false]);
		assert.equal((await w.ed.store.read('pages', 'about')).document.title, 'Second');
	});

	test('a row change with no field is refused on its own, and the other changes are kept', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const r = await tool(w, key, 'caracms_update_document', { collection: 'case-studies', path: 'tiny', changes: [{ op: 'set', field: 'client', value: 'kept' }, { op: 'add_row', value: 'tiny' }, { op: 'move_row', row: 0, to: 1 }] });
		assert.equal(r.error, false, r.text);
		assert.deepEqual(r.value.not_taken.map((n: { change: number; reason: string }) => [n.change, n.reason]), [
			[1, '"field" names the list.'],
			[2, '"field" names the list.'],
		]);
		assert.equal((await read(w, key, 'case-studies', 'tiny')).client, 'kept');
	});

	test('a title, and a search title or description, is one line: line breaks, control characters and an empty title are refused', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const r = await tool(w, key, 'caracms_update_document', {
			collection: 'pages',
			path: 'about',
			changes: [
				{ op: 'set', field: 'title', value: 'Line one\nLine two' },
				{ op: 'set', field: 'title', value: 'Tab\there' },
				{ op: 'set', field: 'title', value: '   ' },
				{ op: 'set', field: 'seo.description', value: 'One\ntwo' },
				{ op: 'set', field: 'seo.title', value: 'Fine' },
			],
		});
		assert.equal(r.error, false, r.text);
		assert.deepEqual(r.value.not_taken.map((n: { change: number }) => n.change), [0, 1, 2, 3]);
		assert.match(r.value.not_taken[0].reason, /no line breaks or control characters/);
	});

	test("search leaves Site Settings' sign-in lists out", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const found = await tool(w, key, 'caracms_search', { query: 'example.com', limit: 50 });
		for (const r of found.value.results) for (const m of r.matches) assert.doesNotMatch(m.where, /^(editors|readers)\b/, JSON.stringify(m));
	});

	test("a shared block's fields can be named as search names them", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(me.email);
		const r = await tool(w, key, 'caracms_update_document', { collection: 'shared', path: 'footer', changes: [{ op: 'set', field: 'block.text', value: 'Come over.' }] });
		assert.equal(r.error, false, r.text);
		assert.equal(r.value.not_taken, undefined, JSON.stringify(r.value.not_taken));
		assert.equal((await read(w, key, 'shared', 'footer')).block.text, 'Come over.');
	});

	test('a key made when the list then fails is still answered, as the list', async () => {
		const w = await connectorWorld(s);
		(w.cloud.rows as unknown as { filter: () => never }).filter = () => {
			throw new TypeError('fetch failed');
		};
		const response = await w.connector.setup(new Request(`${ORIGIN}/_caracms/connector`, { method: 'POST', body: JSON.stringify({ action: 'make', label: 'My laptop' }), headers: { 'content-type': 'application/json' } }), me);
		assert.equal(response.status, 200);
		const body = (await response.json()) as { made: { id: string; key: string }; keys: { id: string; label: string; lastFour: string }[] };
		assert.ok(body.made.key.startsWith('cek_'));
		assert.deepEqual(body.keys.map((k) => [k.id, k.label, k.lastFour]), [[body.made.id, 'My laptop', body.made.key.slice(-4)]]);
		assert.equal(w.lines.some((l) => l.includes(body.made.key)), false, "the key's text is never logged");
	});

	test('the keys table says Today for a time on today\'s date', () => {
		const now = Date.parse('2026-12-13T15:00:00');
		assert.equal(dayOf(Date.parse('2026-12-13T08:00:00'), now), 'Today');
		assert.equal(dayOf(Date.parse('2026-12-02T08:00:00'), now), '2 Dec');
		assert.equal(dayOf(Date.parse('2025-12-02T08:00:00'), now), '2 Dec 2025');
	});
});
