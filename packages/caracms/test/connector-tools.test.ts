// What the connector's tools do to a site, check by check: reading and finding, each kind of
// write, who else is in the document, create, delete and discard, publish and its status.
// In-process, on the in-memory GitHub and Redis; people other than the key's go through the
// editor's own store, as a tab would.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { validateSite } from '../src/cli/validate.ts';
import type { AnyDocument } from '../src/document.ts';
import { parseCreateBody } from '../src/editor/server/create.ts';
import { REFUSED_CREATES } from './helpers/create-site.ts';
import type { CreateSite } from './helpers/create-site.ts';
import { connectorWorld, makeCardSite, ORIGIN, rpc, tool, type ConnectorWorld } from './helpers/connector-world.ts';

const AOIFE = 'aoife@example.com';
const CIARAN = 'ciaran@example.com';
const me = { email: AOIFE };
const ciaran = { email: CIARAN };

let s: CreateSite;
before(() => {
	s = makeCardSite();
});
after(() => s.cleanup());

/** Someone else's change, as their tab makes it: written through the editor's store and committed, their lock let go. */
async function personEdits(w: ConnectorWorld, person: { email: string }, collection: string, path: string, edit: (document: any) => void): Promise<string> {
	const tab = `tab-${person.email.split('@')[0]}`;
	const opened = await w.ed.store.read(collection, path);
	const document = JSON.parse(JSON.stringify(opened.document));
	edit(document);
	await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: document as AnyDocument }, { person, tab, release: true, seq: null });
	await w.ed.sweep.commitFiles([opened.entry.file]);
	const held = await w.ed.locks.release(opened.entry.file, tab, person);
	if (held && held.lock.tab === tab) await w.ed.locks.drop(held, opened.entry.file);
	return opened.entry.file;
}
const textOf = async (w: ConnectorWorld, collection: string, path: string) => (await w.ed.store.read(collection, path)).text;
const update = (w: ConnectorWorld, key: string, collection: string, path: string, changes: Record<string, unknown>[]) => tool(w, key, 'caracms_update_document', { collection, path, changes });
const poll = async (w: ConnectorWorld, person: { email: string }, tab: string, file: string) => {
	const res = await w.ed.status(new Request(`${ORIGIN}/_caracms/status?file=${encodeURIComponent(file)}`, { headers: { origin: ORIGIN, 'x-caracms-tab': tab } }), person);
	assert.equal(res.status, 200);
	return (await res.json()) as any;
};
const lineDiff = (a: string, b: string) => {
	const x = a.split('\n');
	const y = b.split('\n');
	return { same: x.length === y.length, changed: x.map((l, i) => [l, y[i]] as const).filter(([l, m]) => l !== m) };
};

