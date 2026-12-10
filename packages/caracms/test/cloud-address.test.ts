// Where a secret is sent: the cloud key goes to CARACMS_CLOUD_URL, and a deploy hook's address is
// itself a secret, so both must be https:// (http:// for the cloud on localhost only). The running
// site checks the cloud's address (src/live/mode.ts → readCloudUrl); these are the two commands
// that read it for themselves, and the deploy hook.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { keyCheck } from '../bin/init.mjs';
import { cloudUrlProblem, readCloudEnv, run as runMedia } from '../bin/media.mjs';
import { CLOUD_URL_PROBLEM, readMode } from '../src/live/mode.ts';

const empty = mkdtempSync(join(tmpdir(), 'caracms-cloud-address-'));
const BAD = ['http://cloud.example.com', 'http://cloud.example.com/', 'ftp://cloud.example.com', 'cloud.example.com', 'http://localhost.example.com'];
const GOOD = ['https://cloud.example.com', 'https://cloud.example.com/', 'http://localhost:3210', 'http://127.0.0.1:3210', 'http://dev.localhost:3210'];

describe('the cloud key is only sent to an https:// address', () => {
	test('the commands say what the running site says', () => {
		for (const url of BAD) assert.equal(cloudUrlProblem(url), CLOUD_URL_PROBLEM(url), url);
		for (const url of GOOD) assert.equal(cloudUrlProblem(url), null, url);
	});

	test('caracms init --cloud: the key check says so and sends nothing', async () => {
		for (const url of BAD) {
			let asked = 0;
			const line = await keyCheck(empty, { env: { CARACMS_CLOUD_KEY: 'crk_test', CARACMS_CLOUD_URL: url }, fetch: (async () => (asked++, Response.json({}))) as typeof fetch });
			assert.ok(line.includes(CLOUD_URL_PROBLEM(url.replace(/\/+$/, ''))), line);
			assert.ok(!line.includes('crk_test'));
			assert.equal(asked, 0, url);
		}
		let asked = 0;
		await keyCheck(empty, { env: { CARACMS_CLOUD_KEY: 'crk_test', CARACMS_CLOUD_URL: 'https://cloud.example.com' }, fetch: (async () => (asked++, Response.json({}))) as typeof fetch });
		assert.equal(asked, 1, 'an https:// address is asked as before');
	});

	test('caracms media import and push: the same sentence, exit 1, nothing sent', async () => {
		assert.equal(readCloudEnv({ CARACMS_CLOUD_KEY: 'k', CARACMS_CLOUD_URL: 'https://cloud.example.com/' }, empty)?.urlProblem, null);
		const real = globalThis.fetch;
		let asked = 0;
		globalThis.fetch = (async () => (asked++, Response.json({}))) as typeof fetch;
		try {
			for (const args of [['import', join(empty, 'a.jpg')], ['push']]) {
				let said = '';
				const sink = { write: (text: string) => ((said += text), true) };
				const env = { CARACMS_CLOUD_KEY: 'crk_test', CARACMS_CLOUD_URL: BAD[0]!, S3_BUCKET: 'b', S3_ENDPOINT: 'https://s3.example.com', S3_REGION: 'auto', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's' };
				const code = await runMedia(args, { env, cwd: empty, stdout: sink, stderr: sink, services: null });
				assert.equal(code, 1, args.join(' '));
				assert.ok(said.includes(CLOUD_URL_PROBLEM(BAD[0]!)), said);
				assert.ok(!said.includes('crk_test'));
			}
			assert.equal(asked, 0);
		} finally {
			globalThis.fetch = real;
		}
	});
});

describe('a deploy hook is an https:// address', () => {
	const token = { CARACMS_GITHUB_TOKEN: 'github_pat_x', GITHUB_REPO: 'example/site', CARACMS_SECRET: 'a-test-secret-0123456789abcdef0123456789', REDIS_URL: 'redis://localhost:6379', SITE_URL: 'https://site.example.com', CARACMS_BACKUP_USER: 'site-a', CARACMS_BACKUP_PASSWORD: 'p'.repeat(24) };
	test('http:// is a problem that never repeats the address; https:// is taken', () => {
		const bad = readMode({ ...token, CARACMS_DEPLOY_HOOK_URL: 'http://hooks.example.com/deploy?key=hook-secret' }, true);
		assert.equal(bad.kind, 'unconfigured');
		assert.ok(bad.kind === 'unconfigured' && bad.problems.some((p) => /CARACMS_DEPLOY_HOOK_URL must be the hook's https:\/\/ address/.test(p)));
		assert.ok(!JSON.stringify(bad).includes('hook-secret'));
		assert.equal(readMode({ ...token, CARACMS_DEPLOY_HOOK_URL: 'https://hooks.example.com/deploy?key=hook-secret' }, true).kind, 'live');
	});
});
