#!/usr/bin/env node
// `npm create caracms`: a blank Astro site, or a Starlight docs site, with caracms on it. It asks what the flags didn't
// say, then runs create-astro, installs caracms and runs `caracms init`, so a new site gets exactly what an existing one
// does. A docs site then gets what init can't know about it: the docs kit, its config, sample pages and tests.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as p from '@clack/prompts';
import {
	DOCS_CARACMS,
	HELP,
	HOLD,
	KIT_NEEDS,
	PROBLEMS,
	SAMPLE_PAGES,
	STARLIGHT_PLACEHOLDER,
	builtCommand,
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
} from './lib.js';

/** The files a docs site starts with (sample content, site.css, the sample test, CLAUDE.md's top, the README). */
const DOCS_FILES = join(dirname(fileURLToPath(import.meta.url)), 'docs-site');

const ASTRO_CONFIGS = ['astro.config.mjs', 'astro.config.ts', 'astro.config.mts', 'astro.config.js', 'astro.config.cjs', 'astro.config.cts'];

const flags = parse(process.argv.slice(2));
if (flags.help) {
	console.log(HELP);
	process.exit(0);
}
const stop = (lines) => {
	console.error(`create-caracms: ${lines.join('\n')}`);
	process.exit(1);
};
if (flags.problems.length) stop([...flags.problems, 'See --help.']);

const here = process.cwd();
if (ASTRO_CONFIGS.some((f) => existsSync(join(here, f)))) stop(['this is already an Astro site. To add caracms to it, run `npx caracms init` here.']);

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const folderProblem = (dir) => dirProblem(dir) ?? (existsSync(join(here, dir)) && readdirSync(join(here, dir)).length ? `${dir} is already here and isn't empty.` : undefined);

if (!interactive) {
	const missing = [];
	if (!flags.dir) missing.push('the folder name');
	if (!flags.mode) missing.push('--cloud or --standalone');
	if (missing.length) stop([`this isn't a terminal, so nothing can be asked. Still needed: ${missing.join(', and ')}.`, 'See --help.']);
}
if (flags.dir && folderProblem(flags.dir)) stop([folderProblem(flags.dir)]);

if (interactive) p.intro('create-caracms');
/** One prompt's answer, or out: Ctrl-C at any prompt leaves nothing behind, since nothing has run yet. */
const asked = async (prompt) => {
	const answer = await prompt;
	if (p.isCancel(answer)) {
		p.cancel('Nothing was made.');
		process.exit(1);
	}
	return answer;
};

const dir = flags.dir ?? (await asked(p.text({ message: "The site's folder", placeholder: 'my-site', validate: folderProblem })));
const template =
	flags.template ??
	(interactive
		? await asked(
				p.select({
					message: 'What kind of site?',
					options: [
						{ value: 'blank', label: 'Blank', hint: 'an empty Astro site with a Home page' },
						{ value: 'docs', label: 'Docs (Starlight)', hint: "Starlight with caracms's docs kit, sample pages and tests" },
					],
				}),
			)
		: 'blank');
// The same problems the flags report, for a kind picked at the prompt (or left to its default outside a terminal).
if (template === 'docs' && flags.tailwind) stop([PROBLEMS.docsTailwind]);
if (template === 'blank' && flags.title !== undefined) stop([PROBLEMS.titleBlank]);
const docs = template === 'docs';

const answers = {
	dir,
	template,
	title: docs ? siteTitle(flags.title, dir) : undefined,
	// A docs site's look is Starlight's variables, so Tailwind isn't asked.
	tailwind: docs ? false : (flags.tailwind ?? (interactive ? await asked(p.confirm({ message: 'Add Tailwind?', initialValue: true })) : true)),
	mode:
		flags.mode ??
		(await asked(
			p.select({
				message: 'Where does it run?',
				options: [
					{ value: 'cloud', label: 'CaraCMS Cloud', hint: 'sign-in, media, email and forms come from the cloud' },
					{ value: 'standalone', label: 'Standalone', hint: 'its own GitHub access, buckets and imgproxy' },
				],
			}),
		)),
	deploy:
		flags.deploy ??
		(interactive
			? await asked(
					p.select({
						message: 'Where is it deployed?',
						options: [
							{ value: 'railway', label: 'Railway', hint: 'writes .railway/railway.ts' },
							{ value: 'none', label: 'Decide later', hint: 'init lists the variables any host needs' },
						],
					}),
				)
			: 'railway'),
	pm: flags.pm ?? detectPm(process.env.npm_config_user_agent),
	caracms: caracmsSpec(flags.caracms, here),
};