describe('reading and finding (acceptance 20, 21, 22, 23)', () => {
	/** A value for a field, from what `caracms_site` says about it and nothing else. */
	const sample = (f: any): unknown => {
		switch (f.kind) {
			case 'text':
				return 'Sample words';
			case 'number':
				return Number(/from (-?\d+(?:\.\d+)?)/.exec(f.takes)?.[1] ?? 1);
			case 'toggle':
				return true;
			case 'select':
				return JSON.parse(`[${/one of: (.*)$/.exec(f.takes)![1]}]`)[0];
			case 'date':
				return '2026-12-13';
			case 'link':
				return { label: 'Go', href: '/' };
			case 'buttons':
				return [];
			case 'richText':
				return [{ p: 'Hello there' }];
			case 'lockup':
				return ['One', 'Two'];
			case 'group':
				return Object.fromEntries(f.fields.map((g: any) => [g.key, sample(g)]));
			case 'list':
				return [f.each ? sample(f.each) : Object.fromEntries(f.each_row.map((g: any) => [g.key, sample(g)]))];
			default:
				return null; // a reference or an image, which need something already on the site
		}
	};

	test('20: from caracms_site alone, a document can be written for each collection, and each passes `caracms validate`', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const site = (await tool(w, key, 'caracms_site')).value;
		for (const c of site.collections) assert.ok(Array.isArray(c.fields) && c.holds, c.name);
		for (const f of [...site.blocks.flatMap((b: any) => b.fields), ...site.collections.flatMap((c: any) => c.fields)]) assert.ok(f.kind && f.takes && f.label, JSON.stringify(f));
		const made: [string, string][] = [];
		const nulls = (fields: any[]) => fields.filter((f) => !['reference', 'media'].includes(f.kind));
		for (const c of site.collections as any[]) {
			const path = `sample-${c.name}`;
			if (c.kind === 'settings') {
				const changes = nulls(c.fields).map((f) => ({ op: 'set', field: f.key, value: sample(f) })).filter((x) => !['group', 'list'].includes(c.fields.find((f: any) => f.key === x.field).kind));
				if (!changes.length) continue;
				const r = await update(w, key, c.name, 'site-settings', changes);
				assert.equal(r.error, false, r.text);
				assert.equal(r.value.not_taken, undefined, JSON.stringify(r.value.not_taken));
				made.push([c.name, 'site-settings']);
				continue;
			}
			const created = await tool(w, key, 'caracms_create_document', { collection: c.name, path, title: `Sample ${c.name}`, ...(c.kind === 'shared' ? { block_type: 'text' } : {}) });
			assert.equal(created.error, false, `${c.name}: ${created.text}`);
			made.push([c.name, path]);
			let changes: Record<string, unknown>[] = [];
			if (c.kind === 'sections') {
				changes = c.blocks.map((type: string) => {
					const b = site.blocks.find((x: any) => x.type === type);
					return { op: 'add_block', type, fields: Object.fromEntries(nulls(b.fields).map((f: any) => [f.key, sample(f)])) };
				});
			} else if (c.kind === 'shared') {
				const b = site.blocks.find((x: any) => x.type === 'text');
				changes = nulls(b.fields).map((f: any) => ({ op: 'set', field: `block.${f.key}`, value: sample(f) }));
			} else {
				for (const f of nulls(c.fields)) {
					if (f.kind === 'group') for (const g of nulls(f.fields)) changes.push({ op: 'set', field: `${f.key}.${g.key}`, value: sample(g) });
					else if (f.kind === 'list') changes.push({ op: 'add_row', field: f.key, value: (sample(f) as unknown[]).at(0) });
					else changes.push({ op: 'set', field: f.key, value: sample(f) });
				}
			}
			if (!changes.length) continue;
			const r = await update(w, key, c.name, path, changes);
			assert.equal(r.error, false, `${c.name}: ${r.text}`);
			assert.equal(r.value.not_taken, undefined, `${c.name}: ${JSON.stringify(r.value.not_taken)}`);
		}
		assert.ok(made.length >= 4, JSON.stringify(made));
		// What came out, put on disk as a developer's checkout would have it, passes the command's own check.
		const copy = makeCardSite();
		try {
			for (const [collection, path] of made) {
				const opened = await w.ed.store.read(collection, path);
				const file = join(copy.root, opened.entry.file);
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, opened.text);
			}
			const report = await validateSite(copy.site);
			// The fixture site has a few broken files of its own (they are there for other tests): only the ones written here count.
			const mine = new Set(made.map(([c, p]) => `${c === 'pages' ? 'content/pages' : c === 'journal' ? 'content/journal' : c === 'case-studies' ? 'content/case-studies' : 'content/shared'}/${p}.json`));
			assert.deepEqual(report.errors.filter((e) => mine.has(e.file)), [], JSON.stringify(report.errors));
			assert.equal(report.errors.filter((e) => !mine.has(e.file)).length, 4, "and the fixture's own four are all that is left");
		} finally {
			copy.cleanup();
		}
	});

	test('21: a search for words on the site answers with the documents and fields that hold them, drafts included, each with an editor link', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const live = await tool(w, key, 'caracms_search', { query: 'plain words' });
		const home = live.value.results.find((r: any) => r.path === 'card');
		assert.ok(home, JSON.stringify(live.value));
		assert.deepEqual(home.matches.map((m: any) => m.where), ['blocks.1.body']);
		assert.ok(home.editor.startsWith(`${ORIGIN}/admin`));
		await update(w, key, 'pages', 'about', [{ op: 'add_block', type: 'text', fields: { heading: 'Zanzibar special', body: 'Cloves and plain words.' } }]);
		const draft = await tool(w, key, 'caracms_search', { query: 'zanzibar' });
		assert.deepEqual(draft.value.results.map((r: any) => [r.collection, r.path, r.matches[0].where]), [['pages', 'about', 'blocks.1.heading']]);
		assert.match(draft.value.results[0].editor, /^https:\/\/site\.test\/admin/);
		const both = await tool(w, key, 'caracms_search', { query: 'plain words' });
		assert.deepEqual(both.value.results.map((r: any) => r.path).sort(), ['about', 'card', 'index'], 'the draft and what is live');
	});

	test('21b: a search that finds more than its limit says how many matched in all, and how to see the rest; one that is not cut short says nothing of the kind', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const all = await tool(w, key, 'caracms_search', { query: 'plain words' });
		assert.ok(all.value.results.length >= 2, JSON.stringify(all.value));
		assert.equal(all.value.matched_documents, all.value.results.length);
		assert.equal('cut_short' in all.value, false);
		const cut = await tool(w, key, 'caracms_search', { query: 'plain words', limit: 1 });
		assert.equal(cut.value.results.length, 1);
		assert.equal(cut.value.matched_documents, all.value.results.length, 'the count is of all of them, not of what is shown');
		assert.match(cut.value.cut_short, new RegExp(`Showing 1 of ${all.value.results.length} matching documents`));
		assert.match(cut.value.cut_short, /narrow/);
		assert.match(cut.value.cut_short, /"limit" \(up to 50\)/);
	});

	test('22: reading a document gives it as the editor has it now: a waiting autosave shows, not what is live', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const opened = await w.ed.store.read('pages', 'about');
		// Ciarán has typed and nothing has been committed yet.
		await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: { ...opened.document, title: 'About, mid-sentence' } as AnyDocument }, { person: ciaran, tab: 'tab-ciaran', release: false, seq: 1 });
		assert.equal(JSON.parse(w.backend.file('main', `starter/${opened.entry.file}`)!).title, 'About');
		const read = await tool(w, key, 'caracms_read_document', { collection: 'pages', path: 'about' });
		assert.equal(read.value.title, 'About, mid-sentence');
		assert.equal(read.value.content.title, 'About, mid-sentence');
		assert.deepEqual(read.value.state, { waiting: 'changed', changed_by: [CIARAN] });
		const refused = await update(w, key, 'pages', 'about', [{ op: 'set', field: 'hidden', value: true }]);
		assert.equal(refused.error, true, 'and he is in it, so it is not written to');
	});

	test('23: caracms_waiting lists what is unpublished and who changed each, as the editor\'s Publish list does', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		await personEdits(w, ciaran, 'pages', 'index', (d) => (d.title = 'Home by Ciaran'));
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'About by Aoife' }]);
		await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'fresh', title: 'Fresh' });
		await tool(w, key, 'caracms_delete_document', { collection: 'pages', path: 'visit' });
		const ours = (await tool(w, key, 'caracms_waiting')).value.waiting;
		const editor = await w.ed.actions.waiting(me);
		assert.deepEqual(
			ours.map((x: any) => [x.collection, x.path, x.title, x.change, x.changed_by]).sort(),
			editor.map((x) => [x.collection, x.path, x.title, x.change, x.editors.map((e) => e.person.email)]).sort(),
		);
		assert.deepEqual(
			Object.fromEntries(ours.map((x: any) => [x.path, [x.change, x.changed_by]])),
			{ index: ['changed', [CIARAN]], about: ['changed', [AOIFE]], fresh: ['new', [AOIFE]], visit: ['deleted', [AOIFE]] },
		);
		// And the editor's own poll lists the same files.
		const status = await poll(w, ciaran, 'tab-ciaran', 'content/pages/index.json');
		assert.deepEqual(status.waiting.map((x: any) => x.file).sort(), editor.map((x) => x.file).sort());
	});
});

