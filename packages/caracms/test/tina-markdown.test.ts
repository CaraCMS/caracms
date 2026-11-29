// The caracms-tina script on a Tina site beyond the template it was written for: Markdown and
// MDX documents with YAML frontmatter and a body (Tina's starters), bodies richer than rich
// text becoming blocks (one rule per collection), and images kept in the repo's public folder
// or on another site, keyed by their bytes and uploaded through bin/media.mjs's own upload
// (against fakes: nothing here reaches a real bucket, CaraCMS Cloud or any outside address).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { checkImage, cleanName, importImage, keyFor, keyName, signS3 } from '../bin/media.mjs';
import { list, media, reference, richText as richTextField, select, text, date } from '../src/config.ts';
import { savedForm } from '../src/serialize.ts';
import {
	bodyNeeds,
	bodyNodes,
	collectionKey,
	convertAll,
	dayOf,
	imageSource,
	jsxAttributes,
	renderDocs,
	resolveOutside,
	richText,
	scaffoldConfig,
	SITE,
	splitFrontmatter,
} from '../site-skills/caracms-tina/tina-to-caracms.mjs';
import { png, starterSchema, writeStarter } from './helpers/tina-starter.ts';

const hex12 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 12);
const TOOLS = { keyFor, keyName, cleanName, signS3, checkImage, importImage };
const yamlParse = (await import('yaml')).parse;

