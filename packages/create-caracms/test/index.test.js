// `npm create caracms`: the flags, the commands they turn into, and what it refuses. The run itself (create-astro, the
// installs, init) needs the network, so it isn't run here; --dry-run prints the same list the run walks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
	EMNAPI,
	PROBLEMS,
	STARLIGHT_PLACEHOLDER,
	caracmsSpec,
	detectPm,
	dirProblem,
	docsAstroConfig,
	docsHomePage,
	docsPackageJson,
	docsSiteConfig,
	docsSiteSettings,
	docsVars,
	fill,
	homePage,
	launchJson,
	newestIn,
	parse,
	runScript,
	satisfies,
	siteTitle,
	steps,
	withEmnapiOverride,
	withStyles,
} from '../lib.js';
import { readFileSync, readdirSync } from 'node:fs';

const bin = fileURLToPath(new URL('../index.js', import.meta.url));
// spawnSync's pipes aren't a terminal, so these runs can never stop at a prompt.
const run = (args, cwd = mkdtempSync(join(tmpdir(), 'create-caracms-'))) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd, env: { ...process.env, npm_config_user_agent: 'pnpm/12.0.0 node/v22' } });
const line = (s) => [s.cmd, ...s.args].join(' ');

test('the package manager is the one the command was run with, npm when unknown', () => {
	assert.equal(detectPm('pnpm/12.11.2 npm/? node/v22.12.0 darwin arm64'), 'pnpm');
	assert.equal(detectPm('bun/1.3.0'), 'bun');
	assert.equal(detectPm(undefined), 'npm');
	assert.equal(detectPm('deno/2.0'), 'npm');
});

test('flags become answers, and a flag not given stays undefined so it can be asked', () => {
	assert.deepEqual(parse(['my-site', '--cloud', '--deploy', 'none', '--no-tailwind', '--pm', 'npm']), { help: false, dryRun: false, dir: 'my-site', template: undefined, title: undefined, mode: 'cloud', deploy: 'none', tailwind: false, pm: 'npm', caracms: undefined, problems: [] });
	const bare = parse([]);
	assert.deepEqual([bare.dir, bare.template, bare.title, bare.mode, bare.deploy, bare.tailwind, bare.pm, bare.caracms], Array(8).fill(undefined));
	assert.equal(parse(['--self-hosted']).mode, 'standalone', "the flag's earlier name still works");
	assert.equal(parse(['--standalone']).mode, 'standalone');
});

test('flags that contradict or name something unknown are problems', () => {
	assert.equal(parse(['--cloud', '--standalone']).problems.length, 1);
	assert.equal(parse(['--tailwind', '--no-tailwind']).problems.length, 1);
	assert.match(parse(['--deploy', 'fly']).problems[0], /railway or none/);
	assert.match(parse(['--pm', 'deno']).problems[0], /pnpm, npm, yarn, bun/);
	assert.equal(parse(['a', 'b']).problems.length, 1);
	assert.equal(parse(['--nope']).problems.length, 1);
});

test('the folder is a name, not a path', () => {
	assert.equal(dirProblem('my-site'), undefined);
	for (const bad of ['', '.', '../x', 'a/b', 'my site']) assert.ok(dirProblem(bad), bad);
});

test('the steps: blank Astro, caracms pinned exact, a commit before init, init with the answers, a commit after', () => {
	const lines = steps({ dir: 'my-site', mode: 'cloud', deploy: 'railway', tailwind: true, pm: 'pnpm' });
	const cmds = lines.filter((s) => s.cmd).map(line);
	assert.equal(cmds[0], 'pnpm dlx create-astro@latest my-site --template minimal --no-install --no-git --no-ai --yes --skip-houston');
	assert.equal(lines[0].cwd, 'here');
	assert.ok(lines.slice(1).every((s) => s.cwd === 'site'));
	assert.ok(cmds.includes('pnpm add astro@latest'), 'the published astro, not the template\'s pin');
	assert.ok(cmds.includes('pnpm exec astro add tailwind --yes'));
	assert.ok(cmds.includes('pnpm add --save-exact caracms'));
	const init = cmds.indexOf('pnpm exec caracms init --write --cloud --railway');
	assert.ok(init > 0);
	// init refuses on uncommitted changes, so the install is committed first.
	assert.ok(cmds.findIndex((c) => c.startsWith('git commit')) < init);
	assert.ok(cmds.findLastIndex((c) => c.startsWith('git commit')) > init);
	assert.ok(lines.findIndex((s) => s.run === 'home') > lines.findIndex((s) => s.title === 'caracms init'), 'Home is written after init');
});