describe('writing (acceptance 24 to 29, 33, 34, 41)', () => {
	test('24 and 25: changing one field changes that field and nothing else in the file; it shows as waiting under the key\'s person, and in the history under their name once published', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const before = await textOf(w, 'pages', 'card');
		const r = await update(w, key, 'pages', 'card', [{ op: 'set', block: 0, field: 'n', value: 7 }]);
		assert.equal(r.error, false, r.text);
		const after = await textOf(w, 'pages', 'card');
		const { same, changed } = lineDiff(before, after);
		assert.equal(same, true);
		assert.deepEqual(changed, [['      "n": 3,', '      "n": 7,']], 'the rest of the file is byte for byte as it was');
		// Waiting, under her name, in another person's editor.
		const seen = await poll(w, ciaran, 'tab-ciaran', 'content/pages/card.json');
		assert.deepEqual(seen.waiting.map((x: any) => [x.file, x.editors.map((e: any) => e.person.email)]), [['content/pages/card.json', [AOIFE]]]);
		assert.equal((await tool(w, key, 'caracms_publish')).error, false);
		const history = (await (await w.ed.history(new Request(`${ORIGIN}/_caracms/history`, { headers: { origin: ORIGIN } }), ciaran)).json()) as any;
		assert.equal(history.entries[0].by.email, AOIFE, 'published under the key\'s person');
		assert.equal(history.entries.length, 1);
	});

	test('26: the answer names what changed and links to the document, and the person can open it and edit straight away', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const r = await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'About, changed' }]);
		assert.deepEqual(r.value.changed.length, 1);
		assert.match(r.value.changed[0], /title/i);
		assert.equal(r.value.editor, `${ORIGIN}/admin/pages/about`);
		const file = 'content/pages/about.json';
		assert.equal(await w.ed.locks.read(file), null, 'no lock is left behind');
		const opened = await poll(w, me, 'tab-aoife-browser', file);
		assert.equal(opened.open.state, 'free', 'nothing says it is being edited elsewhere');
		const text = await textOf(w, 'pages', 'about');
		const write = await w.ed.store.write({ file, base: text, document: { ...JSON.parse(text), title: 'Typed in the editor' } as AnyDocument }, { person: me, tab: 'tab-aoife-browser', release: false, seq: 1 });
		assert.ok(write.version);
		// And another person can too, since the connector holds nothing.
		await w.ed.locks.release(file, 'tab-aoife-browser', me);
	});

	test('27 and 28: a value that does not fit is reported as not taken with the field\'s rule, the others in the call are saved; a call where nothing took is an error and saves nothing', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const r = await update(w, key, 'pages', 'card', [
			{ op: 'set', block: 0, field: 'n', value: 'seven' },
			{ op: 'set', block: 0, field: 'mood', value: 'furious' },
			{ op: 'set', block: 0, field: 'story', value: [{ p: 'Read [more](/about) here' }] },
			{ op: 'set', block: 0, field: 'n', value: 99 },
			{ op: 'set', block: 0, field: 'place.city', value: 'New town' },
			{ op: 'set', field: 'title', value: 'Card, retitled' },
		]);
		assert.equal(r.error, false, r.text);
		const why = Object.fromEntries(r.value.not_taken.map((n: any) => [n.change, n.reason]));
		assert.deepEqual(Object.keys(why), ['0', '1', '2', '3']);
		assert.match(why[0], /takes a number from 0 to 10/);
		assert.match(why[1], /takes one of: "calm", "busy"/);
		assert.match(why[2], /no links|doesn't take links|links/i);
		assert.match(why[3], /takes a number from 0 to 10/);
		assert.equal(r.value.changed.length, 2, 'the two that fit');
		const content = JSON.parse(await textOf(w, 'pages', 'card'));
		assert.equal(content.title, 'Card, retitled');
		assert.equal(content.blocks[0].place.city, 'New town');
		assert.equal(content.blocks[0].n, 3, 'the number it refused is as it was');
		assert.equal(content.blocks[0].mood, 'calm');
		// Nothing took.
		const before = await textOf(w, 'pages', 'card');
		const waitingBefore = (await w.ed.actions.waiting(me)).length;
		const none = await update(w, key, 'pages', 'card', [{ op: 'set', block: 0, field: 'n', value: 'x' }, { op: 'set', block: 0, field: 'mood', value: 'nope' }]);
		assert.equal(none.error, true);
		assert.match(none.text, /none of the changes was taken/);
		assert.match(none.text, /takes a number from 0 to 10/);
		assert.equal(await textOf(w, 'pages', 'card'), before);
		assert.equal((await w.ed.actions.waiting(me)).length, waitingBefore);
	});

	test('29: adding, removing and moving a block, and the rows of a list, leave what is not touched byte for byte as it was', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const original = await textOf(w, 'pages', 'card');
		const page = { collection: 'pages', path: 'card' };
		const check = async (changes: Record<string, unknown>[]) => {
			const r = await update(w, key, page.collection, page.path, changes);
			assert.equal(r.error, false, r.text);
			assert.equal(r.value.not_taken, undefined, JSON.stringify(r.value.not_taken));
			return JSON.parse(await textOf(w, 'pages', 'card'));
		};
		let doc = await check([{ op: 'add_block', type: 'text', at: 1, fields: { heading: 'Inserted', body: 'New.' } }]);
		assert.deepEqual(doc.blocks.map((b: any) => b.heading ?? b.type), ['card', 'Inserted', 'Second']);
		doc = await check([{ op: 'move_block', block: 1, to: 2 }]);
		assert.deepEqual(doc.blocks.map((b: any) => b.heading ?? b.type), ['card', 'Second', 'Inserted']);
		doc = await check([{ op: 'remove_block', block: 2 }]);
		assert.equal(await textOf(w, 'pages', 'card'), original, 'added, moved and removed: the file is as it was');
		doc = await check([
			{ op: 'add_row', block: 0, field: 'team', value: { name: 'Niamh', role: 'Baker' } },
			{ op: 'move_row', block: 0, field: 'team', row: 2, to: 0 },
		]);
		assert.deepEqual(doc.blocks[0].team.map((t: any) => t.name), ['Niamh', 'Aoife', 'Ciaran']);
		assert.deepEqual(doc.blocks[1], { type: 'text', heading: 'Second', body: 'Plain words.' }, 'the other block is untouched');
		doc = await check([{ op: 'remove_row', block: 0, field: 'team', row: 0 }]);
		assert.equal(await textOf(w, 'pages', 'card'), original);
	});

	test('33: two changes to one document sent at the same moment both land, neither undoing the other', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const [a, b, c] = await Promise.all([
			update(w, key, 'pages', 'card', [{ op: 'set', field: 'title', value: 'Both landed' }]),
			update(w, key, 'pages', 'card', [{ op: 'set', block: 0, field: 'n', value: 9 }]),
			update(w, key, 'pages', 'card', [{ op: 'add_row', block: 0, field: 'team', value: { name: 'Niamh', role: 'Baker' } }]),
		]);
		assert.deepEqual([a.error, b.error, c.error], [false, false, false]);
		const doc = JSON.parse(await textOf(w, 'pages', 'card'));
		assert.equal(doc.title, 'Both landed');
		assert.equal(doc.blocks[0].n, 9);
		assert.equal(doc.blocks[0].team.length, 3);
	});

	test('34: create a document, then change it in the next call: both work', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const made = await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'services/fresh', title: 'Fresh' });
		assert.equal(made.error, false, made.text);
		assert.equal(made.value.editor, `${ORIGIN}/admin/pages/services/fresh`);
		const next = await update(w, key, 'pages', 'services/fresh', [{ op: 'add_block', type: 'text', fields: { heading: 'Hello' } }]);
		assert.equal(next.error, false, next.text);
		assert.equal(JSON.parse(await textOf(w, 'pages', 'services/fresh')).blocks[0].heading, 'Hello');
		assert.equal(await w.ed.locks.read('content/pages/services/fresh.json'), null);
	});

	test('41: a change whose resulting document would be over 2 MB is refused, and nothing is saved', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const before = await textOf(w, 'pages', 'about');
		const r = await update(w, key, 'pages', 'about', [{ op: 'add_block', type: 'text', fields: { heading: 'Big', body: 'x'.repeat(2 * 1024 * 1024 + 10) } }]);
		assert.equal(r.error, true);
		assert.match(r.text, /larger than 2 MB/);
		assert.equal(await textOf(w, 'pages', 'about'), before);
		assert.equal((await w.ed.actions.waiting(me)).length, 0);
	});
});

