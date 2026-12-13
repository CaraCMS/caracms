// Site visibility, sign-in side (acceptance checks 12–15, 18, 20, 22, 28, 29 and the units of 16 and 21):
// the readers list in the whitelist, the editor-only `identify` against the reader-aware
// `identifyReader`, reader keys, `next` on a private site, the guard's answer to a reader, and
// the sign-in pages' words. No runtime: `createAuth` over the Redis stand-in and a fake clock,
// the way live-auth.test.ts drives the pages.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EDITOR_ROUTES } from '../src/index.ts';
import { type Auth, createAuth } from '../src/live/auth/auth.ts';
import { compileAllowList, createWhitelist, readersFrom } from '../src/live/auth/allow.ts';
import { guard } from '../src/live/auth/guard.ts';
import { bearerOf, issueKey, KEY_LIFETIME_MS, verifyKey } from '../src/live/auth/keys.ts';
import { handleLogin, type LoginContext, readerResponse } from '../src/live/auth/login.ts';
import { cleanNext } from '../src/live/auth/session.ts';
import { SIGNIN_SCRIPT } from '../src/live/auth/views.ts';
import { memoryRedis } from '../src/live/redis.ts';

const ORIGIN = 'https://docs.example.com';
const SECRET = 'a-test-secret-that-is-long-enough-0123456789';
const SETTINGS_FILE = 'content/site-settings.json';
const brand = { name: 'Sample Docs', accent: '#1f3a2e', accentInk: '#ffffff', accentEdge: '#1f3a2e', icon: '/icon.svg' };
const assets = { tokensCss: ':root{--surface:#fff}', fontsCss: '' };

interface Rig {
	auth: Auth;
	ctx: LoginContext;
	clock: { t: number };
	logs: string[];
	links: string[];
	settings: { text: string | null };
	set(lists: { editors?: unknown; readers?: unknown }): void;
}

function rig(options: { private?: boolean; editors?: unknown; readers?: unknown; agency?: string[]; backup?: { user: string; password: string } | null; siteOrigin?: string | null; secret?: string } = {}): Rig {
	const clock = { t: Date.UTC(2026, 11, 3, 12) };
	const now = () => clock.t;
	const logs: string[] = [];
	const links: string[] = [];
	const settings: Rig['settings'] = { text: null };
	const set: Rig['set'] = (lists) => {
		settings.text = JSON.stringify({ title: 'Site Settings', ...lists });
	};
	set({ editors: options.editors ?? ['editor@example.com'], readers: options.readers ?? ['reader@example.com'] });
	const auth = createAuth({
		secret: options.secret ?? SECRET,
		agency: options.agency ?? ['agency@example.com'],
		backup: options.backup ?? null,
		secure: false,
		redis: memoryRedis({ now }),
		readSettings: () => settings.text,
		siteName: 'Sample Docs',
		siteOrigin: options.siteOrigin === undefined ? ORIGIN : options.siteOrigin,
		env: {},
		now,
		log: (line) => logs.push(line),
		privateSite: options.private ?? true,
		deliver: async ({ link }) => {
			links.push(link);
			return 'logged';
		},
	});
	return { auth, ctx: { auth, brand, assets, clientAddress: () => '10.0.0.1' }, clock, logs, links, settings, set };
}

