/**
 * `/mcp` exists only with `starlightKit({ mcp: true })`; an unlisted or private build has no
 * Starlight sitemap. The integration's hooks are called with fakes (`injectRoute`, a build's
 * folders in a temporary directory), so no build is needed.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';
import { BUILD_INFO_FILE } from 'caracms';
import { starlightKit, type StarlightKitOptions } from '../../src/starlight-kit/integration.ts';

type Injected = { pattern: string; entrypoint: string | URL; prerender?: boolean };
type Middleware = { entrypoint: string | URL; order: 'pre' | 'post' };

function setup(options?: StarlightKitOptions) {
	const routes: Injected[] = [];
	const middleware: Middleware[] = [];
	const updates: any[] = [];
	const hook = starlightKit(options).hooks['astro:config:setup'] as (args: unknown) => void;
	hook({ injectRoute: (route: Injected) => routes.push(route), updateConfig: (config: unknown) => updates.push(config), addMiddleware: (m: Middleware) => middleware.push(m) });
	const vite = updates.find((u) => u.vite);
	const integrations: AstroIntegration[] = updates.flatMap((u) => u.integrations ?? []);
	return { routes, vite, middleware, integrations };
}

test('without mcp: true no /mcp route is injected, only the three prerendered llms/markdown routes', () => {
	for (const options of [undefined, {}, { mcp: false }, { groupLabels: { guides: 'Guides' } }] as (StarlightKitOptions | undefined)[]) {
		const { routes } = setup(options);
		assert.ok(!routes.some((r) => r.pattern === '/mcp'), `no /mcp for ${JSON.stringify(options)}`);
		assert.deepEqual(routes.map((r) => r.pattern).sort(), ['/[...path].md', '/llms-full.txt', '/llms.txt']);
		assert.ok(routes.every((r) => r.prerender === true));
	}
});

test('with mcp: true, /mcp is injected on demand (prerender: false), its entrypoint routes/mcp.ts', () => {
	const { routes } = setup({ mcp: true });
	const mcp = routes.filter((r) => r.pattern === '/mcp');
	assert.equal(mcp.length, 1);
	assert.equal(mcp[0]!.prerender, false);
	assert.match(String(mcp[0]!.entrypoint), /routes\/mcp\.ts$/);
	// The other three are unchanged.
	assert.equal(routes.length, 4);
});

test('the kit config module carries the mcp flag for the footer and route (off by default)', () => {
	const flag = (options?: StarlightKitOptions) => {
		const { vite } = setup(options);
		const plugin = vite.vite.plugins[0];
		return plugin.load(plugin.resolveId('virtual:starlight-kit/config'));
	};
	assert.match(flag(), /export const mcp = false;/);
	assert.match(flag({ mcp: true }), /export const mcp = true;/);
});

test('the head middleware is added after the others, on every site (it does nothing on a public one)', () => {
	for (const options of [undefined, { mcp: true }] as (StarlightKitOptions | undefined)[]) {
		const { middleware } = setup(options);
		assert.equal(middleware.length, 1);
		assert.equal(middleware[0]!.order, 'post');
		assert.match(String(middleware[0]!.entrypoint), /starlight-kit\/middleware\.ts$/);
	}
});

/** Runs the added sitemap remover's hooks on a fake build whose caracms build info says `visibility`. */
function buildWith(visibility: string | null) {
	const { integrations } = setup();
	assert.equal(integrations.length, 1);
	const remover = integrations[0]!;
	const root = mkdtempSync(path.join(tmpdir(), 'kit-sitemap-'));
	const server = path.join(root, 'server');
	const client = path.join(root, 'client');
	mkdirSync(server);
	mkdirSync(client);
	if (visibility) writeFileSync(path.join(server, BUILD_INFO_FILE), JSON.stringify({ site: 'https://docs.example.com', commit: null, visibility }));
	for (const name of ['sitemap-index.xml', 'sitemap-0.xml', 'index.html', 'llms.txt']) writeFileSync(path.join(client, name), 'x');
	const logged: string[] = [];
	(remover.hooks['astro:config:done'] as (args: unknown) => void)({ config: { build: { server: pathToFileURL(`${server}/`) } } });
	(remover.hooks['astro:build:done'] as (args: unknown) => void)({ dir: pathToFileURL(`${client}/`), logger: { info: (line: string) => logged.push(line) } });
	const left = (name: string) => existsSync(path.join(client, name));
	return { left, logged, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("an unlisted or private build's Starlight sitemap is deleted after the build, and nothing else", () => {
	for (const visibility of ['unlisted', 'private']) {
		const built = buildWith(visibility);
		assert.ok(!built.left('sitemap-index.xml') && !built.left('sitemap-0.xml'), visibility);
		assert.ok(built.left('index.html') && built.left('llms.txt'), visibility);
		assert.equal(built.logged.length, 1);
		built.done();
	}
});

test('a public build, or one with no caracms build info, keeps its sitemap', () => {
	for (const visibility of ['public', null]) {
		const built = buildWith(visibility);
		assert.ok(built.left('sitemap-index.xml') && built.left('sitemap-0.xml'), String(visibility));
		assert.deepEqual(built.logged, []);
		built.done();
	}
});