describe('who else is in the document (acceptance 30, 31, 32, 35)', () => {
	test('30 and 31: a write to a document someone else is editing, or the key\'s own person has open in a tab, is refused naming them since when; nothing is saved', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const lock = async (person: { email: string }, tab: string, path: string) => {
			const opened = await w.ed.store.read('pages', path);
			await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: { ...opened.document, title: `${path} typed` } as AnyDocument }, { person, tab, release: false, seq: 1 });
		};
		await lock(ciaran, 'tab-ciaran', 'about');
		await lock(me, 'tab-aoife-browser', 'card');
		for (const [path, who] of [['about', CIARAN], ['card', AOIFE]] as const) {
			const r = await update(w, key, 'pages', path, [{ op: 'set', block: 0, field: 'mood', value: 'busy' }, { op: 'set', field: 'hidden', value: true }]);
			assert.equal(r.error, true, path);
			assert.match(r.text, new RegExp(`${who.replace('.', '\\.')}.*has been editing it since`), path);
			assert.match(r.text, /Tell the person and stop/);
			const read = JSON.parse(await textOf(w, 'pages', path));
			assert.equal(read.hidden, undefined, 'nothing was saved');
			assert.equal(read.title, `${path} typed`);
		}
	});

	test('32: a document someone has open but has not typed in is written to, and their tab sees it as another person\'s change', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const file = 'content/pages/about.json';
		// Ciarán's tab polls with About open and has typed nothing: presence, no lock.
		const first = await poll(w, ciaran, 'tab-ciaran', file);
		assert.equal(first.open.state, 'free');
		assert.deepEqual(first.waiting, []);
		const r = await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'About, by Claude' }]);
		assert.equal(r.error, false, r.text);
		const seen = await poll(w, ciaran, 'tab-ciaran', file);
		assert.equal(seen.open.state, 'free', 'his tab can still edit it');
		assert.equal(seen.open.lastChange.by.email, AOIFE, 'and it names who changed it');
		assert.deepEqual(seen.waiting.map((x: any) => [x.file, x.editors.map((e: any) => e.person.email)]), [[file, [AOIFE]]]);
		assert.notEqual(seen.open.lastChange.version, first.open.lastChange?.version, "it is a different version from the one his tab has");
	});

	test("35: after someone else Discards a document the connector changed, the connector's next write to it works", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const file = 'content/pages/about.json';
		assert.equal((await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'First try' }])).error, false);
		const discarded = await w.ed.actions.discard(ciaran, 'tab-ciaran', file);
		assert.ok(discarded);
		assert.equal((await textOf(w, 'pages', 'about')).includes('First try'), false);
		const again = await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'Second try' }]);
		assert.equal(again.error, false, again.text);
		assert.equal(JSON.parse(await textOf(w, 'pages', 'about')).title, 'Second try');
	});
});

