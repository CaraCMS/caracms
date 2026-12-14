// Site visibility, at `caracms start`'s gate (acceptance checks 5, 8–11, 16, 23–25 and the key
// address of 27): the gate in this process, over a real HTTP server, with a stand-in for the
// app's answer (`access`, which records what it was asked and answers none, a pass or
// unavailable) and a stand-in for the adapter's handler. The last describe puts @astrojs/node's
// own static handler behind the gate on a scratch client folder, since a dressed-up path is only
// a hole if that handler would serve the page for it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingHttpHeaders, type IncomingMessage, request, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGate, PRIVATE_UNAVAILABLE, READER_HEADER, ROBOTS_UNLISTED } from '../bin/gate.mjs';

type Question = { cookie: string | null; authorization: string | null; key: string | null; keysOn: boolean };
type Answer = { kind: 'none' } | { kind: 'unavailable' } | { kind: 'pass'; role?: string; via: 'cookie' | 'key'; reader: string; setCookie: string | null };

interface Seen {
	url: string;
	method: string;
	headers: IncomingHttpHeaders;
	raw: string[];
}

interface Rig {
	port: number;
	questions: Question[];
	/** What the handler was given. */
	seen: Seen[];
	logs: string[];
	answer: { current: Answer | ((q: Question) => Answer | Promise<Answer>) };
	/** What the stand-in handler answers with (a header set, say). */
	handle: { current: (req: IncomingMessage, res: ServerResponse) => void };
	close(): Promise<void>;
}

const servers: Server[] = [];
after(() => Promise.all(servers.map((s) => new Promise((done) => s.close(done)))));

const pageHandler = (req: IncomingMessage, res: ServerResponse) => {
	res.writeHead(200, { 'Content-Type': 'text/html' });
	res.end('<p>the page</p>');
};

async function rig(options: Record<string, unknown> = {}, config: { withAccess?: boolean } = {}): Promise<Rig> {
	const questions: Question[] = [];
	const seen: Seen[] = [];
	const logs: string[] = [];
	const answer: Rig['answer'] = { current: { kind: 'none' } };
	const handle: Rig['handle'] = { current: pageHandler };
	const access = async (q: Question) => {
		questions.push(q);
		const a = answer.current;
		return typeof a === 'function' ? a(q) : a;
	};
	const gate = createGate({
		handler: (req: IncomingMessage, res: ServerResponse) => {
			seen.push({ url: req.url!, method: req.method!, headers: { ...req.headers }, raw: [...req.rawHeaders] });
			handle.current(req, res);
		},
		clientIpSource: 'socket',
		siteUrl: 'https://docs.example.com',
		visibility: 'private',
		access: config.withAccess === false ? null : access,
		log: (line: string) => logs.push(line),
		...options,
	});
	const server = createServer(gate);
	servers.push(server);
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const port = (server.address() as AddressInfo).port;
	return { port, questions, seen, logs, answer, handle, close: () => new Promise((done) => server.close(() => done())) };
}

interface Reply {
	status: number;
	headers: IncomingHttpHeaders;
	rawHeaders: string[];
	body: string;
}

/** A raw request: the path goes out exactly as written (fetch would normalise it). */
function ask(port: number, path: string, init: { method?: string; headers?: Record<string, string | string[]> } = {}): Promise<Reply> {
	return new Promise((resolve, reject) => {
		const req = request({ host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers: init.headers }, (res) => {
			const chunks: Buffer[] = [];
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, rawHeaders: res.rawHeaders, body: Buffer.concat(chunks).toString('utf8') }));
		});
		req.on('error', reject);
		req.end();
	});
}

const HTML = { accept: 'text/html,application/xhtml+xml' };
const PASS: Answer = { kind: 'pass', via: 'cookie', reader: 'link:reader%40example.com', setCookie: null };