test('Standalone is init\'s --standalone; no Railway and no Tailwind leave their steps out; npm has its own commands', () => {
	const cmds = steps({ dir: 's', mode: 'standalone', deploy: 'none', tailwind: false, pm: 'npm' }).filter((s) => s.cmd).map(line);
	assert.ok(cmds.includes('npx caracms init --write --standalone'));
	assert.ok(!cmds.some((c) => c.includes('tailwind')));
	assert.ok(cmds.includes('npm install --save-exact caracms'));
	assert.ok(cmds[0].startsWith('npx --yes create-astro@latest s '));
});

test('Home is laid out the way the editor saves it', () => {
	const text = homePage();
	assert.ok(text.endsWith('}\n'));
	assert.match(text, /^{\n  "\$schema"/);
	assert.equal(JSON.parse(text).blocks[0].type, 'text');
});

test("Tailwind's stylesheet goes into init's page component once, and not into one that isn't init's", () => {
	const page = "---\nimport Blocks from 'caracms/components/Blocks.astro';\n---\n";
	const styled = withStyles(page);
	assert.match(styled, /import '\.\.\/\.\.\/styles\/global\.css';\nimport Blocks/);
	assert.equal(withStyles(styled), null);
	assert.equal(withStyles('---\n---\n<html></html>'), null);
});

test('--help exits 0 and names every flag', () => {
	const r = run(['--help']);
	assert.equal(r.status, 0, r.stderr);
	for (const flag of ['--cloud', '--standalone', '--deploy', '--no-tailwind', '--pm', '--dry-run', '--template', '--title', '--caracms']) assert.match(r.stdout, new RegExp(flag));
});

test("outside a terminal it asks nothing: it says what's missing and makes nothing", () => {
	const r = run([]);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /the folder name, and --cloud or --standalone/);
	assert.match(run(['my-site']).stderr, /Still needed: --cloud or --standalone/);
});

test('--dry-run prints the commands, with the package manager it was run with', () => {
	const r = run(['my-site', '--standalone', '--dry-run']);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /^pnpm dlx create-astro@latest my-site /);
	assert.match(r.stdout, /\(in my-site\) pnpm exec caracms init --write --standalone --railway/);
});

test('inside an Astro site it points at caracms init and stops', () => {
	const cwd = mkdtempSync(join(tmpdir(), 'create-caracms-'));
	writeFileSync(join(cwd, 'astro.config.mjs'), '');
	const r = run(['my-site', '--cloud'], cwd);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /npx caracms init/);
});

test('a folder that exists with something in it is refused', () => {
	const cwd = mkdtempSync(join(tmpdir(), 'create-caracms-'));
	mkdirSync(join(cwd, 'my-site'));
	writeFileSync(join(cwd, 'my-site/file'), '');
	const r = run(['my-site', '--cloud', '--dry-run'], cwd);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /isn't empty/);
});

// ── The docs target ──

// 0.2.1's dry run, the command lines a blank site has always been made with.
const BLANK_021 = `pnpm dlx create-astro@latest my-site --template minimal --no-install --no-git --no-ai --yes --skip-houston
(in my-site) pnpm add astro@latest
(in my-site) pnpm exec astro add tailwind --yes
(in my-site) pnpm add --save-exact caracms
(in my-site) git init --quiet
(in my-site) git add --all
(in my-site) git commit --quiet --message "A blank Astro site with Tailwind, and caracms installed"
(in my-site) pnpm exec caracms init --write --standalone --railway
(in my-site) pnpm install
(in my-site) git add --all
(in my-site) git commit --quiet --message "caracms init, and a Home page"
`;

test('a blank site, by --template blank or no --template, prints exactly what 0.2.1 prints', () => {
	for (const args of [['my-site', '--standalone', '--dry-run'], ['my-site', '--standalone', '--dry-run', '--template', 'blank']]) {
		const r = run(args);
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout, BLANK_021);
	}
});