describe('create, delete, discard (acceptance 36 to 41)', () => {
	test("36: creating a document follows the editor's rules for that collection, and a refusal carries the editor's own sentence", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		// The editor's own answers come from a second, untouched copy, so asking it leaves nothing behind here.
		const editor = await connectorWorld(s);
		let compared = 0;
		for (const refused of REFUSED_CREATES) {
			if (!(refused.body.collection as string in s.site.collections)) continue;
			const { collection, path, title } = refused.body as { collection: string; path: string; title: string };
			if (typeof path !== 'string' || typeof title !== 'string' || Object.keys(refused.body).some((k) => !['collection', 'path', 'title'].includes(k))) continue;
			let editorSays = '';
			try {
				await editor.ed.store.create(parseCreateBody(refused.body), { person: me, tab: 'tab-x', release: false, seq: null });
			} catch (error) {
				editorSays = (error as Error).message;
			}
			if (!editorSays) continue;
			const r = await tool(w, key, 'caracms_create_document', { collection, path, title });
			assert.equal(r.error, true, refused.why);
			assert.ok(r.text.includes(editorSays), `${refused.why}: ${r.text} should hold "${editorSays}"`);
			compared++;
		}
		assert.ok(compared >= 12, `only ${compared} refusals compared`);
		assert.equal((await w.ed.actions.waiting(me)).length, 0, 'none of them left anything behind');
	});

	test('37: deleting a document makes it "deleted, waiting" and still live; Discard brings it back as it was', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const before = await textOf(w, 'pages', 'visit');
		const gone = await tool(w, key, 'caracms_delete_document', { collection: 'pages', path: 'visit' });
		assert.equal(gone.error, false, gone.text);
		assert.deepEqual((await tool(w, key, 'caracms_waiting')).value.waiting.map((x: any) => [x.path, x.change]), [['visit', 'deleted']]);
		assert.ok(w.backend.file('main', 'starter/content/pages/visit.json'), 'still live: main has it');
		const back = await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'visit' });
		assert.equal(back.error, false, back.text);
		assert.match(back.value.now, /back/);
		assert.equal(await textOf(w, 'pages', 'visit'), before);
		assert.deepEqual((await tool(w, key, 'caracms_waiting')).value.waiting, []);
	});

	test('38: Discard puts a waiting document back to what is live and names everyone whose changes went; it is refused while someone is editing', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const live = await textOf(w, 'pages', 'about');
		await personEdits(w, ciaran, 'pages', 'about', (d) => (d.title = 'About by Ciaran'));
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'hidden', value: true }]);
		// Someone is typing in it: refused, and nothing is lost.
		const opened = await w.ed.store.read('pages', 'about');
		await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: { ...opened.document, title: 'Typing…' } as AnyDocument }, { person: ciaran, tab: 'tab-ciaran', release: false, seq: 1 });
		const refused = await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'about' });
		assert.equal(refused.error, true);
		assert.match(refused.text, /is being edited by .*ciaran@example\.com/);
		assert.equal(JSON.parse(await textOf(w, 'pages', 'about')).title, 'Typing…');
		await w.ed.sweep.commitFiles([opened.entry.file]);
		const held = await w.ed.locks.release(opened.entry.file, 'tab-ciaran', ciaran);
		if (held) await w.ed.locks.drop(held, opened.entry.file);
		const done = await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'about' });
		assert.equal(done.error, false, done.text);
		assert.deepEqual(done.value.changes_removed_were_by.map((p: any) => p.email).sort(), [AOIFE, CIARAN]);
		assert.equal(await textOf(w, 'pages', 'about'), live);
		assert.equal((await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'about' })).error, true, 'nothing left to discard says so');
	});

	test("39: a change to Site Settings' editors or readers is refused, pointing at the editor, while another field in the same call is saved; Discard on Site Settings is refused", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const r = await update(w, key, 'settings', 'site-settings', [
			{ op: 'set', field: 'editors', value: ['someone@example.com'] },
			{ op: 'set', field: 'readers', value: ['someone@example.com'] },
			{ op: 'set', field: 'title', value: 'Settings, retitled' },
		]);
		assert.equal(r.error, false, r.text);
		assert.deepEqual(r.value.not_taken.map((n: any) => n.change), [0, 1]);
		for (const n of r.value.not_taken) {
			assert.match(n.reason, /Who can sign in/);
			assert.ok(n.done_in_the_editor.editor.startsWith(`${ORIGIN}/admin`));
		}
		const saved = JSON.parse(await textOf(w, 'settings', 'site-settings'));
		assert.equal(saved.title, 'Settings, retitled');
		assert.deepEqual(saved.editors, [], 'the list is as it was');
		const discard = await tool(w, key, 'caracms_discard_changes', { collection: 'settings', path: 'site-settings' });
		assert.equal(discard.error, true);
		assert.match(discard.text, /Discard it in the editor/);
		// Reading and searching leave the lists out, too.
		assert.equal('editors' in (await tool(w, key, 'caracms_read_document', { collection: 'settings', path: 'site-settings' })).value.content, false);
	});

	test('40: a path outside the site\'s collections, with "..", or to a file that is not a document, is refused, and nothing outside a collection\'s folder is read or written', async () => {
		const world = makeCardSite({ 'content/pages/notes.txt': 'not a document\n', 'content/pages/odd.json.bak': '{}\n' });
		try {
			const w = await connectorWorld(world);
			const key = w.cloud.issue(AOIFE);
			const files = () => [...w.backend.refs.keys()].map((r) => w.backend.refs.get(r));
			const tip = files();
			const bad = ['../outside-root', 'services/../../x', '/etc/passwd', 'a\\b', '.hidden', 'notes.txt', 'odd.json.bak', '', 'studio//visit'];
			for (const path of bad) {
				for (const [name, args] of [
					['caracms_read_document', { collection: 'pages', path }],
					['caracms_update_document', { collection: 'pages', path, changes: [{ op: 'set', field: 'title', value: 'x' }] }],
					['caracms_delete_document', { collection: 'pages', path }],
					['caracms_discard_changes', { collection: 'pages', path }],
					['caracms_create_document', { collection: 'pages', path, title: 'X' }],
				] as const) {
					const r = await tool(w, key, name, args);
					assert.equal(r.error, true, `${name} ${JSON.stringify(path)}`);
				}
			}
			for (const [name, args] of [
				['caracms_read_document', { collection: 'pages', path: 'nowhere' }],
				['caracms_update_document', { collection: 'pages', path: 'nowhere', changes: [{ op: 'set', field: 'title', value: 'x' }] }],
				['caracms_delete_document', { collection: 'pages', path: 'nowhere' }],
				['caracms_discard_changes', { collection: 'pages', path: 'nowhere' }],
			] as const) assert.equal((await tool(w, key, name, args)).error, true, `${name} on a document that is not there`);
			for (const collection of ['other', '..', 'pages/../journal', '__proto__']) assert.equal((await tool(w, key, 'caracms_read_document', { collection, path: 'about' })).error, true, collection);
			assert.deepEqual(files(), tip, 'no commit was made');
			assert.deepEqual(await w.ed.actions.waiting(me), []);
		} finally {
			world.cleanup();
		}
	});
});