const site = resolve(here, answers.dir);
const plan = steps(answers);

if (flags.dryRun) {
	for (const s of plan.filter((s) => s.cmd)) console.log(`${s.cwd === 'site' ? `(in ${answers.dir}) ` : ''}${[s.cmd, ...s.args].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
	process.exit(0);
}

/** Runs one command quietly, keeping what it printed for the report (init's) or for the failure. */
const run = (s) =>
	new Promise((done) => {
		// No stdin, so nothing below can stop to ask a question. Not CI=1: that makes pnpm install with a frozen lockfile,
		// which fails after init adds packages.
		const args = s.args.map((a) => (a === STARLIGHT_PLACEHOLDER ? `@astrojs/starlight@${pins.starlight}` : a));
		const child = spawn(s.cmd, args, { cwd: s.cwd === 'site' ? site : here, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let all = '';
		child.stdout.on('data', (d) => ((out += d), (all += d)));
		child.stderr.on('data', (d) => (all += d));
		child.on('error', (error) => done({ ok: false, out, all: `${all}${error.message}\n` }));
		child.on('close', (code) => done({ ok: code === 0, out, all }));
	});

const notes = [];
const ok = { ok: true, out: '', all: '' };
/** A step's own work that can't go on: the run stops with this sentence, as a failed command does. */
class Stop extends Error {}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const inSite = (...parts) => join(site, ...parts);
const caracmsDir = () => inSite('node_modules/caracms');
/** Read from the installed caracms once it's there: its version, Starlight's pin, and the versions a docs site adds. */
const pins = {};

/** The steps that run no command of their own (`run` in lib.js's steps). */
const work = {
	/** After init: Home becomes a caracms page, and Tailwind's stylesheet goes into init's page component. */
	home() {
		mkdirSync(inSite('content/pages'), { recursive: true });
		writeFileSync(inSite('content/pages/index.json'), homePage());
		rmSync(inSite('src/pages/index.astro'), { force: true });
		if (answers.tailwind) {
			const page = inSite('src/components/caracms/Page.astro');
			const styled = existsSync(page) ? withStyles(readFileSync(page, 'utf8')) : null;
			if (styled) writeFileSync(page, styled);
			else notes.push("Tailwind's stylesheet (src/styles/global.css) isn't imported anywhere yet: import it in src/components/caracms/Page.astro.");
		}
	},

	/** The Starlight template, emptied: its sample pages and pictures go, and content.config.ts says it's empty on purpose. */
	empty() {
		const docsDir = inSite('src/content/docs');
		if (!existsSync(docsDir)) throw new Stop("create-astro's Starlight template has no src/content/docs folder any more, so this create-caracms doesn't know its layout. Nothing more was done.");
		rmSync(docsDir, { recursive: true, force: true });
		mkdirSync(docsDir, { recursive: true });
		writeFileSync(join(docsDir, '.gitkeep'), '');
		rmSync(inSite('src/assets'), { recursive: true, force: true });
		writeFileSync(inSite('src/content.config.ts'), readFileSync(join(DOCS_FILES, 'content.config.ts'), 'utf8'));
	},

	/** The installed caracms has the kit this copies, and the versions a docs site is pinned to. */
	'kit-check'() {
		const pkg = readJson(join(caracmsDir(), 'package.json'));
		const missing = KIT_NEEDS.filter((f) => !existsSync(join(caracmsDir(), f)));
		const integration = join(caracmsDir(), 'starlight-kit/src/starlight-kit/integration.ts');
		if (existsSync(integration) && !/\bmcp\b/.test(readFileSync(integration, 'utf8'))) missing.push("the docs kit's mcp option");
		if (missing.length) throw new Stop(`caracms ${pkg.version} is too old for a docs site: it needs caracms ${DOCS_CARACMS} or newer, whose docs kit has ${missing.join(', ')}. No docs files were written.`);
		pins.caracms = pkg.version;
		pins.versions = { ...pkg.dependencies, ...pkg.devDependencies };
		pins.starlight = pins.versions['@astrojs/starlight'];
		pins.astroRange = pkg.peerDependencies?.astro;
		if (!pins.starlight || !/^\d+\.\d+\.\d+$/.test(pins.starlight)) throw new Stop(`caracms ${pkg.version} doesn't pin @astrojs/starlight to an exact version, so there's no version its docs kit is tested against.`);
	},

	/** Astro stays as installed if it's in both Starlight's range and caracms's; otherwise the newest one in both. */
	async 'astro-fit'() {
		const starlightRange = readJson(inSite('node_modules/@astrojs/starlight/package.json')).peerDependencies?.astro;
		const ranges = [starlightRange, pins.astroRange].filter(Boolean);
		const installed = readJson(inSite('node_modules/astro/package.json')).version;
		if (ranges.every((r) => satisfies(installed, r))) return;
		const behind = `No Astro is in both Starlight ${pins.starlight}'s range (${starlightRange}) and caracms ${pins.caracms}'s (${pins.astroRange}). caracms's Starlight pin is behind: that needs a caracms release, not a change here.`;
		let versions;
		try {
			const response = await fetch('https://registry.npmjs.org/astro', { headers: { accept: 'application/vnd.npm.install-v1+json' } });
			if (!response.ok) throw new Error(`the registry answered ${response.status}`);
			const body = await response.json();
			if (!body?.versions || typeof body.versions !== 'object') throw new Error('its answer had no list of versions');
			versions = Object.keys(body.versions);
		} catch (error) {
			throw new Stop(`Astro ${installed} is outside Starlight ${pins.starlight}'s range (${starlightRange}) or caracms's (${pins.astroRange}), and npm's list of Astro versions couldn't be read: ${error.message}`);
		}
		const fit = newestIn(versions, ranges);
		if (!fit) throw new Stop(behind);
		const r = await run({ cwd: 'site', cmd: answers.pm, args: [answers.pm === 'npm' ? 'install' : 'add', ...(answers.pm === 'pnpm' ? [HOLD] : []), `astro@${fit}`] });
		if (!r.ok) return r;
	},

	/** After init: what a docs site needs that init can't know about. */
	docs() {
		const kit = join(caracmsDir(), 'starlight-kit');
		// init's page component and text block: the kit's replace them.
		for (const f of ['Page.astro', 'TextBlock.astro']) rmSync(inSite('src/components/caracms', f), { force: true });
		for (const d of ['src/components/caracms', 'src/components']) if (existsSync(inSite(d)) && !readdirSync(inSite(d)).length) rmSync(inSite(d), { recursive: true });
		// At exactly this path: the blocks name their components by it.
		cpSync(join(kit, 'src/starlight-kit'), inSite('src/starlight-kit'), { recursive: true });
		cpSync(join(kit, 'test'), inSite('test'), { recursive: true });
		const config = docsSiteConfig(readFileSync(join(kit, 'caracms.config.ts'), 'utf8'), answers.mode);
		if (!config) throw new Stop("The docs kit's caracms.config.ts has no services line to set.");
		writeFileSync(inSite('caracms.config.ts'), config);
		writeFileSync(inSite('astro.config.mjs'), docsAstroConfig(answers.title));
		mkdirSync(inSite('src/styles'), { recursive: true });
		cpSync(join(DOCS_FILES, 'site.css'), inSite('src/styles/site.css'));

		mkdirSync(inSite('content/pages/guides'), { recursive: true });
		writeFileSync(inSite('content/pages/index.json'), docsHomePage(answers.title));
		for (const page of SAMPLE_PAGES) cpSync(join(DOCS_FILES, `content/pages/guides/${page}.json`), inSite(`content/pages/guides/${page}.json`));
		const settings = inSite('content/site-settings.json');
		writeFileSync(settings, docsSiteSettings(readFileSync(settings, 'utf8'), answers.title));
		mkdirSync(inSite('test/site'), { recursive: true });
		cpSync(join(DOCS_FILES, 'test/site/sample.test.ts'), inSite('test/site/sample.test.ts'));

		writeFileSync(inSite('package.json'), docsPackageJson(readFileSync(inSite('package.json'), 'utf8'), { pm: answers.pm, versions: pins.versions }));
		if (answers.pm === 'pnpm') {
			const yaml = inSite('pnpm-workspace.yaml');
			writeFileSync(yaml, withEmnapiOverride(existsSync(yaml) ? readFileSync(yaml, 'utf8') : ''));
		}
		mkdirSync(inSite('.claude'), { recursive: true });
		writeFileSync(inSite('.claude/launch.json'), launchJson(answers.dir, answers.pm));

		const vars = docsVars(answers);
		const claude = inSite('CLAUDE.md');
		const below = existsSync(claude) ? readFileSync(claude, 'utf8') : '';
		writeFileSync(claude, `${fill(readFileSync(join(DOCS_FILES, 'CLAUDE.top.md'), 'utf8'), vars).trimEnd()}\n\n${below}`);
		writeFileSync(inSite('README.md'), fill(readFileSync(join(DOCS_FILES, 'README.site.md'), 'utf8'), vars));
		mkdirSync(inSite('docs'), { recursive: true });
		cpSync(join(DOCS_FILES, 'decisions.md'), inSite('docs/decisions.md'));
	},
};

