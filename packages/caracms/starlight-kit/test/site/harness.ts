/**
 * Builds a docs site for the tests that need a production build, and serves it.
 *
 * Lives at the site's `test/site/harness.ts`. The build runs in a throwaway copy of the site
 * inside `.astro/` (git-ignored). Only the paths in COPIED that the site has are copied, so a site
 * without `public/` (or `schemas/`) builds the same. `content/` is copied, never touched: fixtures
 * go into the copy only. The copy drops `services: 'cloud'` so the build needs no
 * CARACMS_CLOUD_KEY and no network; it changes nothing about the pages.
 *
 * No package manager is named: `astro` and `caracms` are found the way Node resolves a package
 * (the nearest `node_modules` up from the site), and their bins run through Node itself.
 *
 * `serve()` starts the built server (`caracms start`, CARACMS_CLIENT_IP_HEADER=socket) on a free
 * port, so it never clashes with a dev server or a build someone is looking at.
 */
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
/** The site's root: this file is at `test/site/harness.ts`. */
export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const COPIED = ['astro.config.mjs', 'caracms.config.ts', 'content', 'package.json', 'public', 'schemas', 'src', 'tsconfig.json'];

/**
 * A package's bin script, found as Node finds the package: `node_modules/<name>` in the site's
 * folder or the nearest folder above it that has one. Read from the package's own package.json.
 */
function binOf(name: string, bin = name): string {
	for (let dir = repo; ; dir = path.dirname(dir)) {
		const pkg = path.join(dir, 'node_modules', name, 'package.json');
		if (existsSync(pkg)) {
			const field = (JSON.parse(readFileSync(pkg, 'utf8')) as { bin?: string | Record<string, string> }).bin;
			const rel = typeof field === 'string' ? field : field?.[bin];
			if (!rel) throw new Error(`${name} has no "${bin}" bin`);
			return path.join(path.dirname(pkg), rel);
		}
		if (path.dirname(dir) === dir) throw new Error(`${name} is not installed: no node_modules/${name} at or above ${repo}`);
	}
}

export type Server = { url: string; stop: () => Promise<void> };

export type Built = {
	/** The copy's root, and its built client files. */
	dir: string;
	client: string;
	/** A built file as text, by path under dist/client (`guides/x.md`). */
	read: (file: string) => string;
	has: (file: string) => boolean;
	serve: () => Promise<Server>;
	close: () => Promise<void>;
};

const freePort = () =>
	new Promise<number>((resolve, reject) => {
		const probe = net.createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const { port } = probe.address() as net.AddressInfo;
			probe.close(() => resolve(port));
		});
	});

/**
 * How to build the copy: `visibility` written into its caracms.config (an unlisted or private build
 * keeps its pages out of search, and a private one changes the page actions), and `env` added to
 * the build's (`SITE_URL`, say, so there is an address for a canonical link and a sitemap).
 */
export type BuildOptions = { visibility?: 'public' | 'unlisted' | 'private'; env?: Record<string, string> };

/** Builds the site (its content + `fixtures`: page JSON by path under content/pages/, e.g. `guides/x.json`). */
export async function build(fixtures: Record<string, unknown> = {}, options: BuildOptions = {}): Promise<Built> {
	mkdirSync(path.join(repo, '.astro'), { recursive: true });
	const dir = mkdtempSync(path.join(repo, '.astro/test-build-'));
	const servers: Server[] = [];
	const close = async () => {
		await Promise.all(servers.map((s) => s.stop()));
		rmSync(dir, { recursive: true, force: true });
	};
	try {
		for (const name of COPIED) {
			if (existsSync(path.join(repo, name))) cpSync(path.join(repo, name), path.join(dir, name), { recursive: true });
		}
		const config = path.join(dir, 'caracms.config.ts');
		let configText = readFileSync(config, 'utf8').replace(/^\s*services: 'cloud',\n/m, '');
		if (options.visibility) {
			configText = /^\s*visibility: '[a-z]+',$/m.test(configText)
				? configText.replace(/^(\s*)visibility: '[a-z]+',$/m, `$1visibility: '${options.visibility}',`)
				: configText.replace(/defineSite\(\{\n/, `defineSite({\n\tvisibility: '${options.visibility}',\n`);
		}
		writeFileSync(config, configText);
		for (const [file, page] of Object.entries(fixtures)) {
			const target = path.join(dir, 'content/pages', file);
			mkdirSync(path.dirname(target), { recursive: true });
			writeFileSync(target, JSON.stringify(page, null, '\t'));
		}
		await run(process.execPath, [binOf('astro'), 'build'], { cwd: dir, env: { ...process.env, CI: '1', ...options.env }, maxBuffer: 64 * 1024 * 1024 });
	} catch (error) {
		await close();
		throw error;
	}
	const client = path.join(dir, 'dist/client');
	return {
		dir,
		client,
		read: (file) => readFileSync(path.join(client, file), 'utf8'),
		has: (file) => existsSync(path.join(client, file)),
		close,
		serve: async () => {
			const port = await freePort();
			const child: ChildProcess = spawn(process.execPath, [binOf('caracms'), 'start'], {
				cwd: dir,
				env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), CARACMS_CLIENT_IP_HEADER: 'socket' },
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			let output = '';
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error(`caracms start did not listen in time:\n${output}`)), 30_000);
				const onData = (chunk: Buffer) => {
					output += chunk;
					if (output.includes('listening on')) (clearTimeout(timer), resolve());
				};
				child.stdout!.on('data', onData);
				child.stderr!.on('data', onData);
				child.once('exit', (code) => (clearTimeout(timer), reject(new Error(`caracms start exited (${code}):\n${output}`))));
			});
			const server: Server = {
				url: `http://127.0.0.1:${port}`,
				stop: () =>
					new Promise<void>((resolve) => {
						if (child.exitCode !== null) return resolve();
						child.once('exit', () => resolve());
						child.kill('SIGTERM');
					}),
			};
			servers.push(server);
			return server;
		},
	};
}