describe('images in a write (acceptance 51)', () => {
	test('51: an image with no alt text is named in the write\'s answer so the model can offer some, and setting alt text is an ordinary field edit', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
		const link = (await tool(w, key, 'caracms_upload_link')).value.link as string;
		const sent = await w.connector.upload(new Request(link, { method: 'POST', body: new Uint8Array(png), headers: { 'x-caracms-file-name': 'cat.png' } }));
		assert.equal(sent.status, 201);
		const image = (await sent.json()) as { key: string };
		const set = await update(w, key, 'pages', 'card', [{ op: 'set', block: 0, field: 'photo', value: { key: image.key } }]);
		assert.equal(set.error, false, set.text);
		assert.equal(set.value.images_without_alt_text?.length, 1, JSON.stringify(set.value));
		assert.equal(set.value.images_without_alt_text[0].block, 0);
		assert.match(set.value.alt_text_note, /caracms_view_image/);
		const alt = await update(w, key, 'pages', 'card', [{ op: 'set', block: 0, field: 'photo', value: { key: image.key, alt: 'One white pixel' } }]);
		assert.equal(alt.error, false, alt.text);
		assert.equal(alt.value.images_without_alt_text, undefined);
		assert.deepEqual(JSON.parse(await textOf(w, 'pages', 'card')).blocks[0].photo, { key: image.key, alt: 'One white pixel' });
	});
});

