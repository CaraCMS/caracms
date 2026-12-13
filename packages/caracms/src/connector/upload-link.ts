/**
 * The upload link: a one-time address a model hands to a person (or uses from a shell) to
 * get images into the media library, because a model can't carry a photo's bytes.
 *
 * `/_caracms/mcp/upload/<token>`: good for 15 minutes and 50 files, images only, and it can
 * only add. `GET` answers a plain page to drop files on; `POST` takes one file as raw bytes
 * with its name in the upload route's own header, and answers with the file's library entry.
 *
 * **A secret in an address**, accepted because it is short-lived and can only add images.
 * It reads no cookie and needs no sign-in. Every file goes through the upload route's own
 * rules and is recorded as uploaded by the person whose key asked for the link, who must
 * still be one of the site's editors when each file arrives.
 *
 * **Its state is in Redis** (the person, the expiry, the count, how many are arriving now),
 * so a link works from either of two servers running during a deploy. Only a hash of the
 * token is kept.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { RedisClient } from '../live/redis.ts';

export const UPLOAD_LINK_MS = 15 * 60_000;
export const UPLOAD_LINK_FILES = 50;
/** How many files one link takes in at the same moment. */
export const UPLOAD_LINK_AT_ONCE = 2;
export const UPLOAD_LINK_PATH = '/_caracms/mcp/upload/';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const LINK_ENDED = 'This upload link has ended. Ask for a new one.';
export const LINK_BUSY = 'Two files are already arriving through this link. Send this one again in a moment.';

export interface UploadLinks {
	/** A new link for an address. */
	make(email: string): Promise<{ path: string; expiresAt: number }>;
	/** The link's person and what's left of it, or null when it has ended or never was. */
	read(token: string): Promise<{ email: string; expiresAt: number; left: number } | null>;
	/**
	 * Take one of the link's places for a file that's arriving. `ended`: no link, or its 50 are
	 * used. `busy`: two are arriving now. Otherwise the person, and `done` to call when the file
	 * is through (`kept: false` gives the place back: a refused file doesn't count).
	 */
	enter(token: string): Promise<'ended' | 'busy' | { email: string; done(kept: boolean): Promise<void> }>;
}

export const tokenFromPath = (pathname: string): string | null => {
	if (!pathname.startsWith(UPLOAD_LINK_PATH)) return null;
	const token = pathname.slice(UPLOAD_LINK_PATH.length).replace(/\/$/, '');
	return TOKEN.test(token) ? token : null;
};

