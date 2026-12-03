// The parts of `npm create caracms` that don't touch the terminal or the disk: reading the flags,
// working out the package manager, and the list of commands a set of answers turns into.
import { resolve as resolvePath } from 'node:path';
import { parseArgs } from 'node:util';

export const PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun'];
/** Where the site runs: the same two names `caracms init` and the config's `services` use. */
export const MODES = ['cloud', 'standalone'];
/** Deploy targets `caracms init` can write files for, plus `none` (init prints the variables any host needs). */
export const DEPLOYS = ['railway', 'none'];
/** What kind of site: a blank Astro site, or a Starlight docs site with caracms's docs kit. */
export const TEMPLATES = ['blank', 'docs'];
/** The oldest caracms whose docs kit has everything the docs target copies (Footer, PageSidebar, the harness, the mcp option). */
export const DOCS_CARACMS = '0.22.0';
/** What the dry run prints in place of caracms's Starlight pin, which is only known once caracms is installed. */
export const STARLIGHT_PLACEHOLDER = "@astrojs/starlight@<caracms's pin>";

export const PROBLEMS = {
	docsTailwind: "--tailwind is for a blank site: a docs site's look is Starlight's variables, not Tailwind.",
	titleBlank: '--title is for a docs site (--template docs).',
};

export const HELP = `create-caracms: a new Astro site with caracms on it.

  npm create caracms [folder] [-- flags]

It makes a blank Astro site (the minimal template) or a Starlight docs site,
installs caracms, runs \`caracms init\` and leaves two commits. Anything not given
as a flag is asked, in a terminal. Outside one, the folder and --cloud or
--standalone are needed.

  --template <kind>       blank (default) or docs: a Starlight docs site with
                          caracms's docs kit, sample pages and tests.
  --title <words>         A docs site's title. Default: from the folder name.
  --cloud                 The site runs on CaraCMS Cloud.
  --standalone            The site brings its own GitHub access, buckets and imgproxy.
  --deploy <target>       railway (default) or none.
  --tailwind              Add Tailwind (default).
  --no-tailwind           Don't.
  --pm <name>             pnpm, npm, yarn or bun. Default: the one this was run with.
  --caracms <version|path>
                          For testing a caracms build: install this version, or
                          a packed tarball (\`pnpm pack\`), instead of the newest.
  --dry-run               Print the commands and run nothing.
  --help                  This.

For a site that already exists, use \`npx caracms init\` in it.
`;

/** The package manager a `create` command was run with, from npm_config_user_agent ("pnpm/10.1.0 npm/? node/…"). */
export function detectPm(userAgent) {
	const name = (userAgent ?? '').split(' ')[0].split('/')[0];
	return PACKAGE_MANAGERS.includes(name) ? name : 'npm';
}

/**
 * The flags, as answers. A value is undefined when its flag wasn't given, so the prompts know what's left to ask.
 * @returns {{ help: boolean, dryRun: boolean, dir?: string, template?: string, title?: string, mode?: string, deploy?: string, tailwind?: boolean, pm?: string, caracms?: string, problems: string[] }}
 */