test('--template docs: the Starlight template, the pin as a placeholder, no Tailwind, init with the answers, two commits', () => {
	const r = run(['my-docs', '--template', 'docs', '--cloud', '--deploy', 'none', '--dry-run']);
	assert.equal(r.status, 0, r.stderr);
	const lines = r.stdout.trim().split('\n');
	assert.equal(lines[0], 'pnpm dlx create-astro@latest my-docs --template starlight --no-install --no-git --no-ai --yes --skip-houston');
	assert.ok(lines.includes('(in my-docs) pnpm add --save-exact --config.minimumReleaseAgeExclude=caracms caracms'), 'caracms through pnpm\'s release hold');
	assert.ok(lines.includes(`(in my-docs) pnpm add --save-exact --config.minimumReleaseAgeExclude=caracms ${JSON.stringify(STARLIGHT_PLACEHOLDER)}`), 'Starlight through it too: pnpm re-checks the lockfile on every add');
	assert.ok(!r.stdout.includes('tailwind'));
	assert.ok(lines.includes('(in my-docs) pnpm exec caracms init --write --cloud'));
	assert.ok(lines.includes('(in my-docs) pnpm exec caracms schemas'));
	const commits = lines.filter((l) => l.includes('git commit'));
	assert.deepEqual(commits, ['(in my-docs) git commit --quiet --message "A blank Starlight site, and caracms installed"', '(in my-docs) git commit --quiet --message "caracms init, and a docs site"']);
	// Starlight after caracms (its pin is read from caracms), and all of it before the first commit.
	assert.ok(lines.findIndex((l) => l.includes('@astrojs/starlight')) > lines.findIndex((l) => l.endsWith(' caracms')));
	assert.ok(lines.findIndex((l) => l.includes('@astrojs/starlight')) < lines.findIndex((l) => l.includes('git commit')));
});

test('the docs steps: their own work in order, and the docs files after init and before the install', () => {
	const s = steps({ dir: 'd', template: 'docs', mode: 'standalone', deploy: 'railway', pm: 'npm' });
	const names = s.map((x) => x.run ?? (x.cmd ? [x.cmd, ...x.args].join(' ') : ''));
	const at = (n) => (names.includes(n) ? names.indexOf(n) : names.findIndex((x) => x.startsWith(n)));
	assert.ok(at('empty') === 1, 'the template is emptied straight after create-astro');
	assert.ok(at('kit-check') > at('npm install --save-exact caracms') && at('kit-check') < at('npm install --save-exact @astrojs/starlight'));
	assert.ok(at('astro-fit') > at('npm install --save-exact @astrojs/starlight') && at('astro-fit') < at('git commit'));
	assert.ok(at('docs') > at('npx caracms init') && at('docs') < at('npm install'));
	assert.ok(!names.some((n) => n.includes('minimumReleaseAge')), 'the release hold is pnpm\'s only');
	for (const pm of ['yarn', 'bun']) {
		const other = steps({ dir: 'd', template: 'docs', mode: 'standalone', deploy: 'railway', pm }).map((x) => [x.cmd, ...(x.args ?? [])].join(' '));
		assert.ok(!other.some((n) => n.includes('minimumReleaseAge')), `${pm} gets no pnpm flag`);
	}
	// A blank site never carries the hold, pnpm or not.
	assert.ok(!steps({ dir: 'd', mode: 'standalone', deploy: 'none', tailwind: false, pm: 'pnpm' }).some((x) => (x.args ?? []).some((a) => a.includes('minimumReleaseAge'))));
});

test('--template docs --cloud --pm npm --dry-run is an npm run with no pnpm-only step', () => {
	const r = run(['docs-dry', '--template', 'docs', '--cloud', '--dry-run', '--pm', 'npm']);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(!/pnpm/.test(r.stdout), r.stdout);
	assert.match(r.stdout, /^npx --yes create-astro@latest docs-dry --template starlight/);
});

