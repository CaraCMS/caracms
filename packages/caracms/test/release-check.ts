// The checks before an npm publish, in one command (AGENTS.md → "Which tests to run when").
//
//   pnpm --filter caracms release-check                  what changed since the version npm has
//   pnpm --filter caracms release-check --full           every suite: a major version, or when asked
//   pnpm --filter caracms release-check --base <commit>  pick from this commit instead
//
// It takes many minutes. Start it in the background with no time limit and read its last
// lines when it ends. Don't wrap it in a shell loop, pipe it through `tail` or chain it with
// `&&`: it runs every step itself, carries on past a failure, keeps each step's whole output
// in a log file, and ends with one line per step and an exit code (0: publish; 1: don't).
//
// The steps:
// - `check` (tsc and astro check) and the quick unit tests;
// - then either the picked run (test/pick.ts from the published version's commit: the slow
//   unit tests, the browser files for what changed, the visual pass when the look changed, the
//   starter's tests), or with --full every slow unit, browser and visual file and the starter's;
// - then the release tests (the packed package in a plain site).
//
// A unit, browser or visual file that fails in its suite is run once more on its own. Passing
// then, it is reported as flaky and doesn't fail the run: a test that is fine alone can time
// out with two or three files running beside it. More than a few failing files is not
// flakiness, so nothing is re-run and the step fails.

import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgDir = dirname(testDir);

/** More failing files than this in one step: a real break, not flakiness. */
const MAX_RERUNS = 5;

const args = process.argv.slice(2);
const baseAt = args.indexOf('--base');
const baseArg = baseAt >= 0 ? args[baseAt + 1] : undefined;
const unknown = args.filter((a, i) => a !== '--full' && a !== '--base' && !(baseAt >= 0 && i === baseAt + 1));
if (unknown.length || (baseAt >= 0 && !baseArg)) {
	console.error('Usage: pnpm --filter caracms release-check [--full] [--base <commit>]');
	process.exit(2);
}

const say = (s = '') => console.log(s);
const git = (...a: string[]) => execFileSync('git', a, { cwd: pkgDir, encoding: 'utf8' }).trim();
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { name: string; version: string };