/** One step's own work, as a result like a command's. */
async function runWork(name) {
	try {
		return (await work[name]()) ?? ok;
	} catch (error) {
		return { ok: false, out: '', all: `${error.message}\n` };
	}
}

const spinner = interactive ? p.spinner() : null;
let initReport = '';
for (const s of plan) {
	if (s.title) spinner ? spinner.start(s.title) : console.log(`${s.title}…`);
	const result = s.run ? await runWork(s.run) : await run(s);
	if (!result.ok) {
		const failed = `${s.title || 'A step'} didn't work${s.cmd ? `: ${[s.cmd, ...s.args].join(' ')}` : ''}`;
		spinner ? spinner.error(failed) : console.error(failed);
		// The cause is at the top; a package manager can follow it with hundreds of lines (every dist-tag of astro).
		const lines = result.all.trimEnd().split('\n');
		console.error(lines.slice(0, 30).join('\n') + (lines.length > 30 ? `\n… and ${lines.length - 30} more lines` : ''));
		console.error(`\nWhat was made so far is in ${answers.dir}. Fix the cause and run that command there, or delete the folder and start again.`);
		process.exit(1);
	}
	// init's closing "Next:" paragraph (install, commit, adopt the pages) is what the steps after it do, so it's left out.
	if (s.title === 'caracms init') initReport = result.out.replace(/\n+Next: [\s\S]*$/, '').trim();
	if (s.title && spinner) spinner.stop(s.title);
}

