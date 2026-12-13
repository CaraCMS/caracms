// Who may call the connector, and how the answers stay safe: the key's shape and the places
// a key may or may not travel, how long the site remembers a "yes", the editor lists, the
// cloud being away or refusing the site, the limits, the log, and the guard's let-through.
// In-process, on the in-memory GitHub and Redis with a stand-in for CaraCMS Cloud's key routes.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { INSTRUCTIONS, TOOL_NAMES } from '../src/connector/tools.ts';
import { hashKey, withoutConnectorKeys } from '../src/connector/keys.ts';
import { isConnectorDoor, isLetThrough } from '../src/live/auth/guard.ts';
import { issueKey, verifyKey } from '../src/live/auth/keys.ts';
import { sessionCookieFor } from '../src/live/auth/session.ts';
import { connectorWorld, liveSettings, ORIGIN, rpc, SITE_KEY, tool, type ConnectorWorld } from './helpers/connector-world.ts';
import type { CreateSite } from './helpers/create-site.ts';
import { makeMoveSite } from './helpers/move-site.ts';

let s: CreateSite;
before(() => {
	s = makeMoveSite({ repoPath: 'starter' });
});
after(() => s.cleanup());

const AOIFE = 'aoife@example.com';
const me = { email: AOIFE };
const SECOND = 60_000;

/** The setup page's own API, as the person who's signed in. */
async function setup(w: ConnectorWorld, body?: Record<string, unknown>, person: { email: string } | null = me) {
	const r = await w.connector.setup(new Request(`${ORIGIN}/_caracms/connector`, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}), person);
	return { status: r.status, body: (await r.json()) as any };
}
const checks = (w: ConnectorWorld) => w.cloud.calls.filter((c) => c.path.endsWith('/check')).length;
const rename = (w: ConnectorWorld, title: string, key: string) => tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: title }] });
const aboutTitle = async (w: ConnectorWorld) => (await w.ed.store.read('pages', 'about')).document.title;

describe('who may call (acceptance 2, 3, 4, 5)', () => {
	test('2: no key, a made-up key, a reader key, the site\'s own key and a key made on another site are refused, and change nothing', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const reader = issueKey({ email: AOIFE, site: ORIGIN, secret: liveSettings.secret, now: w.clock.t });
		assert.match(reader, /^crk1_/);
		const elsewhere = await connectorWorld(s);
		elsewhere.cloud.issue(AOIFE);
		const otherSites = elsewhere.cloud.issue(AOIFE);
		const before = await aboutTitle(w);
		for (const [what, value] of [['no header', null], ['a made-up key of the right shape', `cek_${'z'.repeat(43)}`], ['a reader key', reader], ["the site's own key", SITE_KEY], ["a key made on another site", otherSites]] as const) {
			const { status, body } = await rpc(w, value, 'tools/call', { name: 'caracms_update_document', arguments: { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: 'Not by me' }] } });
			assert.equal(status, 401, what);
			assert.equal(typeof body.error, 'string', `${what}: a sentence`);
			assert.equal(body.result, undefined, what);
		}
		assert.equal(await aboutTitle(w), before, 'nothing changed');
		assert.equal((await w.ed.actions.waiting(me)).length, 0);
		assert.equal((await rpc(w, key, 'tools/list')).status, 200, 'the real key still works');
	});

	test('3: a connector key opens nothing a reader key opens, and the reader and site keys are not connector keys', () => {
		const key = `cek_${'k'.repeat(43)}`;
		// A private site's pages and the docs kit's /mcp are opened through `checkKey` → `verifyKey`, which takes `crk1_` keys alone.
		assert.equal(verifyKey(key, { site: ORIGIN, secret: liveSettings.secret, now: Date.now() }), null);
		assert.equal(verifyKey(`${key}.${key}`, { site: ORIGIN, secret: liveSettings.secret, now: Date.now() }), null);
		const reader = issueKey({ email: AOIFE, site: ORIGIN, secret: liveSettings.secret, now: Date.now() });
		assert.equal(verifyKey(reader, { site: ORIGIN, secret: liveSettings.secret, now: Date.now() }), AOIFE, 'sanity: a reader key does verify');
	});

	test('4: a key in the address is not accepted, and the guard lets no such address through', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		for (const path of [`/_caracms/mcp/${key}`, `/_caracms/mcp/${key}/`, `/_caracms/mcp/upload/${key}`]) {
			assert.equal(isLetThrough(path, 'POST'), false, path);
			assert.equal(isLetThrough(path, 'GET'), false, path);
		}
		assert.equal(isConnectorDoor('/_caracms/mcp/upload/short', 'GET'), false, 'a token of the wrong length is no door');
		// Even if one reached the handler: no header, no entry; the address is never read for a key.
		const r = await w.connector.mcp(new Request(`${ORIGIN}/_caracms/mcp/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' }));
		assert.equal(r.status, 401);
		assert.equal(checks(w), 0, 'no call to the cloud for it');
	});

	test('5: a session cookie alone does not open it, and a call with both is judged on the key only', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const cookie = sessionCookieFor({ email: 'ciaran@example.com' }, liveSettings.secret);
		assert.equal((await rpc(w, null, 'tools/list', {}, { cookie })).status, 401, 'a signed-in editor, no key');
		assert.equal((await rpc(w, `cek_${'z'.repeat(43)}`, 'tools/list', {}, { cookie })).status, 401, "a good cookie doesn't rescue a bad key");
		assert.equal((await rpc(w, key, 'tools/list', {}, { cookie: 'caracms_session=not-a-session' })).status, 200, "a bad cookie doesn't spoil a good key");
		// With both, the change is by the key's person, not the cookie's.
		const done = await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: 'By the key' }] });
		assert.equal(done.error, false, done.text);
		const response = await w.connector.mcp(
			new Request(`${ORIGIN}/_caracms/mcp`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}`, cookie },
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'caracms_waiting', arguments: {} } }),
			}),
		);
		const said = await response.text();
		assert.match(said, /aoife@example\.com/);
		assert.doesNotMatch(said, /ciaran/);
	});
});