export function parse(argv) {
	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			options: {
				help: { type: 'boolean', short: 'h' },
				cloud: { type: 'boolean' },
				standalone: { type: 'boolean' },
				// The flag's name before the mode was called standalone: still taken.
				'self-hosted': { type: 'boolean' },
				deploy: { type: 'string' },
				tailwind: { type: 'boolean' },
				'no-tailwind': { type: 'boolean' },
				pm: { type: 'string' },
				template: { type: 'string' },
				title: { type: 'string' },
				caracms: { type: 'string' },
				'dry-run': { type: 'boolean' },
			},
		});
	} catch (error) {
		return { help: false, dryRun: false, problems: [error.message] };
	}
	const { values: v, positionals } = parsed;
	const problems = [];
	const standalone = v.standalone || v['self-hosted'];
	if (v.cloud && standalone) problems.push('--cloud and --standalone are one or the other.');
	if (v.tailwind && v['no-tailwind']) problems.push('--tailwind and --no-tailwind are one or the other.');
	if (v.deploy !== undefined && !DEPLOYS.includes(v.deploy)) problems.push(`--deploy is ${DEPLOYS.join(' or ')}, not "${v.deploy}".`);
	if (v.pm !== undefined && !PACKAGE_MANAGERS.includes(v.pm)) problems.push(`--pm is ${PACKAGE_MANAGERS.join(', ')}, not "${v.pm}".`);
	if (v.template !== undefined && !TEMPLATES.includes(v.template)) problems.push(`--template is ${TEMPLATES.join(' or ')}, not "${v.template}".`);
	if (v.template === 'docs' && v.tailwind) problems.push(PROBLEMS.docsTailwind);
	if (v.template === 'blank' && v.title !== undefined) problems.push(PROBLEMS.titleBlank);
	if (v.title !== undefined && !v.title.trim()) problems.push('--title needs some words.');
	if (v.caracms !== undefined && !v.caracms.trim()) problems.push('--caracms needs a version or a path to a packed caracms.');
	if (positionals.length > 1) problems.push(`One folder, not ${positionals.length}: ${positionals.join(', ')}.`);
	return {
		help: Boolean(v.help),
		dryRun: Boolean(v['dry-run']),
		dir: positionals[0],
		template: v.template,
		title: v.title,
		mode: v.cloud ? 'cloud' : standalone ? 'standalone' : undefined,
		deploy: v.deploy,
		tailwind: v.tailwind ? true : v['no-tailwind'] ? false : undefined,
		pm: v.pm,
		caracms: v.caracms,
		problems,
	};
}

/** What's wrong with a folder name, or undefined. The folder is made beside where the command runs. */
export function dirProblem(dir) {
	if (!dir || !dir.trim()) return 'The site needs a folder name.';
	if (/[\\/]/.test(dir) || dir === '.' || dir === '..') return 'A folder name, not a path: the site is made in a new folder here.';
	if (/\s/.test(dir)) return 'No spaces in the folder name.';
	return undefined;
}

/** The pnpm flag that lets caracms through its release-age hold. */
export const HOLD = '--config.minimumReleaseAgeExclude=caracms';

const RUNNERS = {
	// [the command that runs a package without installing it, the command that runs an installed package's bin]
	pnpm: { dlx: ['pnpm', 'dlx'], exec: ['pnpm', 'exec'], add: ['pnpm', 'add'], exact: '--save-exact' },
	npm: { dlx: ['npx', '--yes'], exec: ['npx'], add: ['npm', 'install'], exact: '--save-exact' },
	yarn: { dlx: ['yarn', 'dlx'], exec: ['yarn'], add: ['yarn', 'add'], exact: '--exact' },
	bun: { dlx: ['bunx'], exec: ['bunx'], add: ['bun', 'add'], exact: '--exact' },
};

/** The package spec caracms is installed from: the newest, a version, or a packed tarball (resolved from where the command ran). */
export function caracmsSpec(flag, here) {
	if (flag === undefined) return 'caracms';
	if (/[\\/]|\.tgz$/.test(flag)) return `file:${resolvePath(here ?? '.', flag)}`;
	return `caracms@${flag}`;
}

/**
 * The commands, in order, that make the site. `cwd` is 'here' (where the command was run) or 'site' (the new folder).
 * A site pins caracms to an exact version, so `add` saves it exact. A step with `run` instead of `cmd` is index.js's
 * own work, run no command of its own (see its `work`): the dry run leaves those out.
 * @param {{ dir: string, template?: string, mode: string, deploy: string, tailwind: boolean, pm: string, caracms?: string }} answers
 * @returns {{ title: string, cwd: 'here' | 'site', cmd?: string, args?: string[], run?: string }[]}
 */
