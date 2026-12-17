// The SEO screen's checks 2 and 19, the rule half: the editor's greyed fallback (the SEO screen's
// cells and the per-page SEO group's placeholder) and the head's rendered title come from one
// function (seo-fallback.ts), so for the same inputs they can't differ. Here the head's own
// `headOf` is the reference, and the shared function is asked with the inputs the editor has.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PageDocument } from '../src/document.ts';
import { headOf, type HeadInput } from '../src/head.ts';
import { MEMORY_MEDIA, type MediaConfig } from '../src/media.ts';
import { DEFAULT_TITLE_SEPARATOR, fallbackDescription, fallbackImage, fallbackTitle, pagedTitle, type TitleFallback } from '../src/seo-fallback.ts';
import { parseSeo } from '../src/seo.ts';

const media: MediaConfig = { kind: 'ready', settings: { ...MEMORY_MEDIA, memory: false } };
const IMAGE = { key: 'uploads/0123456789ab/share.jpg', w: 4000, h: 2667 };

const settingsText = (brandName: string, seo?: Record<string, unknown>) => JSON.stringify({ title: 'Site Settings', ...(brandName ? { brand: { name: brandName } } : {}), ...(seo ? { seo } : {}) });
const page = (title: string): PageDocument => ({ title, blocks: [] }) as PageDocument;

interface Case {
	name: string;
	home: boolean;
	docTitle: string;
	brandName: string;
	defaultsTitle?: string;
	titleFallback?: TitleFallback;
	titleSeparator?: string;
}

/** What the editor asks the shared rule: Site Settings' `seo` parsed, the brand's name, the config's two settings. */
function editorTitle(c: Case): string {
	const defaults = parseSeo(c.defaultsTitle ? { title: c.defaultsTitle } : undefined);
	return fallbackTitle({ home: c.home, docTitle: c.docTitle, brandName: c.brandName, defaults, titleFallback: c.titleFallback, titleSeparator: c.titleSeparator });
}

/** What a visitor's tab says for a page with no `seo` of its own. */
function headTitle(c: Case): string {
	const input: HeadInput = {
		document: page(c.docTitle),
		settingsText: settingsText(c.brandName, c.defaultsTitle ? { title: c.defaultsTitle } : undefined),
		path: c.home ? '/' : '/about',
		siteUrl: 'https://site.test',
		media,
		titleFallback: c.titleFallback,
		titleSeparator: c.titleSeparator,
	};
	return headOf(input).title;
}

const CASES: Case[] = [];
for (const titleFallback of [undefined, 'page-and-brand', 'site'] as const) {
	for (const titleSeparator of [undefined, ' | ', ' — ']) {
		for (const home of [false, true]) {
			for (const brandName of ['CaraCMS', '']) {
				for (const defaultsTitle of [undefined, 'Sample studio, a design studio']) {
					CASES.push({ name: `${titleFallback ?? 'default'} · separator ${JSON.stringify(titleSeparator ?? null)} · ${home ? 'Home' : 'a page'} · brand ${JSON.stringify(brandName)} · defaults title ${JSON.stringify(defaultsTitle ?? null)}`, home, docTitle: home ? 'Home' : 'About', brandName, defaultsTitle, titleFallback, titleSeparator });
				}
			}
		}
	}
}

describe('the editor and the head: one fallback title (checks 2, 19)', () => {
	test(`${CASES.length} combinations of mode, separator, Home, brand name and site title: the editor's greyed title is the head's rendered title`, () => {
		const differ = CASES.filter((c) => editorTitle(c) !== headTitle(c)).map((c) => `${c.name}: editor ${JSON.stringify(editorTitle(c))}, head ${JSON.stringify(headTitle(c))}`);
		assert.deepEqual(differ, []);
	});

	test("'page-and-brand' with a custom separator: the page, the separator, the brand; the home page and a blank brand name skip it", () => {
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: 'CaraCMS', defaults: {}, titleSeparator: ' | ' }), 'About | CaraCMS');
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: 'CaraCMS', defaults: {} }), `About${DEFAULT_TITLE_SEPARATOR}CaraCMS`);
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: '', defaults: {}, titleSeparator: ' | ' }), 'About', 'a blank brand name: no separator');
		assert.equal(fallbackTitle({ home: false, docTitle: '  About  ', brandName: 'CaraCMS', defaults: {} }), `About${DEFAULT_TITLE_SEPARATOR}CaraCMS`, 'the document title is trimmed');
		assert.equal(fallbackTitle({ home: true, docTitle: 'Home', brandName: 'CaraCMS', defaults: {}, titleSeparator: ' | ' }), 'CaraCMS', 'Home: no separator');
		assert.equal(fallbackTitle({ home: true, docTitle: 'Home', brandName: 'CaraCMS', defaults: { title: 'Sample studio' } }), 'Sample studio', "Home: Site Settings' title first");
		assert.equal(fallbackTitle({ home: true, docTitle: 'Home', brandName: '', defaults: {} }), 'Home', 'Home with no brand name: the document title');
	});

	test("titleFallback 'site': every page falls back as Home does, and the separator is never used", () => {
		const site = { titleFallback: 'site', titleSeparator: ' | ' } as const;
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: 'CaraCMS', defaults: { title: 'Sample studio' }, ...site }), 'Sample studio');
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: 'CaraCMS', defaults: {}, ...site }), 'CaraCMS');
		assert.equal(fallbackTitle({ home: false, docTitle: 'About', brandName: '', defaults: {}, ...site }), 'About', 'no brand name either: the document title');
	});

	test("a paged listing's page 2 and on: ' — page N' straight after the page's own part", () => {
		assert.equal(fallbackTitle({ home: false, docTitle: 'Journal', brandName: 'CaraCMS', defaults: {}, titleSeparator: ' | ', listPage: 2 }), 'Journal — page 2 | CaraCMS');
		assert.equal(fallbackTitle({ home: false, docTitle: 'Journal', brandName: 'CaraCMS', defaults: {}, listPage: 1 }), `Journal${DEFAULT_TITLE_SEPARATOR}CaraCMS`);
		assert.equal(pagedTitle('', 3), '', 'nothing to number');
		assert.equal(pagedTitle('Own', 3), 'Own — page 3');
	});

	test("the description and the share image fall back to Site Settings' defaults, or to nothing, as the head does", () => {
		const withDefaults = parseSeo({ description: 'What the studio does.', image: IMAGE });
		assert.equal(fallbackDescription(withDefaults), 'What the studio does.');
		assert.deepEqual(fallbackImage(withDefaults), { ...IMAGE });
		assert.equal(fallbackDescription({}), null);
		assert.equal(fallbackImage({}), null);
		const head = headOf({ document: page('About'), settingsText: settingsText('CaraCMS', { description: 'What the studio does.', image: IMAGE }), path: '/about', siteUrl: 'https://site.test', media });
		assert.equal(head.description, fallbackDescription(withDefaults));
		assert.ok(head.image, "the head renders Site Settings' image when the page has none");
		const none = headOf({ document: page('About'), settingsText: settingsText('CaraCMS'), path: '/about', siteUrl: 'https://site.test', media });
		assert.equal(none.description, null);
		assert.equal(none.image, null);
	});
});