describe('ending a key, and who is on the list (acceptance 6, 7, 8, 9)', () => {
	test('6: the person ends their key on the setup page: 70 seconds later calls with it are refused', async () => {
		const w = await connectorWorld(s);
		const made = await setup(w, { action: 'make', label: 'Laptop' });
		const key = made.body.made.key as string;
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		assert.equal((await setup(w, { action: 'end', id: made.body.made.id })).status, 200);
		w.clock.t += 70_000;
		assert.equal((await rpc(w, key, 'tools/list')).status, 401);
		assert.equal((await setup(w)).body.keys[0].endedAt !== null, true, 'and the list says it ended');
	});

	test('7: a key ended in the cloud (by a team member, one or all of an address\'s) is refused within 70 seconds, on every site it was made for', async () => {
		const w = await connectorWorld(s);
		const first = w.cloud.issue(AOIFE, 'one');
		const second = w.cloud.issue(AOIFE, 'two');
		const third = w.cloud.issue('ciaran@example.com', 'not theirs');
		for (const k of [first, second, third]) assert.equal((await rpc(w, k, 'tools/list')).status, 200);
		// "End all of this person's keys": the console's action reaches the cloud's rows, not this site.
		for (const row of w.cloud.rows) if (row.email === AOIFE) row.endedAt = w.clock.t;
		w.clock.t += 30_000;
		assert.equal((await rpc(w, first, 'tools/list')).status, 200, 'still remembered inside its minute');
		w.clock.t += 40_000;
		assert.equal((await rpc(w, first, 'tools/list')).status, 401);
		assert.equal((await rpc(w, second, 'tools/list')).status, 401);
		assert.equal((await rpc(w, third, 'tools/list')).status, 200, "someone else's key is untouched");
	});

	test("8: an address taken off the site's editors is refused on its next call, though the cloud still holds the key; put back, the same key works", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		w.allow.splice(w.allow.indexOf(AOIFE), 1);
		const refused = await rpc(w, key, 'tools/list');
		assert.equal(refused.status, 401, 'at once, inside the key\'s remembered minute');
		assert.match(refused.body.error, /no longer sign in/);
		assert.equal(w.cloud.rows[0]!.endedAt, null, 'the cloud still holds it');
		w.allow.push(AOIFE);
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
	});

	test("9: an address that only the agency's domain entry matches works; its key ended in the cloud, it stops, with the site's list untouched", async () => {
		const w = await connectorWorld(s);
		const listBefore = [...w.allow];
		assert.ok(w.allow.includes('@agency.example.org') && !w.allow.includes('dev@agency.example.org'));
		const key = w.cloud.issue('dev@agency.example.org');
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		w.cloud.rows[0]!.endedAt = w.clock.t;
		w.clock.t += 70_000;
		assert.equal((await rpc(w, key, 'tools/list')).status, 401);
		assert.deepEqual(w.allow, listBefore);
	});
});