describe('a private site: signed out (acceptance 8, 9)', () => {
	test('a browser asking for a page is sent to sign-in, with the page as it asked for it', async () => {
		const r = await rig();
		const res = await ask(r.port, '/guides/setup/?tab=2&x=%2Fy', { headers: HTML });
		assert.equal(res.status, 303);
		assert.equal(res.headers.location, `/admin/login?next=${encodeURIComponent('/guides/setup/?tab=2&x=%2Fy')}`);
		assert.equal(res.headers['cache-control'], 'no-store');
		assert.equal(res.headers['x-robots-tag'], 'noindex');
		assert.equal(r.seen.length, 0, 'the page was never asked for');
		assert.equal(r.questions.length, 1);
		// The home page, and a HEAD, go the same way.
		assert.equal((await ask(r.port, '/', { headers: HTML })).headers.location, '/admin/login?next=%2F');
		assert.equal((await ask(r.port, '/guides/', { method: 'HEAD', headers: HTML })).status, 303);
	});

	test('what a browser does not ask for as a page gets 401 with no content', async () => {
		const r = await rig();
		for (const path of ['/guides/setup.md', '/llms.txt', '/llms-full.txt', '/pagefind/pagefind.js', '/pagefind/fragment/en_1.pf_fragment', '/files/0123abcd/report.pdf']) {
			const res = await ask(r.port, path, { headers: { accept: '*/*' } });
			assert.equal(res.status, 401, path);
			assert.equal(res.body, '', path);
			assert.equal(res.headers['content-length'], '0', path);
			assert.equal(res.headers['x-robots-tag'], 'noindex', path);
		}
		for (const accept of [undefined, 'text/markdown', 'application/json']) {
			assert.equal((await ask(r.port, '/guides/setup.md', { headers: accept ? { accept } : {} })).status, 401, String(accept));
		}
		const mcp = await ask(r.port, '/mcp', { method: 'POST', headers: { accept: 'application/json, text/event-stream' } });
		assert.equal(mcp.status, 401);
		assert.equal(mcp.body, '');
		// Only a GET or HEAD is sent to sign-in: a POST that says it takes HTML still gets 401.
		assert.equal((await ask(r.port, '/guides/setup/', { method: 'POST', headers: HTML })).status, 401);
		assert.equal(r.seen.length, 0);
	});

	test('the same .md address asked for by a browser is sent to sign-in', async () => {
		const r = await rig();
		const res = await ask(r.port, '/guides/setup.md', { headers: HTML });
		assert.equal(res.status, 303);
		assert.equal(res.headers.location, `/admin/login?next=${encodeURIComponent('/guides/setup.md')}`);
	});

	test('a pass lets the request through to the handler, with who it was in the reader header', async () => {
		const r = await rig();
		r.answer.current = PASS;
		const res = await ask(r.port, '/guides/setup/', { headers: { ...HTML, cookie: 'caracms_session=abc' } });
		assert.equal(res.status, 200);
		assert.equal(res.body, '<p>the page</p>');
		assert.equal(r.questions[0]!.cookie, 'caracms_session=abc');
		assert.equal(r.seen[0]!.headers[READER_HEADER], 'link:reader%40example.com');
	});
});

