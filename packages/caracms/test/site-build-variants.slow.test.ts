// M7 Decision 2: moved from starter/test. It checks a package feature through a site, so it runs on the
// package's fixture site (test/fixtures/demo-site, the pre-M7 demo) and pinned content (helpers/site-render.ts).
// The demo built other ways than the build-output tests build it (M6 Acceptance 30, 34, 37, 42):
// - without SITE_URL: no canonical link, no og:url, no sitemap, one warning in the build's log;
// - with a Google tag in Site Settings: the production build carries its snippet, and a dev render
//   (public or preview) never does. A site's own code route with `<GoogleTag />` in its own `<head>`
//   carries the same snippet as caracms's pages: Tag Manager's for a GTM- ID, gtag.js's for a G- ID,
//   none in dev, with `preview`, or for anything that isn't an ID.
// Each builds its own pinned copy in its own process, as the deploy runs it (media-build.test.ts).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { count, pinnedSite, root, startRenderer, type Renderer } from './helpers/site-render.ts';

/** Made up, as in helpers/dist.ts: the pinned content has images, and a build that renders one needs the media variables. */
const FAKE_MEDIA_ENV = {
	CARACMS_MEDIA_URL: 'https://img.example.test',
	IMGPROXY_KEY: '6275696c642d746573742d6b6579',
	IMGPROXY_SALT: '6275696c642d746573742d73616c74',
	S3_BUCKET: 'test-media',
};

function astroBuild(at: string, extra: Record<string, string> = {}) {
	const env: NodeJS.ProcessEnv = { ...process.env, ...FAKE_MEDIA_ENV };
	for (const name of ['SITE_URL', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']) delete env[name];
	Object.assign(env, extra);
	return spawnSync(join(root, 'node_modules/.bin/astro'), ['build', '--root', at], { env, encoding: 'utf8', timeout: 180_000 });
}

const htmlIn = (dir: string): string[] =>
	existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? htmlIn(join(dir, n)) : n.endsWith('.html') ? [join(dir, n)] : [])) : [];

describe('a build without SITE_URL (Acceptance 30, 37, 42)', () => {
	const copy = pinnedSite('no-site-url');
	after(() => copy.close());

	test('succeeds with one warning; no page has a canonical link or og:url; there is no sitemap; no page has a robots meta', () => {
		const run = astroBuild(copy.root);
		const log = `${run.stdout}\n${run.stderr}`;
		assert.equal(run.status, 0, log);
		assert.equal(count(log, /SITE_URL is not set/g), 1, `one warning:\n${log}`);
		const pages = htmlIn(join(copy.root, 'dist/client'));
		assert.ok(pages.length >= 5, 'the pages were built');
		for (const page of pages) {
			const html = readFileSync(page, 'utf8');
			assert.doesNotMatch(html, /rel="canonical"/, `${page}: canonical`);
			assert.doesNotMatch(html, /property="og:url"/, `${page}: og:url`);
			assert.doesNotMatch(html, /<meta name="robots"/, `${page}: robots`);
			assert.equal(count(html, /<title>/g), 1, `${page}: still has its title`);
		}
		assert.equal(existsSync(join(copy.root, 'dist/client/sitemap.xml')), false, 'no sitemap');
	});
});

/** A site's own code route with a `<head>` of its own (a thank-you page): `<GoogleTag />` writes the tag there. */
const codeRoute = (tag: string) => `---
import GoogleTag from 'caracms/components/GoogleTag.astro';
export const prerender = true;
---
<html lang="en"><head><title>Thank you</title>${tag}</head><body><p>Thanks.</p></body></html>
`;

const GTM = /googletagmanager\.com\/gtm\.js\?id='\+i;.*"GTM-ABC1234"\);<\/script>/;
const GTAG = /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-ABCDE12345"><\/script><script>.*gtag\('config',"G-ABCDE12345"\);<\/script>/;

describe('the Google tag (Acceptance 34)', () => {
	const copy = pinnedSite('google-tag');
	const settingsFile = join(copy.root, 'content/site-settings.json');
	const thankYou = join(copy.root, 'src/pages/thank-you.astro');
	const built = (route: string) => readFileSync(join(copy.root, 'dist/client', route, 'index.html'), 'utf8');
	const setTag = (id: string) => {
		const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
		settings.googleTag = id;
		writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
	};
	const buildIt = () => {
		const run = astroBuild(copy.root, { SITE_URL: 'https://site.test' });
		assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
	};
	let r: Renderer;
	let site: any;
	let parseDocumentText: (text: string, site: unknown) => { document: any };
	before(async () => {
		setTag('GTM-ABC1234');
		writeFileSync(thankYou, codeRoute('<GoogleTag />'));
		writeFileSync(join(copy.root, 'src/pages/thank-you-preview.astro'), codeRoute('<GoogleTag preview />'));
		r = await startRenderer(copy.root);
		({ site } = await r.load('virtual:caracms/config'));
		({ parseDocumentText } = await r.load('caracms/document'));
	});
	after(async () => {
		await r?.close();
		copy.close();
	});

	test('a dev render shows no tag, public or in the editor\'s preview, nor on a code route', async () => {
		const document = parseDocumentText(JSON.stringify({ title: 'Test', blocks: [{ type: 'text', heading: 'Hello', body: 'Body' }] }), site).document;
		for (const preview of [false, true]) {
			const html = await r.page('caracms/components/RenderDocument.astro', { document, collection: 'pages', preview });
			assert.match(html, /<title>/, 'the head rendered');
			assert.doesNotMatch(html, /googletagmanager|GTM-ABC1234/, preview ? 'preview' : 'public');
		}
		const route = await r.page(thankYou, {});
		assert.match(route, /<title>Thank you<\/title>/, 'the code route rendered');
		assert.doesNotMatch(route, /googletagmanager|GTM-ABC1234/, 'code route');
	});

	test('the production build carries the snippet on its pages and on a code route with <GoogleTag />, once; not with preview', () => {
		buildIt();
		const pages = htmlIn(join(copy.root, 'dist/client')).filter((p) => !p.includes('thank-you-preview'));
		assert.ok(pages.length >= 6, 'the pages were built');
		for (const page of pages) assert.match(readFileSync(page, 'utf8'), GTM, page);
		assert.equal(count(built('thank-you'), /googletagmanager/g), 1, 'the code route has one snippet');
		assert.equal(count(built('about'), /googletagmanager/g), 1, 'a caracms page has one snippet');
		assert.doesNotMatch(built('thank-you-preview'), /googletagmanager|GTM-ABC1234/, 'preview');
	});

	test('a G- ID: the code route carries the gtag.js snippet, as the pages do', () => {
		setTag('G-ABCDE12345');
		buildIt();
		const route = built('thank-you');
		assert.match(route, GTAG);
		assert.doesNotMatch(route, /gtm\.js/, 'not Tag Manager');
		assert.match(built('about'), GTAG, 'a caracms page');
		assert.doesNotMatch(built('thank-you-preview'), /googletagmanager|G-ABCDE12345/, 'preview');
	});

	test('an ID that is not one: nothing on the code route or the pages', () => {
		setTag('UA-123');
		buildIt();
		for (const page of htmlIn(join(copy.root, 'dist/client'))) assert.doesNotMatch(readFileSync(page, 'utf8'), /googletagmanager|UA-123/, page);
	});
});