describe('publish (acceptance 52 to 58)', () => {
	test('52: nothing the connector does publishes, except the publish tool', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const main = w.backend.refs.get('main');
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'Draft only' }]);
		await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'fresh', title: 'Fresh' });
		await tool(w, key, 'caracms_delete_document', { collection: 'pages', path: 'visit' });
		await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'visit' });
		await tool(w, key, 'caracms_upload_link');
		for (const name of ['caracms_site', 'caracms_list_documents', 'caracms_list_media', 'caracms_waiting', 'caracms_publish_status']) await tool(w, key, name);
		w.clock.t += 10 * 60_000;
		assert.equal(w.backend.refs.get('main'), main, 'main did not move');
		assert.equal((await tool(w, key, 'caracms_publish_status')).value.state, 'none');
		assert.equal((await tool(w, key, 'caracms_waiting')).value.waiting.length, 2);
		const published = await tool(w, key, 'caracms_publish');
		assert.equal(published.value.published, true);
		assert.notEqual(w.backend.refs.get('main'), main);
	});

	test('53: publish sends everything waiting and lists each document that went out and whose changes it held', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		await personEdits(w, ciaran, 'pages', 'index', (d) => (d.title = 'Home by Ciaran'));
		await personEdits(w, ciaran, 'pages', 'about', (d) => (d.title = 'About by Ciaran'));
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'hidden', value: true }]);
		const r = await tool(w, key, 'caracms_publish');
		assert.equal(r.error, false, r.text);
		const went = Object.fromEntries(r.value.went_out.map((x: any) => [x.path, x.changes_by.sort()]));
		assert.deepEqual(went, { index: [CIARAN], about: [AOIFE, CIARAN] });
		assert.equal(r.value.held_back, undefined);
		assert.deepEqual((await tool(w, key, 'caracms_waiting')).value.waiting, []);
		assert.equal(JSON.parse(w.backend.file('main', 'starter/content/pages/index.json')!).title, 'Home by Ciaran', "another person's change went too");
	});

	test("54: a document the editor would hold back is reported as held back with the editor's reason, and the rest goes", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		await personEdits(w, ciaran, 'pages', 'about', (d) => (d.title = ''));
		const waiting = (await tool(w, key, 'caracms_waiting')).value.waiting;
		assert.equal(waiting[0].publish_would_hold_it_back, 'its title is empty');
		const only = await tool(w, key, 'caracms_publish');
		assert.equal(only.value.published, false);
		assert.deepEqual(only.value.held_back.map((h: any) => h.reason), ['its title is empty']);
		await update(w, key, 'pages', 'card', [{ op: 'set', field: 'title', value: 'Card, retitled' }]);
		const both = await tool(w, key, 'caracms_publish');
		assert.equal(both.value.published, true);
		assert.deepEqual(both.value.went_out.map((x: any) => x.path), ['card']);
		assert.deepEqual(both.value.held_back.map((h: any) => h.reason), ['its title is empty']);
		assert.deepEqual((await tool(w, key, 'caracms_waiting')).value.waiting.map((x: any) => x.path), ['about'], 'it is still waiting');
	});

	test('55: publish while one is running joins it and says so', async () => {
		const w = await connectorWorld(s, { timings: { publishAnswerMs: 5 } });
		const key = w.cloud.issue(AOIFE);
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'Slow to go' }]);
		const real = w.backend.compare.bind(w.backend);
		w.backend.compare = async (...args: Parameters<typeof real>) => {
			await new Promise((resolve) => setTimeout(resolve, 60));
			return real(...args);
		};
		const r = await tool(w, key, 'caracms_publish');
		assert.equal(r.error, false, r.text);
		assert.equal(r.value.published, true);
		assert.match(r.value.result, /already running, or this one is taking a while: it carries on/);
		assert.ok(r.value.status);
		await new Promise((resolve) => setTimeout(resolve, 200));
		assert.equal(JSON.parse(w.backend.file('main', 'starter/content/pages/about.json')!).title, 'Slow to go', 'and it did finish');
	});

	test("56: the model can ask whether the last publish has reached the live site and gets the editor's own state: publishing, live, failed, slow", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		w.running.value = '0'.repeat(40);
		const state = async () => (await tool(w, key, 'caracms_publish_status')).value;
		assert.equal((await state()).state, 'none');
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'On its way' }]);
		const published = await tool(w, key, 'caracms_publish');
		assert.equal(published.value.status, 'publishing');
		const sha = w.backend.refs.get('main')!;
		let now = await state();
		assert.equal(now.state, 'publishing');
		assert.equal(now.last_publish.by, AOIFE);
		assert.deepEqual(now.last_publish.documents, ['On its way']);
		w.clock.t += 60 * 60_000;
		assert.equal((await state()).state, 'slow');
		const at = new Date(w.clock.t).toISOString();
		w.backend.deployments.push({ id: 1, sha, environment: 'site / production', createdAt: at, statuses: [{ state: 'failure', createdAt: at }] });
		w.clock.t += 30_000; // the editor reads deployments at most every few seconds
		now = await state();
		assert.equal(now.state, 'failed');
		assert.match(now.meaning, /failed to deploy/);
		w.running.value = sha;
		now = await state();
		assert.equal(now.state, 'live');
		assert.equal(now.meaning, 'The last publish is live.');
	});

	test('57: with nothing waiting, publish says so and does nothing', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const main = w.backend.refs.get('main');
		const r = await tool(w, key, 'caracms_publish');
		assert.equal(r.error, false, r.text);
		assert.equal(r.value.published, false);
		assert.match(r.value.result, /Nothing is waiting/);
		assert.equal(w.backend.refs.get('main'), main);
		assert.equal((await tool(w, key, 'caracms_publish_status')).value.state, 'none');
	});

	test('58: publishing through the connector shows the "published as it stood" notice to someone who had a published document open', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const file = 'content/pages/about.json';
		await update(w, key, 'pages', 'about', [{ op: 'set', field: 'title', value: 'About, going out' }]);
		// Ciarán's tab has About open (it polled with it), and has typed nothing.
		await poll(w, ciaran, 'tab-ciaran', file);
		assert.equal((await tool(w, key, 'caracms_publish')).value.published, true);
		const seen = await poll(w, ciaran, 'tab-ciaran', file);
		const notice = seen.notices.find((n: any) => n.kind === 'published-as-it-stood');
		assert.ok(notice, JSON.stringify(seen.notices));
		assert.equal(notice.file, file);
		assert.equal(notice.by.email, AOIFE);
		assert.equal(notice.title, 'About, going out');
		assert.equal((await poll(w, me, 'tab-aoife', file)).notices.length, 0, 'not for the publisher');
	});
});

test('the tools list is the fourteen, whatever calls are made first', async () => {
	const w = await connectorWorld(s);
	const key = w.cloud.issue(AOIFE);
	assert.equal((await rpc(w, key, 'tools/list')).body.result.tools.length, 14);
});