describe('a private site: what is let through without asking (acceptance 10)', () => {
	test('robots.txt (closed), /health, the sign-in pages and /_astro/ answer, and the app is never asked', async () => {
		const r = await rig();
		const robots = await ask(r.port, '/robots.txt', { headers: { host: 'docs.example.com' } });
		assert.equal(robots.status, 200);
		assert.equal(robots.body, 'User-agent: *\nDisallow: /\n');
		assert.equal(robots.headers['x-robots-tag'], 'noindex');
		for (const path of ['/health', '/admin/login', '/admin/login/confirm?token=abc', '/_astro/x.css', '/_astro/chunk.abc123.js']) {
			const res = await ask(r.port, path);
			assert.equal(res.status, 200, path);
			assert.equal(res.body, '<p>the page</p>', path);
		}
		assert.deepEqual(r.questions, [], 'none of them asked the app');
		assert.equal(r.seen.length, 5);
	});

	test('a dressed-up path is asked about, never exempt (acceptance 11)', async () => {
		const r = await rig();
		const dressed = [
			'/_astro/..%2Fguide',
			'/_astro/..%2fguide',
			'/_astro/../guide',
			'/health/../guide',
			'/health/%2e%2e/guide',
			'/admin/login/..%2F..%2Fguide',
			'/admin/login/../../guide',
			'//guide',
			'//health',
			'/_astro//x.css',
			'/_astro/x\\y/../../guides/setup/',
			'/guides/%2e/../admin/roles/',
			'/guides/%2e%2E/admin',
			'/_astro/x%5c..%5c..%5cguide',
		];
		for (const path of dressed) {
			const before = r.questions.length;
			const res = await ask(r.port, path);
			assert.equal(res.status, 401, path);
			assert.equal(res.body, '', path);
			assert.equal(r.questions.length, before + 1, `${path} was asked about`);
		}
		assert.equal(r.seen.length, 0, 'none reached the handler');
		// And a browser is sent to sign-in with the path as sent.
		const res = await ask(r.port, '/_astro/..%2Fguide', { headers: HTML });
		assert.equal(res.status, 303);
		assert.equal(res.headers.location, `/admin/login?next=${encodeURIComponent('/_astro/..%2Fguide')}`);
	});
});

describe('a private site that cannot answer (acceptance 16, 23)', () => {
	const checks = async (r: Rig) => {
		for (const path of ['/', '/guides/setup/', '/guides/setup.md', '/llms.txt']) {
			const res = await ask(r.port, path, { headers: HTML });
			assert.equal(res.status, 503, path);
			assert.equal(res.body, PRIVATE_UNAVAILABLE, path);
			assert.equal(res.headers['cache-control'], 'no-store', path);
		}
		const mcp = await ask(r.port, '/mcp', { method: 'POST' });
		assert.equal(mcp.status, 503);
		assert.equal(mcp.body, PRIVATE_UNAVAILABLE);
		const head = await ask(r.port, '/', { method: 'HEAD', headers: HTML });
		assert.equal(head.status, 503);
		assert.equal(head.body, '');
		// /health answers as on a public site, and so does the closed robots.txt.
		assert.equal((await ask(r.port, '/health')).status, 200);
		assert.equal((await ask(r.port, '/robots.txt')).status, 200);
		assert.equal(r.seen.filter((s) => s.url !== '/health').length, 0, 'nothing but /health reached the handler');
	};

	test('no access function (the app could not load): 503 with the plain sentence', async () => {
		const sentence = PRIVATE_UNAVAILABLE;
		assert.match(sentence, /private/);
		assert.doesNotMatch(sentence, /cloud|caracms|install|https?:/i, 'a stranger reads this: no cloud message, no link');
		await checks(await rig({}, { withAccess: false }));
	});

	test('the app answers unavailable', async () => {
		const r = await rig();
		r.answer.current = { kind: 'unavailable' };
		await checks(r);
	});

	test('the app throws: 503, and the log says why', async () => {
		const r = await rig();
		r.answer.current = () => {
			throw new Error('redis is down');
		};
		await checks(r);
		assert.ok(r.logs.some((l) => /redis is down/.test(l)));
	});

	test('the app never answers: 503 after the gate waits accessTimeoutMs', async () => {
		const r = await rig({ accessTimeoutMs: 40 });
		r.answer.current = () => new Promise<Answer>(() => {});
		const started = Date.now();
		const res = await ask(r.port, '/guides/setup/', { headers: HTML });
		assert.equal(res.status, 503);
		assert.equal(res.body, PRIVATE_UNAVAILABLE);
		assert.ok(Date.now() - started < 5000);
	});

	test('a malformed answer is no pass', async () => {
		const r = await rig();
		r.answer.current = { kind: 'pass', via: 'cookie', reader: undefined as never, setCookie: null };
		assert.equal((await ask(r.port, '/guides/', { headers: HTML })).status, 303);
		r.answer.current = null as never;
		assert.equal((await ask(r.port, '/guides/', { headers: HTML })).status, 503);
	});
});

