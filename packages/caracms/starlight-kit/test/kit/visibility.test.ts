/**
 * What a site's visibility changes in the kit (visibility.ts): what the page actions and the Ask
 * your AI card offer, and the head an unlisted or private site's pages are served with. The
 * components and the middleware only call these; a site's own built-site tests see the result.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiOffers, hiddenFromSearch, hideFromSearch, isSitemapFile, SIGN_OUT_PATH, visibilityOf } from '../../src/starlight-kit/visibility.ts';

test('a config with no visibility, or one the kit does not know, is public', () => {
	assert.equal(visibilityOf({}), 'public');
	assert.equal(visibilityOf({ visibility: 'public' }), 'public');
	assert.equal(visibilityOf({ visibility: 'unlisted' }), 'unlisted');
	assert.equal(visibilityOf({ visibility: 'private' }), 'private');
	assert.equal(visibilityOf({ visibility: 'secret' }), 'public');
});

test('unlisted and private are kept out of search; public is not', () => {
	assert.equal(hiddenFromSearch('public'), false);
	assert.equal(hiddenFromSearch('unlisted'), true);
	assert.equal(hiddenFromSearch('private'), true);
});

test('public and unlisted offer Ask and Connect and no Sign out; private offers only Sign out', () => {
	assert.deepEqual(aiOffers('public'), { ask: true, connect: true, signOut: false });
	assert.deepEqual(aiOffers('unlisted'), { ask: true, connect: true, signOut: false });
	assert.deepEqual(aiOffers('private'), { ask: false, connect: false, signOut: true });
	assert.equal(SIGN_OUT_PATH, '/admin/login/signout');
});

/** A head the way Starlight writes it when the site has an address. */
const starlightPage = (body = '<p>Welcome.</p>') =>
	'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Guide | Docs</title>' +
	'<link rel="canonical" href="https://docs.example.com/guide/"><meta name="generator" content="Starlight v0.42.10"><link rel="shortcut icon" href="/favicon.svg" type="image/svg+xml">' +
	'<link rel="sitemap" href="/sitemap-index.xml"><meta property="og:title" content="Guide"><meta property="og:url" content="https://docs.example.com/guide/"><meta property="og:type" content="article">' +
	`</head><body>${body}</body></html>`;

test('an unlisted or private page: noindex in the head, and no canonical link, og:url or sitemap link', () => {
	const html = hideFromSearch(starlightPage());
	assert.ok(!/rel="canonical"/.test(html), html);
	assert.ok(!/og:url/.test(html), html);
	assert.ok(!/rel="sitemap"/.test(html), html);
	assert.equal(html.match(/<meta name="robots" content="noindex">/g)?.length, 1);
	assert.ok(html.indexOf('noindex') < html.indexOf('</head>'), 'in the head');
	// The rest of the head and the body are as they were.
	for (const kept of ['<meta charset="utf-8">', '<title>Guide | Docs</title>', 'og:title', 'shortcut icon', '<body><p>Welcome.</p></body>']) assert.ok(html.includes(kept), kept);
});

test('only the head is edited: a page quoting such a tag in its text keeps it, and a robots tag already there is not doubled', () => {
	const quoted = '<code>&lt;link rel="canonical"&gt;</code><link rel="canonical" href="/in-body">';
	const html = hideFromSearch(starlightPage(quoted));
	assert.ok(html.includes(quoted), 'the body is untouched');
	const own = hideFromSearch('<html><head><meta name="robots" content="noindex, nofollow"></head><body></body></html>');
	assert.equal(own.match(/name="robots"/g)?.length, 1);
	assert.equal(hideFromSearch('not a page'), 'not a page');
});

test("the sitemap files deleted after a hidden build are Starlight's sitemap's, and nothing else", () => {
	for (const name of ['sitemap-index.xml', 'sitemap-0.xml', 'sitemap-12.xml']) assert.ok(isSitemapFile(name), name);
	for (const name of ['sitemap.xml', 'sitemap-index.xml.gz', 'my-sitemap-0.xml', 'index.html', 'llms.txt']) assert.ok(!isSitemapFile(name), name);
});