export function uploadLinks(redis: RedisClient, now: () => number = Date.now, prefix = 'caracms:'): UploadLinks {
	const keyOf = (token: string) => `${prefix}connector:upload:${createHash('sha256').update(token).digest('hex')}`;
	const record = async (token: string): Promise<{ key: string; email: string; expiresAt: number } | null> => {
		if (!TOKEN.test(token)) return null;
		const key = keyOf(token);
		const raw = await redis.get(key);
		if (!raw) return null;
		try {
			const r = JSON.parse(raw) as { email?: unknown; expiresAt?: unknown };
			if (typeof r.email !== 'string' || typeof r.expiresAt !== 'number' || r.expiresAt <= now()) return null;
			return { key, email: r.email, expiresAt: r.expiresAt };
		} catch {
			return null;
		}
	};
	/** Runs one at a time per key, in the order asked. */
	const waiting = new Map<string, Promise<unknown>>();
	const alone = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
		const run = (waiting.get(key) ?? Promise.resolve()).then(fn);
		const tail = run.catch(() => undefined);
		waiting.set(key, tail);
		void tail.then(() => {
			if (waiting.get(key) === tail) waiting.delete(key);
		});
		return run;
	};
	return {
		async make(email) {
			const token = randomBytes(32).toString('base64url');
			const expiresAt = now() + UPLOAD_LINK_MS;
			await redis.set(keyOf(token), JSON.stringify({ email, expiresAt }), { px: UPLOAD_LINK_MS });
			return { path: `${UPLOAD_LINK_PATH}${token}`, expiresAt };
		},
		async read(token) {
			const r = await record(token);
			if (!r) return null;
			const used = (await redis.smembers(`${r.key}:count`)).length;
			return { email: r.email, expiresAt: r.expiresAt, left: Math.max(0, UPLOAD_LINK_FILES - used) };
		},
		async enter(token) {
			const r = await record(token);
			if (!r) return 'ended';
			const life = Math.max(1000, r.expiresAt - now());
			const busyKey = `${r.key}:busy`;
			const countKey = `${r.key}:count`;
			// Adding a place and counting the places are two calls to Redis, so files arriving at the
			// same instant would each add before any counted, and all be told "busy". One file at a time
			// takes its place and counts (in this server; two servers are only ever both running for a
			// deploy, and there the worst case is still a file told to try again).
			return alone(busyKey, async () => {
				// Each arriving file is a member of two sets, so a place can be given back by name
				// from whichever server took it.
				const id = randomBytes(9).toString('base64url');
				await redis.sadd(busyKey, id);
				// A server that dies mid-file must not hold a place for good.
				await redis.pexpire(busyKey, Math.min(life, 5 * 60_000));
				const leave = async () => {
					await redis.srem(busyKey, id);
				};
				if ((await redis.smembers(busyKey)).length > UPLOAD_LINK_AT_ONCE) {
					await leave();
					return 'busy' as const;
				}
				await redis.sadd(countKey, id);
				await redis.pexpire(countKey, life);
				const giveBack = async () => {
					await redis.srem(countKey, id);
				};
				if ((await redis.smembers(countKey)).length > UPLOAD_LINK_FILES) {
					await giveBack();
					await leave();
					return 'ended' as const;
				}
				let finished = false;
				return {
					email: r.email,
					async done(kept: boolean) {
						if (finished) return;
						finished = true;
						if (!kept) await giveBack();
						await leave();
					},
				};
			});
		},
	};
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The page a person gets at the link: a place to drop images, each file's result listed. No sign-in, nothing from the site but its name. */
export function dropPage(siteName: string, left: number, expiresAt: number, nameHeader: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>Add images to ${esc(siteName)}</title>
<style>
:root{color-scheme:light;--fg:#16181d;--muted:#5d6470;--line:#d5d9e0;--box:#f6f7f9;--ok:#176b3a;--bad:#a4262c}
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);background:#fff}
main{max-width:640px;margin:0 auto;padding:40px 20px}
h1{font-size:24px;line-height:1.25;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
.drop{display:block;border:2px dashed var(--line);border-radius:12px;background:var(--box);padding:40px 20px;text-align:center;cursor:pointer}
.drop.over{border-color:var(--fg)}
.drop b{display:block;color:var(--fg);font-size:18px}
.drop input{position:absolute;width:1px;height:1px;opacity:0}
.drop:focus-within{outline:2px solid var(--fg);outline-offset:2px}
ul{list-style:none;margin:24px 0 0;padding:0}
li{display:flex;gap:12px;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line)}
li span:first-child{overflow-wrap:anywhere}
.ok{color:var(--ok)}.bad{color:var(--bad)}.wait{color:var(--muted)}
</style>
</head>
<body>
<main>
<h1>Add images to ${esc(siteName)}</h1>
<p>Drop images here and they go into the site's media library. This link takes up to <span id="left">${left}</span> more, until <time id="until" datetime="${new Date(expiresAt).toISOString()}">${new Date(expiresAt).toISOString().slice(11, 16)} UTC</time>.</p>
<label class="drop" id="drop"><b>Drop images here</b>or choose them<input id="pick" type="file" accept="image/*" multiple></label>
<ul id="list" aria-live="polite"></ul>
</main>
<script>
(() => {
	const drop = document.getElementById('drop'), pick = document.getElementById('pick'), list = document.getElementById('list'), left = document.getElementById('left');
	const until = document.getElementById('until');
	until.textContent = new Date(until.dateTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	const queue = []; let running = 0;
	const next = () => {
		while (running < ${UPLOAD_LINK_AT_ONCE} && queue.length) { running++; send(queue.shift()).finally(() => { running--; next(); }); }
	};
	const send = async ({ file, state }) => {
		state.textContent = 'Sending…';
		for (let attempt = 0; attempt < 4; attempt++) {
			let res;
			try {
				res = await fetch(location.href, { method: 'POST', headers: { ${JSON.stringify(nameHeader)}: encodeURIComponent(file.name), 'Content-Type': file.type || 'application/octet-stream' }, body: file });
			} catch { state.textContent = "Couldn't reach the site"; state.className = 'bad'; return; }
			if (res.status === 429) { await new Promise((r) => setTimeout(r, 1500)); continue; }
			const body = await res.json().catch(() => null);
			if (res.ok) { state.textContent = 'In the library'; state.className = 'ok'; left.textContent = String(Math.max(0, Number(left.textContent) - 1)); }
			else { state.textContent = (body && body.error) || 'Not taken'; state.className = 'bad'; }
			return;
		}
		state.textContent = 'The site is busy. Try this one again.'; state.className = 'bad';
	};
	const add = (files) => {
		for (const file of files) {
			const li = document.createElement('li'), name = document.createElement('span'), state = document.createElement('span');
			name.textContent = file.name; state.textContent = 'Waiting'; state.className = 'wait';
			li.append(name, state); list.append(li); queue.push({ file, state });
		}
		next();
	};
	pick.addEventListener('change', () => { add(pick.files); pick.value = ''; });
	for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
	for (const type of ['dragleave', 'drop']) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.remove('over'); });
	drop.addEventListener('drop', (e) => add(e.dataTransfer.files));
})();
</script>
</body>
</html>`;
}