describe('the pre-launch password on a private site (acceptance 24)', () => {
	const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

	test('the password is asked first; with it, the app is asked with keys off and no key', async () => {
		const r = await rig({ prelaunch: 'preview:hunter22' });
		const refused = await ask(r.port, '/guides/setup/', { headers: HTML });
		assert.equal(refused.status, 401);
		assert.match(String(refused.headers['www-authenticate']), /^Basic realm=/);
		assert.equal(r.questions.length, 0, 'the sign-in check is not reached without the password');
		const wrong = await ask(r.port, '/guides/setup/', { headers: { ...HTML, authorization: basic('preview', 'nope') } });
		assert.equal(wrong.status, 401);
		assert.equal(r.questions.length, 0);

		const withPassword = await ask(r.port, '/guides/setup/', { headers: { ...HTML, authorization: basic('preview', 'hunter22') } });
		assert.equal(withPassword.status, 303, 'then sign-in');
		assert.equal(r.questions.length, 1);
		assert.deepEqual(r.questions[0], { cookie: null, authorization: null, key: null, keysOn: false });
	});

	test('a key in the address is not offered to the app while the password is on', async () => {
		const r = await rig({ prelaunch: 'preview:hunter22' });
		const key = 'crk1_eyJlIjoieCJ9.abc-DEF_123';
		const res = await ask(r.port, `/mcp/${key}`, { method: 'POST', headers: { authorization: basic('preview', 'hunter22') } });
		assert.equal(res.status, 401);
		assert.equal(r.questions[0]!.key, null);
		assert.equal(r.questions[0]!.keysOn, false);
		assert.equal(r.questions[0]!.authorization, null);
	});

	test('without the password on, a Bearer header and the key in the address are handed over', async () => {
		const r = await rig();
		await ask(r.port, '/llms.txt', { headers: { authorization: 'Bearer crk1_a.b' } });
		assert.deepEqual(r.questions[0], { cookie: null, authorization: 'Bearer crk1_a.b', key: null, keysOn: true });
	});
});

