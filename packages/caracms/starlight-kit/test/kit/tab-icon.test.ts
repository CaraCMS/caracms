/**
 * The tab icon on a Starlight site (tab-icon.ts): an icon uploaded in Site Settings takes the
 * place of the icon links Starlight writes. The middleware only calls this.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withTabIcon } from '../../src/starlight-kit/tab-icon.ts';

const ICON = 'https://img.example.com/sig/rs:fit:192:192/plain/s3://media/uploads/1e/icon.png@png';
const page = (head: string, body = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

test("Starlight's own icon link gives way to the uploaded icon, in the same place", () => {
	const html = withTabIcon(page('<meta charset="utf-8"><link rel="shortcut icon" href="/favicon.svg" type="image/svg+xml"><title>Docs</title>'), ICON);
	assert.equal(html, page(`<meta charset="utf-8"><link rel="icon" href="${ICON}"><title>Docs</title>`));
});

test("every icon link goes, the site's own extra sizes too, and one is written", () => {
	const html = withTabIcon(
		page("<link rel='icon' type='image/png' sizes='32x32' href='/favicon-32x32.png'><link rel=icon href=/favicon-16x16.png><link rel=\"shortcut icon\" href=\"/favicon.ico\"/>"),
		ICON,
	);
	assert.equal(html, page(`<link rel="icon" href="${ICON}">`));
});

test('other links stay: the touch icon, the mask icon, the stylesheet', () => {
	const others = '<link rel="apple-touch-icon" href="/apple.png"><link rel="mask-icon" href="/mask.svg"><link rel="stylesheet" href="/a.css">';
	assert.equal(withTabIcon(page(`${others}<link rel="shortcut icon" href="/favicon.svg">`), ICON), page(`${others}<link rel="icon" href="${ICON}">`));
});

test('a head with no icon link gets one at its end', () => {
	assert.equal(withTabIcon(page('<title>Docs</title>'), ICON), page(`<title>Docs</title><link rel="icon" href="${ICON}">`));
});

test("only the head is touched: a page's own text that quotes an icon link stays", () => {
	const body = '<pre>&lt;link&gt;</pre><link rel="icon" href="/in-the-body.png">';
	assert.equal(withTabIcon(page('<link rel="shortcut icon" href="/favicon.svg">', body), ICON), page(`<link rel="icon" href="${ICON}">`, body));
	assert.equal(withTabIcon('<p>no head</p>', ICON), '<p>no head</p>');
});

test("the icon's address is written as an attribute", () => {
	assert.ok(withTabIcon(page(''), 'https://img.example.com/a?x=1&y="2"').includes('href="https://img.example.com/a?x=1&amp;y=&quot;2&quot;"'));
});