/** Full run or picked run, and for a picked run the commit to pick from. */
function plan(): { full: string } | { base: string; why: string } {
	if (args.includes('--full')) return { full: '--full was asked for' };
	if (baseArg) return { base: baseArg, why: '--base' };
	let published: string;
	try {
		published = execFileSync('npm', ['view', pkg.name, 'version'], { cwd: pkgDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	} catch {
		console.error(`Couldn't ask npm which ${pkg.name} version is published (offline?). Pass --base <the last published version's commit>, or --full.`);
		process.exit(2);
	}
	if (published.split('.')[0] !== pkg.version.split('.')[0]) return { full: `a major version (${published} → ${pkg.version})` };
	// The commit that put the published version into package.json: the oldest one that changed how often the string appears.
	const commits = git('log', '--format=%H', `-S"version": "${published}"`, '--', 'package.json').split('\n').filter(Boolean);
	const base = commits.at(-1);
	if (!base) return { full: `no commit in this repo set version ${published}, so there's nothing to pick from` };
	return { base, why: `${pkg.name} ${published}, the version npm has` };
}

const logDir = join(tmpdir(), `caracms-release-check-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(logDir, { recursive: true });

type Result = { name: string; ok: boolean; seconds: number; note: string; log: string };
const results: Result[] = [];

const took = (seconds: number) => (seconds < 60 ? `${Math.round(seconds)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`);

/** Runs a command with its whole output in a log file; true when it exited 0. */
function exec(command: string[], log: string): boolean {
	const fd = openSync(log, 'a');
	try {
		return spawnSync(command[0], command.slice(1), { cwd: pkgDir, stdio: ['ignore', fd, fd] }).status === 0;
	} finally {
		closeSync(fd);
	}
}

/** The test files node's runner listed under "failing tests" in a log, as paths from the package. */
function failingFiles(log: string): string[] {
	const text = readFileSync(log, 'utf8');
	const files = [...text.matchAll(/^test at (?:file:\/\/)?(\S+?\.test\.ts):\d+:\d+/gm)].map((m) => m[1].replace(pkgDir + '/', ''));
	return [...new Set(files)].filter((f) => existsSync(join(pkgDir, f))).sort();
}

/** One step. `rerun`: its command is one `node --test` over the package's own test files. */
function step(name: string, command: string[], rerun = false): void {
	const log = join(logDir, `${results.length + 1}-${name.replace(/\W+/g, '-')}.log`);
	const shown = command.filter((a) => !a.endsWith('.test.ts'));
	const fileCount = command.length - shown.length;
	say(`▶ ${name}: ${shown.join(' ')}${fileCount ? ` … ${fileCount} files` : ''}`);
	const start = Date.now();
	let ok = exec(command, log);
	let note = '';
	if (!ok && rerun) {
		const failed = failingFiles(log);
		if (failed.length === 0) note = 'failed, and its log names no failing test file: read it';
		else if (failed.length > MAX_RERUNS) note = `${failed.length} files failed: ${failed.join(', ')}`;
		else {
			say(`  ${failed.length} file(s) failed; running each once more on its own`);
			const again = failed.filter((f) => !exec(['node', '--test', '--experimental-strip-types', f], log));
			const flaky = failed.filter((f) => !again.includes(f));
			ok = again.length === 0;
			note = [again.length ? `failed twice: ${again.join(', ')}` : '', flaky.length ? `flaky (failed in the suite, passed alone): ${flaky.join(', ')}` : '']
				.filter(Boolean)
				.join('; ');
		}
	}
	const seconds = (Date.now() - start) / 1000;
	results.push({ name, ok, seconds, note, log });
	say(`${ok ? '✓' : '✖'} ${name} (${took(seconds)})${note ? `: ${note}` : ''}`);
}

const chosen = plan();
say(`release-check for ${pkg.name} ${pkg.version}`);
say('full' in chosen ? `Full run: ${chosen.full}.` : `Picked run, from ${chosen.base.slice(0, 12)} (${chosen.why}).`);
say(`Logs: ${logDir}`);
say();

const nodeTest = ['node', '--test', '--experimental-strip-types'];
const starterTests = ['pnpm', '--filter', 'caracms-starter', 'test'];
step('check', ['pnpm', 'run', 'check']);
step('quick unit tests', ['pnpm', 'run', 'test:unit'], true);
if ('full' in chosen) {
	step('slow unit tests', ['pnpm', 'run', 'test:unit:slow'], true);
	step('browser tests', ['pnpm', 'run', 'test:browser'], true);
	step('visual tests', ['pnpm', 'run', 'test:visual'], true);
	step('starter tests', starterTests);
} else {
	// What the picker chose, with its reasons, goes in a log; the steps below run the picks.
	const pick = ['node', '--experimental-strip-types', 'test/pick.ts', chosen.base];
	exec(pick, join(logDir, '0-picks.log'));
	const picks = JSON.parse(execFileSync(pick[0], [...pick.slice(1), '--json'], { cwd: pkgDir, encoding: 'utf8' })) as {
		browser: string[];
		visual: string[];
		slowUnit: boolean;
		starter: boolean;
	};
	say(
		`Picked: ${picks.browser.length} browser and ${picks.visual.length} visual files, the slow unit tests: ${picks.slowUnit ? 'yes' : 'no'}, the starter's tests: ${picks.starter ? 'yes' : 'no'}. Why: ${join(logDir, '0-picks.log')}`,
	);
	if (picks.slowUnit) step('slow unit tests', ['pnpm', 'run', 'test:unit:slow'], true);
	if (picks.browser.length) step('browser tests', [...nodeTest, '--test-concurrency=2', ...picks.browser], true);
	if (picks.visual.length) step('visual tests', [...nodeTest, '--test-concurrency=3', ...picks.visual], true);
	if (picks.starter) step('starter tests', starterTests);
}
step('release tests', ['pnpm', 'run', 'test:release']);

const failed = results.filter((r) => !r.ok);
say();
say(failed.length ? `release-check: FAILED (${failed.map((r) => r.name).join(', ')})` : 'release-check: passed');
for (const r of results) say(`  ${r.ok ? '✓' : '✖'} ${r.name.padEnd(18)} ${took(r.seconds).padStart(8)}${r.note ? `  ${r.note}` : ''}`);
for (const r of failed) say(`  log: ${r.log}`);
process.exit(failed.length ? 1 : 0);