describe('a pass: what the response and the request look like (acceptance 25 and the reader header)', () => {
	test('Cache-Control is private, no-cache unless the handler said private or no-store', async () => {
		const r = await rig();
		r.answer.current = PASS;
		const cases: [string, ((res: ServerResponse) => void) | null, string][] = [
			['none', (res) => res.writeHead(200), 'private, no-cache'],
			['public, max-age=31536000, immutable', (res) => res.writeHead(200, { 'Cache-Control': 'public, max-age=31536000, immutable' }), 'private, no-cache'],
			['set by setHeader, then an implicit head', (res) => { res.setHeader('Cache-Control', 'public, max-age=600'); res.end('x'); }, 'private, no-cache'],
			['private, max-age=60', (res) => res.writeHead(200, { 'Cache-Control': 'private, max-age=60' }), 'private, max-age=60'],
			['no-store (the key page)', (res) => res.writeHead(200, { 'cache-control': 'no-store' }), 'no-store'],
			['a flat header list', (res) => res.writeHead(200, ['Cache-Control', 'public, max-age=5', 'X-A', 'b'] as never), 'private, no-cache'],
		];
		for (const [name, write, want] of cases) {
			r.handle.current = (_req, res) => {
				write!(res);
				if (!res.writableEnded) res.end('body');
			};
			const res = await ask(r.port, '/files/0123abcd/report.pdf', { headers: { cookie: 'c=1' } });
			assert.equal(res.status, 200, name);
			assert.equal(res.headers['cache-control'], want, name);
		}
	});

	test('page caching switched on gives a private site nothing to keep: no s-maxage, a passed page still private, no-cache', async () => {
		const client = mkdtempSync(join(tmpdir(), 'gate-private-pages-'));
		try {
			writeFileSync(join(client, 'index.html'), '<p>the page</p>');
			const r = await rig({ pageCache: 86400, clientDir: client, pages: { format: 'directory', base: '/' } });
			r.handle.current = (_req, res) => {
				res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0', ETag: 'W/"x"' });
				res.end('<p>the page</p>');
			};
			const out = await ask(r.port, '/', { headers: HTML });
			assert.doesNotMatch(String(out.headers['cache-control']), /s-maxage/, 'signed out');
			r.answer.current = PASS;
			for (const path of ['/', '/index.html']) {
				const res = await ask(r.port, path, { headers: { ...HTML, cookie: 'c=1' } });
				assert.equal(res.status, 200, path);
				assert.equal(res.headers['cache-control'], 'private, no-cache', path);
			}
		} finally {
			rmSync(client, { recursive: true, force: true });
		}
	});

	test("a renewed cookie is appended to the handler's own cookies", async () => {
		const r = await rig();
		r.answer.current = { ...PASS, setCookie: 'caracms_session=NEW; Path=/; HttpOnly' } as Answer;
		r.handle.current = (_req, res) => {
			res.writeHead(200, { 'Set-Cookie': 'theme=dark; Path=/' });
			res.end('x');
		};
		const res = await ask(r.port, '/guides/', { headers: { cookie: 'c=1' } });
		assert.deepEqual(res.headers['set-cookie'], ['theme=dark; Path=/', 'caracms_session=NEW; Path=/; HttpOnly']);
		// No cookie to renew: the handler's is all there is.
		r.answer.current = PASS;
		assert.deepEqual((await ask(r.port, '/guides/', { headers: { cookie: 'c=1' } })).headers['set-cookie'], ['theme=dark; Path=/']);
	});

	test('X-Robots-Tag: noindex is on a pass, and the handler cannot lift it', async () => {
		const r = await rig();
		r.answer.current = PASS;
		r.handle.current = (_req, res) => {
			res.writeHead(200, { 'X-Robots-Tag': 'all' });
			res.end('x');
		};
		assert.equal((await ask(r.port, '/guides/', { headers: { cookie: 'c=1' } })).headers['x-robots-tag'], 'noindex');
	});

	test('an incoming x-caracms-reader is stripped on every site, whatever copy and case it came in', async () => {
		for (const visibility of ['public', 'unlisted', 'private'] as const) {
			const r = await rig({ visibility });
			// On a private site the stand-in answers none: only /health (let through) reaches the handler.
			const path = visibility === 'private' ? '/health' : '/guides/';
			await ask(r.port, path, { headers: { 'x-caracms-reader': 'link:someone%40example.com', 'X-Caracms-Reader': 'backup' } as never });
			assert.equal(r.seen.length, 1, visibility);
			assert.equal(r.seen[0]!.headers[READER_HEADER], undefined, visibility);
			assert.ok(!r.seen[0]!.raw.some((v) => /caracms-reader/i.test(v)), `${visibility}: not in rawHeaders either`);
		}
	});

	test('a forged reader header on a private site does not pass for a pass; a cookie pass sets it as the only copy', async () => {
		const r = await rig();
		r.answer.current = { kind: 'none' };
		assert.equal((await ask(r.port, '/guides/', { headers: { 'x-caracms-reader': 'backup' } })).status, 401);
		assert.equal(r.seen.length, 0);

		r.answer.current = PASS;
		await ask(r.port, '/guides/', { headers: { cookie: 'c=1', 'x-caracms-reader': 'backup' } });
		const copies = r.seen[0]!.raw.flatMap((v, i, all) => (i % 2 === 0 && /^x-caracms-reader$/i.test(v) ? [all[i + 1]] : []));
		assert.deepEqual(copies, ['link:reader%40example.com']);
	});

	test('a pass by key names nobody to the app', async () => {
		const r = await rig();
		r.answer.current = { kind: 'pass', via: 'key', reader: 'link:reader%40example.com', setCookie: null };
		const res = await ask(r.port, '/llms.txt', { headers: { authorization: 'Bearer crk1_a.b', 'x-caracms-reader': 'backup' } });
		assert.equal(res.status, 200);
		assert.equal(r.seen[0]!.headers[READER_HEADER], undefined);
		assert.ok(!r.seen[0]!.raw.some((v) => /caracms-reader/i.test(v)));
		assert.equal(res.headers['cache-control'], 'private, no-cache');
	});
});

