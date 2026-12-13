// The connector at the doors a site really has: behind `caracms start`'s gate on a private
// site and while the pre-launch password is on (the gate in this process, over a real HTTP
// server, with the connector itself as the app's answer), and in the two kinds of site that
// have no connector, local mode and a self-hosted live site (a dev server each).
import assert from 'node:assert/strict';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { createGate } from '../bin/gate.mjs';
import { resetConnector } from '../src/connector/process.ts';
import { connectorWorld, type ConnectorWorld } from './helpers/connector-world.ts';
import type { CreateSite } from './helpers/create-site.ts';
import { makeMoveSite } from './helpers/move-site.ts';
import { browserSkip, startDevSite } from './helpers/dev-site.ts';
import { AOIFE, cookieFor, startLiveSite } from './helpers/live-site.ts';

let s: CreateSite;
let w: ConnectorWorld;
const servers: Server[] = [];
before(async () => {
	s = makeMoveSite({ repoPath: 'starter' });
	w = await connectorWorld(s);
});
after(async () => {
	s.cleanup();
	await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
});

/** The connector, as the app behind the gate: what the site's route does with a request. */
async function app(req: IncomingMessage, res: ServerResponse) {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
	const url = `https://site.test${req.url}`;
	const body = chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
	const request = new Request(url, { method: req.method, headers, ...(body ? { body: new Uint8Array(body) } : {}) });
	const response = new URL(url).pathname.startsWith('/_caracms/mcp/upload/') ? await w.connector.upload(request) : new URL(url).pathname === '/_caracms/mcp' ? await w.connector.mcp(request) : new Response('the page', { status: 200 });
	res.writeHead(response.status, Object.fromEntries(response.headers));
	res.end(Buffer.from(await response.arrayBuffer()));
}

async function gateOn(options: Record<string, unknown>): Promise<number> {
	const gate = createGate({
		handler: app,
		clientIpSource: 'socket',
		siteUrl: 'https://site.test',
		log: () => {},
		// A private site's gate asks the app who this is; a connector call brings no cookie, so the answer is none.
		access: async () => ({ kind: 'none' }),
		...options,
	});
	const server = createServer(gate);
	servers.push(server);
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	return (server.address() as AddressInfo).port;
}

function ask(port: number, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
	return new Promise((resolve, reject) => {
		const req = request({ host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers: init.headers }, (res) => {
			const chunks: Buffer[] = [];
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
		});
		req.on('error', reject);
		req.end(init.body);
	});
}

const CALL = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
const MCP_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const tools = (body: string) => {
	const data = body.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
	return JSON.parse(data.length ? data[data.length - 1]! : body).result?.tools as { name: string }[] | undefined;
};

