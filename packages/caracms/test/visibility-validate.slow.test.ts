// Site visibility: `caracms validate` and Site Settings' `readers` (acceptance 4). A list of
// addresses is accepted; a malformed one is reported the way a malformed `editors` is, at its
// own JSON path.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { makeCliSite, type CliSite } from './helpers/cli-site.ts';

interface Finding {
	file: string;
	path: string;
	message: string;
}

const FILE = 'content/site-settings.json';

describe('caracms validate and the readers list', () => {
	let s: CliSite;
	let original: Record<string, unknown>;
	before(() => {
		s = makeCliSite('validate-readers');
		original = JSON.parse(s.read(FILE));
	});
	after(() => s.cleanup());

	const errorsFor = (patch: Record<string, unknown>): Finding[] => {
		s.write(FILE, `${JSON.stringify({ ...original, ...patch }, null, 2)}\n`);
		const r = s.run('validate', '--json');
		return (JSON.parse(r.stdout) as { errors: Finding[] }).errors.filter((f) => f.file === FILE);
	};

	test('a list of addresses and whole domains is accepted, and so is none at all', () => {
		assert.deepEqual(errorsFor({}), []);
		assert.deepEqual(errorsFor({ readers: ['reader@example.com', '@readers.test'] }), []);
		assert.deepEqual(errorsFor({ readers: [] }), []);
	});

	test('a malformed list is reported like a malformed editors list, at its own path', () => {
		for (const bad of ['reader@example.com', 42, { a: 1 }, ['ok@example.com', 7], null]) {
			const readers = errorsFor({ readers: bad });
			const editors = errorsFor({ readers: undefined, editors: bad });
			assert.equal(readers.length, 1, JSON.stringify(bad));
			assert.equal(editors.length, 1, JSON.stringify(bad));
			assert.equal(readers[0]!.path, 'readers');
			assert.equal(editors[0]!.path, 'editors');
			assert.equal(readers[0]!.message, editors[0]!.message, 'the same sentence');
			assert.match(readers[0]!.message, /^Expected a list of email addresses, found /);
		}
	});

	test('the exit code follows: 0 clean, 1 for a malformed list', () => {
		s.write(FILE, `${JSON.stringify({ ...original, readers: ['reader@example.com'] }, null, 2)}\n`);
		assert.equal(s.run('validate').code, 0);
		s.write(FILE, `${JSON.stringify({ ...original, readers: 'nope' }, null, 2)}\n`);
		const bad = s.run('validate');
		assert.equal(bad.code, 1, bad.stdout);
		assert.match(bad.stdout, /readers/);
	});
});