describe('the key in the address, /mcp/<key> (acceptance 27)', () => {
	const key = 'crk1_eyJlIjoicmVhZGVyQGV4YW1wbGUuY29tIn0.k3y-MAC_9';

	test('a GET shows no page and no key: 405 with no body, and the app is not asked', async () => {
		const r = await rig();
		r.answer.current = { kind: 'pass', via: 'key', reader: 'link:reader%40example.com', setCookie: null };
		for (const headers of [HTML, {}]) {
			const res = await ask(r.port, `/mcp/${key}`, { headers });
			assert.equal(res.status, 405);
			assert.equal(res.body, '');
			assert.equal(res.headers.allow, 'POST');
		}
		assert.equal((await ask(r.port, `/mcp/${key}/`, { method: 'GET' })).status, 405);
		assert.equal(r.questions.length, 0);
		assert.equal(r.seen.length, 0);
	});

	test('a POST with a pass reaches the handler as /mcp, with the key nowhere in the request', async () => {
		const r = await rig();
		r.answer.current = { kind: 'pass', via: 'key', reader: 'link:reader%40example.com', setCookie: null };
		const res = await ask(r.port, `/mcp/${key}?session=7`, { method: 'POST', headers: { accept: 'application/json' } });
		assert.equal(res.status, 200);
		assert.equal(r.questions[0]!.key, key, 'the app was given the key to check');
		assert.equal(r.seen[0]!.url, '/mcp?session=7');
		assert.ok(!JSON.stringify(r.seen[0]).includes(key), 'no key in the url, headers or raw headers');
		assert.ok(!JSON.stringify(res.headers).includes(key));
	});

	test('a POST the app does not pass is 401 with no content, even for a browser', async () => {
		const r = await rig();
		const res = await ask(r.port, `/mcp/${key}`, { method: 'POST', headers: HTML });
		assert.equal(res.status, 401);
		assert.equal(res.body, '');
		assert.equal(r.seen.length, 0);
	});

	test('the key in any other address is not a key', async () => {
		const r = await rig();
		for (const path of [`/guide/${key}`, `/llms.txt/${key}`, `/mcp/${key}/extra`, `/mcp/${key}.md`, `/mcp/..%2Fmcp/${key}`, '/mcp/not-a-key', `/mcp/${key.replace('crk1_', 'crk2_')}`]) {
			await ask(r.port, path, { method: 'POST' });
			assert.equal(r.questions.at(-1)!.key, null, path);
		}
	});

	test('on a public site the address is just an address', async () => {
		const r = await rig({ visibility: 'public' });
		const res = await ask(r.port, `/mcp/${key}`);
		assert.equal(res.status, 200);
		assert.equal(r.seen[0]!.url, `/mcp/${key}`);
		assert.equal(r.questions.length, 0);
	});
});

