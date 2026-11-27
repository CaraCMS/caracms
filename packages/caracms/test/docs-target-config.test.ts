// create-caracms's docs target writes a docs site's astro.config.mjs whole, after `caracms init` has edited the Starlight
// template's (Starlight target Decisions 10 and 17). So every line init adds must be in the target's file too: an init
// change that adds a line fails here, instead of being lost on every new docs site.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { plan } from '../bin/init.mjs';
import { docsAstroConfig } from '../../create-caracms/lib.js';

const fixture = fileURLToPath(new URL('./fixtures/starlight-template/astro.config.mjs', import.meta.url));

test("the docs target's astro.config has every line init writes on the Starlight template's", async () => {
	const root = mkdtempSync(join(tmpdir(), 'caracms-docs-config-'));
	try {
		copyFileSync(fixture, join(root, 'astro.config.mjs'));
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'docs', type: 'module', dependencies: { astro: '^7.4.0', '@astrojs/starlight': '0.42.10' } }));
		const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=test', ...args], { cwd: root });
		git('init', '--quiet');
		git('add', '--all');
		git('commit', '--quiet', '--message', 'the Starlight template');

		const { changes } = await plan(root, { mode: 'self-hosted' });
		const edit = changes.find((c: { file: string }) => c.file === 'astro.config.mjs') as { before: string; after: string } | undefined;
		assert.ok(edit, 'init edits the Starlight template\'s astro.config.mjs');
		const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
		const before = new Set(lines(edit.before));
		const added = lines(edit.after).filter((l) => !before.has(l));
		assert.ok(added.length > 0);

		const target = docsAstroConfig('Docs');
		const targetLines = new Set(lines(target));
		for (const line of added) {
			// init puts caracms(site) first in the template's integrations; the target writes that list on lines of its own.
			if (/^integrations: \[caracms\(site\),/.test(line)) {
				assert.match(target, /integrations: \[\n\t\tcaracms\(site\),/);
				continue;
			}
			assert.ok(targetLines.has(line), `init writes "${line}", and the docs target's astro.config doesn't`);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