export function steps({ dir, template = 'blank', mode, deploy, tailwind, pm, caracms = 'caracms' }) {
	const r = RUNNERS[pm];
	const docs = template === 'docs';
	const step = (title, cwd, [cmd, ...args]) => ({ title, cwd, cmd, args });
	const work = (title, run) => ({ title, cwd: 'site', run });
	const git = (title, ...args) => step(title, 'site', ['git', ...args]);
	// pnpm holds back a release for a day; a docs site is made with the caracms it needs, so caracms is let through.
	// Every pnpm add before init writes the exclude carries it (starlight-target Decision 5): pnpm re-checks the whole
	// lockfile against the release-age policy on each add, caracms's release day included.
	const hold = docs && pm === 'pnpm' ? [HOLD] : [];
	return [
		// --no-ai: caracms init writes the site's CLAUDE.md block and skills. --no-git and --no-install: both are done below.
		step(docs ? 'A blank Starlight site' : 'A blank Astro site', 'here', [...r.dlx, 'create-astro@latest', dir, '--template', docs ? 'starlight' : 'minimal', '--no-install', '--no-git', '--no-ai', '--yes', '--skip-houston']),
		// The template's sample pages and pictures go; its config stays until the second commit writes the site's own.
		...(docs ? [work('', 'empty')] : []),
		// Not a bare install: create-astro's template is bumped on GitHub before the release reaches npm, so for a while it
		// asks for an astro that isn't published yet (7.4.9 on 2026-11-10). Adding astro@latest installs what is.
		step('Its packages', 'site', [...r.add, 'astro@latest']),
		...(tailwind && !docs ? [step('Tailwind', 'site', [...r.exec, 'astro', 'add', 'tailwind', '--yes'])] : []),
		step('caracms', 'site', [...r.add, r.exact, ...hold, caracms]),
		// A docs site: caracms must have the kit it copies; Starlight is pinned to the version caracms tests its kit
		// against (read from caracms's package.json, so the dry run shows a placeholder), and Astro moved only if it's
		// outside Starlight's or caracms's range.
		...(docs
			? [work('', 'kit-check'), step('Starlight', 'site', [...r.add, r.exact, ...hold, STARLIGHT_PLACEHOLDER]), work('', 'astro-fit')]
			: []),
		git('A git repository', 'init', '--quiet'),
		git('', 'add', '--all'),
		git('The first commit', 'commit', '--quiet', '--message', docs ? 'A blank Starlight site, and caracms installed' : `A blank Astro site${tailwind ? ' with Tailwind' : ''}, and caracms installed`),
		step('caracms init', 'site', [...r.exec, 'caracms', 'init', '--write', mode === 'cloud' ? '--cloud' : '--standalone', ...(deploy === 'railway' ? ['--railway'] : [])]),
		// Not a command: index.js writes Home (and, with Tailwind, wires its stylesheet in), or the docs site's files.
		docs ? work('The docs site', 'docs') : work('A Home page', 'home'),
		step('What init asked for', 'site', [pm, 'install']),
		// The schemas for the kit's blocks, then Home and Site Settings laid out the way the editor saves them.
		...(docs ? [step('The schemas', 'site', [...r.exec, 'caracms', 'schemas']), step('', 'site', [...r.exec, 'caracms', 'validate', '--fix'])] : []),
		git('', 'add', '--all'),
		git('The second commit', 'commit', '--quiet', '--message', docs ? 'caracms init, and a docs site' : 'caracms init, and a Home page'),
	];
}

/** The command a person types to run a script, for the closing lines. bun's bare `build` and `test` are Bun's own, not the scripts. */
export const runScript = (pm, script) => (pm === 'npm' || pm === 'bun' ? `${pm} run ${script}` : `${pm} ${script}`);

/**
 * Home as a caracms page (content/pages/index.json), laid out the way the editor saves: two-space JSON and a trailing
 * newline. It replaces Astro's own src/pages/index.astro, so "/" is editable from the first run.
 */
export const homePage = () =>
	`${JSON.stringify({ $schema: '../../schemas/pages.schema.json', title: 'Home', blocks: [{ type: 'text', text: 'This is the Home page. Change it in the editor at /admin.' }] }, null, 2)}\n`;