describe('an unlisted site at the gate (acceptance 5)', () => {
	test('on its own address: closed to everyone but the fetchers a person sends', async () => {
		const r = await rig({ visibility: 'unlisted' });
		const res = await ask(r.port, '/robots.txt', { headers: { host: 'docs.example.com' } });
		assert.equal(res.status, 200);
		assert.equal(res.body, ROBOTS_UNLISTED);
		assert.match(res.body, /^User-agent: \*\nDisallow: \/\n/);
		assert.match(res.body, /User-agent: Claude-User\nAllow: \/\n/);
		assert.match(res.body, /User-agent: ChatGPT-User\nAllow: \/\n/);
		assert.doesNotMatch(res.body, /Sitemap/i);
		assert.equal(res.headers['x-robots-tag'], 'noindex');
		// Host is not case-sensitive.
		assert.equal((await ask(r.port, '/robots.txt', { headers: { host: 'Docs.Example.com' } })).body, ROBOTS_UNLISTED);
	});

	test('on any other host: the fully closed file', async () => {
		const r = await rig({ visibility: 'unlisted' });
		for (const host of ['other.example.org', 'docs-app.up.railway.app', '127.0.0.1:3000']) {
			const res = await ask(r.port, '/robots.txt', { headers: { host } });
			assert.equal(res.body, 'User-agent: *\nDisallow: /\n', host);
			assert.equal(res.headers['x-robots-tag'], 'noindex', host);
		}
	});

	test('every response, on every host, carries X-Robots-Tag: noindex, and nothing is asked', async () => {
		const r = await rig({ visibility: 'unlisted' });
		r.handle.current = (req, res) => {
			if (req.url === '/missing') {
				res.writeHead(404, { 'X-Robots-Tag': 'all' });
				res.end('no');
			} else if (req.url === '/_astro/x.css') {
				res.setHeader('Content-Type', 'text/css');
				res.end('a{}');
			} else pageHandler(req, res);
		};
		for (const host of ['docs.example.com', 'other.example.org']) {
			for (const path of ['/', '/guides/setup/', '/guides/setup.md', '/llms.txt', '/missing', '/_astro/x.css', '/health', '/admin/login']) {
				const res = await ask(r.port, path, { headers: { host, accept: 'text/html' } });
				// The editor's own addresses say it twice over (nofollow too), as on a public site.
				assert.match(String(res.headers['x-robots-tag']), /^noindex/, `${host}${path}`);
				assert.ok(![303, 401, 503].includes(res.status) || path === '/missing', `${host}${path} answered as on a public site (${res.status})`);
			}
		}
		assert.equal(r.questions.length, 0, 'an unlisted site checks nobody');
	});

	test('a public site on its own address is unchanged: indexable robots.txt, no noindex header', async () => {
		const r = await rig({ visibility: 'public' });
		const own = await ask(r.port, '/robots.txt', { headers: { host: 'docs.example.com' } });
		assert.equal(own.body, 'User-agent: *\nDisallow: /admin\nDisallow: /_caracms/\nSitemap: https://docs.example.com/sitemap.xml\n');
		assert.equal(own.headers['x-robots-tag'], undefined);
		assert.equal((await ask(r.port, '/guides/', { headers: { host: 'docs.example.com' } })).headers['x-robots-tag'], undefined);
		const other = await ask(r.port, '/robots.txt', { headers: { host: 'other.example.org' } });
		assert.equal(other.body, 'User-agent: *\nDisallow: /\n');
		assert.equal(other.headers['x-robots-tag'], 'noindex');
	});

	test('a visibility the gate does not know is refused at start', () => {
		assert.throws(() => createGate({ handler: pageHandler, clientIpSource: 'socket', visibility: 'secret' as never }), /visibility must be one of public, unlisted, private/);
	});
});

