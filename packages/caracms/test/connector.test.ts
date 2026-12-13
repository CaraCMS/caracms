// The connector, in-process: who may call, and the tools end to end, on the in-memory
// GitHub and Redis with a stand-in for CaraCMS Cloud's key routes.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { CreateSite } from './helpers/create-site.ts';
import { connectorWorld, ORIGIN, rpc, tool } from './helpers/connector-world.ts';
import { makeMoveSite } from './helpers/move-site.ts';

let s: CreateSite;
before(() => {
	s = makeMoveSite({ repoPath: 'starter' });
});
after(() => s.cleanup());

describe('the connector', () => {
	test('a key opens it, and the tools list is the fourteen', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		const listed = await rpc(w, key, 'tools/list');
		assert.equal(listed.status, 200, JSON.stringify(listed.body));
		assert.equal(listed.body.result.tools.length, 14);
		const site = await tool(w, key, 'caracms_site');
		assert.equal(site.error, false, site.text);
		assert.ok(site.value.collections.some((c: any) => c.name === 'pages'));
	});

	test('no key, a made-up key, and a removed editor are refused', async () => {
		const w = await connectorWorld(s);
		assert.equal((await rpc(w, null, 'tools/list')).status, 401);
		assert.equal((await rpc(w, `cek_${'z'.repeat(43)}`, 'tools/list')).status, 401);
		const key = w.cloud.issue('aoife@example.com');
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		w.allow.splice(w.allow.indexOf('aoife@example.com'), 1);
		assert.equal((await rpc(w, key, 'tools/list')).status, 401);
	});

	test('read, change a field, see it waiting, publish', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		const docs = await tool(w, key, 'caracms_list_documents', { collection: 'pages' });
		assert.equal(docs.error, false, docs.text);
		const about = docs.value.documents.find((d: any) => d.path === 'about');
		assert.ok(about, JSON.stringify(docs.value));
		assert.ok(about.editor.startsWith(`${ORIGIN}/admin`));
		const read = await tool(w, key, 'caracms_read_document', { collection: 'pages', path: 'about' });
		assert.equal(read.error, false, read.text);
		const changed = await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: 'About us, changed' }] });
		assert.equal(changed.error, false, changed.text);
		assert.equal((await w.ed.locks.read('content/pages/about.json')), null, 'the lock is gone when the tool answers');
		const waiting = await tool(w, key, 'caracms_waiting');
		assert.deepEqual(waiting.value.waiting.map((x: any) => x.title), ['About us, changed']);
		assert.deepEqual(waiting.value.waiting[0].changed_by, ['aoife@example.com']);
		const published = await tool(w, key, 'caracms_publish');
		assert.equal(published.error, false, published.text);
		assert.equal(published.value.published, true, published.text);
		assert.deepEqual(published.value.went_out.map((x: any) => x.title), ['About us, changed']);
	});

	test('changes are taken one by one, each refusal with its reason', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		const page = { collection: 'pages', path: 'index' };
		const done = await tool(w, key, 'caracms_update_document', {
			...page,
			changes: [
				{ op: 'set', field: 'blocks.0.link', value: { label: 'Come and see us', href: '/visit' } },
				{ op: 'set', block: 0, field: 'link.label', value: 'Part of a link' },
				{ op: 'add_block', type: 'nope' },
				{ op: 'add_block', type: 'text', at: 0, fields: { heading: 'First' } },
				{ op: 'remove_block', block: 9 },
			],
		});
		assert.equal(done.error, false, done.text);
		assert.equal(done.value.changed.length, 2);
		assert.deepEqual(done.value.not_taken.map((n: any) => n.change), [1, 2, 4]);
		assert.match(done.value.not_taken[0].reason, /set whole/);
		const read = await tool(w, key, 'caracms_read_document', page);
		assert.deepEqual(read.value.content.blocks.map((b: any) => b.type), ['text', 'links', 'text']);
		assert.equal(read.value.content.blocks[1].link.label, 'Come and see us');
		assert.equal(read.value.content.blocks[1].buttons.length, 2, 'what the change did not name is as it was');
	});

	test('a document someone has open is not written to', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		await w.ed.locks.acquire('content/pages/about.json', 'tab-1', { email: 'ciaran@example.com' });
		const refused = await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: 'Mine now' }] });
		assert.equal(refused.error, true);
		assert.match(refused.text, /ciaran@example\.com/);
		assert.equal((await tool(w, key, 'caracms_waiting')).value.waiting.length, 0);
	});

	test('who can sign in is never changed here', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		const refused = await tool(w, key, 'caracms_update_document', { collection: 'settings', path: 'site-settings', changes: [{ op: 'set', field: 'editors', value: ['someone@example.com'] }] });
		assert.equal(refused.error, true);
		assert.match(refused.text, /Who can sign in/);
		const discard = await tool(w, key, 'caracms_discard_changes', { collection: 'settings', path: 'site-settings' });
		assert.equal(discard.error, true, discard.text);
	});

	test('create, delete and discard land as waiting changes', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		assert.equal((await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'services/roofing', title: 'Roofing' })).error, false);
		assert.equal((await tool(w, key, 'caracms_create_document', { collection: 'pages', path: 'visit', title: 'Visit' })).error, true);
		assert.equal((await tool(w, key, 'caracms_delete_document', { collection: 'pages', path: 'visit' })).error, false);
		const waiting = await tool(w, key, 'caracms_waiting');
		assert.deepEqual(waiting.value.waiting.map((x: any) => [x.path, x.change]).sort(), [['services/roofing', 'new'], ['visit', 'deleted']]);
		assert.equal((await tool(w, key, 'caracms_discard_changes', { collection: 'pages', path: 'visit' })).error, false);
		assert.deepEqual((await tool(w, key, 'caracms_waiting')).value.waiting.map((x: any) => x.path), ['services/roofing']);
	});

	test('the answers when the door is shut: 405, 404, 503, 429', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		assert.equal((await w.connector.mcp(new Request(`${ORIGIN}/_caracms/mcp`))).status, 405);
		const selfHosted = await connectorWorld(s, { selfHosted: true });
		assert.equal((await rpc(selfHosted, key, 'tools/list')).status, 404);
		w.cloud.state = 'down';
		assert.equal((await rpc(w, key, 'tools/list')).status, 503);
		w.cloud.state = 'up';
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		w.ip.value = '203.0.113.99';
		const statuses: number[] = [];
		for (let i = 0; i < 12; i++) statuses.push((await rpc(w, `cek_${String(i).padStart(2, '0')}${'z'.repeat(41)}`, 'tools/list')).status);
		assert.deepEqual(statuses, [...Array(10).fill(401), 429, 429]);
		assert.equal((await rpc(w, key, 'tools/list')).status, 429, 'that address is shut out, a good key included');
		w.ip.value = '203.0.113.5';
		assert.equal((await rpc(w, key, 'tools/list')).status, 200, 'another address is not');
	});

	test('a key is remembered for a minute, and ending it here works at once', async () => {
		const w = await connectorWorld(s);
		const me = { email: 'aoife@example.com' };
		const setup = async (body?: unknown) => {
			const r = await w.connector.setup(new Request(`${ORIGIN}/_caracms/connector`, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}), me);
			return { status: r.status, body: (await r.json()) as any };
		};
		const made = await setup({ action: 'make', label: 'My laptop' });
		assert.equal(made.status, 200);
		assert.match(made.body.made.key, /^cek_/);
		assert.equal((await setup()).body.keys[0].lastFour, made.body.made.key.slice(-4));
		assert.equal(JSON.stringify((await setup()).body).includes(made.body.made.key), false, 'the key is shown once');
		const checks = () => w.cloud.calls.filter((c) => c.path.endsWith('/check')).length;
		await rpc(w, made.body.made.key, 'tools/list');
		await rpc(w, made.body.made.key, 'tools/list');
		assert.equal(checks(), 1);
		w.clock.t += 61_000;
		await rpc(w, made.body.made.key, 'tools/list');
		assert.equal(checks(), 2);
		assert.equal((await setup({ action: 'end', id: made.body.made.id })).status, 200);
		assert.equal((await rpc(w, made.body.made.key, 'tools/list')).status, 401);
		assert.equal((await setup({ action: 'make', label: '' })).status, 400);
		assert.equal((await w.connector.setup(new Request(`${ORIGIN}/_caracms/connector`), null)).status, 401);
		assert.equal(((await (await w.connector.setup(new Request(`${ORIGIN}/_caracms/connector`), { email: 'owner@backup.invalid' })).json()) as any).state, 'backup');
	});

	test('the upload link takes images for its person, then ends', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue('aoife@example.com');
		const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
		const link = (await tool(w, key, 'caracms_upload_link')).value.link as string;
		assert.equal((await w.connector.upload(new Request(link))).status, 200);
		const send = (body: Buffer, name: string) => w.connector.upload(new Request(link, { method: 'POST', body: new Uint8Array(body), headers: { 'x-caracms-file-name': name } }));
		assert.equal((await send(png, 'dot.png')).status, 201);
		assert.equal((await send(Buffer.from('hello'), 'note.txt')).status, 415);
		const media = await tool(w, key, 'caracms_list_media', { by: 'aoife@example.com' });
		assert.deepEqual(media.value.images.map((i: any) => i.name), ['dot.png']);
		w.clock.t += 16 * 60_000;
		assert.equal((await w.connector.upload(new Request(link))).status, 410);
		assert.equal((await send(png, 'late.png')).status, 410);
	});
});