/** The same as `build`, by the name it had before. */
export const buildSite = build;

// --- Reading the built pages ---

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decode = (s: string): string =>
	s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
		e[0] === '#' ? String.fromCodePoint(e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()]!,
	);
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** A start tag of the given name; a quoted value may hold a `>` (a description saying "Settings > Display"). */
const tagPattern = (name: string): RegExp => new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g');

/** A start tag's attributes, by name. */
const attrs = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/\s([a-zA-Z:-]+)="([^"]*)"/g)].map((m) => [m[1]!, decode(m[2]!)]));

export function h1s(html: string): string[] {
	return [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => oneLine(decode(m[1]!.replace(/<[^>]+>/g, ''))));
}

export function metaDescription(html: string): string | undefined {
	for (const tag of html.matchAll(tagPattern('meta'))) {
		const a = attrs(tag[0]);
		if (a.name === 'description') return oneLine(a.content ?? '');
	}
	return undefined;
}

/** The sidebar's links in order, and its group labels in order. */
export function sidebar(html: string): { links: string[]; groups: string[] } {
	const start = html.indexOf('<ul class="top-level');
	const end = html.indexOf('</sl-sidebar-state-persist>');
	if (start < 0 || end < start) throw new Error('no Starlight sidebar in the page');
	const part = html.slice(start, end);
	return {
		links: [...part.matchAll(tagPattern('a'))].map((m) => attrs(m[0]).href!),
		groups: [...part.matchAll(/<span class="large[^"]*">([^<]*)<\/span>/g)].map((m) => decode(m[1]!)),
	};
}

/** The first "On this page" list: its anchors, without the Overview link (`#_top`). */
export function tocIds(html: string): string[] {
	const start = html.indexOf('<starlight-toc');
	const end = html.indexOf('</starlight-toc>', start);
	if (start < 0 || end < 0) return [];
	return [...html.slice(start, end).matchAll(tagPattern('a'))].map((m) => attrs(m[0]).href!.replace(/^#/, '')).filter((id) => id !== '_top');
}

/** The page's own h2/h3 ids (Starlight's "On this page" headings are `starlight__…`), with their level. */
export function headingIds(html: string): { level: number; id: string }[] {
	return [...html.matchAll(/<h([23])\b[^>]*>/g)]
		.map((m) => ({ level: Number(m[1]), id: attrs(m[0]).id ?? '' }))
		.filter((h) => !h.id.startsWith('starlight__'));
}

/** The page's prev/next links (Starlight's pagination). */
export function pagination(html: string): { prev?: string; next?: string } {
	const out: { prev?: string; next?: string } = {};
	for (const tag of html.matchAll(tagPattern('a'))) {
		const a = attrs(tag[0]);
		if (a.rel === 'prev') out.prev = a.href;
		if (a.rel === 'next') out.next = a.href;
	}
	return out;
}

// --- Reading the source content (the copy's, or the repo's) ---

export type SourcePage = { path: string; url: string; title: string; description?: string; hidden: boolean; kinds: string[] };

export function sourcePages(contentRoot: string): SourcePage[] {
	const pages: SourcePage[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (entry.name.endsWith('.json')) {
				const doc = JSON.parse(readFileSync(file, 'utf8')) as {
					title: string;
					seo?: { description?: string };
					hidden?: boolean;
					blocks?: { type: string; kind?: string }[];
				};
				const p = path.relative(path.join(contentRoot, 'pages'), file).replace(/\.json$/, '');
				pages.push({
					path: p,
					url: p === 'index' ? '/' : `/${p}`,
					title: doc.title,
					description: doc.seo?.description,
					hidden: doc.hidden === true,
					kinds: (doc.blocks ?? []).filter((b) => b.type === 'aside').map((b) => b.kind ?? 'note'),
				});
			}
		}
	};
	walk(path.join(contentRoot, 'pages'));
	return pages;
}

/** Where a page's built HTML is, under dist/client. */
export const htmlFile = (url: string): string => (url === '/' ? 'index.html' : `${url.slice(1)}/index.html`);
/** Where a page's Markdown twin is, under dist/client. */
export const mdFile = (url: string): string => (url === '/' ? 'index.md' : `${url.slice(1)}.md`);