const next = [
	`cd ${answers.dir}`,
	runScript(answers.pm, 'dev'),
	'',
	...(docs
		? [
				'The editor is at /admin, with Home and two sample pages under Guides.',
				`The title "${answers.title}" is in three places: starlight({ title }) in astro.config.mjs,`,
				"Home's title, and Site Settings' brand name. The look is src/styles/site.css.",
				'',
				'Search only works on a built site:',
				`  ${builtCommand(answers.pm)}`,
				'then open http://127.0.0.1:4322. The caracms-starlight skill has how the docs kit works.',
			]
		: ['The editor is at /admin, with a Home page and one Text block to start from.', 'The caracms-blocks skill builds the rest, and caracms-hosting puts it live.']),
	...(answers.mode === 'cloud' ? ['', "It won't build until it has a CaraCMS Cloud key: make one in app.caracms.com", 'and put it in .env as CARACMS_CLOUD_KEY.'] : []),
	...notes.flatMap((n) => ['', n]),
];
if (interactive) {
	if (initReport) p.note(initReport, 'caracms init');
	p.note(next.join('\n'), 'Next');
	p.outro(`${answers.dir} is ready.`);
} else {
	if (initReport) console.log(`\n${initReport}`);
	console.log(`\n${answers.dir} is ready.\n\n${next.map((l) => (l ? `  ${l}` : '')).join('\n')}`);
}
