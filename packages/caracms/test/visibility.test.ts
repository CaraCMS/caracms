// Site visibility, the pieces that need no server (acceptance checks 2, 6 starter side, and the
// readers list in Site Settings that 4, 21 and 22 rest on): the config's `visibility`, the
// head's `noindex` and missing canonical link, Site Settings' `readers` through parse and save,
// and the places the key has to be known (`SETTINGS_KEYS`, the content schema).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CaracmsConfigError, resolveSite, SETTINGS_KEYS, VISIBILITIES } from '../src/config.ts';
import { collectionSchema } from '../src/content-schema.ts';
import { normaliseAnyDocument, parseAnyDocument, parseEditors, type PageDocument, type SettingsDocument } from '../src/document.ts';
import { headOf, type HeadInput } from '../src/head.ts';
import { MEMORY_MEDIA, type MediaConfig } from '../src/media.ts';
import { applyKeyedEdits, savedForm } from '../src/serialize.ts';
import { site, siteRoot, variant } from './helpers/site.ts';

describe('the config\'s visibility (acceptance 2)', () => {
	test('left out it is public; the three values are accepted', () => {
		assert.equal(site.visibility, 'public');
		assert.deepEqual([...VISIBILITIES], ['public', 'unlisted', 'private']);
		for (const visibility of VISIBILITIES) assert.equal(resolveSite(variant({ visibility }), siteRoot).visibility, visibility);
	});

	test('anything else stops the build with a sentence that names the three', () => {
		for (const bad of ['secret', 'Private', 'PUBLIC', '', 'hidden', true, 0, ['private']]) {
			assert.throws(
				() => resolveSite(variant({ visibility: bad as never }), siteRoot),
				(e: unknown) =>
					e instanceof CaracmsConfigError &&
					/visibility must be 'public'/.test(e.message) &&
					/'unlisted'/.test(e.message) &&
					/'private'/.test(e.message) &&
					e.message.includes(JSON.stringify(bad)),
				JSON.stringify(bad),
			);
		}
	});

	test('the resolved site stays plain JSON with it', () => {
		const s = resolveSite(variant({ visibility: 'private' }), siteRoot);
		assert.equal(JSON.parse(JSON.stringify(s)).visibility, 'private');
	});
});

describe('the head on an unlisted or private site (acceptance 6, starter side)', () => {
	const media: MediaConfig = { kind: 'ready', settings: { ...MEMORY_MEDIA, memory: false } };
	const page = { title: 'About', blocks: [] } as unknown as PageDocument;
	const input = (patch: Partial<HeadInput>): HeadInput => ({
		document: page,
		settingsText: JSON.stringify({ title: 'Site Settings', brand: { name: 'CaraCMS' } }),
		path: '/about',
		siteUrl: 'https://site.test',
		media,
		tagAllowed: true,
		...patch,
	});

	test('public, and with no visibility given: indexable, a canonical link, no noindex', () => {
		for (const visibility of [undefined, 'public' as const]) {
			const head = headOf(input({ visibility }));
			assert.equal(head.noindex, false);
			assert.equal(head.canonical, 'https://site.test/about');
		}
	});

	test('unlisted and private: noindex, and no canonical link on any page', () => {
		for (const visibility of ['unlisted', 'private'] as const) {
			for (const path of ['/about', '/', '/journal/first-post', null]) {
				const head = headOf(input({ visibility, path }));
				assert.equal(head.noindex, true, `${visibility} ${path}`);
				assert.equal(head.canonical, null, `${visibility} ${path}`);
			}
			// The rest of the head is as it was.
			assert.equal(headOf(input({ visibility })).title, 'About · CaraCMS');
		}
	});
});