describe('the cloud being away or refusing the site (acceptance 11, 12, 13)', () => {
	test("11: with the cloud unreachable a call is answered \"unavailable\", a key that worked minutes ago included, and the editor still saves and publishes", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		w.clock.t += 5 * 60_000;
		w.cloud.state = 'down';
		const down = await rpc(w, key, 'tools/list');
		assert.equal(down.status, 503);
		assert.match(down.body.error, /couldn't be reached/);
		assert.ok(down.response.headers.get('retry-after'));
		// The editor carries on: a person's own save and publish.
		const opened = await w.ed.store.read('pages', 'about');
		await w.ed.store.write({ file: opened.entry.file, base: opened.text, document: { ...opened.document, title: 'Saved while the cloud was away' } as typeof opened.document }, { person: me, tab: 'tab-aoife', release: true, seq: null });
		const published = await w.ed.actions.publish(me);
		assert.equal(published.result, 'published');
		w.cloud.state = 'up';
		assert.equal((await rpc(w, key, 'tools/list')).status, 200, 'and when it is back, the key works again');
	});

	test("12: the site's own key refused is \"unavailable\", never \"that key isn't known\", and nothing is remembered about the connector key", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		for (const refusal of [
			{ error: 'unknown_key', message: 'That key is not known.', status: 401 },
			{ error: 'revoked_key', message: 'That key was revoked.', status: 401 },
			{ error: 'team_off', message: 'This team is switched off.', status: 403 },
		]) {
			w.cloud.state = refusal;
			for (let i = 0; i < 12; i++) {
				const r = await rpc(w, key, 'tools/list');
				assert.equal(r.status, 503, `${refusal.error} #${i}`);
				assert.doesNotMatch(r.body.error, /ended, or made for another site/);
			}
		}
		// Twelve refusals of the site, none of them counted against the address.
		w.cloud.state = 'up';
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
		assert.equal(checks(w), 1, "the cloud's refusals recorded nothing: the one check that counted was the answer");
	});

	test("12b: a refusal the cloud answers in a sentence of its own is carried to the setup page and the 503, and never blamed on the cloud not answering; a 5xx and a dead cloud keep the usual words", async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const sentence = "This site's team is switched off. Ask CaraCMS to switch it back on.";
		w.cloud.state = { error: 'team_off', message: sentence, status: 403 };
		const page = await setup(w);
		assert.equal(page.status, 200);
		assert.equal(page.body.state, 'unavailable');
		assert.equal(page.body.reason, sentence);
		assert.equal(page.body.message, sentence);
		const made = await setup(w, { action: 'make', label: 'Laptop' });
		assert.equal(made.status, 503);
		assert.equal(made.body.error, sentence);
		const call = await rpc(w, key, 'tools/list');
		assert.equal(call.status, 503, 'a refusal is still never "that key is refused"');
		assert.ok(call.body.error.includes(sentence));
		assert.doesNotMatch(call.body.error, /couldn't be reached/);
		assert.ok(!w.lines.some((line) => line.includes(key)), 'no key in the log');
		// Nothing was answered, or the cloud answered with a server error: today's words, and no reason.
		for (const state of ['down', { error: 'internal', message: 'Something broke on our side.', status: 500 }] as const) {
			w.cloud.state = state;
			const away = await setup(w);
			assert.equal(away.body.state, 'unavailable');
			assert.equal(away.body.reason, undefined);
			assert.match(away.body.message, /couldn't be reached/);
			const down = await rpc(w, key, 'tools/list');
			assert.equal(down.status, 503);
			assert.match(down.body.error, /couldn't be reached/);
			assert.ok(!down.body.error.includes('Something broke'));
		}
		// The site's own key refused stays the developer's: no reason on the page.
		w.cloud.state = { error: 'revoked_key', message: 'That key was revoked.', status: 401 };
		assert.equal((await setup(w)).body.reason, undefined);
		w.cloud.state = 'up';
		assert.equal((await setup(w)).body.state, 'ready');
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
	});

	test('13: a self-hosted site has no setup page to make a key on (it says the connector needs the Cloud), and the address answers 404', async () => {
		const w = await connectorWorld(s, { selfHosted: true });
		const page = await setup(w);
		assert.equal(page.body.state, 'self-hosted');
		assert.match(page.body.message, /needs CaraCMS Cloud/);
		assert.deepEqual(page.body.keys, []);
		const made = await setup(w, { action: 'make', label: 'x' });
		assert.equal(made.body.made, undefined, 'no key is made');
		for (const key of [null, `cek_${'k'.repeat(43)}`]) assert.equal((await rpc(w, key, 'tools/list')).status, 404);
		assert.equal((await w.connector.upload(new Request(`${ORIGIN}/_caracms/mcp/upload/${'a'.repeat(43)}`))).status, 404);
	});
});

describe('the limits, the log, what the cloud holds, the answers (acceptance 16, 17, 18, 19)', () => {
	test('16: a value not shaped like a connector key is refused without a call to the cloud; ten refused keys in ten minutes shut an address out, whatever it sends, until the window ends', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const reader = issueKey({ email: AOIFE, site: ORIGIN, secret: liveSettings.secret, now: w.clock.t });
		for (const odd of [reader, SITE_KEY, 'cek_short', `cek_${'+'.repeat(43)}`, `cek_${'z'.repeat(44)}`, 'nonsense']) assert.equal((await rpc(w, odd, 'tools/list')).status, 401, odd);
		assert.equal(w.cloud.calls.length, 0, 'none of them reached the cloud');
		// Four of those counted; six more, then the address is shut out.
		for (let i = 0; i < 4; i++) assert.equal((await rpc(w, `cek_${String(i).padStart(2, '0')}${'z'.repeat(41)}`, 'tools/list')).status, 401);
		const shut = await rpc(w, key, 'tools/list');
		assert.equal(shut.status, 429, 'a good key is shut out too');
		assert.ok(Number(shut.response.headers.get('retry-after')) > 0);
		assert.equal((await rpc(w, null, 'tools/list')).status, 429, 'with no header');
		assert.equal((await w.connector.mcp(new Request(`${ORIGIN}/_caracms/mcp`))).status, 405, 'a GET is answered before it');
		w.clock.t += 10 * 60_000 + 1000;
		assert.equal((await rpc(w, key, 'tools/list')).status, 200, 'the window ends');
	});

	test('16: more than 300 calls a minute from one address is a 429 with Retry-After', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		let status = 0;
		for (let i = 0; i < 301; i++) status = (await rpc(w, key, 'tools/list')).status;
		assert.equal(status, 429);
		w.clock.t += 61_000;
		assert.equal((await rpc(w, key, 'tools/list')).status, 200);
	});

	test('17: the line logged for a call has any connector key, or Bearer value, blanked', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const stray = `cek_${'q'.repeat(43)}`;
		// A key as a model might paste it into a tool's input: in a search, in a path that isn't there.
		await tool(w, key, 'caracms_search', { query: `${stray} and the other ${key}` });
		await tool(w, key, 'caracms_site', { collection: stray });
		await tool(w, key, 'caracms_update_document', { collection: 'pages', path: 'about', changes: [{ op: 'set', field: 'title', value: `Authorization: Bearer ${key}` }] });
		await rpc(w, `cek_${'y'.repeat(43)}`, 'tools/list');
		const all = w.lines.join('\n');
		assert.ok(w.lines.length >= 3, 'something was logged');
		for (const secret of [key, stray, `cek_${'y'.repeat(43)}`]) assert.equal(all.includes(secret), false, `${secret.slice(0, 8)}… is in the log`);
		assert.equal(/Bearer\s+\S{6,}/.test(all), false);
		assert.equal(withoutConnectorKeys(`x Bearer abc.def y ${key}`), 'x Bearer … y cek_…');
	});

	test('18: the cloud is sent a key\'s hash and nothing else about it, after making it', async () => {
		const w = await connectorWorld(s);
		const made = await setup(w, { action: 'make', label: 'Laptop' });
		const key = made.body.made.key as string;
		assert.equal(w.cloud.calls[0]!.path, '/v1/connector/keys/make');
		assert.deepEqual(Object.keys(w.cloud.calls[0]!.body).sort(), ['email', 'label'], 'making sends who and what for, not a key');
		await rpc(w, key, 'tools/list');
		await setup(w);
		await setup(w, { action: 'end', id: made.body.made.id });
		const check = w.cloud.calls.find((c) => c.path.endsWith('/check'))!;
		assert.deepEqual(check.body, { hash: hashKey(key) });
		assert.equal(JSON.stringify(w.cloud.calls).includes(key), false, 'the key is in no call the site made');
		assert.deepEqual(Object.keys(w.cloud.rows[0]!).sort(), ['email', 'endedAt', 'hash', 'id', 'label', 'lastFour', 'lastUsedAt', 'madeAt'], 'and the row holds a hash and four characters');
	});

	test('19: GET /_caracms/mcp answers 405, never a sign-in page or a "signed out" error, with or without a key; the guard lets it through', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		for (const headers of [{} as Record<string, string>, { authorization: `Bearer ${key}` }, { cookie: sessionCookieFor({ email: AOIFE }, liveSettings.secret) }]) {
			for (const method of ['GET', 'PUT', 'DELETE']) {
				const r = await w.connector.mcp(new Request(`${ORIGIN}/_caracms/mcp`, { method, headers }));
				assert.equal(r.status, 405, method);
				assert.equal(r.headers.get('allow'), 'POST');
				assert.equal(r.headers.get('location'), null);
				assert.doesNotMatch(await r.text(), /signed-out|sign in/i);
			}
		}
		for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'HEAD']) assert.equal(isLetThrough('/_caracms/mcp', method), true, method);
		assert.equal(isLetThrough('/_caracms/connector', 'GET'), false, 'the setup page\'s API stays behind sign-in');
		assert.equal(isLetThrough(`/_caracms/mcp/upload/${'a'.repeat(43)}`, 'GET'), true);
		assert.equal(isLetThrough(`/_caracms/mcp/upload/${'a'.repeat(43)}`, 'DELETE'), false, 'the upload link takes a GET and a POST');
	});
});