/**
 * init's page component with Tailwind's stylesheet imported (`astro add tailwind` writes src/styles/global.css and leaves
 * importing it to the site). Null when the component isn't shaped as expected, so nothing is guessed at.
 */
export function withStyles(pageText) {
	const anchor = "import Blocks from 'caracms/components/Blocks.astro';";
	if (!pageText.includes(anchor) || pageText.includes('styles/global.css')) return null;
	return pageText.replace(anchor, `import '../../styles/global.css';\n${anchor}`);
}

// ── The docs target ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A title from a folder or package name, by init's rule: `my-docs` → "My Docs". */
export const titleCase = (name) =>
	name
		.replace(/^@[^/]+\//, '')
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((w) => w[0].toUpperCase() + w.slice(1))
		.join(' ');

/** A docs site's title: --title's words, or the folder's name. */
export const siteTitle = (title, dir) => (title?.trim() ? title.trim() : titleCase(dir) || 'Docs');

/** The kit's components Starlight's own are replaced with, each with its comment. */
const KIT_COMPONENTS = [
	['// Both redo what Starlight sets once on load, after the editor\'s preview morphs the page.', 'Search', 'ThemeSelect'],
	["// Starlight's footer, plus a link to /llms.txt.", 'Footer'],
	["// Starlight's right-hand column, plus the Ask your AI card (with mcp on).", 'PageSidebar'],
];

/** How a person runs an installed package's command, for the files and closing lines: `pnpm caracms validate`. */
export const execCommand = (pm, cmd) => `${pm === 'npm' ? 'npx' : pm === 'bun' ? 'bunx' : pm} ${cmd}`;

/**
 * A docs site's astro.config.mjs, written whole: init's lines as init writes them (the adapter, the dev toolbar off,
 * `caracms(site)` first), then the docs kit, then Starlight with the title, the site's stylesheet and the kit's four
 * components. No `site` (caracms writes the sitemap from SITE_URL), no template sidebar or social link, no port.
 * JSON.stringify makes the title a safe JS string, quotes and backslashes included.
 */
export function docsAstroConfig(title) {
	const components = KIT_COMPONENTS.flatMap(([comment, ...names]) => [comment, ...names.map((n) => `${n}: './src/starlight-kit/${n}.astro',`)])
		.map((line) => `\t\t\t\t${line}`)
		.join('\n');
	return `// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import node from '@astrojs/node';
import caracms from 'caracms';
import site from './caracms.config.ts';
import { starlightKit } from './src/starlight-kit/integration.ts';

// https://astro.build/config
export default defineConfig({
	// caracms: pages stay prerendered; the Node server adds the editor (caracms start).
	adapter: node({ mode: 'standalone' }),
	// caracms reads caracms.config.ts: collections, blocks, text styles and the page component.
	// caracms first, then the docs kit, then Starlight.
	integrations: [
		caracms(site),
		// The docs kit: the sidebar from the Pages tree, each page's .md copy, llms.txt and llms-full.txt, and the MCP
		// server at /mcp, which the page actions and the Ask your AI card point at. starlightKit() turns /mcp off.
		starlightKit({
			mcp: true,
			// /mcp in the site's own words: the product the docs are about, and a question someone might ask.
			// css is a stylesheet for the setup page a browser gets at /mcp, which stands outside Starlight.
			// mcp: { product: 'The product', example: 'How do I get started?', css: './src/styles/mcp.css' },
			// Labels for sidebar groups (a folder with no page of its own), keyed by the folder's path.
			// Without one, a group is labelled the way the editor labels the folder.
			// groupLabels: { guides: 'Guides' },
		}),
		starlight({
			// Also Home's title (content/pages/index.json) and Site Settings' brand name: change all three together.
			title: ${JSON.stringify(title)},
			// The site's look: Starlight's variables and plain CSS.
			customCss: ['./src/styles/site.css'],
			components: {
${components}
			},
		}),
	],
	// Astro's dev toolbar would fight the editor's preview.
	devToolbar: { enabled: false },
});
`;
}

/** The kit's caracms.config.ts with init's answer for where the site runs (`services: 'cloud'` or `'standalone'`). */
export function docsSiteConfig(kitConfigText, mode) {
	const services = mode === 'cloud' ? 'cloud' : 'standalone';
	if (!/services: '[a-z-]+'/.test(kitConfigText)) return null;
	return kitConfigText.replace(/services: '[a-z-]+'/, `services: '${services}'`);
}

/**
 * Home's description, which llms.txt and search engines show. A title that ends in "Docs" (as "Product Docs"
 * does) would read "Documentation for Product Docs.", so that last word goes: "Documentation for Product."
 * A bare "Docs" gives "Documentation.".
 */
export const docsDescription = (title) => {
	const subject = title.replace(/\s*\b(docs|documentation)$/i, '').trim();
	return subject ? `Documentation for ${subject}.` : 'Documentation.';
};

/** Home for a docs site, in the stored shape: the title, a description llms.txt uses, and the Ask your AI card. */
export const docsHomePage = (title) =>
	`${JSON.stringify(
		{
			$schema: '../../schemas/pages.schema.json',
			title,
			seo: { description: docsDescription(title) },
			blocks: [
				{ type: 'text', body: [{ p: 'Welcome. Pick a topic from the sidebar, or start with Guides: two sample pages on how this site is written. Change this page in the editor at /admin.' }] },
				{ type: 'askAi' },
			],
		},
		null,
		2,
	)}\n`;

/** The sample pages, in sidebar order: the `guides` folder has no page of its own, so it's a group. */
export const SAMPLE_PAGES = ['writing-a-page', 'the-docs-blocks'];

/** init's content/site-settings.json with the docs site's title as the brand name and the samples' order; the rest kept. */
export function docsSiteSettings(text, title) {
	const settings = JSON.parse(text);
	settings.brand = { ...(settings.brand ?? {}), name: title };
	settings.pageOrder = { ...(settings.pageOrder ?? {}), '': ['guides'], guides: SAMPLE_PAGES };
	return `${JSON.stringify(settings, null, 2)}\n`;
}

/**
 * `@astrojs/check` accepts `@emnapi/runtime` 2.0.0-beta as a peer, and that beta crashes `astro check` on Node 26
 * ("this.bridge.deleteEnv is not a function"). Every docs site pins the 1.x line until `@astrojs/check` stops accepting it.
 */
export const EMNAPI = { name: '@emnapi/runtime', version: '1.11.3' };

/** pnpm-workspace.yaml with the emnapi override added (its own comment), or unchanged if it already has `overrides:`. */
export function withEmnapiOverride(yaml = '') {
	if (/^overrides:/m.test(yaml)) return yaml;
	const block = `# @astrojs/check accepts @emnapi/runtime 2.0.0-beta as a peer, and that beta crashes
# \`astro check\` on Node 26 ("this.bridge.deleteEnv is not a function"). Pin the 1.x line
# until @astrojs/check stops accepting the beta.
overrides:
  '${EMNAPI.name}': ${EMNAPI.version}
`;
	const text = yaml.trimEnd();
	return text ? `${text}\n\n${block}` : block;
}

/**
 * A docs site's package.json after init: its scripts, the kit's dependencies and the docs checks, at the versions
 * caracms's own package.json lists, and on npm, yarn and bun the emnapi override (pnpm's is in pnpm-workspace.yaml).
 * Written before "What init asked for" installs them: pnpm 12 refuses tsx (esbuild's build script) until init has
 * written allowBuilds.
 * @param {string} text the site's package.json
 * @param {{ pm: string, versions: Record<string, string> }} options versions: caracms's dependency ranges by name
 */
export function docsPackageJson(text, { pm, versions }) {
	const pkg = JSON.parse(text);
	const need = (name) => {
		if (!versions[name]) throw new Error(`caracms's package.json doesn't list ${name}, which a docs site needs.`);
		return versions[name];
	};
	pkg.scripts = {
		...pkg.scripts,
		dev: 'astro dev',
		build: 'astro build',
		check: 'astro check',
		start: 'caracms start',
		// tsx, not Node's own type stripping: Node won't strip types under node_modules, and caracms ships .ts source.
		test: "tsx --test 'test/**/*.test.ts'",
	};
	// `astro dev` again under another name only confuses: `start` is the built server.
	delete pkg.scripts.preview;
	pkg.dependencies = { ...pkg.dependencies, '@modelcontextprotocol/server': need('@modelcontextprotocol/server'), zod: need('zod') };
	pkg.devDependencies = { ...pkg.devDependencies, '@astrojs/check': need('@astrojs/check'), tsx: need('tsx'), typescript: need('typescript') };
	if (pm === 'yarn') pkg.resolutions = { ...pkg.resolutions, [EMNAPI.name]: EMNAPI.version };
	else if (pm === 'npm' || pm === 'bun') pkg.overrides = { ...pkg.overrides, [EMNAPI.name]: EMNAPI.version };
	const sort = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
	pkg.dependencies = sort(pkg.dependencies);
	pkg.devDependencies = sort(pkg.devDependencies);
	return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** The built server, as a docs site runs it to try search: the site's own package manager's commands. */
export const builtCommand = (pm) => `${runScript(pm, 'build')} && HOST=127.0.0.1 PORT=4322 CARACMS_CLIENT_IP_HEADER=socket ${runScript(pm, 'start')}`;

/** .claude/launch.json: the dev server, and the built server (search only works there). */
export function launchJson(dir, pm) {
	const [cmd, ...args] = runScript(pm, 'dev').split(' ');
	return `${JSON.stringify(
		{
			version: '0.0.1',
			configurations: [
				{ name: dir, runtimeExecutable: cmd, runtimeArgs: args, port: 4321 },
				{ name: `${dir} (built)`, runtimeExecutable: 'sh', runtimeArgs: ['-c', builtCommand(pm)], port: 4322 },
			],
		},
		null,
		2,
	)}\n`;
}

/** What a push sets off, for the CLAUDE.md top. */
export function deploysText(deploy, pm) {
	if (deploy !== 'railway') return 'Nothing deploys this site yet: pushing only pushes. The `caracms-hosting` skill has the variables any host needs.';
	return [
		"On Railway (`.railway/railway.ts`): **a push to `main` deploys the site, and so does every Publish** from the editor (it commits to `main`).",
		'',
		`After \`${execCommand(pm, 'railway config apply')}\` sets the project up, disconnect the repo from the service in Railway's dashboard and connect it again, or every Publish waits for someone to approve its deploy. The \`caracms-hosting\` skill has the step.`,
	].join('\n');
}

/** `{{name}}` in one of the docs target's files, filled. An unknown name is an error, so a typo can't ship. */
export function fill(text, vars) {
	return text.replace(/\{\{(\w+)\}\}/g, (_, name) => {
		if (!(name in vars)) throw new Error(`No value for {{${name}}}.`);
		return vars[name];
	});
}

/** The values the CLAUDE.md top and the README are filled with. */
export function docsVars({ title, pm, deploy }) {
	return {
		title,
		install: `${pm} install`,
		dev: runScript(pm, 'dev'),
		built: builtCommand(pm),
		validate: execCommand(pm, 'caracms validate'),
		check: runScript(pm, 'check'),
		test: runScript(pm, 'test'),
		emnapi:
			pm === 'pnpm'
				? ''
				: `\n\`package.json\`'s \`${pm === 'yarn' ? 'resolutions' : 'overrides'}\` pins \`${EMNAPI.name}\` to ${EMNAPI.version}: \`@astrojs/check\` accepts its 2.0 beta, which crashes \`astro check\` on Node 26. Drop it when \`@astrojs/check\` stops accepting the beta.\n`,
		deploys: deploysText(deploy, pm),
	};
}

// ── Versions: enough of semver for a peer range ─────────────────────────────────────────────────────────────────────

const parseVersion = (v) => {
	const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v).trim());
	return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null } : null;
};
const compare = (a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch || (a.pre === b.pre ? 0 : a.pre === null ? 1 : b.pre === null ? -1 : a.pre < b.pre ? -1 : 1);

/** The [lowest allowed, first not allowed] bounds of one comparator (`^7.0.0`, `~1.2`, `>=7`, `7.x`, `7.4.1`). */
function comparator(c) {
	const m = /^(\^|~|>=|<=|>|<|=)?\s*v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/.exec(c);
	if (!m) return null;
	const [, op = '', M, mi, pa, pre] = m;
	const wild = (s) => s === undefined || /^[xX*]$/.test(s);
	const v = { major: wild(M) ? 0 : +M, minor: wild(mi) ? 0 : +mi, patch: wild(pa) ? 0 : +pa, pre: pre ?? null };
	const at = (major, minor, patch) => ({ major, minor, patch, pre: null });
	if (wild(M)) return [{ min: at(0, 0, 0) }];
	if (op === '^') {
		const max = v.major > 0 || wild(mi) ? at(v.major + 1, 0, 0) : v.minor > 0 || wild(pa) ? at(0, v.minor + 1, 0) : at(0, 0, v.patch + 1);
		return [{ min: v, max }];
	}
	if (op === '~') return [{ min: v, max: wild(mi) ? at(v.major + 1, 0, 0) : at(v.major, v.minor + 1, 0) }];
	if (op === '>=') return [{ min: v }];
	if (op === '>') return [{ min: v, minExclusive: true }];
	if (op === '<') return [{ max: v }];
	if (op === '<=') return [{ max: v, maxInclusive: true }];
	if (wild(mi)) return [{ min: v, max: at(v.major + 1, 0, 0) }];
	if (wild(pa)) return [{ min: v, max: at(v.major, v.minor + 1, 0) }];
	return [{ min: v, max: v, maxInclusive: true }];
}

/** Whether a version is in a range (`||` of space-separated comparators, `a - b` hyphen ranges). Prereleases only by name. */
export function satisfies(version, range) {
	const v = parseVersion(version);
	if (!v) return false;
	return String(range)
		.split('||')
		.some((set) => {
			const s = set.trim().replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2');
			const parts = s ? s.split(/\s+/).map(comparator) : [[{ min: { major: 0, minor: 0, patch: 0, pre: null } }]];
			if (parts.some((p) => p === null)) return false;
			const bounds = parts.flat();
			// A prerelease is only in a set whose comparators name a prerelease of the same version.
			if (v.pre && !bounds.some((b) => [b.min, b.max].some((x) => x?.pre && x.major === v.major && x.minor === v.minor && x.patch === v.patch))) return false;
			return bounds.every((b) => (!b.min || (b.minExclusive ? compare(v, b.min) > 0 : compare(v, b.min) >= 0)) && (!b.max || (b.maxInclusive ? compare(v, b.max) <= 0 : compare(v, b.max) < 0)));
		});
}

/** The newest of `versions` in every range, or undefined. Prereleases are left out. */
export function newestIn(versions, ranges) {
	return versions
		.filter((v) => parseVersion(v) && !parseVersion(v).pre && ranges.every((r) => satisfies(v, r)))
		.sort((a, b) => compare(parseVersion(a), parseVersion(b)))
		.at(-1);
}

/**
 * The paths in the installed caracms that the docs target copies or reads, relative to node_modules/caracms. A caracms
 * missing any of them is older than DOCS_CARACMS.
 */
export const KIT_NEEDS = [
	'starlight-kit/src/starlight-kit/Footer.astro',
	'starlight-kit/src/starlight-kit/PageSidebar.astro',
	'starlight-kit/src/starlight-kit/PageActions.astro',
	'starlight-kit/src/starlight-kit/routes/mcp.ts',
	'starlight-kit/test/site/harness.ts',
	'starlight-kit/caracms.config.ts',
];