const get = (path: string, cookie?: string, origin = ORIGIN) => new Request(`${origin}${path}`, { headers: cookie ? { cookie } : {} });
const form = (fields: Record<string, string>) => new Request(`${ORIGIN}/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN }, body: new URLSearchParams(fields) });
const press = (body: unknown) => new Request(`${ORIGIN}/admin/login/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;

/** Ask for a link and press it: the answer and the session cookie, or null when no link came. */
async function signIn(r: Rig, email: string, next?: string): Promise<{ location: string; cookie: string } | null> {
	// Each sign-in a quarter hour apart: the limits (3 a address, 10 an address of the visitor) are not what is under test.
	r.clock.t += 16 * 60_000;
	const before = r.links.length;
	await handleLogin(form({ email, ...(next === undefined ? {} : { next }) }), r.ctx);
	await Promise.all(r.auth.sending);
	if (r.links.length === before) return null;
	const token = new URL(r.links.at(-1)!).searchParams.get('token');
	const res = await handleLogin(press({ kind: 'link', token }), r.ctx);
	assert.equal(res.status, 200);
	return { location: ((await res.json()) as { location: string }).location, cookie: cookieOf(res) };
}

/** A session cookie for an address, signed in the quick way. */
const sessionFor = (r: Rig, email: string) => cookieOf(new Response(null, { headers: { 'set-cookie': r.auth.startSession({ kind: 'link', email }) } }));

describe('the whitelist with a readers list (acceptance 12, 14, 21)', () => {
	const make = (readersOn: boolean, text: string | null, log: (l: string) => void = () => {}) =>
		createWhitelist({ agency: ['agency@example.com'], readSettings: () => text, settingsFile: SETTINGS_FILE, log, readersOn });
	const text = JSON.stringify({ editors: ['editor@example.com'], readers: ['Reader@Example.com ', '@readers.test'] });

	test('on a private site readers may read, and never edit; editors and the agency may read too', () => {
		const w = make(true, text);
		for (const who of ['reader@example.com', 'READER@example.com', 'anyone@readers.test']) {
			assert.equal(w.reads(who), true, who);
			assert.equal(w.allows(who), false, `${who} may not edit`);
		}
		for (const who of ['editor@example.com', 'agency@example.com']) {
			assert.equal(w.reads(who), true, who);
			assert.equal(w.allows(who), true, who);
		}
		for (const who of ['stranger@example.com', 'x@readers.test.evil.test', '', null, 42]) assert.equal(w.reads(who), false, String(who));
	});

	test('on a site that is not private a readers-only address is refused: the list counts for nothing', () => {
		const w = make(false, text);
		assert.equal(w.reads('reader@example.com'), false);
		assert.equal(w.reads('anyone@readers.test'), false);
		assert.equal(w.reads('editor@example.com'), true, 'editors read as they edit');
		assert.equal(make(undefined as never, text).reads('reader@example.com'), false, 'off unless said');
	});

	test('a change to the file takes effect on the next check (acceptance 22), added or removed', () => {
		const state = { text: JSON.stringify({ editors: [], readers: [] }) as string | null };
		const w = createWhitelist({ agency: [], readSettings: () => state.text, settingsFile: SETTINGS_FILE, log: () => {}, readersOn: true });
		assert.equal(w.reads('new@example.com'), false);
		state.text = JSON.stringify({ editors: [], readers: ['new@example.com'] });
		assert.equal(w.reads('new@example.com'), true);
		state.text = JSON.stringify({ editors: [] });
		assert.equal(w.reads('new@example.com'), false);
		state.text = null;
		assert.equal(w.reads('new@example.com'), false, 'no file');
	});

	test('a public mail domain as a whole-domain reader entry lets nobody in, by the editors\' rule and wording', () => {
		const logs: string[] = [];
		const w = make(true, JSON.stringify({ editors: ['@gmail.com'], readers: ['@gmail.com', 'ok@gmail.com'] }), (l) => logs.push(l));
		assert.equal(w.reads('someone@gmail.com'), false);
		assert.equal(w.reads('ok@gmail.com'), true, 'an exact address at a public domain is fine');
		const lines = logs.filter((l) => /public mail domain/.test(l));
		assert.equal(lines.length, 2, 'once for each list');
		const [editors, readers] = [lines.find((l) => /editors/.test(l))!, lines.find((l) => /readers/.test(l))!];
		assert.equal(readers.replace('readers', 'editors'), editors, 'the same words');
		// Said once per entry, however often it is checked.
		w.reads('x@gmail.com');
		assert.equal(logs.filter((l) => /public mail domain/.test(l)).length, 2);
	});

	test('a readers list that is not a list of strings is empty, said once', () => {
		const logs: string[] = [];
		const w = make(true, JSON.stringify({ editors: ['editor@example.com'], readers: 'reader@example.com' }), (l) => logs.push(l));
		assert.equal(w.reads('reader@example.com'), false);
		assert.equal(w.reads('reader@example.com'), false);
		assert.equal(w.reads('editor@example.com'), true);
		assert.equal(logs.filter((l) => /readers list is empty/.test(l)).length, 1);
		assert.deepEqual(readersFrom(null), { entries: [], problem: null });
		assert.deepEqual(readersFrom('{"editors":[]}'), { entries: [], problem: null });
		assert.match(readersFrom('{"readers":[1]}').problem!, /"readers" isn't a list of strings/);
		assert.match(readersFrom('{').problem!, /valid JSON/);
	});

	test('compileAllowList is shared by both lists', () => {
		const list = compileAllowList(['A@Example.com', '@Example.org', '@yahoo.com', 'nonsense'], 'x', () => {}, new Set());
		assert.deepEqual([...list.addresses], ['a@example.com']);
		assert.deepEqual([...list.domains], ['example.org']);
	});
});

describe('who is signed in: editors only, or readers too (acceptance 12, 14, 16)', () => {
	test('identify is editor-only; identifyReader gives the role', () => {
		const r = rig();
		const editor = sessionFor(r, 'editor@example.com');
		const agency = sessionFor(r, 'agency@example.com');
		const reader = sessionFor(r, 'reader@example.com');
		assert.equal(r.auth.identify(editor).state, 'in');
		assert.equal(r.auth.identify(agency).state, 'in');
		assert.deepEqual(r.auth.identify(reader), { state: 'out', reason: 'removed' }, 'a reader is not an editor');
		const roles = [editor, agency, reader].map((c) => {
			const who = r.auth.identifyReader(c);
			return who.state === 'in' ? who.role : who.reason;
		});
		assert.deepEqual(roles, ['editor', 'editor', 'reader']);
		assert.deepEqual(r.auth.identifyReader(null), { state: 'out', reason: 'signed-out' });
		assert.deepEqual(r.auth.identifyReader('caracms_session=junk'), { state: 'out', reason: 'signed-out' });
	});

	test('the backup account reads as an editor', () => {
		const r = rig({ backup: { user: 'backup', password: 'a-long-enough-backup-password' } });
		const cookie = cookieOf(new Response(null, { headers: { 'set-cookie': r.auth.startSession({ kind: 'backup' }) } }));
		const who = r.auth.identifyReader(cookie);
		assert.equal(who.state === 'in' && who.role, 'editor');
		assert.equal(r.auth.identify(cookie).state, 'in');
	});

	test('admits: an editor, or a reader on a private site; a reader on a public one is not admitted', () => {
		const priv = rig({ private: true });
		const pub = rig({ private: false });
		assert.equal(priv.auth.admits('reader@example.com'), true);
		assert.equal(priv.auth.admits('editor@example.com'), true);
		assert.equal(priv.auth.admits('stranger@example.com'), false);
		assert.equal(pub.auth.admits('reader@example.com'), false);
		assert.equal(pub.auth.admits('editor@example.com'), true);
		assert.equal(pub.auth.privateSite, false);
	});

	test('an address removed from the lists is out on the next check (acceptance 22)', () => {
		const r = rig();
		const cookie = sessionFor(r, 'reader@example.com');
		assert.equal(r.auth.identifyReader(cookie).state, 'in');
		r.set({ editors: ['editor@example.com'], readers: [] });
		assert.deepEqual(r.auth.identifyReader(cookie), { state: 'out', reason: 'removed' });
		r.set({ editors: ['editor@example.com'], readers: ['reader@example.com'] });
		assert.equal(r.auth.identifyReader(cookie).state, 'in', 'added back: in again, no Publish');
	});

	test('a reader signed in on day 29 is still signed in on day 31, once the gate renewed the cookie (acceptance 20)', () => {
		const r = rig();
		const DAY = 24 * 60 * 60_000;
		const first = sessionFor(r, 'reader@example.com');
		r.clock.t += 29 * DAY;
		const day29 = r.auth.identifyReader(first);
		assert.equal(day29.state, 'in');
		assert.ok(day29.state === 'in' && day29.renew, 'a renewed cookie is due');
		const renewed = (day29.state === 'in' ? day29.renew! : '').split(';')[0]!;
		r.clock.t += 2 * DAY;
		assert.equal(r.auth.identifyReader(renewed).state, 'in', 'day 31, with the renewed cookie');
		assert.deepEqual(r.auth.identifyReader(first), { state: 'out', reason: 'signed-out' }, 'day 31, the first cookie has run out');
		// Within the hour nothing is renewed.
		const fresh = sessionFor(r, 'reader@example.com');
		r.clock.t += 30 * 60_000;
		const soon = r.auth.identifyReader(fresh);
		assert.equal(soon.state === 'in' && soon.renew, null);
	});
});

describe('reader keys (acceptance 28)', () => {
	const issue = (r: Rig, email = 'reader@example.com') => r.auth.issueKey(email);

	test('a key names its address and passes as a reader; an editor\'s key passes as an editor', () => {
		const r = rig();
		const key = issue(r);
		assert.match(key, /^crk1_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
		assert.deepEqual(r.auth.checkKey(key), { role: 'reader', person: { email: 'reader@example.com' } });
		assert.deepEqual(r.auth.checkKey(issue(r, 'editor@example.com')), { role: 'editor', person: { email: 'editor@example.com' } });
		assert.deepEqual(r.auth.checkKey(issue(r, 'agency@example.com')), { role: 'editor', person: { email: 'agency@example.com' } });
		assert.equal(r.auth.checkKey(null), null);
		assert.equal(r.auth.checkKey(''), null);
	});

	test('one altered character anywhere, or any added or cut, is refused', () => {
		const r = rig();
		const key = issue(r);
		const alphabet = 'AB-_';
		let tried = 0;
		for (let i = 0; i < key.length; i++) {
			const swap = alphabet.split('').find((c) => c !== key[i])!;
			assert.equal(r.auth.checkKey(key.slice(0, i) + swap + key.slice(i + 1)), null, `character ${i}`);
			tried++;
		}
		assert.equal(r.auth.checkKey(key.slice(0, -1)), null, 'cut');
		assert.equal(r.auth.checkKey(`${key}A`), null, 'added');
		assert.equal(r.auth.checkKey(key.replace('crk1_', 'crk2_')), null, 'prefix');
		assert.equal(r.auth.checkKey(` ${key}`), null, 'a space');
		assert.ok(tried > 60);
		assert.ok(r.auth.checkKey(key), 'the real one still passes');
	});

	test('past its year it is refused, a day short of it is not', () => {
		const r = rig();
		const key = issue(r);
		r.clock.t += KEY_LIFETIME_MS - 24 * 60 * 60_000;
		assert.ok(r.auth.checkKey(key));
		r.clock.t += 24 * 60 * 60_000;
		assert.equal(r.auth.checkKey(key), null, 'exactly a year on');
		assert.equal(verifyKey(key, { site: ORIGIN, secret: SECRET, now: r.clock.t + 1 }), null);
	});

	test("another site's key is refused, so is one with a different secret", () => {
		const r = rig();
		const other = rig({ siteOrigin: 'https://other.example.org' });
		assert.equal(r.auth.checkKey(issue(other)), null, "another site's origin");
		assert.ok(r.auth.checkKey(issue(r)));
		const rotated = rig({ secret: 'a-different-secret-that-is-long-enough-987654' });
		assert.equal(rotated.auth.checkKey(issue(r)), null, 'a different CARACMS_SECRET');
		assert.equal(r.auth.checkKey(issue(rotated)), null);
		// The origin is compared as an origin: a path or a different case on the site's address is the same site.
		assert.equal(verifyKey(issueKey({ email: 'reader@example.com', site: 'https://Docs.Example.com/', secret: SECRET, now: r.clock.t }), { site: ORIGIN, secret: SECRET, now: r.clock.t }), 'reader@example.com');
		// No known address for the site: no key is issued and none is accepted.
		const unknown = rig({ siteOrigin: null });
		assert.throws(() => unknown.auth.issueKey('reader@example.com'), /public address/);
		assert.equal(unknown.auth.checkKey(issue(r)), null);
	});

	test('an address off both lists is refused at once, and back on is good again (the key is not stored)', () => {
		const r = rig();
		const key = issue(r);
		r.set({ editors: ['editor@example.com'], readers: [] });
		assert.equal(r.auth.checkKey(key), null);
		r.set({ editors: ['editor@example.com'], readers: ['reader@example.com'] });
		assert.ok(r.auth.checkKey(key));
		// A reader moved to the editors keeps a key, now an editor's.
		r.set({ editors: ['reader@example.com'], readers: [] });
		assert.equal(r.auth.checkKey(key)?.role, 'editor');
	});

	test('on a site that is not private a readers-only key is refused', () => {
		const r = rig({ private: false });
		assert.equal(r.auth.checkKey(issue(r)), null);
	});

	test('a key names an address, so the backup account (no address on a list) has none, and nothing logs a key', () => {
		const r = rig({ backup: { user: 'backup', password: 'a-long-enough-backup-password' } });
		assert.equal(r.auth.checkKey(issue(r, 'backup@backup.invalid')), null);
		const key = issue(r);
		assert.ok(r.logs.some((l) => /reader key handed out: reader@example\.com/.test(l)));
		assert.ok(!r.logs.some((l) => l.includes(key) || /crk1_/.test(l)), 'no log line holds a key');
	});

	test('the key is not a session and a session is not a key', () => {
		const r = rig();
		const key = issue(r);
		assert.equal(r.auth.identifyReader(`${r.auth.cookieName}=${key}`).state, 'out');
		assert.equal(r.auth.checkKey(sessionFor(r, 'reader@example.com').split('=')[1]!), null);
		assert.equal(verifyKey(123, { site: ORIGIN, secret: SECRET, now: 0 }), null);
		assert.equal(verifyKey('x'.repeat(5000), { site: ORIGIN, secret: SECRET, now: 0 }), null);
	});

	test('bearerOf takes the key out of an Authorization header, and only a Bearer one', () => {
		assert.equal(bearerOf('Bearer crk1_a.b'), 'crk1_a.b');
		assert.equal(bearerOf('  bearer   crk1_a.b  '), 'crk1_a.b');
		for (const bad of [null, undefined, '', 'Basic abc', 'Bearer', 'Bearer a b', 'crk1_a.b']) assert.equal(bearerOf(bad), null, String(bad));
	});
});

describe('where sign-in sends people: cleanNext on a private site (acceptance 18)', () => {
	test('any page on the site is allowed, query and hash kept', () => {
		for (const ok of ['/', '/guides/setup/', '/guides/setup.md', '/guides/setup/?tab=2#top', '/admin', '/admin/pages/about', '/mcp']) assert.equal(cleanNext(ok, true), ok, ok);
	});

	test('the sign-in pages are refused, however they are written', () => {
		for (const bad of ['/admin/login', '/admin/login/', '/admin/login?next=/', '/admin/login/confirm?token=x', '/ADMIN/LOGIN', '/Admin/Login/signout']) assert.equal(cleanNext(bad, true), '/admin', bad);
	});

	test('anything that could leave the site is refused', () => {
		for (const bad of [
			'//evil.test',
			'//evil.test/path',
			'/\\evil.test',
			'https://evil.test/guide',
			'http://docs.example.com/guide',
			'javascript:alert(1)',
			'/.//evil.test',
			'/x/..//evil.test/path',
			'/%2e//evil.test',
			'/%2e%2e//evil.test',
			'/a%2f%2fevil.test',
			'/a%5cevil.test',
			'/guide\u0000',
			'/gu\nide',
			'/' + 'a'.repeat(3000),
			'',
			'   ',
			null,
			undefined,
			42,
			{},
		]) {
			assert.equal(cleanNext(bad, true), '/admin', JSON.stringify(bad)?.slice(0, 40));
		}
	});

	test('off a private site it is still only /admin addresses', () => {
		for (const page of ['/', '/guides/setup/', '/x']) assert.equal(cleanNext(page), '/admin', page);
		assert.equal(cleanNext('/admin/pages/about'), '/admin/pages/about');
	});
});

describe('sign-in on a private site (acceptance 12, 13, 14, 18)', () => {
	test('a reader gets a link and signs in; everyone else gets the same "Check your email" and no link', async () => {
		const r = rig();
		const page = async (email: string) => {
			const before = r.links.length;
			const res = await handleLogin(form({ email, next: '/guides/setup/' }), r.ctx);
			await Promise.all(r.auth.sending);
			return { status: res.status, body: (await res.text()).split(email).join('<address>'), sent: r.links.length > before };
		};
		const reader = await page('reader@example.com');
		const editor = await page('editor@example.com');
		const agency = await page('agency@example.com');
		const stranger = await page('stranger@example.org');
		assert.deepEqual([reader.sent, editor.sent, agency.sent, stranger.sent], [true, true, true, false]);
		for (const p of [editor, agency, stranger]) {
			assert.equal(p.status, 200);
			assert.equal(p.body, reader.body, 'the same page whoever asks');
		}
		assert.match(reader.body, /Check your email/);
	});

	test('on a site that is not private an address on readers only gets no link and no session (acceptance 14)', async () => {
		const r = rig({ private: false });
		assert.equal(await signIn(r, 'reader@example.com'), null);
		assert.equal(r.links.length, 0);
		assert.ok(r.logs.some((l) => /isn't on the whitelist/.test(l)));
		const withLink = await signIn(r, 'editor@example.com');
		assert.ok(withLink, 'an editor still can');
		// A link issued while the site was private, spent after it went public: refused, no session.
		const priv = rig({ private: true });
		await handleLogin(form({ email: 'reader@example.com' }), priv.ctx);
		await Promise.all(priv.auth.sending);
		const token = new URL(priv.links.at(-1)!).searchParams.get('token');
		priv.set({ editors: ['editor@example.com'], readers: [] });
		const res = await handleLogin(press({ kind: 'link', token }), priv.ctx);
		assert.equal(res.status, 410);
		assert.equal(res.headers.get('set-cookie'), null);
	});

	test('where it lands: a reader with no next on Home, with one on that page; an editor on /admin or the page asked for', async () => {
		const r = rig();
		assert.equal((await signIn(r, 'reader@example.com'))!.location, '/');
		assert.equal((await signIn(r, 'reader@example.com', ''))!.location, '/');
		assert.equal((await signIn(r, 'reader@example.com', '/admin'))!.location, '/', 'the editor is not theirs');
		assert.equal((await signIn(r, 'reader@example.com', '/guides/setup/?tab=2'))!.location, '/guides/setup/?tab=2');
		assert.equal((await signIn(r, 'editor@example.com'))!.location, '/admin');
		assert.equal((await signIn(r, 'editor@example.com', '/admin/pages/about'))!.location, '/admin/pages/about');
		assert.equal((await signIn(r, 'editor@example.com', '/guides/setup/'))!.location, '/guides/setup/');
	});

	test('never off the site and never back to the sign-in pages', async () => {
		const r = rig();
		for (const next of ['//evil.test', 'https://evil.test/', '/admin/login', '/admin/login/confirm?token=x', '/.//evil.test', '/%2e//evil.test', '/x/..//evil.test/path']) {
			assert.equal((await signIn(r, 'reader@example.com', next))!.location, '/', next);
			assert.equal((await signIn(r, 'editor@example.com', next))!.location, '/admin', next);
		}
	});

	test('on a site that is not private next is still only /admin addresses', async () => {
		const r = rig({ private: false });
		assert.equal((await signIn(r, 'editor@example.com', '/guides/setup/'))!.location, '/admin');
		assert.equal((await signIn(r, 'editor@example.com', '/admin/pages/about'))!.location, '/admin/pages/about');
	});

	test('the sign-in page: "Sign in to <name>" on a private site only, and the same words for a stranger', async () => {
		const priv = rig({ private: true });
		const pub = rig({ private: false });
		const privPage = await (await handleLogin(get('/admin/login?next=%2Fguides%2Fsetup%2F'), priv.ctx)).text();
		const pubPage = await (await handleLogin(get('/admin/login'), pub.ctx)).text();
		assert.match(privPage, /<h1>Sign in to Sample Docs<\/h1>/);
		assert.match(privPage, /name="next" value="\/guides\/setup\/"/, 'the page asked for rides along');
		assert.match(pubPage, /<h1>Sign in<\/h1>/);
		assert.doesNotMatch(pubPage, /Sign in to/);
		// An invalid address keeps the heading.
		const invalid = await (await handleLogin(form({ email: 'nope' }), priv.ctx)).text();
		assert.match(invalid, /<h1>Sign in to Sample Docs<\/h1>/);
		assert.match(invalid, /Enter a full email address/);
		// A page asked for off the site is not carried.
		assert.match(await (await handleLogin(get('/admin/login?next=//evil.test'), priv.ctx)).text(), /name="next" value="\/admin"/);
	});

	test('a reader sent to the signed-in note goes to /admin instead, where the can-read-not-edit page is', async () => {
		const r = rig();
		const cookie = sessionFor(r, 'reader@example.com');
		const res = await handleLogin(get('/admin/login/signed-in?next=%2Fadmin', cookie), r.ctx);
		assert.equal(res.status, 303);
		assert.equal(res.headers.get('location'), '/admin');
		const editor = await handleLogin(get('/admin/login/signed-in?next=%2Fadmin', sessionFor(r, 'editor@example.com')), r.ctx);
		assert.equal(editor.status, 200, 'an editor still gets the bigger-screen note');
		assert.match(await editor.text(), /Open the editor on a bigger screen/);
		const signedOut = await handleLogin(get('/admin/login/signed-in'), r.ctx);
		assert.equal(signedOut.headers.get('location'), '/admin/login');
	});

	test('the sign-in script sends a narrow window to the bigger-screen note only for an /admin address (acceptance 17)', () => {
		const line = SIGNIN_SCRIPT.split('\n').find((l) => l.includes('const narrow'))!;
		assert.ok(line, 'the script decides on "narrow"');
		const source = /(\/\^.*?\/)\.test\(data\.location\)/.exec(line)![1]!;
		const isEditorAddress = new RegExp(source.slice(1, -1));
		for (const editor of ['/admin', '/admin/', '/admin/pages/about', '/admin?x=1', '/admin#top']) assert.ok(isEditorAddress.test(editor), editor);
		for (const page of ['/', '/guides/setup/', '/adminx', '/guides/admin', '/mcp']) assert.ok(!isEditorAddress.test(page), page);
		assert.match(line, /&& window\.matchMedia\("\(max-width: 1023px\)"\)\.matches/);
	});
});

describe('the guard and a reader (acceptance 15, 16, 29)', () => {
	// The connector's address answers by its own key check, not by a session, so the guard lets it through for anyone.
	const concrete = EDITOR_ROUTES.map((route) => route.pattern.replace('[...path]', 'x')).filter((path) => path !== '/_caracms/mcp');

	test('every route in EDITOR_ROUTES is refused to a reader, 403, with the editor not loaded', async () => {
		const r = rig();
		const cookie = sessionFor(r, 'reader@example.com');
		assert.ok(concrete.length > 20 && concrete.includes('/admin/x'));
		for (const path of concrete) {
			const result = guard(get(path, cookie), r.auth);
			if (path.startsWith('/admin')) {
				assert.deepEqual(result, { kind: 'reader', email: 'reader@example.com' }, path);
				continue;
			}
			assert.equal(result.kind, 'respond', path);
			if (result.kind !== 'respond') continue;
			assert.equal(result.response.status, 403, path);
			assert.deepEqual(await result.response.clone().json(), { error: 'You can read this site, but not edit it.', code: 'reader' }, path);
			assert.equal(result.response.headers.get('cache-control'), 'private, no-store');
		}
	});

	test('a reader writing to an editor route, from the site, is refused the same way', async () => {
		const r = rig();
		const cookie = sessionFor(r, 'reader@example.com');
		for (const path of ['/_caracms/write', '/_caracms/publish', '/_caracms/create', '/_caracms/media/upload', '/_caracms/submissions/x', '/admin/pages/about']) {
			const result = guard(new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { cookie, origin: ORIGIN } }), r.auth);
			if (path.startsWith('/admin')) assert.equal(result.kind, 'reader', path);
			else assert.equal(result.kind === 'respond' && result.response.status, 403, path);
		}
		// Dressed up, a reader still isn't past it.
		for (const path of ['/%5fcaracms/write', '//_caracms/write', '/_CARACMS/write', '/%61dmin/pages']) {
			const result = guard(get(path, cookie), r.auth);
			assert.notEqual(result.kind, 'pass', path);
			assert.notEqual(result.kind, 'skip', path);
		}
	});

	test('the webhook and the public form are not the reader\'s business: they stay let through', () => {
		const r = rig();
		const cookie = sessionFor(r, 'reader@example.com');
		for (const path of ['/_caracms/github', '/_caracms/form']) assert.equal(guard(new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { cookie } }), r.auth).kind, 'skip', path);
	});

	test('an editor signed in passes; one signed out gets what they got before (acceptance 16)', async () => {
		for (const privateSite of [true, false]) {
			const r = rig({ private: privateSite });
			const editor = guard(get('/admin/pages/about', sessionFor(r, 'editor@example.com')), r.auth);
			assert.equal(editor.kind, 'pass');
			assert.deepEqual(editor.kind === 'pass' && editor.person, { email: 'editor@example.com' });

			const page = guard(get('/admin/pages/about?x=1'), r.auth);
			assert.equal(page.kind, 'respond');
			assert.equal(page.kind === 'respond' && page.response.status, 303);
			assert.equal(page.kind === 'respond' && page.response.headers.get('location'), '/admin/login?next=%2Fadmin%2Fpages%2Fabout%3Fx%3D1');

			const api = guard(get('/_caracms/status'), r.auth);
			assert.equal(api.kind === 'respond' && api.response.status, 401);
			assert.deepEqual(api.kind === 'respond' && (await api.response.json()), { error: "You're signed out. Sign in again to keep editing.", code: 'signed-out', reason: 'signed-out', signIn: '/admin/login' });

			// The sign-in pages themselves are let through, as ever.
			assert.equal(guard(get('/admin/login'), r.auth).kind, 'skip');
		}
	});

	test('a reader on a site that is not private is signed out to the guard, and a removed editor says removed', async () => {
		const pub = rig({ private: false });
		const cookie = sessionFor(pub, 'reader@example.com');
		const result = guard(get('/_caracms/status', cookie), pub.auth);
		assert.equal(result.kind === 'respond' && result.response.status, 401, 'no reader page exists off a private site');
		assert.equal(((await (result as { response: Response }).response.json()) as { reason: string }).reason, 'removed');

		// An editor moved to readers on a private site: no longer an editor, still a reader.
		const priv = rig({ private: true });
		const moved = sessionFor(priv, 'editor@example.com');
		priv.set({ editors: [], readers: ['editor@example.com'] });
		assert.equal(guard(get('/admin', moved), priv.auth).kind, 'reader');
		// Off both lists: signed out, with the reason.
		priv.set({ editors: [], readers: [] });
		const out = guard(get('/_caracms/status', moved), priv.auth);
		assert.equal(((await (out as { response: Response }).response.json()) as { reason: string }).reason, 'removed');
	});

	test('the can-read-not-edit page: 403, the address, a Home link and Sign out', async () => {
		const r = rig();
		const res = readerResponse(get('/admin'), { auth: r.auth, brand, assets }, 'reader@example.com');
		assert.equal(res.status, 403);
		assert.match(res.headers.get('content-type')!, /text\/html/);
		assert.equal(res.headers.get('cache-control'), 'private, no-store');
		const html = await res.text();
		assert.match(html, /You can read this site, but not edit it/);
		assert.match(html, /<strong>reader@example\.com<\/strong>/);
		assert.match(html, /<a class="btn accent" href="\/">Go to Home<\/a>/);
		assert.match(html, /<form method="post" action="\/admin\/login\/signout">/);
		assert.equal(await readerResponse(new Request(`${ORIGIN}/admin`, { method: 'HEAD' }), { auth: r.auth, brand, assets }, 'reader@example.com').text(), '');
		// An address with markup in it is escaped.
		assert.doesNotMatch(await readerResponse(get('/admin'), { auth: r.auth, brand, assets }, '<img src=x onerror=1>@example.com').text(), /<img src=x/);
	});
});
