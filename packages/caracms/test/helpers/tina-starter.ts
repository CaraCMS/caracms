/**
 * A small Tina checkout in the shape of Tina's own starters, written by hand (no outside repo
 * is cloned or run): its generated schema (`tina/__generated__/_schema.json`, with the media
 * config Tina writes there), Markdown and MDX documents with YAML frontmatter and a body
 * (`isBody`), a page built from templates, and images under `public/uploads/` (repo-based
 * media, served at `/uploads/…`). For the caracms-tina script's tests (tina-markdown.test.ts,
 * m9-tina-script.slow.test.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A PNG's headers (caracms's sniffer reads no pixels): `salt` makes other bytes of the same size. */
export const png = (w: number, h: number, salt = 0) => {
	const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
	return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), ...Buffer.from('IHDR'), ...u32(w), ...u32(h), 8, 6, 0, 0, 0, ...u32(salt), ...u32(0), ...Buffer.from('IEND'), ...u32(0)]);
};

const str = (name: string, extra: Record<string, unknown> = {}) => ({ type: 'string', name, label: name, ...extra });

/** The starter's schema, as `tinacms build` writes it into `tina/__generated__/_schema.json`. */
export const starterSchema = {
	version: { fullVersion: '2.0.0', major: '2', minor: '0', patch: '0' },
	meta: { flags: [] },
	config: { media: { tina: { publicFolder: 'public', mediaRoot: 'uploads' } } },
	collections: [
		{
			name: 'post',
			label: 'Blog Posts',
			path: 'content/posts',
			format: 'mdx',
			fields: [
				str('title', { label: 'Title', isTitle: true, required: true }),
				{ type: 'image', name: 'heroImg', label: 'Hero image' },
				{ type: 'rich-text', name: 'excerpt', label: 'Excerpt' },
				{ type: 'reference', name: 'author', label: 'Author', collections: ['author'] },
				{ type: 'datetime', name: 'date', label: 'Posted' },
				{
					type: 'rich-text',
					name: '_body',
					label: 'Body',
					isBody: true,
					templates: [
						{ name: 'BlockQuote', label: 'Block quote', fields: [{ type: 'rich-text', name: 'children', label: 'Quote' }, str('authorName', { label: 'Author' })] },
						{ name: 'Callout', label: 'Callout', fields: [str('tone', { label: 'Tone', options: ['info', 'warning'] }), str('text', { label: 'Text' })] },
					],
				},
			],
		},
		{
			name: 'author',
			label: 'Authors',
			path: 'content/authors',
			format: 'md',
			fields: [str('name', { label: 'Name', isTitle: true, required: true }), { type: 'image', name: 'avatar', label: 'Avatar' }],
		},
		{
			name: 'note',
			label: 'Notes',
			path: 'content/notes',
			format: 'md',
			fields: [str('title', { label: 'Title', isTitle: true, required: true }), { type: 'rich-text', name: 'body', label: 'Body', isBody: true }],
		},
		{
			name: 'page',
			label: 'Pages',
			path: 'content/pages',
			format: 'mdx',
			fields: [
				str('title', { label: 'Title', isTitle: true }),
				{
					type: 'object',
					list: true,
					name: 'blocks',
					label: 'Sections',
					templates: [
						{ name: 'hero', label: 'Hero', fields: [str('tagline', { label: 'Tagline' }), str('headline', { label: 'Headline' }), { type: 'image', name: 'image', label: 'Image' }, str('imageAlt', { label: 'Image alt' })] },
						{ name: 'content', label: 'Content', fields: [{ type: 'rich-text', name: 'body', label: 'Body' }] },
					],
				},
			],
		},
	],
};

/** A post with a body richer than rich text: an image, a code block, a quote, a table, MDX components (two declared, one not), an h4, a divider. */
export const RICH_POST = `---
title: A first post
heroImg: /uploads/hero.png
excerpt: |
  The **short** version.
author: content/authors/an-author.md
date: 2026-03-04T23:30:00.000Z
---

import { Chart } from '../components/chart'

The opening paragraph, with a [link](https://example.com/more).

![A harbour wall at dusk](/uploads/wall.png "The wall, from the pier")

## Some code

\`\`\`js
const answer = 42;
\`\`\`

> A plain quote,
> over two lines.

| Size | Price |
| --- | --- |
| Small | 1 |
| Large | 2 |

<BlockQuote authorName="A reader">
  Words **worth** keeping.
</BlockQuote>

<Callout tone="warning" text="Mind the step." />

<Chart points={data} />

#### A small heading

---

The last paragraph.
`;

/** A post whose body rich text holds on its own: in the same collection, so it takes the collection's blocks too. */
export const PLAIN_POST = `---
title: A second post
author: content/authors/an-author.md
date: 2026-05-01
---

Just **words**, and a list:

- one
- two
`;

/** Write the starter checkout into `root`. */
export function writeStarter(root: string) {
	const put = (rel: string, data: string | Uint8Array) => {
		mkdirSync(join(root, rel, '..'), { recursive: true });
		writeFileSync(join(root, rel), data);
	};
	put('tina/__generated__/_schema.json', JSON.stringify(starterSchema, null, 2));
	put('content/posts/first-post.mdx', RICH_POST);
	put('content/posts/second-post.mdx', PLAIN_POST);
	// Tina's other frontmatter formats: named and skipped.
	put('content/posts/toml-post.mdx', '+++\ntitle = "A TOML post"\n+++\n\nBody.\n');
	put('content/posts/json-post.mdx', '---json\n{ "title": "A JSON post" }\n---\n\nBody.\n');
	put('content/authors/an-author.md', '---\nname: An author\navatar: /uploads/avatar.png\n---\n');
	put('content/notes/a-note.md', '---\ntitle: A note\n---\n\nA note with *italics* and a [link](https://example.com/about).\n\n## Later\n\n1. first\n2. second\n');
	put(
		'content/pages/home.mdx',
		'---\ntitle: Home\nblocks:\n  - _template: hero\n    tagline: Welcome\n    headline: The site\n    image: /uploads/hero.png\n    imageAlt: A wide view\n  - _template: content\n    body: |\n      Some **content**.\n---\n',
	);
	put('public/uploads/hero.png', png(1600, 900, 1));
	put('public/uploads/wall.png', png(800, 600, 2));
	put('public/uploads/avatar.png', png(200, 200, 3));
}