describe("Site Settings' readers (acceptance 4, 21, 22)", () => {
	const settings = site.collections.settings!;
	const parse = (text: string) => parseAnyDocument(JSON.parse(text), site, settings) as SettingsDocument;

	const withoutReaders = `{
  "$schema": "../schemas/site-settings.schema.json",
  "title": "Site Settings",
  "editors": ["a@example.com", "b@example.com"],
  "brand": {
    "name": "CaraCMS",
    "accent": "#1f3a2e"
  }
}
`;
	const withReaders = `{
  "$schema": "../schemas/site-settings.schema.json",
  "title": "Site Settings",
  "editors": ["a@example.com"],
  "readers": ["r@example.com", "@readers.test"],
  "brand": {
    "name": "CaraCMS",
    "accent": "#1f3a2e"
  }
}
`;

	test('the key is known where the editors key is', () => {
		assert.ok((SETTINGS_KEYS as readonly string[]).includes('readers'));
		assert.ok((SETTINGS_KEYS as readonly string[]).indexOf('readers') > (SETTINGS_KEYS as readonly string[]).indexOf('editors'));
		const schema = collectionSchema(site, settings) as { properties: Record<string, { type?: string; items?: unknown; description?: string }> };
		assert.deepEqual(schema.properties.readers!.items, schema.properties.editors!.items);
		assert.equal(schema.properties.readers!.type, 'array');
		assert.match(schema.properties.readers!.description!, /private site/);
	});

	test('parsed: the list when the file has one, nothing at all when it has none', () => {
		assert.deepEqual(parse(withReaders).data.readers, ['r@example.com', '@readers.test']);
		assert.equal(Object.hasOwn(parse(withoutReaders).data, 'readers'), false);
		// A value of the wrong shape parses as empty and the file keeps it (as editors).
		assert.deepEqual(parse('{"title":"S","readers":"x"}').data.readers, []);
		assert.deepEqual(parse('{"title":"S","readers":[1,"ok@example.com"]}').data.readers, parseEditors([1, 'ok@example.com']));
		assert.deepEqual(normaliseAnyDocument({ title: 'S', data: { editors: [], readers: ['r@example.com'] } }, site, settings) && (normaliseAnyDocument({ title: 'S', data: { editors: [], readers: ['r@example.com'] } }, site, settings) as SettingsDocument).data.readers, ['r@example.com']);
	});

	test('a file without readers saves byte-identical, whatever else is edited around it', () => {
		const doc = parse(withoutReaders);
		assert.equal(applyKeyedEdits(withoutReaders, { title: doc.title, data: doc.data }, settings), withoutReaders);
		assert.equal(savedForm(withoutReaders, settings, site), withoutReaders);
		// Editing the editors changes that line and nothing else; no readers key turns up.
		const edited = applyKeyedEdits(withoutReaders, { title: doc.title, data: { ...doc.data, editors: ['a@example.com'] } }, settings);
		assert.equal(edited, withoutReaders.replace('["a@example.com", "b@example.com"]', '["a@example.com"]'));
		assert.doesNotMatch(edited, /readers/);
	});

	test('a file with readers saves byte-identical too', () => {
		const doc = parse(withReaders);
		assert.equal(applyKeyedEdits(withReaders, { title: doc.title, data: doc.data }, settings), withReaders);
		assert.equal(savedForm(withReaders, settings, site), withReaders);
	});

	test('added: the key is written, in the editors\' form, after the editors', () => {
		const doc = parse(withoutReaders);
		const text = applyKeyedEdits(withoutReaders, { title: doc.title, data: { ...doc.data, readers: ['r@example.com', '@readers.test'] } }, settings);
		assert.match(text, /"readers": \["r@example\.com", "@readers\.test"\]/);
		assert.ok(text.indexOf('"readers"') > text.indexOf('"editors"'));
		assert.deepEqual(parse(text).data.readers, ['r@example.com', '@readers.test']);
		assert.equal(savedForm(text, settings, site), text, 'already in its saved form');
		// Everything else in the file is as it was.
		assert.equal(text.replace(/  "readers": .*\n/, ''), withoutReaders);
	});

	test('one added and one removed leave the other entries alone', () => {
		const doc = parse(withReaders);
		const added = applyKeyedEdits(withReaders, { title: doc.title, data: { ...doc.data, readers: [...doc.data.readers!, 'new@example.com'] } }, settings);
		assert.deepEqual(parse(added).data.readers, ['r@example.com', '@readers.test', 'new@example.com']);
		const removed = applyKeyedEdits(added, { title: doc.title, data: { ...doc.data, readers: ['@readers.test', 'new@example.com'] } }, settings);
		assert.deepEqual(parse(removed).data.readers, ['@readers.test', 'new@example.com']);
		assert.equal(JSON.parse(removed).editors.length, 1);
	});

	test('emptied: the key may stay as an empty list or go, and either way nobody reads', () => {
		const doc = parse(withReaders);
		const text = applyKeyedEdits(withReaders, { title: doc.title, data: { ...doc.data, readers: [] } }, settings);
		assert.deepEqual(JSON.parse(text).readers ?? [], []);
		assert.deepEqual(parse(text).data.readers ?? [], []);
	});
});