describe("what the connector tells the model (acceptance 59, 60)", () => {
	test('60: its description says edits are drafts, publish only when asked, discard means back to what\'s live, and stop when someone is editing', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const init = await rpc(w, key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
		assert.equal(init.status, 200, JSON.stringify(init.body));
		const said = init.body.result.instructions as string;
		assert.equal(said, INSTRUCTIONS);
		assert.match(said, /Every edit lands as a draft/);
		assert.match(said, /Publish only when the person asks/);
		assert.match(said, /puts a document back to what is live/);
		assert.match(said, /not an undo/);
		assert.match(said, /someone is editing the document, say who and stop/);
		const listed = (await rpc(w, key, 'tools/list')).body.result.tools as { name: string; description: string }[];
		assert.deepEqual(listed.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
		const description = (name: string) => listed.find((t) => t.name === name)!.description;
		assert.match(description('caracms_discard_changes'), /back to what's live/);
		assert.match(description('caracms_discard_changes'), /not an undo/);
		assert.match(description('caracms_publish'), /only when the person asks/i);
		assert.match(description('caracms_update_document'), /draft/);
		assert.match(description('caracms_update_document'), /someone is editing the document: say who, and stop/);
	});

	test('59: moving a page, arranging pages, a collection\'s order, a file, video, submissions and who can sign in each answer with a sentence, this site\'s editor screen and a docs page', async () => {
		const w = await connectorWorld(s);
		const key = w.cloud.issue(AOIFE);
		const topics = ['move_page', 'arrange_pages', 'collection_order', 'replace_file', 'video', 'submissions', 'sign_in_lists'];
		for (const how_to of topics) {
			const r = await tool(w, key, 'caracms_site', { how_to });
			assert.equal(r.error, false, how_to);
			assert.equal(r.value.topic, how_to);
			assert.ok(r.value.how.length > 20, `${how_to}: a sentence`);
			assert.ok(r.value.editor.startsWith(`${ORIGIN}/admin`), `${how_to}: ${r.value.editor}`);
			assert.match(r.value.docs, /^https:\/\/docs\.caracms\.com\/.+\/$/, how_to);
			assert.doesNotMatch(r.text, /not supported/i);
		}
		// The ones a refused change points at carry the same.
		const refused = await tool(w, key, 'caracms_update_document', { collection: 'settings', path: 'site-settings', changes: [{ op: 'set', field: 'readers', value: [] }] });
		assert.equal(refused.error, true);
		assert.match(refused.text, /done_in_the_editor/);
		assert.match(refused.text, /docs\.caracms\.com/);
		// And the site's own answer lists them all up front.
		const site = await tool(w, key, 'caracms_site');
		assert.equal(site.value.not_done_here.length, topics.length);
		assert.equal(site.value.help, 'https://docs.caracms.com');
	});
});
