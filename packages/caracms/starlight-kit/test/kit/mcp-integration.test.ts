/**
 * `/mcp` exists only with `starlightKit({ mcp: true })`.
 * The integration's `astro:config:setup` hook is called with a fake `injectRoute`, so no build is needed.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starlightKit, type StarlightKitOptions } from '../../src/starlight-kit/integration.ts';

type Injected = { pattern: string; entrypoint: string | URL; prerender?: boolean };

function setup(options?: StarlightKitOptions) {
	const routes: Injected[] = [];
	let vite: any;
	const hook = starlightKit(options).hooks['astro:config:setup'] as (args: unknown) => void;
	hook({ injectRoute: (route: Injected) => routes.push(route), updateConfig: (config: unknown) => (vite = config) });
	return { routes, vite };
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
