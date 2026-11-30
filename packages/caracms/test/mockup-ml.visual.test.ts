// The media library on the stage (media library check 2 and the look of every state): each state of
// packages/caracms/test/mockups/media-library.html against /admin in the same state, in local mode on the
// in-memory bucket and Mux, as a test (test/mockup-diff.ts has the how; mockup-diff-ml.ts has the states and the
// accepted differences). The picker's own states stay in mockup-m5b.visual.test.ts, unchanged.
// The full visual pass (`pnpm --filter caracms test:visual`) runs the groups' files side by
// side, each in its own process. To see the report, or one state:
//
//   node --experimental-strip-types test/mockup-diff.ts [state…] [--ml] [--all]
//   node --test --experimental-strip-types test/mockup-ml.visual.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { browserSkip } from './helpers/dev-site.ts';
import { report, runMockupDiff } from './mockup-diff.ts';
import { STATES_ML } from './mockup-diff-ml.ts';

describe('the media library against the mockup', { skip: browserSkip }, () => {
	test('every media library state matches, or differs only as accepted', { timeout: 900000 }, async () => {
		const results = await runMockupDiff({ group: 'ML' });
		assert.equal(results.length, STATES_ML.length, 'every media library state was compared');
		assert.ok(results.length >= 6, `the media library states are all there (${results.length})`);
		const { text, unexplained } = report(results);
		assert.equal(unexplained, 0, text);
	});
});