describe('Markdown and MDX documents: YAML frontmatter and a body', () => {
	test('the frontmatter is the fields and the body is what follows, with its first line', () => {
		const got = splitFrontmatter('---\ntitle: A post\ndate: 2026-01-02\ntags: [a, b]\n---\n\nThe body.\n', yamlParse);
		assert.deepEqual(got, { data: { title: 'A post', date: '2026-01-02', tags: ['a', 'b'] }, body: '\nThe body.\n', first: 6 });
		assert.deepEqual(splitFrontmatter('No frontmatter.\n', yamlParse), { data: {}, body: 'No frontmatter.\n', first: 1 });
		assert.deepEqual(splitFrontmatter('---\n---\nBody', yamlParse), { data: {}, body: 'Body', first: 3 });
		// A value with --- in it doesn't close the frontmatter: only a line of its own does.
		assert.equal(splitFrontmatter('---\ntitle: before --- after\n---\nB', yamlParse).data.title, 'before --- after');
	});

	test('TOML and JSON frontmatter are named as skipped, never read as YAML', () => {
		assert.match(splitFrontmatter('+++\ntitle = "x"\n+++\n', yamlParse).skip ?? '', /TOML/);
		assert.match(splitFrontmatter('---json\n{ "title": "x" }\n---\n', yamlParse).skip ?? '', /JSON/);
		assert.match(splitFrontmatter('{ "title": "x" }\n', yamlParse).skip ?? '', /JSON/);
		assert.throws(() => splitFrontmatter('---\ntitle: [unclosed\n---\n', yamlParse), /frontmatter isn't YAML the script can read/);
	});

	test("a collection's key is its folder under content/ or an Astro site's src/content/", () => {
		assert.equal(collectionKey('content/posts'), 'posts');
		assert.equal(collectionKey('content/clientLogos'), 'client-logos');
		assert.equal(collectionKey('src/content/blog'), 'blog');
	});

	test("a Tina datetime is the day it was in the adapt table's time zone", () => {
		assert.equal(dayOf('2026-03-04T23:30:00.000Z'), '2026-03-04');
		assert.equal(dayOf('2026-03-04T23:30:00.000Z', 'Pacific/Auckland'), '2026-03-05', 'the day the editor picked, east of UTC');
		assert.equal(dayOf('2026-05-01'), '2026-05-01');
		assert.equal(dayOf('next week'), null);
	});
});

describe('a body: what rich text holds, and what only a block holds', () => {
	test('each kind of node, with the line it starts on', () => {
		const md = 'Para one.\n\n![Alt](/a.png "Cap")\n\n```sh\nls\n```\n\n> Quoted\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<Note tone="x" n={2}>\n  Inside\n</Note>\n\n---\n\nEnd.';
		const nodes = bodyNodes(md, { first: 10, mdx: true });
		assert.deepEqual(
			nodes.map((n: { kind: string; line: number }) => `${n.kind}:${n.line}`),
			['rich:10', 'image:12', 'code:14', 'quote:18', 'table:20', 'component:24', 'drop:28', 'rich:30'],
		);
		assert.deepEqual(nodes[1], { kind: 'image', alt: 'Alt', src: '/a.png', title: 'Cap', href: undefined, line: 12 });
		assert.deepEqual(nodes[5], { kind: 'component', name: 'Note', attrs: { tone: 'x', n: 2 }, unread: [], children: 'Inside', line: 24 });
		assert.deepEqual([...bodyNeeds(nodes, [{ name: 'Note' }])], ['image', 'code', 'quote', 'table', '<Note>']);
		assert.deepEqual([...bodyNeeds(bodyNodes('Just **words**.\n\n- a\n- b\n#### Deep'), [])], [], 'an h4 or a list needs no block');
	});

	test("an image inside a paragraph is its own node; an MDX component Tina doesn't declare needs no block", () => {
		const nodes = bodyNodes('Before ![x](/x.png) after.', { mdx: true });
		assert.deepEqual(nodes.map((n: { kind: string }) => n.kind), ['rich', 'image', 'rich']);
		assert.deepEqual([...bodyNeeds(bodyNodes('<Chart points={data} />', { mdx: true }), [{ name: 'Callout' }])], []);
	});

	test("JSX attributes: strings, literals and JSON are values; code isn't", () => {
		assert.deepEqual(jsxAttributes(' a="x" b={true} c={{ k: 1, "j": [1, 2] }} d e={f()}'), { attrs: { a: 'x', b: true, c: { k: 1, j: [1, 2] }, d: true }, unread: ['e={f()}'] });
	});

	test("rich text in a plain field names what it can't hold (kept as its text, as before)", () => {
		const warnings: string[] = [];
		const out = richText('> a quote\n\n![a](/a.png)', { warn: (m: string) => warnings.push(m) });
		assert.deepEqual(out, [{ p: '> a quote' }, { p: '![a](/a.png)' }], 'the output is what it was');
		assert.deepEqual(warnings, ["a block quote in rich text, which can't hold one, so it's kept as plain text", "an image in rich text, which can't hold one, so it's kept as plain text"]);
	});
});

describe('images: in the media bucket, in the checkout, on another site', () => {
	const root = mkdtempSync(join(tmpdir(), 'tina-images-'));
	after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, 'public/uploads'), { recursive: true });
	mkdirSync(join(root, 'content/posts/pics'), { recursive: true });
	writeFileSync(join(root, 'public/uploads/a b.png'), png(10, 10));
	writeFileSync(join(root, 'content/posts/pics/c.png'), png(20, 10));

	test('each source, and a problem named', () => {
		const opts = { from: root, publicFolder: 'public', doc: { file: join(root, 'content/posts/p.md') } };
		assert.deepEqual(imageSource('https://img.example.com/unsafe/plain/s3://media-1/uploads/x.jpg', opts), { source: 'bucket', key: 'uploads/x.jpg', name: 'x.jpg' });
		assert.deepEqual(imageSource('/uploads/a%20b.png?v=2', opts), { source: 'local', key: './public/uploads/a b.png', file: join(root, 'public/uploads/a b.png'), name: 'a b.png' });
		assert.deepEqual(imageSource('pics/c.png', opts), { source: 'local', key: './content/posts/pics/c.png', file: join(root, 'content/posts/pics/c.png'), name: 'c.png' }, 'a path relative to the document');
		assert.equal(imageSource('/uploads/gone.png', opts)?.file, null, 'not on disk');
		assert.deepEqual(imageSource('https://cdn.example.com/a/b/photo.jpg', opts), { source: 'remote', key: 'https://cdn.example.com/a/b/photo.jpg', name: 'photo.jpg' });
		assert.match(imageSource('../../../../etc/x.png', opts)?.problem ?? '', /outside the Tina checkout/);
		assert.match(imageSource('data:image/png;base64,AAAA', opts)?.problem ?? '', /data: URL/);
	});
});

