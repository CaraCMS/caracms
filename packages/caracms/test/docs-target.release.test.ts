// The Starlight target, end to end (Starlight target Decision 17, acceptance 16): both packages packed, the packed
// create-caracms run with `--template docs` against the packed caracms, once on pnpm and once on npm, then the new
// site's own checks. A file left out of either package's `files` fails here, before a publish.
//
// It needs the network (create-astro fetches its template, and the installs come from the registry), so it's a
// release test: `pnpm --filter caracms test:release`. Each site takes a few minutes.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { packageRoot } from './helpers/dev-site.ts';

const createRoot = join(packageRoot, '../create-caracms');
const work = mkdtempSync(join(tmpdir(), 'caracms-docs-release-'));
const SLOW = { timeout: 900_000 };
let tarball: string;
let create: string;
let offline: string | false = false;

const version = (root: string) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string;
/** A command's result, with what it printed kept for the failure message. */
function sh(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
	// Not this runner's context: a `node --test` inside the site would otherwise see it and skip its own files.
	const { NODE_TEST_CONTEXT: _context, ...inherited } = process.env;
	const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...inherited, ...env }, maxBuffer: 64 * 1024 * 1024 });
	return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
/** Fails with the reason, rather than on a missing site, when the registry couldn't be reached. */
const needNetwork = () => {
	if (offline) assert.fail(offline);
};
const tail = (text: string) => text.trim().split('\n').slice(-40).join('\n');

before(async () => {
	try {
		await fetch('https://registry.npmjs.org/create-astro', { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
	} catch (error) {
		offline = `the registry can't be reached (${(error as Error).message}): this test needs the network, since create-astro fetches its template and the installs come from npm`;
		return;
	}
	execFileSync('pnpm', ['pack', '--pack-destination', work], { cwd: packageRoot, stdio: 'ignore' });
	tarball = join(work, `caracms-${version(packageRoot)}.tgz`);
	// The packed create-caracms, unpacked and given its own dependencies: only what its `files` lists is there.
	execFileSync('pnpm', ['pack', '--pack-destination', work], { cwd: createRoot, stdio: 'ignore' });
	const unpacked = join(work, 'create-caracms');
	mkdirSync(unpacked);
	execFileSync('tar', ['-xzf', join(work, `create-caracms-${version(createRoot)}.tgz`), '-C', unpacked]);
	create = join(unpacked, 'package');
	execFileSync('npm', ['install', '--omit=dev', '--no-package-lock', '--no-audit', '--no-fund'], { cwd: create, stdio: 'ignore' });
}, SLOW);
after(() => rmSync(work, { recursive: true, force: true }));

for (const pm of ['pnpm', 'npm'] as const) {
	describe(`a docs site on ${pm}`, () => {
		const dir = `docs-${pm}`;
		const site = join(work, dir);
		const run = (script: string) => sh(pm, ['run', script], site);
		let made: { ok: boolean; out: string };

		before(() => {
			if (offline) return;
			// Not a terminal, so nothing is asked; npm_config_user_agent left as is, since --pm names the package manager.
			made = sh(process.execPath, [join(create, 'index.js'), dir, '--template', 'docs', '--standalone', '--deploy', 'none', '--pm', pm, '--caracms', tarball], work);
		}, SLOW);

		test('it is made, in two commits with a clean tree', () => {
			needNetwork();
			assert.ok(made.ok, tail(made.out));
			assert.match(made.out, new RegExp(`${dir} is ready\\.`));
			const log = execFileSync('git', ['log', '--format=%s'], { cwd: site, encoding: 'utf8' }).trim().split('\n');
			assert.deepEqual(log, ['caracms init, and a docs site', 'A blank Starlight site, and caracms installed']);
			assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: site, encoding: 'utf8' }), '');
		});

		test("the kit is the installed package's, init's components are gone, and the config says where it runs", () => {
			needNetwork();
			assert.ok(!existsSync(join(site, 'src/components/caracms')));
			const diff = sh('diff', ['-r', join(site, 'node_modules/caracms/starlight-kit/src/starlight-kit'), join(site, 'src/starlight-kit')], site);
			assert.ok(diff.ok, `src/starlight-kit differs from the package's kit:\n${tail(diff.out)}`);
			assert.match(readFileSync(join(site, 'caracms.config.ts'), 'utf8'), /services: 'standalone'/);
			const starlight = JSON.parse(readFileSync(join(site, 'package.json'), 'utf8')).dependencies['@astrojs/starlight'];
			assert.equal(starlight, JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).devDependencies['@astrojs/starlight'], "Starlight at caracms's pin");
			assert.deepEqual(readdirSync(join(site, 'src/content/docs')), ['.gitkeep']);
		});

		test(`the package manager's own settings (${pm})`, () => {
			needNetwork();
			const pkg = JSON.parse(readFileSync(join(site, 'package.json'), 'utf8'));
			if (pm === 'pnpm') {
				const yaml = readFileSync(join(site, 'pnpm-workspace.yaml'), 'utf8');
				assert.match(yaml, /allowBuilds:\n(?:.*\n)*?\s+esbuild: true/);
				assert.match(yaml, /minimumReleaseAgeExclude:\n(?:.*\n)*?\s+- caracms/);
				assert.doesNotMatch(yaml, /@emnapi\/runtime/, 'no pin: astro check needs the line it asks for');
				assert.match(pkg.packageManager, /^pnpm@\d/);
			} else {
				assert.ok(!existsSync(join(site, 'pnpm-workspace.yaml')));
				assert.equal(pkg.overrides, undefined, 'no pin: astro check needs the line it asks for');
				assert.equal(pkg.packageManager, undefined);
			}
			const launch = readFileSync(join(site, '.claude/launch.json'), 'utf8');
			assert.match(launch, new RegExp(pm === 'npm' ? 'npm run build' : 'pnpm build'));
			if (pm === 'npm') assert.doesNotMatch(launch + readFileSync(join(site, 'CLAUDE.md'), 'utf8'), /\bpnpm\b/);
		});

		test('validate, check and test pass, the built-site sample test included', SLOW, () => {
			needNetwork();
			const validate = sh(pm === 'npm' ? 'npx' : 'pnpm', ['caracms', 'validate'], site);
			assert.ok(validate.ok, tail(validate.out));
			const check = run('check');
			assert.ok(check.ok, tail(check.out));
			const t = run('test');
			assert.ok(t.ok, tail(t.out));
			assert.match(t.out, /sample pages, built/);
		});

		test('it builds, and nothing is left untracked after an install', SLOW, () => {
			needNetwork();
			const b = run('build');
			assert.ok(b.ok, tail(b.out));
			const install = sh(pm, ['install'], site);
			assert.ok(install.ok, tail(install.out));
			assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: site, encoding: 'utf8' }), '');
		});
	});
}