describe("@astrojs/node's own static handler behind a private gate (acceptance 9, 11)", async () => {
	// resolveClientDir walks up from the adapter's own module looking for a folder named like the
	// server folder, so the "server" folder here is the adapter's own `dist`, and the client folder
	// is reached from it by a relative path.
	const adapterDist = dirname(fileURLToPath(import.meta.resolve('@astrojs/node')));
	const { createStaticHandler } = (await import(pathToFileURL(join(adapterDist, 'serve-static.js')).href)) as {
		createStaticHandler: (app: unknown, options: unknown, headers: unknown) => (req: IncomingMessage, res: ServerResponse, ssr: () => void) => void;
	};

	const scratch = mkdtempSync(join(tmpdir(), 'caracms-gate-private-'));
	after(() => rmSync(scratch, { recursive: true, force: true }));
	const client = join(scratch, 'client');
	for (const [file, text] of [
		['index.html', 'HOME'],
		['guides/setup/index.html', 'SECRET GUIDE'],
		['guides/index.html', 'SECRET GUIDES INDEX'],
		['admin/roles/index.html', 'PAGE UNDER ADMIN'],
		['guide.html', 'SECRET GUIDE FILE'],
		['_astro/x.css', 'a{color:red}'],
	] as const) {
		mkdirSync(dirname(join(client, file)), { recursive: true });
		writeFileSync(join(client, file), text);
	}

	const staticHandler = createStaticHandler(
		{ removeBase: (p: string) => p, manifest: { trailingSlash: 'ignore', buildFormat: 'directory', assetsDir: '_astro' } },
		{ client: pathToFileURL(client + '/').href, server: pathToFileURL(adapterDist).href, port: 0 },
		undefined,
	);
	// The adapter's order: the static handler first, the app (here a marker) for what it can't find.
	const adapter = (req: IncomingMessage, res: ServerResponse) =>
		staticHandler(req, res, () => {
			res.writeHead(404, { 'Content-Type': 'text/plain' });
			res.end('FROM THE APP');
		});

	const DRESSED = [
		'/_astro/..%2Fguides/setup/',
		'/_astro/../guides/setup/',
		'/health/../guides/setup/',
		'/admin/login/..%2F..%2Fguides/setup/',
		'/admin/login/../../guides/setup/',
		'//guides/setup/',
		'/_astro/x\\y/../../guides/setup/',
		'/guides/%2e/../admin/roles/',
		'/_astro/x.css/../../guides/setup/',
	];

	test("the control: with no gate, the review's dressed-up addresses do reach the page or the app", async () => {
		const server = createServer(adapter);
		servers.push(server);
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		const port = (server.address() as AddressInfo).port;
		// Not all of them: a normaliser that refuses a path is not a hole. These two are the review's.
		assert.equal((await ask(port, '/_astro/x\\y/../../guides/setup/')).body, 'SECRET GUIDE');
		// This one the static handler leaves to the app, which is why it must be asked about too.
		assert.equal((await ask(port, '/guides/%2e/../admin/roles/')).body, 'FROM THE APP');
		assert.equal((await ask(port, '/guides/setup/')).body, 'SECRET GUIDE');
	});

	test('behind the gate, signed out: each is 401 and none shows the page', async () => {
		const r = await rig({ handler: adapter, clientDir: client });
		const refusals: string[] = [];
		for (const path of DRESSED) {
			const res = await ask(r.port, path);
			refusals.push(`${path} ${res.status}`);
			assert.equal(res.status, 401, path);
			assert.doesNotMatch(res.body, /SECRET|PAGE UNDER ADMIN/, path);
		}
		for (const path of ['/guides/setup/', '/guides/', '/guide', '/']) {
			const res = await ask(r.port, path);
			assert.equal(res.status, 401, path);
			assert.equal(res.body, '', path);
		}
		assert.equal(r.questions.length, DRESSED.length + 4, 'every one was asked about');
	});

	test('behind the gate, the plain /_astro/ and /health still answer without a pass', async () => {
		const r = await rig({ handler: adapter, clientDir: client });
		const css = await ask(r.port, '/_astro/x.css');
		assert.equal(css.status, 200);
		assert.equal(css.body, 'a{color:red}');
		assert.equal(r.questions.length, 0);
	});

	test('behind the gate, with a pass, the page is served, private', async () => {
		const r = await rig({ handler: adapter, clientDir: client });
		r.answer.current = PASS;
		const res = await ask(r.port, '/guides/setup/', { headers: { cookie: 'c=1' } });
		assert.equal(res.status, 200);
		assert.equal(res.body, 'SECRET GUIDE');
		assert.equal(res.headers['cache-control'], 'private, no-cache');
	});
});