describe('a whole run on a Tina starter (Markdown, MDX, images in public/)', () => {
	const root = mkdtempSync(join(tmpdir(), 'tina-starter-'));
	after(() => rmSync(root, { recursive: true, force: true }));
	writeStarter(root);
	const HERO = png(1600, 900, 1);
	const WALL = png(800, 600, 2);
	const AVATAR = png(200, 200, 3);
	const KEYS = {
		'./public/uploads/hero.png': { key: `uploads/${hex12(HERO)}/hero.png`, w: 1600, h: 900 },
		'./public/uploads/wall.png': { key: `uploads/${hex12(WALL)}/wall.png`, w: 800, h: 600 },
		'./public/uploads/avatar.png': { key: `uploads/${hex12(AVATAR)}/avatar.png`, w: 200, h: 200 },
	};
	const run = (keys: Record<string, { key: string; w?: number; h?: number }> = KEYS, extra: Record<string, unknown> = {}) => {
		const { read, conv, docs } = convertAll({ from: root, schema: starterSchema, keys, parseYaml: yamlParse, ...extra });
		return { read, conv, texts: renderDocs(docs) };
	};
	const doc = (rel: string, keys?: Record<string, { key: string; w?: number; h?: number }>) => JSON.parse(run(keys).texts.get(rel)!);

	test('the same input gives the same bytes', () => {
		assert.deepEqual([...run().texts], [...run().texts]);
	});

	test('every document is read from its frontmatter; TOML and JSON frontmatter are named and skipped', () => {
		const { texts, conv } = run();
		assert.deepEqual([...texts.keys()].sort(), ['content/authors/an-author.json', 'content/notes/a-note.json', 'content/pages/index.json', 'content/posts/first-post.json', 'content/posts/second-post.json']);
		assert.ok(conv.warnings.includes('content/posts/toml-post.mdx: skipped, since its frontmatter is TOML (+++), which the script reads only as YAML'), conv.warnings.join('\n'));
		assert.ok(conv.warnings.includes('content/posts/json-post.mdx: skipped, since its frontmatter is JSON, which the script reads only as YAML'));
		const post = doc('content/posts/first-post.json');
		assert.deepEqual([post.title, post.author, post.date], ['A first post', 'an-author', '2026-03-04'], "the title, a reference by its document's path, a datetime as its day");
		assert.deepEqual(post.excerpt, [{ p: 'The **short** version.' }], 'a rich-text field in the frontmatter');
		assert.deepEqual(post.heroImg, { key: KEYS['./public/uploads/hero.png'].key, alt: '', decorative: true, w: 1600, h: 900 }, "a site path under public/, by the key map's key and size");
		const home = doc('content/pages/index.json');
		assert.deepEqual(home.blocks[0], { type: 'hero', tagline: 'Welcome', headline: 'The site', image: { key: KEYS['./public/uploads/hero.png'].key, alt: 'A wide view', w: 1600, h: 900 } }, "a page's templates from its frontmatter");
	});

	test('the rule is per collection: a body holding more than rich text makes every document of its collection blocks', () => {
		const { read } = run();
		const posts = read.collections.post;
		assert.equal(posts.body.mode, 'blocks');
		assert.deepEqual(posts.body.needs, ['<BlockQuote>', '<Callout>', 'code', 'image', 'quote', 'table']);
		assert.deepEqual(posts.blockKeys, ['text', 'image', 'code', 'quote', 'table', 'block-quote', 'callout']);
		assert.equal(read.collections.note.body.mode, 'rich', 'a collection whose bodies all hold only rich text keeps one rich-text field');
		assert.deepEqual(doc('content/posts/second-post.json').blocks, [{ type: 'text', body: [{ p: 'Just **words**, and a list:' }, { ul: ['one', 'two'] }] }], 'a plain post in that collection is blocks too: one shape');
		assert.deepEqual(doc('content/notes/a-note.json').body, [{ p: 'A note with *italics* and a [link](https://example.com/about).' }, { h2: 'Later' }, { ol: ['first', 'second'] }]);
	});

	test('the rich body as blocks: text, image, code, quote, table and the declared MDX components', () => {
		const blocks = doc('content/posts/first-post.json').blocks;
		assert.deepEqual(blocks.map((b: { type: string }) => b.type), ['text', 'image', 'text', 'code', 'quote', 'table', 'block-quote', 'callout', 'text']);
		assert.deepEqual(blocks[1], { type: 'image', image: { key: KEYS['./public/uploads/wall.png'].key, alt: 'A harbour wall at dusk', w: 800, h: 600 }, caption: 'The wall, from the pier' });
		assert.deepEqual(blocks[3], { type: 'code', code: 'const answer = 42;', language: 'js' });
		assert.deepEqual(blocks[4], { type: 'quote', body: [{ p: 'A plain quote,\nover two lines.' }] });
		assert.deepEqual(blocks[5], { type: 'table', header: [[{ p: 'Size' }], [{ p: 'Price' }]], rows: [{ cells: [[{ p: 'Small' }], [{ p: '1' }]] }, { cells: [[{ p: 'Large' }], [{ p: '2' }]] }] });
		assert.deepEqual(blocks[6], { type: 'block-quote', children: [{ p: 'Words **worth** keeping.' }], authorName: 'A reader' }, "a component's children are its children field, its attributes its fields");
		assert.deepEqual(blocks[7], { type: 'callout', tone: 'warning', text: 'Mind the step.' });
	});

	test("what neither holds is a warning naming the file and the line, never a silent drop", () => {
		const { conv } = run();
		const body = conv.warnings.filter((w: string) => w.startsWith('content/posts/first-post.mdx › _body'));
		assert.deepEqual(body, [
			"content/posts/first-post.mdx › _body, line 10: an MDX import line (import { Chart } from '../components/chart'), left out",
			"content/posts/first-post.mdx › _body, line 36: an MDX component <Chart> that Tina's schema doesn't declare for this body, left out",
			'content/posts/first-post.mdx › _body, the text from line 38: an h4 in rich text, kept as a paragraph',
			'content/posts/first-post.mdx › _body, line 40: a divider (---), left out',
		]);
	});

	test('a collection that is a section builder already keeps its body as rich text, naming each thing it can\'t hold', () => {
		const root2 = mkdtempSync(join(tmpdir(), 'tina-builder-body-'));
		try {
			const schema = {
				collections: [
					{
						name: 'page',
						path: 'content/pages',
						format: 'md',
						fields: [{ type: 'string', name: 'title', isTitle: true }, { type: 'object', list: true, name: 'blocks', templates: [{ name: 'hero', fields: [{ type: 'string', name: 'headline' }] }] }, { type: 'rich-text', name: 'body', isBody: true }],
					},
				],
			};
			mkdirSync(join(root2, 'content/pages'), { recursive: true });
			writeFileSync(join(root2, 'content/pages/about.md'), '---\ntitle: About\n---\n\nHello.\n\n```\ncode\n```\n');
			const { conv, docs } = convertAll({ from: root2, schema, parseYaml: yamlParse });
			const about = JSON.parse(renderDocs(docs).get('content/pages/about.json')!);
			assert.deepEqual(about.body, [{ p: 'Hello.' }, { p: 'code' }]);
			assert.ok(conv.warnings.some((w: string) => /content\/pages: its body \(body\) holds code in some documents, but the collection is a section builder already/.test(w)), conv.warnings.join('\n'));
			assert.ok(conv.warnings.includes('content/pages/about.md › body, line 7: a code block, kept as a plain paragraph (the collection is a section builder, so its body stays rich text)'), conv.warnings.join('\n'));
		} finally {
			rmSync(root2, { recursive: true, force: true });
		}
	});

	test('with an empty key map, the first pass names every image by where it came from', () => {
		const { conv, texts } = run({});
		assert.deepEqual(
			[...conv.media.entries()].map(([k, m]: [string, { source: string; where: string }]) => [k, m.source, m.where]).sort(),
			[
				['./public/uploads/avatar.png', 'local', 'content/authors/an-author.md › avatar'],
				['./public/uploads/hero.png', 'local', 'content/posts/first-post.mdx › heroImg'],
				['./public/uploads/wall.png', 'local', 'content/posts/first-post.mdx › _body, line 14'],
			],
		);
		assert.equal(JSON.parse(texts.get('content/authors/an-author.json')!).avatar.key, './public/uploads/avatar.png', "until the map has its key, the image's own");
	});

	test("the files are already in the editor's saved form", () => {
		const { texts } = run();
		const blocks = {
			text: { component: 'x', fields: { body: richTextField({ headings: ['h2', 'h3'] }) } },
			image: { component: 'x', fields: { image: media({ only: 'image' }), caption: text() } },
			code: { component: 'x', fields: { code: text({ multiline: true }), language: text() } },
			quote: { component: 'x', fields: { body: richTextField({ headings: [] }) } },
			table: { component: 'x', fields: { header: list(richTextField({ headings: [] })), rows: list({ cells: list(richTextField({ headings: [] })) }) } },
			'block-quote': { component: 'x', fields: { children: richTextField(), authorName: text() } },
			callout: { component: 'x', fields: { tone: select({ options: ['info', 'warning'] }), text: text() } },
		};
		const site = { blocks } as unknown as Parameters<typeof savedForm>[2];
		const posts = { kind: 'sections', fields: { heroImg: media({ only: 'image' }), excerpt: richTextField(), author: reference({ to: 'authors' }), date: date() } } as Parameters<typeof savedForm>[1];
		for (const rel of ['content/posts/first-post.json', 'content/posts/second-post.json']) assert.equal(savedForm(texts.get(rel)!, posts, site), texts.get(rel), rel);
	});

	test('the scaffold makes the collection a section builder with the body blocks, and declares each', () => {
		const config = scaffoldConfig(run().read);
		assert.match(config, /posts: \{\n\t\t\tlabel: "Blog Posts",\n\t\t\tkind: 'sections',\n\t\t\tfolder: "content\/posts",\n\t\t\turlBase: "\/posts\/",\n\t\t\tblocks: \["text","image","code","quote","table","block-quote","callout"\],\n\t\t\tfields: \{\n\t\t\t\theroImg: media/);
		assert.match(config, /pages: \{[^}]*blocks: \["hero","content"\]/, "the pages offer only Tina's page templates");
		assert.match(config, /notes: \{\n\t\t\tlabel: "Notes",\n\t\t\tkind: 'fields',[\s\S]*?body: richText\(\{ headings: \["h2","h3"\], links: true, label: "Body" \}\)/);
		assert.match(config, /\t\ttable: \{\n\t\t\tlabel: "Table",\n\t\t\tcomponent: "src\/blocks\/Table\.astro",\n\t\t\tfields: \{\n\t\t\t\theader: list\(richText\(\{ headings: \[\], links: true, label: "Heading cell" \}\), \{ label: "Header row" \}\),/);
		assert.match(config, /code: text\(\{ multiline: true, label: "Code" \}\)/);
		assert.match(config, /"block-quote": \{\n\t\t\tlabel: "Block quote",\n\t\t\tcomponent: "src\/blocks\/BlockQuote\.astro",\n\t\t\tfields: \{\n\t\t\t\tchildren: richText/);
	});

	test("a body block's key that is one of Tina's templates must be renamed in the adapt table", () => {
		const clash = structuredClone(starterSchema);
		(clash.collections.find((c) => c.name === 'page')!.fields[1] as { templates: unknown[] }).templates.push({ name: 'image', label: 'Image', fields: [{ type: 'image', name: 'src', label: 'src' }] });
		assert.throws(() => convertAll({ from: root, schema: clash, keys: KEYS, parseYaml: yamlParse }), /The body block "image" \(image\) is also Tina's template "image": give the body's another key in SITE\.bodyBlocks/);
		const renamed = { ...SITE, bodyBlocks: { ...SITE.bodyBlocks, image: 'picture' } };
		const { docs } = convertAll({ from: root, schema: clash, keys: KEYS, parseYaml: yamlParse, site: renamed });
		assert.equal(JSON.parse(renderDocs(docs).get('content/posts/first-post.json')!).blocks[1].type, 'picture');
	});

	test('an image on another site is a named warning, unless --fetch-images (or the map has it)', () => {
		const root3 = mkdtempSync(join(tmpdir(), 'tina-remote-'));
		try {
			const schema = { collections: [{ name: 'post', path: 'content/posts', format: 'md', fields: [{ type: 'string', name: 'title', isTitle: true }, { type: 'image', name: 'cover' }, { type: 'rich-text', name: 'body', isBody: true }] }] };
			mkdirSync(join(root3, 'content/posts'), { recursive: true });
			writeFileSync(join(root3, 'content/posts/p.md'), '---\ntitle: P\ncover: https://cdn.example.com/x/cover.jpg\n---\n\nText.\n');
			const off = convertAll({ from: root3, schema, parseYaml: yamlParse });
			assert.equal(JSON.parse(renderDocs(off.docs).get('content/posts/p.json')!).cover, undefined);
			assert.ok(off.conv.warnings.includes('content/posts/p.md › cover: "https://cdn.example.com/x/cover.jpg" is an image on another site, so it\'s left out: run with --fetch-images to fetch it into the site\'s media'));
			assert.equal(off.conv.media.size, 0, 'nothing to fetch');
			const on = convertAll({ from: root3, schema, parseYaml: yamlParse, fetchImages: true });
			assert.equal(on.conv.media.get('https://cdn.example.com/x/cover.jpg')?.source, 'remote');
			const mapped = convertAll({ from: root3, schema, parseYaml: yamlParse, keys: { 'https://cdn.example.com/x/cover.jpg': { key: 'uploads/0123456789ab/cover.jpg', w: 4, h: 3 } } });
			assert.deepEqual(JSON.parse(renderDocs(mapped.docs).get('content/posts/p.json')!).cover, { key: 'uploads/0123456789ab/cover.jpg', alt: '', decorative: true, w: 4, h: 3 }, 'the map answers without the flag');
		} finally {
			rmSync(root3, { recursive: true, force: true });
		}
	});
});

describe('resolveOutside: keyed by their bytes, uploaded with media.mjs (against fakes)', () => {
	const root = mkdtempSync(join(tmpdir(), 'tina-outside-'));
	after(() => rmSync(root, { recursive: true, force: true }));
	const A = png(640, 480, 9);
	const REMOTE = png(300, 200, 10);
	mkdirSync(join(root, 'public/uploads'), { recursive: true });
	writeFileSync(join(root, 'public/uploads/Photo One.png'), A);
	writeFileSync(join(root, 'public/uploads/not-an-image.png'), '%PDF-1.7');
	const A_KEY = `uploads/${hex12(A)}/photo-one.png`;
	const R_KEY = `uploads/${hex12(REMOTE)}/cover.png`;
	const URL_R = 'https://cdn.example.com/cover.png';
	const media = () =>
		new Map<string, Record<string, unknown>>([
			['./public/uploads/Photo One.png', { kind: 'image', name: 'Photo One.png', where: 'content/posts/a.md › cover', source: 'local', file: join(root, 'public/uploads/Photo One.png') }],
			[URL_R, { kind: 'image', name: 'cover.png', where: 'content/posts/a.md › _body, line 3', source: 'remote' }],
			['uploads/bucket.jpg', { kind: 'image', name: 'bucket.jpg', where: 'content/posts/a.md › other' }],
		]);
	/** The other site, faked: the one URL answers the bytes. */
	const fetcher = async (url: string) => (url === URL_R ? { bytes: REMOTE } : { problem: 'answered 404' });
	const CREDS = { S3_ENDPOINT: 'https://s3.test', S3_REGION: 'auto', S3_BUCKET: 'site-media', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'secret' };

	/** The site's own bucket behind fetch, as importImage talks to it: a listing by prefix, a HEAD, a PUT. Nothing else is answered. */
	const withBucket = async (objects: Map<string, Uint8Array>, go: (calls: string[]) => Promise<void>) => {
		const calls: string[] = [];
		const real = globalThis.fetch;
		globalThis.fetch = (async (url: string, init: { method?: string; body?: Uint8Array } = {}) => {
			const u = new URL(url);
			assert.equal(u.host, 's3.test', 'only the fake bucket is reached');
			const method = init.method ?? 'GET';
			const key = decodeURIComponent(u.pathname.replace(/^\/site-media\/?/, ''));
			calls.push(`${method} ${key || `?prefix=${u.searchParams.get('prefix')}`}`);
			if (method === 'GET' && !key) {
				const prefix = u.searchParams.get('prefix') ?? '';
				const found = [...objects.keys()].filter((k) => k.startsWith(prefix)).slice(0, 1);
				return new Response(`<ListBucketResult>${found.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`, { status: 200 });
			}
			if (method === 'PUT') {
				objects.set(key, init.body!);
				return new Response('', { status: 200 });
			}
			if (method === 'HEAD') return new Response(null, { status: objects.has(key) ? 200 : 404 });
			throw new Error(`unexpected ${method} ${url}`);
		}) as typeof fetch;
		try {
			await go(calls);
		} finally {
			globalThis.fetch = real;
		}
	};

	test('without a target: the checkout\'s file is keyed from disk and the fetched one by its bytes; nothing is uploaded, and the bucket\'s keys are left to resolveKeys', async () => {
		const map: Record<string, { key: string; w?: number; h?: number }> = {};
		const r = await resolveOutside(media(), map, TOOLS, { fetchImages: true, fetcher });
		assert.deepEqual(r, { learned: ['./public/uploads/Photo One.png', URL_R], rekeyed: [], unreadable: [], uploaded: [], existed: [], unchecked: [] });
		assert.deepEqual(map, { './public/uploads/Photo One.png': { key: A_KEY, w: 640, h: 480 }, [URL_R]: { key: R_KEY, w: 300, h: 200 } });
	});

	test('with the site\'s bucket: each is uploaded once, by media.mjs\'s importImage; a second run finds them there and writes nothing', async () => {
		const objects = new Map<string, Uint8Array>();
		const map: Record<string, { key: string; w?: number; h?: number }> = {};
		await withBucket(objects, async (calls) => {
			const r = await resolveOutside(media(), map, TOOLS, { target: { creds: CREDS }, fetchImages: true, fetcher });
			assert.deepEqual([r.uploaded, r.existed], [[A_KEY, R_KEY], []]);
			assert.deepEqual(calls.filter((c) => c.startsWith('PUT')).sort(), [`PUT ${A_KEY}`, `PUT ${R_KEY}`]);
			assert.ok(!calls.some((c) => c.includes('bucket.jpg')), "the media bucket's own keys aren't touched here");
		});
		assert.deepEqual(objects.get(A_KEY), A);
		await withBucket(objects, async (calls) => {
			const r = await resolveOutside(media(), map, TOOLS, { target: { creds: CREDS }, fetchImages: false, fetcher });
			assert.deepEqual([r.uploaded, r.existed, r.unchecked], [[], [A_KEY], [URL_R]], 'the fetched one, without the flag, is named as not checked');
			assert.ok(!calls.some((c) => c.startsWith('PUT')), 'nothing written');
		});
	});

	test('bytes the site already holds under another name: that key is the answer, and it stands on a run with no target', async () => {
		const objects = new Map<string, Uint8Array>([[`uploads/${hex12(A)}/older-name.png`, A]]);
		const map: Record<string, { key: string; w?: number; h?: number }> = {};
		await withBucket(objects, async () => {
			const r = await resolveOutside(new Map([[...media()][0]!]), map, TOOLS, { target: { creds: CREDS } });
			assert.deepEqual(r.existed, [`uploads/${hex12(A)}/older-name.png`]);
		});
		assert.equal(map['./public/uploads/Photo One.png']!.key, `uploads/${hex12(A)}/older-name.png`);
		const again = await resolveOutside(new Map([[...media()][0]!]), map, TOOLS, {});
		assert.deepEqual([again.learned, again.rekeyed], [[], []]);
		assert.equal(map['./public/uploads/Photo One.png']!.key, `uploads/${hex12(A)}/older-name.png`, 'the same bytes keep the key');
	});

	test('a file changed in Tina gets the key of its new bytes', async () => {
		const map: Record<string, { key: string; w?: number; h?: number }> = { './public/uploads/Photo One.png': { key: 'uploads/0123456789ab/photo-one.png', w: 1, h: 1 } };
		const r = await resolveOutside(new Map([[...media()][0]!]), map, TOOLS, {});
		assert.deepEqual(r.rekeyed, ['./public/uploads/Photo One.png']);
		assert.equal(map['./public/uploads/Photo One.png']!.key, A_KEY);
	});

	test("on CaraCMS Cloud: the upload goes through the cloud's media API", async () => {
		const cloud = { key: 'site-key', url: 'https://cloud.test' };
		const calls: string[] = [];
		const real = globalThis.fetch;
		globalThis.fetch = (async (url: string, init: { method?: string; body?: string } = {}) => {
			const u = new URL(url);
			calls.push(`${init.method ?? 'GET'} ${u.host}${u.pathname}`);
			if (u.host === 'cloud.test' && u.pathname === '/v1/media/list') return Response.json({ objects: [] });
			if (u.host === 'cloud.test' && u.pathname === '/v1/media/upload-url') {
				const body = JSON.parse(init.body!) as { key: string; sha256: string };
				assert.equal(body.key, A_KEY);
				return Response.json({ url: 'https://storage.cloud.test/put', headers: { 'content-type': 'image/png' } });
			}
			if (u.host === 'storage.cloud.test') return new Response(null, { status: 200 });
			throw new Error(`unexpected ${url}`);
		}) as typeof fetch;
		try {
			const map = {};
			const r = await resolveOutside(new Map([[...media()][0]!]), map, TOOLS, { target: { cloud } });
			assert.deepEqual(r.uploaded, [A_KEY]);
			assert.deepEqual(calls, ['GET cloud.test/v1/media/list', 'POST cloud.test/v1/media/upload-url', 'PUT storage.cloud.test/put']);
		} finally {
			globalThis.fetch = real;
		}
	});

	test("what can't be read, or isn't an image the library takes, is unreadable by name, and nothing is uploaded", async () => {
		const bad = new Map<string, Record<string, unknown>>([
			['./public/uploads/not-an-image.png', { kind: 'image', name: 'not-an-image.png', where: 'w', source: 'local', file: join(root, 'public/uploads/not-an-image.png') }],
			['https://cdn.example.com/gone.png', { kind: 'image', name: 'gone.png', where: 'w', source: 'remote' }],
		]);
		const objects = new Map<string, Uint8Array>();
		await withBucket(objects, async (calls) => {
			const r = await resolveOutside(bad, {}, TOOLS, { target: { creds: CREDS }, fetchImages: true, fetcher });
			assert.deepEqual(r.unreadable.map((u: { key: string }) => u.key), ['./public/uploads/not-an-image.png', 'https://cdn.example.com/gone.png']);
			assert.match(r.unreadable[0]!.why, /isn't an image the library can take|This is/);
			assert.equal(r.unreadable[1]!.why, 'answered 404');
			assert.deepEqual(calls, [], 'no upload while anything is unreadable');
		});
	});
});
