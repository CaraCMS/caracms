// The SEO screen's text cells as they're typed: every control character becomes a space (the
// server refuses them), and the input keeps a space typed at the end of a stored value even
// though the screen keeps no change for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { oneLine, shownText } from '../src/editor/client/seo/text.ts';

test('a pasted tab, line break or other control character becomes a space', () => {
	assert.equal(oneLine('About\tus'), 'About us');
	assert.equal(oneLine('About\r\n\r\nus'), 'About us');
	assert.equal(oneLine('a\u0000b\u001fc\u007fd'), 'a b c d');
	assert.equal(oneLine('Café · Ünïcode'), 'Café · Ünïcode');
});

test('a space typed after a stored value stays in the input, and the next letter follows it', () => {
	// "About" is stored; a space is typed: no change is kept, so the value is still "About".
	assert.equal(shownText('About ', 'About'), 'About ');
	// Then "u": a change, and the value is what was typed.
	assert.equal(shownText('About u', 'About u'), 'About u');
	// Nothing typed yet: the value.
	assert.equal(shownText(null, 'About'), 'About');
	// Put back, re-read or applied to something else: the value wins over the old typing.
	assert.equal(shownText('About us', 'About'), 'About');
});