describe('the gate (acceptance 14, 15)', () => {
	test("15: on a private site behind caracms start, a call with a connector key and no cookie gets the connector's own answer, not the gate's sign-in refusal", async () => {
		const port = await gateOn({ visibility: 'private' });
		const key = w.cloud.issue(AOIFE);
		// A page asked for with no cookie is turned away: the gate is on.
		const page = await ask(port, '/', { headers: { accept: 'text/html' } });
		assert.equal(page.status, 303);
		assert.match(String(page.headers.location), /^\/admin\/login/);
		// The connector with a key: its own MCP reply.
		const answered = await ask(port, '/_caracms/mcp', { method: 'POST', headers: { ...MCP_HEADERS, authorization: `Bearer ${key}` }, body: CALL });
		assert.equal(answered.status, 200, answered.body);
		assert.equal(tools(answered.body)?.length, 14);
		// With no key it is the connector that says so, in words, not the gate's empty 401 or a redirect.
		const noKey = await ask(port, '/_caracms/mcp', { method: 'POST', headers: MCP_HEADERS, body: CALL });
		assert.equal(noKey.status, 401);
		assert.equal(noKey.headers.location, undefined);
		assert.match(JSON.parse(noKey.body).error, /needs a connector key/);
		// The docs kit's own /mcp on the same site is the gate's: a connector key opens nothing there.
		const docs = await ask(port, '/mcp', { method: 'POST', headers: { ...MCP_HEADERS, authorization: `Bearer ${key}` }, body: CALL });
		assert.equal(docs.status, 401);
		assert.equal(docs.body, '');
		// And a connector key is no way into a page.
		assert.equal((await ask(port, '/', { headers: { accept: 'text/html', authorization: `Bearer ${key}` } })).status, 303);
		assert.equal((await ask(port, '/guides/setup.md', { headers: { accept: '*/*', authorization: `Bearer ${key}` } })).status, 401);
	});

	test("14: with the pre-launch password on, the connector works with a key and no password; a page still wants the password", async () => {
		const port = await gateOn({ visibility: 'public', prelaunch: 'site:launch-day' });
		const key = w.cloud.issue(AOIFE);
		assert.equal((await ask(port, '/')).status, 401, 'the page asks for the password');
		const answered = await ask(port, '/_caracms/mcp', { method: 'POST', headers: { ...MCP_HEADERS, authorization: `Bearer ${key}` }, body: CALL });
		assert.equal(answered.status, 200, answered.body);
		assert.equal(tools(answered.body)?.length, 14);
		// The password's own header is Basic: a connector key in it is no password, and the password is no connector key.
		const basic = `Basic ${Buffer.from('site:launch-day').toString('base64')}`;
		assert.equal((await ask(port, '/_caracms/mcp', { method: 'POST', headers: { ...MCP_HEADERS, authorization: basic }, body: CALL })).status, 401);
		assert.equal((await ask(port, '/', { headers: { authorization: `Bearer ${key}` } })).status, 401);
		// The upload link, too, with no password.
		const link = new URL((await (await w.connector.mcp(new Request('https://site.test/_caracms/mcp', { method: 'POST', headers: { ...MCP_HEADERS, authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'caracms_upload_link', arguments: {} } }) }))).text()).match(/https:\/\/site\.test(\/_caracms\/mcp\/upload\/[A-Za-z0-9_-]{43})/)![1]!, 'https://site.test').pathname;
		const drop = await ask(port, link);
		assert.equal(drop.status, 200);
		assert.match(drop.body, /Drop images here/);
	});
});

describe('a site with no connector (acceptance 13)', { skip: browserSkip }, () => {
	test('local mode: no setup page, and /_caracms/mcp, the setup page\'s API and an upload link answer 404', async () => {
		resetConnector();
		const site = await startDevSite('connector-local');
		try {
			const token = 'a'.repeat(43);
			const mcp = await fetch(`${site.origin}/_caracms/mcp`, { method: 'POST', headers: MCP_HEADERS, body: CALL });
			assert.equal(mcp.status, 404);
			assert.equal(((await mcp.json()) as { code: string }).code, 'not-live');
			assert.equal((await fetch(`${site.origin}/_caracms/connector`)).status, 404);
			assert.equal((await fetch(`${site.origin}/_caracms/mcp/upload/${token}`)).status, 404);
			const page = await fetch(`${site.origin}/admin/connect`);
			assert.doesNotMatch(await page.text(), /<title>[^<]*Connect Claude/, 'the address is not a setup page here');
		} finally {
			await site.close();
			resetConnector();
		}
	});

	test('a self-hosted live site (no cloud key): the setup page says the connector needs CaraCMS Cloud, no key can be made, and /_caracms/mcp answers 404', async () => {
		resetConnector();
		const live = await startLiveSite('connector-selfhosted', { CARACMS_CLOUD_KEY: '', CARACMS_CLOUD_URL: '' });
		try {
			const { site } = live;
			const c = cookieFor(site, AOIFE);
			const cookie = `${c.name}=${c.value}`;
			const mcp = await fetch(`${site.origin}/_caracms/mcp`, { method: 'POST', headers: MCP_HEADERS, body: CALL });
			assert.equal(mcp.status, 404);
			assert.match(((await mcp.json()) as { error: string }).error, /needs CaraCMS Cloud/);
			const setup = await fetch(`${site.origin}/_caracms/connector`, { headers: { cookie } });
			const body = (await setup.json()) as { state: string; message: string; keys: unknown[] };
			assert.equal(body.state, 'self-hosted');
			assert.match(body.message, /needs CaraCMS Cloud/);
			assert.deepEqual(body.keys, []);
			const make = await fetch(`${site.origin}/_caracms/connector`, { method: 'POST', headers: { cookie, origin: site.origin, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'make', label: 'x' }) });
			assert.equal(((await make.json()) as { made?: unknown }).made, undefined);
			// Signed out, the setup page's API is behind the sign-in like the rest of the editor.
			assert.equal((await fetch(`${site.origin}/_caracms/connector`, { redirect: 'manual' })).status === 200, false);
		} finally {
			await live.close();
			resetConnector();
		}
	});
});