test('the docs problems stop before anything runs, with a sentence each', () => {
	assert.deepEqual(parse(['--template', 'docs', '--tailwind']).problems, [PROBLEMS.docsTailwind]);
	assert.deepEqual(parse(['--template', 'blank', '--title', 'X']).problems, [PROBLEMS.titleBlank]);
	assert.deepEqual(parse(['--template', 'docs', '--no-tailwind']).problems, [], '--no-tailwind is accepted and changes nothing');
	assert.match(parse(['--template', 'nope']).problems[0], /blank or docs/);
	const cwd = mkdtempSync(join(tmpdir(), 'create-caracms-'));
	const docsTailwind = run(['d', '--template', 'docs', '--tailwind', '--cloud'], cwd);
	assert.equal(docsTailwind.status, 1);
	assert.match(docsTailwind.stderr, /Starlight's variables, not Tailwind/);
	// No --template outside a terminal is a blank site, so --title is a problem there too.
	const title = run(['d', '--title', 'X', '--cloud'], cwd);
	assert.equal(title.status, 1);
	assert.match(title.stderr, /--title is for a docs site/);
	assert.deepEqual(readdirSync(cwd), [], 'no folder is left behind');
});

test('--caracms installs a version or a packed tarball in place of the newest', () => {
	assert.equal(caracmsSpec(undefined), 'caracms');
	assert.equal(caracmsSpec('0.21.0'), 'caracms@0.21.0');
	assert.equal(caracmsSpec('./caracms-0.22.0.tgz', '/work'), 'file:/work/caracms-0.22.0.tgz');
	assert.equal(caracmsSpec('/abs/caracms.tgz', '/work'), 'file:/abs/caracms.tgz');
	assert.ok(steps({ dir: 's', mode: 'cloud', deploy: 'none', tailwind: false, pm: 'pnpm', caracms: 'caracms@0.21.0' }).some((s) => s.args?.at(-1) === 'caracms@0.21.0'));
});

test("the title: --title's words or the folder's name, escaped for JS and JSON, and in all three places", () => {
	assert.equal(siteTitle(undefined, 'my-docs'), 'My Docs');
	assert.equal(siteTitle('  Walk Docs ', 'x'), 'Walk Docs');
	const tricky = 'Say "hi" \\ there';
	assert.match(docsAstroConfig(tricky), /title: "Say \\"hi\\" \\\\ there",/);
	assert.equal(JSON.parse(docsHomePage(tricky)).title, tricky);
	const settings = JSON.parse(docsSiteSettings(JSON.stringify({ title: 'Site Settings', editors: ['a@example.com'], brand: { name: 'Pkg' } }), tricky));
	assert.equal(settings.brand.name, tricky);
	assert.deepEqual(settings.editors, ['a@example.com'], "init's settings are kept");
	assert.deepEqual(settings.pageOrder, { '': ['guides'], guides: ['writing-a-page', 'the-docs-blocks'] });
});

test("astro.config: caracms first, then the kit with mcp on, then Starlight with the four components; no site, sidebar or social", () => {
	const text = docsAstroConfig('Docs');
	const at = (s) => text.indexOf(s);
	assert.ok(at('caracms(site)') < at('starlightKit({') && at('starlightKit({') < at('starlight({'));
	assert.match(text, /mcp: true,/);
	for (const c of ['Search', 'ThemeSelect', 'Footer', 'PageSidebar']) assert.match(text, new RegExp(`${c}: './src/starlight-kit/${c}.astro'`));
	assert.match(text, /customCss: \['\.\/src\/styles\/site\.css'\]/);
	assert.doesNotMatch(text, /^\s*(site|sidebar|social):/m);
	assert.match(text, /devToolbar: \{ enabled: false \}/);
	assert.match(text, /adapter: node\(\{ mode: 'standalone' \}\)/);
});

test("the kit's config with the answer for services", () => {
	const kit = "export default defineSite({\n\tservices: 'cloud',\n});\n";
	assert.match(docsSiteConfig(kit, 'standalone'), /services: 'standalone'/);
	assert.match(docsSiteConfig(kit, 'cloud'), /services: 'cloud'/);
	assert.equal(docsSiteConfig('no line', 'cloud'), null);
});

test("package.json: the scripts, the kit's and the checks' packages at caracms's versions, and the override in each one's form", () => {
	const versions = { '@modelcontextprotocol/server': '2.4.0', zod: '^4.6.7', '@astrojs/check': '^0.9.10', tsx: '^4.23.15', typescript: '^6.0.3' };
	const base = JSON.stringify({ name: 'd', scripts: { dev: 'astro dev', preview: 'astro preview', start: 'caracms start' }, dependencies: { caracms: '0.22.0' } });
	const pnpm = JSON.parse(docsPackageJson(base, { pm: 'pnpm', versions }));
	assert.deepEqual(Object.keys(pnpm.scripts).sort(), ['build', 'check', 'dev', 'start', 'test']);
	assert.equal(pnpm.scripts.test, "tsx --test 'test/**/*.test.ts'");
	assert.equal(pnpm.dependencies['@modelcontextprotocol/server'], '2.4.0');
	assert.equal(pnpm.devDependencies.tsx, '^4.23.15');
	assert.equal(pnpm.overrides, undefined, "pnpm's is in pnpm-workspace.yaml");
	for (const pm of ['npm', 'bun']) assert.equal(JSON.parse(docsPackageJson(base, { pm, versions })).overrides[EMNAPI.name], EMNAPI.version);
	assert.equal(JSON.parse(docsPackageJson(base, { pm: 'yarn', versions })).resolutions[EMNAPI.name], EMNAPI.version);
	assert.throws(() => docsPackageJson(base, { pm: 'npm', versions: {} }), /doesn't list/);
});

test('the emnapi override goes into pnpm-workspace.yaml once, with its comment, beside what init wrote', () => {
	const init = 'allowBuilds:\n  esbuild: true\n';
	const once = withEmnapiOverride(init);
	assert.ok(once.startsWith(init));
	assert.match(once, /# @astrojs\/check accepts/);
	assert.match(once, /overrides:\n  '@emnapi\/runtime': 1\.11\.3\n$/);
	assert.equal(withEmnapiOverride(once), once);
	assert.match(withEmnapiOverride(''), /^# @astrojs/);
});

test("launch.json, the closing commands and CLAUDE.md name the site's own package manager", () => {
	for (const [pm, build] of [['pnpm', 'pnpm build'], ['npm', 'npm run build'], ['yarn', 'yarn build'], ['bun', 'bun run build']]) {
		const launch = JSON.parse(launchJson('d', pm));
		assert.equal(launch.configurations[1].runtimeArgs[1], `${build} && HOST=127.0.0.1 PORT=4322 CARACMS_CLIENT_IP_HEADER=socket ${build.replace('build', 'start')}`);
		assert.equal(launch.configurations[1].port, 4322);
		const vars = docsVars({ title: 'D', pm, deploy: 'railway' });
		assert.ok(vars.built.startsWith(build));
		if (pm !== 'pnpm') assert.doesNotMatch(Object.values(vars).join(' '), /\bpnpm\b/);
	}
});

test("bun runs the site's scripts with `bun run`: bare `bun build` and `bun test` are Bun's own bundler and test runner", () => {
	for (const script of ['dev', 'build', 'test', 'start']) assert.equal(runScript('bun', script), `bun run ${script}`);
	const vars = docsVars({ title: 'D', pm: 'bun', deploy: 'none' });
	assert.deepEqual([vars['dev'], vars['test'], vars['check']], ['bun run dev', 'bun run test', 'bun run check']);
	assert.equal(vars.built, 'bun run build && HOST=127.0.0.1 PORT=4322 CARACMS_CLIENT_IP_HEADER=socket bun run start');
	assert.deepEqual(JSON.parse(launchJson('d', 'bun')).configurations[0], { name: 'd', runtimeExecutable: 'bun', runtimeArgs: ['run', 'dev'], port: 4321 });
	// pnpm, npm and yarn are as they were.
	assert.deepEqual(['pnpm', 'npm', 'yarn'].map((pm) => runScript(pm, 'build')), ['pnpm build', 'npm run build', 'yarn build']);
});

test("the docs files: every {{name}} is filled, and CLAUDE.md's top says what a push deploys", () => {
	const dir = fileURLToPath(new URL('../docs-site/', import.meta.url));
	for (const [deploy, says] of [['railway', /a push to `main` deploys the site/], ['none', /Nothing deploys this site yet/]]) {
		const vars = docsVars({ title: 'D', pm: 'npm', deploy });
		const claude = fill(readFileSync(join(dir, 'CLAUDE.top.md'), 'utf8'), vars);
		assert.match(claude, says);
		assert.match(claude, /overrides/, 'npm: why the override is in package.json');
		assert.doesNotMatch(claude + fill(readFileSync(join(dir, 'README.site.md'), 'utf8'), vars), /\{\{/);
	}
	assert.throws(() => fill('{{nope}}', {}), /No value/);
});

test('the sample pages use all five docs blocks between them, one screenshot left empty', () => {
	const dir = fileURLToPath(new URL('../docs-site/content/pages/guides/', import.meta.url));
	const blocks = readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')).blocks);
	assert.deepEqual([...new Set(blocks.map((b) => b.type))].sort(), ['aside', 'screenshot', 'steps', 'table', 'text']);
	assert.ok(blocks.some((b) => b.type === 'screenshot' && !b.image));
});

test('enough of semver for a peer range, and the newest Astro in two ranges', () => {
	assert.ok(satisfies('7.4.13', '^7.0.0'));
	assert.ok(satisfies('7.4.13', '^6.0.0 || ^7.0.0'));
	assert.ok(!satisfies('8.0.0', '^7.0.0'));
	assert.ok(!satisfies('7.0.0-beta.1', '^7.0.0'));
	assert.ok(satisfies('7.4.0', '>=7.2.0 <7.5.0'));
	assert.ok(satisfies('0.42.10', '~0.42.0'));
	assert.ok(!satisfies('0.43.0', '^0.42.0'));
	assert.equal(newestIn(['7.3.0', '7.4.1', '8.0.0', '7.5.0-beta.1'], ['^7.0.0', '>=7.2.0 <7.5.0']), '7.4.1');
	assert.equal(newestIn(['6.0.0'], ['^7.0.0']), undefined);
});
