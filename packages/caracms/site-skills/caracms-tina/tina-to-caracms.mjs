#!/usr/bin/env node
/**
 * Tina → caracms: the content conversion (the reference script of the caracms-tina skill).
 *
 * Copy this file into the site's own `scripts/`, adapt the table under "ADAPT HERE", and
 * run it from the site's root against a **built** checkout of the Tina site's `main`:
 *
 *   node scripts/tina-to-caracms.mjs --from <a built Tina checkout> [--to .]
 *        [--recipients <address>] [--fetch-images] [--scaffold-config [--force]]
 *
 * It works on any Tina site whose generated schema it can read: content kept as JSON (a Tina
 * template site), as Markdown or MDX with YAML frontmatter (Tina's starters), or as YAML.
 *
 * - `--from` must hold the content folders the schema names and
 *   `tina/__generated__/_schema.json` (Tina generates the schema when the site builds:
 *   `tinacms build`, `pnpm build:local` on a template site, or the site's own build).
 * - `--to` is the caracms site's root (default: the current directory). It needs caracms
 *   installed: the script borrows the package's upload key rule, image sniffer, S3 signer and
 *   media upload (bin/media.mjs), and its YAML parser (`yaml`, a dependency of the package).
 * - `--fetch-images`: an image on another site (an `http(s)` URL that isn't the media bucket,
 *   such as Tina Cloud's or Cloudinary's) is fetched, keyed by its bytes and uploaded with the
 *   site's own images. Off by default: without it such an image is left out, with a warning
 *   naming it (an image the key map already has is used from the map).
 * - `--recipients <address>`: every form's recipients in Site Settings become this one
 *   address. For a branch environment whose test submissions mustn't reach the client.
 *   The run at the switch leaves it out.
 * - `--scaffold-config`: also write a starting `caracms.config.ts` from Tina's schema, with
 *   Tina's labels and help, over `caracms init`'s starting config. It refuses any other
 *   existing config unless `--force`. Do it once: after that the config and the block
 *   components are the site's own, hand-maintained, and a normal run never touches them.
 *   A collection whose template has a page at its base (`pages/products.json` for a `products`
 *   collection) is held by that page only if the adapt table `SITE.holders` says so
 *   (`products: 'products'`): then the scaffold writes `heldBy: 'pages'` in place of `urlBase`,
 *   and every run writes `"holds": "products"` on the page. Not in the table: the collection
 *   keeps `urlBase: '/products/'` (a prefix in code), and the script only prints a hint line
 *   for each sections collection that has a same-named page, saying what to add.
 *
 * Markdown and MDX documents: the YAML frontmatter is the document's fields, the body is the
 * collection's `isBody` rich-text field. A file with TOML or JSON frontmatter is named in a
 * warning and skipped. A body holding only what caracms's rich text holds (paragraphs, h2/h3,
 * lists, bold, italic, links, line breaks) stays one `richText()` field. When any document of
 * the collection holds more (an image, a code block, a block quote, a table, or an MDX
 * component Tina's schema declares for the body), the whole collection's body becomes a list
 * of blocks instead: the collection is a section builder whose blocks are the body's `text`,
 * `image`, `code`, `quote` and `table` (the adapt table's `bodyBlocks`) and a block per MDX
 * component in Tina's schema. One rule per collection, so every document has one shape. What
 * neither can hold (an h4, a nested list, an MDX component the schema doesn't declare, raw
 * HTML, an import line) is a warning naming the file and the line; nothing goes silently.
 *
 * Images, wherever they are: the media bucket (an imgproxy or `s3://` URL: copied within the
 * bucket, below), a file in the Tina checkout (a site path such as `/uploads/a.jpg` under its
 * public folder, `media.tina.publicFolder` in Tina's config, or a path relative to the
 * document), or another site (`--fetch-images`). A file or fetched image is keyed by its
 * bytes (the upload route's rule) and uploaded into the site's media: its CaraCMS Cloud folder
 * with `CARACMS_CLOUD_KEY`, else its own bucket with `S3_*`. Without either, the content is
 * still written with the keys and the run says the images aren't uploaded yet.
 *
 * WHAT IT OWNS: `content/`, nothing else. Each run deletes `content/` and writes it again
 * from Tina's files, so the same input gives byte-identical output, and a run on newer
 * Tina content leaves nothing of an older run behind. Files are laid out the way the
 * editor saves them (two-space JSON, a media value on one line, rich text one block per
 * line, a list of strings on one line), so `caracms validate` finds nothing to reformat.
 * Beside `content/` it only ever adds to three things:
 *   - `scripts/tina-media-keys.json`, the key map (commit it): each Tina bucket key the
 *     content uses (an image, or a file link's object) → its caracms key, with an image's
 *     `w`/`h`, and the ETag and size its bytes were read at. It's read first; a key missing
 *     from it is read from the bucket once and the file is rewritten, sorted. Tina replaces a
 *     file in place under the same key, so a run with S3_* settings HEADs each mapped key:
 *     when its ETag or size moved (or the entry has none yet), the bytes are read and hashed
 *     again, and a new hash gets a new caracms key and copy. With every key in the map and no
 *     S3_* settings, a run needs no bucket at all (and can't see a replaced file);
 *   - the media bucket: each object is copied to its caracms key,
 *     `uploads/<first 12 hex of the bytes' SHA-256>/<slugified name>.<ext>` (the upload
 *     route's shape, the only one `caracms media push` and the cloud take). A copy is
 *     skipped when its key exists; nothing is ever deleted or overwritten. A run with S3_*
 *     settings checks every copy is there. A key the content uses whose bytes can't be read
 *     (missing from the bucket, or no S3_* settings and not in the map) fails the run, named,
 *     and nothing is written;
 *   - the site's media (CaraCMS Cloud or its own bucket): each image from the Tina checkout's
 *     files, or fetched, uploaded as `caracms media import` would (nothing is written when
 *     something is already under its `uploads/<hash>/`). Their key map entries are named by
 *     where they came from: `./<path in the checkout>` for a file, the URL for a fetched one.
 *
 * What the adapt table adds on every run, so a re-run at the switch keeps it: shared blocks
 * (`content/shared/`, moved out of Site Settings or holding words the Tina site's code drew),
 * Site Settings › Forms words (`formWords`), and `redirects` (each old `/files/<name>` to its
 * new file address, and the table's own). `--scaffold-config` also writes the config's
 * `forms` from the Tina site's forms config, each field with its on-page label.
 *
 * How each Tina field kind maps: `field-kinds.md` beside this script (the skill's mapping
 * table). Everything is driven by Tina's schema; nothing below is written per block.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ── ADAPT HERE: the site's own choices (everything below this table is generic) ──────────

/**
 * @typedef {object} SharedField One field of a shared block, in the block's order:
 *   `{ from: '<Site Settings path>' }` moves a Site Settings field into the block (its value and,
 *   in a scaffolded config, its field), out of Site Settings;
 *   `{ text: '<words>', label?, help?, lines?, multiline? }` is a word the Tina site had in its
 *   code, now a text field holding it;
 *   `{ link: { label: '<words>', href?: '<address>', hrefFrom?: '<Site Settings path>' }, label?, help? }`
 *   is a link whose words were code and whose address was code or a Site Settings field (moved).
 * @typedef {object} SharedBlock A shared block the Tina site drew from Site Settings or its code.
 * @property {string} title The shared block's title in the editor.
 * @property {string} type Its block key (the config's `blocks`).
 * @property {string} [label] The block's label in a scaffolded config (default: `title`).
 * @property {string} [slot] `header` or `footer`: a frame slot, and this block is its default.
 * @property {Record<string, SharedField>} fields
 * @typedef {object} SiteTable
 * @property {Record<string, string>} blockRenames
 * @property {Record<string, unknown>} fieldDefaults
 * @property {string[]} addressFields
 * @property {string[]} headingFields
 * @property {string[]} docTitleAlt
 * @property {{ pattern: RegExp, sourceKey: (name: string) => string }} fileLinks
 * @property {string} homeFile
 * @property {Record<string, string>} holders
 * @property {Record<string, SharedBlock>} shared
 * @property {Record<string, unknown>} formWords
 * @property {{ from: string, to: string }[]} redirects
 * @property {{ file: string, export: string } | null} formsConfig
 * @property {string} [settings]
 * @property {string | null} [publicFolder]
 * @property {string} [timeZone]
 * @property {{ text?: string, image?: string, code?: string, quote?: string, table?: string }} [bodyBlocks]
 */

/** @type {SiteTable} */
export const SITE = {
	/** Tina template → caracms block key, where it differs from the camelCase → kebab-case rule (`textMedia` → `text-media`). The approved block table. */
	blockRenames: {
		// features: 'steps',
	},
	/**
	 * Values Tina's files leave out but the site's mapper code reads as set (the trial's
	 * TOGGLE_DEFAULT_ON, a per-block background default that isn't the first option).
	 * By schema path: `blocks.<template>.<field>`, `<collection>.<field>`, `siteSettings.<field>`,
	 * nested with dots. Filled into the content when blank, and the select's or toggle's
	 * `default` in a scaffolded config.
	 */
	fieldDefaults: {
		// 'blocks.textMedia.background': 'light',
		// 'jobs.live': true,
	},
	/** Strings that are an address with no words (`link({ addressOnly: true })`), by schema path. A string named `href` always is. */
	addressFields: [
		// 'siteSettings.socials.instagram',
	],
	/** Text fields, by name, whose text is a heading (`heading: true`: it may hold the page's h1). Scaffold only. */
	headingFields: ['heading'],
	/** Images with no `…Alt` sibling that take the document's title as their alt (a client's logo is its name), by schema path. Others are decorative. */
	docTitleAlt: [
		// 'clientLogos.logo',
	],
	/** A file link the Tina site serves itself (`/files/<name>`), and the bucket key it serves it from. */
	fileLinks: { pattern: /^\/files\/([^/?#]+)$/, sourceKey: (name) => `uploads/${name}` },
	/** Tina's home page file (it becomes `index`). */
	homeFile: 'home',
	/**
	 * The collections held by a page (collection key → page file name, without `.json`):
	 * this table is the only source, with no default from names (`products: 'products'`,
	 * `posts: 'blog'`). The scaffold's `heldBy` and every run's `"holds"` both come from it, so
	 * a site ported without an entry is never given a `holds` its config doesn't expect.
	 * The script suggests candidates: a sections collection with a same-named page that isn't
	 * listed here is printed as a line saying what to add.
	 */
	holders: {
		// posts: 'blog',
	},
	/**
	 * Shared blocks (`content/shared/<name>.json`), written on every run: what the Tina site kept
	 * in Site Settings but is one piece's own (a header's menu, a footer's columns), and the words
	 * its code drew that an editor could want to change (each a field holding the code's words).
	 * Moved Site Settings fields leave Site Settings (a group left with nothing goes too).
	 */
	shared: {
		// footer: {
		// 	title: 'Footer',
		// 	type: 'site-footer',
		// 	slot: 'footer',
		// 	fields: {
		// 		columns: { from: 'footer.columns' },
		// 		privacyLink: { link: { label: 'Privacy policy', hrefFrom: 'newsletter.privacyLink' } },
		// 		contactHeading: { text: 'Contact', help: 'Email and phone.' },
		// 	},
		// },
	},
	/**
	 * Site Settings › Forms (`formWords`): only the words the Tina site's code said differently
	 * from caracms's defaults, by form id, in caracms's shape
	 * (`{ fields: { <name>: { label, placeholder, help, error } }, submit, sending, sent: { heading, line }, failed, choose }`).
	 */
	formWords: {
		// contact: { submit: 'Send a message', sent: { line: "Thanks, we'll be in touch." } },
	},
	/**
	 * Redirects for addresses the Tina site served that caracms doesn't, besides each file link's
	 * (written for you). The template's sitemap is `/sitemap-index.xml` (@astrojs/sitemap);
	 * caracms's is `/sitemap.xml`.
	 */
	redirects: [{ from: '/sitemap-index.xml', to: '/sitemap.xml' }],
	/** The Tina site's forms config (the template's `forms.config.mjs`, its `FORMS`), read by `--scaffold-config` for the config's `forms` (null: none). */
	formsConfig: { file: 'forms.config.mjs', export: 'FORMS' },
	/**
	 * The Tina collection (its `name`) that becomes Site Settings. A template site's is
	 * `siteSettings`; a starter's site-wide collection is often `global` (its one file's fields
	 * become Site Settings' fields). A schema with no collection of this name has no Site Settings
	 * file, and caracms starts it empty.
	 */
	settings: 'siteSettings',
	/**
	 * The folder in the Tina checkout that the site serves at `/` (Tina's
	 * `media.tina.publicFolder`), where an image such as `/uploads/a.jpg` is read from. Null: from
	 * Tina's generated schema when it carries the media config, else `public`.
	 */
	publicFolder: null,
	/**
	 * The time zone Tina's editors picked dates in. A Tina `datetime` is stored as an instant
	 * (`2026-01-01T23:00:00.000Z`); caracms's `date()` holds a day, so it becomes the day it was in
	 * this zone. Use the site's own zone (a template site's `SITE_TIMEZONE`).
	 */
	timeZone: 'UTC',
	/**
	 * A rich body's blocks (a collection whose Markdown bodies hold more than rich text), by
	 * role → caracms block key. Rename one only when the key is already one of Tina's templates.
	 */
	bodyBlocks: { text: 'text', image: 'image', code: 'code', quote: 'quote', table: 'table' },
};

// ── The template's conventions (the same in every site made from it) ────────────────────

/** The Site Settings collection: the adapt table's, else the template's. */
const settingsName = (site) => site.settings ?? 'siteSettings';
/** A rich body's block keys when the adapt table has none. */
const DEFAULT_BODY_BLOCKS = { text: 'text', image: 'image', code: 'code', quote: 'quote', table: 'table' };

/** A Markdown document's body, read into nodes (bodyNodes): the value of the collection's `isBody` field until it's converted. */
export class Body {
	constructor(md, { first = 1, mdx = false } = {}) {
		this.md = md;
		this.nodes = bodyNodes(md, { first, mdx });
	}
}
/** Site Settings' fields that are caracms's own keys, not site fields. */
const OWN_SETTINGS = new Set(['formNotifications', 'adminAccess', 'adminBranding', 'defaultSeo', 'googleTag', 'submissionsLink']);
const KEYS_FILE = 'scripts/tina-media-keys.json';

// ── Names ──────────────────────────────────────────────────────────────────────────────

/** camelCase (or anything else) → kebab-case: `jumpLinks` → `jump-links`, `CTA2` → `cta2`. */
export function kebab(name) {
	return String(name)
		.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase();
}

/** A Tina template's caracms block key. */
export const blockKey = (template, site = SITE) => site.blockRenames[template] ?? kebab(template);

/**
 * A Tina-served file link → the bucket key it serves (`sourceKey`) and its name, or null when
 * it isn't one. Its caracms key and address come from the key map once the bytes are read.
 */
export function fileLink(href, site = SITE) {
	if (typeof href !== 'string') return null;
	const m = site.fileLinks.pattern.exec(href);
	if (!m) return null;
	let name;
	try {
		name = decodeURIComponent(m[1]);
	} catch {
		return null;
	}
	if (name.lastIndexOf('.') <= 0) return null;
	return { sourceKey: site.fileLinks.sourceKey(name), name };
}

/** A caracms file key (`uploads/<hash>/<name>.<ext>`) → its address (`/files/<hash>/<name>.<ext>`), as the files route serves it. */
export const fileAddress = (key) => {
	const [, hash, file] = /^uploads\/([0-9a-f]{12})\/(.+)$/.exec(key) ?? [];
	return hash ? `/files/${hash}/${encodeURIComponent(file)}` : null;
};

// ── The field kinds (Tina field → caracms field), from the schema ─────────────────────────

const fieldNames = (f) => (f.fields ?? []).map((g) => g.name);
const optionValues = (f) => f.options.map((o) => (typeof o === 'string' ? o : o.value));
const isImagePair = (f, siblings) => f.type === 'image' && siblings.some((g) => g.name === `${f.name}Alt` && g.type === 'string' && !g.list);
const hasLinkPair = (siblings) => siblings.some((f) => f.name === 'linkLabel' && f.type === 'string') && siblings.some((f) => f.name === 'href' && f.type === 'string');

/**
 * Tina's fields at one level → caracms's, in order: each a spec `{ name, kind, tina, … }`.
 * `at` is the schema path of the level (`blocks.columns.items`). The pairs merge here: an
 * image with its `…Alt` becomes one media field (the alt field goes), and `linkLabel` +
 * `href` become one `link` field where `linkLabel` stood.
 */
export function compileFields(fields, at, site = SITE) {
	const out = [];
	const pair = hasLinkPair(fields);
	for (const f of fields) {
		if (f.type === 'displayOnly' || f.isTitle) continue;
		if (fields.some((g) => isImagePair(g, fields) && f.name === `${g.name}Alt`)) continue;
		if (pair && f.name === 'href') continue;
		if (pair && f.name === 'linkLabel') {
			out.push({ name: 'link', kind: 'link', label: 'Link', pair: true, at: `${at}.link` });
			continue;
		}
		out.push(compileField(f, fields, `${at}.${f.name}`, site));
	}
	return out;
}

/** One Tina field → its spec. */
export function compileField(f, siblings, at, site = SITE) {
	const base = { name: f.name, tina: f, at, label: f.label ?? f.name, help: f.description };
	if (f.type === 'image') {
		// A list of images (a gallery): a list of decorative images, as Tina keeps no alt for them.
		if (f.list) return { ...base, kind: 'list', item: { name: f.name, at, label: base.label, kind: 'media', only: 'image', alt: null, titleAlt: false } };
		const alt = isImagePair(f, siblings) ? `${f.name}Alt` : null;
		return { ...base, kind: 'media', only: 'image', alt, titleAlt: site.docTitleAlt.includes(at) };
	}
	if (f.type === 'object' && !f.list && f.fields?.some((g) => g.name === 'kind') && f.fields?.some((g) => g.name === 'src' && g.type === 'image')) {
		const clips = f.fields.some((g) => g.name === 'playbackId');
		return { ...base, kind: 'media', object: true, only: clips ? undefined : 'image' };
	}
	if (f.type === 'rich-text') {
		const o = f.overrides;
		const headings = o?.headingLevels ? o.headingLevels.map((h) => (typeof h === 'number' ? `h${h}` : String(h))).filter((h) => h === 'h2' || h === 'h3') : ['h2', 'h3'];
		const links = o?.toolbar ? o.toolbar.includes('link') : true;
		// Tina's MDX components for this field (`templates`): a body's become blocks of their own.
		return { ...base, kind: 'richText', headings, links, ...(f.templates?.length ? { templates: f.templates } : {}) };
	}
	if (f.type === 'reference') return { ...base, kind: 'reference', to: f.collections?.[0] };
	if (f.type === 'boolean') return { ...base, kind: 'toggle', default: site.fieldDefaults[at] };
	if (f.type === 'number') return { ...base, kind: 'number' };
	if (f.type === 'datetime') return { ...base, kind: 'date' };
	if (f.type === 'string') {
		if (f.options && f.list) return { ...base, kind: 'list', item: { kind: 'select', options: f.options } };
		if (f.options) return { ...base, kind: 'select', options: f.options, default: site.fieldDefaults[at] };
		if (f.list) return { ...base, kind: 'list', item: { kind: 'text' } };
		if (f.name === 'href' || site.addressFields.includes(at)) return { ...base, kind: 'address' };
		return { ...base, kind: 'text', multiline: f.ui?.component === 'textarea', heading: site.headingFields.includes(f.name) && at.startsWith('blocks.') };
	}
	if (f.type === 'object' && f.list && !f.templates) {
		const names = fieldNames(f).join();
		if (names === 'label,href,style' && f.fields[2].options) return { ...base, kind: 'buttons', styles: optionValues(f.fields[2]) };
		if (names === 'label,href') return { ...base, kind: 'list', item: { kind: 'link' } };
		const inner = compileFields(f.fields, at, site);
		// A list of one-field objects is a list of that field: [{ line: 'a' }] → ['a'].
		if (inner.length === 1 && ['text', 'reference', 'media'].includes(inner[0].kind) && !inner[0].object) return { ...base, kind: 'list', item: inner[0], unwrap: inner[0].name };
		return { ...base, kind: 'list', fields: inner };
	}
	if (f.type === 'object' && !f.list && !f.templates) return { ...base, kind: 'group', fields: compileFields(f.fields, at, site) };
	throw new Error(`${at}: no caracms field for Tina's "${f.type}"${f.list ? ' list' : ''}`);
}

// ── Values ─────────────────────────────────────────────────────────────────────────────

/** An image URL → its bucket key (`uploads/x.jpg`), the part after `s3://<bucket>/`; null when it isn't one. */
export function imageKey(src) {
	if (typeof src !== 'string' || src.trim() === '') return null;
	const m = src.match(/\/plain\/s3:\/\/[^/]+\/([^?#]+)$/) ?? src.match(/^s3:\/\/[^/]+\/([^?#]+)$/);
	if (!m) return null;
	try {
		return decodeURI(m[1]);
	} catch {
		return m[1];
	}
}

/** Tina's inline Markdown → caracms's: Tina's escapes undone (caracms escapes only * [ ] \), its line breaks as `\n`, `_`/`__` as `*`/`**`. */
export function inlineMarkdown(s) {
	return (
		s
			// Tina's two forms of a line break: a trailing backslash, or two spaces.
			.replace(/(?:\\| {2,})\n/g, '\n')
			// Tina escapes punctuation Markdown would read (`Q\&A`, `mailto\:`).
			// Left to right, so an escaped backslash (`\\`) stays one escape.
			.replace(/\\([^\n])/g, (pair, c) => ('*[]\\'.includes(c) ? pair : c))
			.replace(/(^|[^\w\\*])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1**$2**')
			.replace(/(^|[^\w\\*])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1*$2*')
			.trim()
	);
}

/**
 * One Tina rich-text value (Markdown) → caracms's stored rich text: `[{ "p": … }, { "ul": [ … ] }, { "h2": … }]`.
 * `rewriteHref` turns each link's address (a Tina file link becomes a caracms one).
 */
/** @param {unknown} md @param {{ rewriteHref?: (href: string) => string, warn?: (message: string) => void }} [options] */
export function richText(md, { rewriteHref = (h) => h, warn = () => {} } = {}) {
	if (typeof md !== 'string') return [];
	const out = [];
	const links = (s) => s.replace(/\]\(([^)\s]+)\)/g, (_, href) => `](${rewriteHref(href)})`);
	const unit = (s) => links(inlineMarkdown(s));
	// What rich text can't hold is kept as its text, and named once each (a Markdown body that
	// holds these becomes blocks instead: bodyNodes).
	const beyond = new Set();
	for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
		if (FENCE_OPEN.test(line)) beyond.add('a code block');
		else if (/^\s{0,3}>/.test(line)) beyond.add('a block quote');
		else if (TABLE_SEPARATOR.test(line) && line.includes('|')) beyond.add('a table');
		if (INLINE_IMAGE().test(line)) beyond.add('an image');
	}
	for (const what of beyond) warn(`${what} in rich text, which can't hold one, so it's kept as plain text`);
	for (const chunk of md.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
		const lines = chunk.split('\n');
		let para = [];
		let list = null;
		const flushPara = () => {
			const text = unit(para.join('\n'));
			if (text) out.push({ p: text });
			para = [];
		};
		const flushList = () => {
			if (list && list.items.length) out.push({ [list.kind]: list.items });
			list = null;
		};
		for (const line of lines) {
			const bullet = /^(\s*)[*+-]\s+(.*)$/.exec(line);
			const numbered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
			const heading = /^(#{1,6})\s+(.*)$/.exec(line);
			if (heading) {
				flushPara();
				flushList();
				const level = heading[1].length;
				if (level === 2 || level === 3) out.push({ [`h${level}`]: unit(heading[2]) });
				else {
					warn(`an h${level} in rich text, kept as a paragraph`);
					out.push({ p: unit(heading[2]) });
				}
			} else if (bullet || numbered) {
				flushPara();
				const kind = bullet ? 'ul' : 'ol';
				const m = bullet ?? numbered;
				if (m[1].length > 0) warn('a nested list item, flattened into its list (caracms has no nested lists)');
				if (list && list.kind !== kind) flushList();
				list ??= { kind, items: [] };
				const item = unit(m[2]);
				if (item) list.items.push(item);
			} else if (list && /^\s+\S/.test(line)) {
				// A list item's continuation line.
				list.items[list.items.length - 1] = unit(`${list.items[list.items.length - 1]}\n${line.trim()}`);
			} else {
				flushList();
				if (line.trim() !== '' || para.length) para.push(line);
			}
		}
		flushPara();
		flushList();
	}
	return out.filter((b) => {
		const v = Object.values(b)[0];
		return Array.isArray(v) ? v.length > 0 : v !== '';
	});
}

// ── Markdown bodies: what rich text holds, and what becomes a block ─────────────────────

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** An image in Markdown: `![alt](src "title")`. A function, since a global regex keeps its place. */
const INLINE_IMAGE = () => /!\[((?:\\.|[^\]\\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+"((?:\\.|[^"\\])*)")?\s*\)/g;
/** A line that is only an image, perhaps linked: `![alt](src)` or `[![alt](src)](href)`. */
const IMAGE_LINE = /^\s*(\[)?!\[((?:\\.|[^\]\\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+"((?:\\.|[^"\\])*)")?\s*\)(?:\]\(([^)\s]+)\))?\s*$/;
const DIVIDER = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const COMPONENT_OPEN = /^\s*<([A-Z][A-Za-z0-9_.]*)(?=[\s/>]|$)/;
const HTML_OPEN = /^\s*<(?:[a-z][a-z0-9-]*(?=[\s/>]|$)|!--)/;
const unescapeMd = (s) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const short = (s) => {
	const t = String(s).replace(/\s+/g, ' ').trim();
	return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};

/** The index just after a balanced `{…}` (or `[…]`) starting at `i`, skipping strings. */
function balancedEnd(s, i) {
	const open = s[i];
	const close = open === '[' ? ']' : '}';
	let depth = 0;
	for (let k = i; k < s.length; k++) {
		const c = s[k];
		if (c === '"' || c === "'" || c === '`') {
			const end = s.indexOf(c, k + 1);
			k = end < 0 ? s.length : end;
			continue;
		}
		if (c === open || (open === '{' && c === '[') || (open === '[' && c === '{')) depth++;
		else if (c === close || (open === '{' && c === ']') || (open === '[' && c === '}')) depth--;
		if (depth === 0) return k + 1;
	}
	return s.length;
}

/** A JSX attribute's `{…}` expression as a value: a literal, or JSON (keys may be bare); undefined when it's code. */
export function jsxValue(expr) {
	const e = expr.trim();
	if (e === 'true' || e === 'false') return e === 'true';
	if (e === 'null') return null;
	if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
	if (/^`[^`$]*`$/.test(e)) return e.slice(1, -1);
	if (/^'[^'\\]*'$/.test(e)) return e.slice(1, -1);
	for (const text of [e, e.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/'([^'\\]*)'/g, (_, s) => JSON.stringify(s)).replace(/,(\s*[}\]])/g, '$1')]) {
		try {
			return JSON.parse(text);
		} catch {
			// not JSON
		}
	}
	return undefined;
}

/** A JSX opening tag's attributes (the text between its name and its `>`): the values, and what couldn't be read. */
export function jsxAttributes(src) {
	const attrs = {};
	const unread = [];
	let i = 0;
	while (i < src.length) {
		while (i < src.length && /\s/.test(src[i])) i++;
		if (i >= src.length) break;
		if (src[i] === '{') {
			const end = balancedEnd(src, i);
			unread.push(src.slice(i, end));
			i = end;
			continue;
		}
		const m = /^[A-Za-z_$][\w:.$-]*/.exec(src.slice(i));
		if (!m) {
			unread.push(src.slice(i).trim());
			break;
		}
		const name = m[0];
		i += name.length;
		while (i < src.length && /\s/.test(src[i])) i++;
		if (src[i] !== '=') {
			attrs[name] = true;
			continue;
		}
		i++;
		while (i < src.length && /\s/.test(src[i])) i++;
		if (src[i] === '"' || src[i] === "'") {
			const end = src.indexOf(src[i], i + 1);
			attrs[name] = src.slice(i + 1, end < 0 ? src.length : end);
			i = end < 0 ? src.length : end + 1;
		} else if (src[i] === '{') {
			const end = balancedEnd(src, i);
			const value = jsxValue(src.slice(i + 1, end - 1));
			if (value === undefined) unread.push(`${name}=${src.slice(i, end)}`);
			else attrs[name] = value;
			i = end;
		} else {
			unread.push(src.slice(i - name.length - 1).trim());
			break;
		}
	}
	return { attrs, unread };
}

/** The end of a JSX opening tag starting at `i` (at its `<`): `{ end, selfClosing }`, end just past its `>`, or null. */
function tagEnd(s, i) {
	for (let k = i + 1; k < s.length; k++) {
		const c = s[k];
		if (c === '"' || c === "'") {
			const end = s.indexOf(c, k + 1);
			if (end < 0) return null;
			k = end;
		} else if (c === '{') k = balancedEnd(s, k) - 1;
		else if (c === '>') return { end: k + 1, selfClosing: s[k - 1] === '/' };
	}
	return null;
}

/** Split a GFM table row on unescaped pipes, without the outer ones (as the docs kit's Markdown import). */
function cellsOf(row) {
	const cells = [];
	let cur = '';
	const s = row.trim().replace(/^\|/, '');
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\\' && s[i + 1] === '|') {
			cur += '|';
			i++;
		} else if (c === '\\') {
			cur += c + (s[i + 1] ?? '');
			i++;
		} else if (c === '|') {
			cells.push(cur);
			cur = '';
		} else cur += c;
	}
	if (cur.trim() !== '') cells.push(cur);
	return cells.map((c) => c.trim());
}

const dedent = (lines) => {
	const cut = Math.min(...lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)[0].length), Infinity);
	return lines.map((l) => (cut === Infinity ? l : l.slice(cut)));
};

/**
 * A Markdown (or MDX) body → its nodes, in order, each with the line it starts on (`first`
 * is the body's first line in its file, for the warnings):
 * - `{ kind: 'rich', md }`: what rich text holds (paragraphs, headings, lists), for richText();
 * - `{ kind: 'image', src, alt, title }`, `{ kind: 'code', code, lang }`, `{ kind: 'quote', md }`,
 *   `{ kind: 'table', header, rows }`, `{ kind: 'component', name, attrs, unread, children }`:
 *   what only a block holds;
 * - `{ kind: 'drop', what, text }`: what neither holds (a divider, an HTML comment, an MDX
 *   import or expression), named in a warning by the caller;
 * - `{ kind: 'html', text }`: raw HTML, kept as plain text and named.
 * Pure: nothing is converted or warned here.
 */
export function bodyNodes(md, { first = 1, mdx = false } = {}) {
	const lines = typeof md === 'string' ? md.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n') : [];
	const nodes = [];
	let rich = null;
	const flush = () => {
		if (rich && rich.lines.some((l) => l.trim() !== '')) nodes.push({ kind: 'rich', md: rich.lines.join('\n'), line: rich.line });
		rich = null;
	};
	const addRich = (text, n) => {
		rich ??= { lines: [], line: n };
		rich.lines.push(text);
	};
	let i = 0;
	while (i < lines.length) {
		const text = lines[i];
		const n = first + i;
		if (text.trim() === '') {
			if (rich) rich.lines.push('');
			i++;
			continue;
		}
		const fence = FENCE_OPEN.exec(text);
		if (fence) {
			flush();
			const marker = fence[1];
			const closing = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`);
			const code = [];
			i++;
			while (i < lines.length && !closing.test(lines[i])) code.push(lines[i++]);
			i++;
			nodes.push({ kind: 'code', code: code.join('\n'), lang: fence[2] || '', line: n });
			continue;
		}
		if (mdx && /^(import|export)\s/.test(text)) {
			flush();
			const kept = [];
			while (i < lines.length && lines[i].trim() !== '') kept.push(lines[i++]);
			nodes.push({ kind: 'drop', what: `an MDX ${text.startsWith('import') ? 'import' : 'export'} line`, text: kept.join(' '), line: n });
			continue;
		}
		if (mdx && /^\s*\{/.test(text)) {
			flush();
			const rest = lines.slice(i).join('\n');
			const start = rest.indexOf('{');
			const end = balancedEnd(rest, start);
			const used = rest.slice(0, end).split('\n').length;
			nodes.push({ kind: 'drop', what: 'an MDX expression', text: rest.slice(start, end), line: n });
			i += used;
			continue;
		}
		const component = COMPONENT_OPEN.exec(text);
		if (component) {
			flush();
			const name = component[1];
			const rest = lines.slice(i).join('\n');
			const open = rest.indexOf('<');
			const tag = tagEnd(rest, open);
			if (!tag) {
				nodes.push({ kind: 'drop', what: `an MDX component <${name}> whose tag doesn't close`, text, line: n });
				i++;
				continue;
			}
			const { attrs, unread } = jsxAttributes(rest.slice(open + 1 + name.length, tag.selfClosing ? tag.end - 2 : tag.end - 1));
			let end = tag.end;
			let children = '';
			if (!tag.selfClosing) {
				// The matching close, counting the same component opened inside it.
				const re = new RegExp(`<(/?)${name.replace(/\./g, '\\.')}(?=[\\s/>])`, 'g');
				re.lastIndex = tag.end;
				let depth = 1;
				let m;
				let close = -1;
				while ((m = re.exec(rest))) {
					if (m[1]) {
						depth--;
						if (depth === 0) {
							close = m.index;
							break;
						}
					} else if (!tagEnd(rest, m.index)?.selfClosing) depth++;
				}
				if (close < 0) {
					children = rest.slice(tag.end);
					end = rest.length;
				} else {
					children = rest.slice(tag.end, close);
					end = rest.indexOf('>', close) + 1;
				}
			}
			const used = rest.slice(0, end).split('\n').length;
			nodes.push({ kind: 'component', name, attrs, unread, children: dedent(children.replace(/^\n/, '').replace(/\n\s*$/, '').split('\n')).join('\n'), line: n });
			i += used;
			continue;
		}
		if (HTML_OPEN.test(text)) {
			flush();
			if (/^\s*<!--/.test(text)) {
				const kept = [];
				while (i < lines.length) {
					kept.push(lines[i]);
					if (lines[i++].includes('-->')) break;
				}
				nodes.push({ kind: 'drop', what: 'an HTML comment', text: kept.join(' '), line: n });
				continue;
			}
			const kept = [];
			while (i < lines.length && lines[i].trim() !== '') kept.push(lines[i++]);
			const html = kept.join('\n');
			const img = /^\s*<img\b([^>]*)\/?>\s*$/i.exec(html);
			const attr = (name) => img && new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(img[1]);
			if (img && attr('src')) {
				const src = attr('src');
				const alt = attr('alt');
				nodes.push({ kind: 'image', src: src[1] ?? src[2], alt: alt ? (alt[1] ?? alt[2]) : '', title: '', fromHtml: true, line: n });
			} else nodes.push({ kind: 'html', text: html, line: n });
			continue;
		}
		if (/^\s{0,3}>/.test(text)) {
			flush();
			const inner = [];
			while (i < lines.length && /^\s{0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
			nodes.push({ kind: 'quote', md: inner.join('\n'), line: n });
			continue;
		}
		if (text.includes('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes('-')) {
			flush();
			const header = cellsOf(text);
			i += 2;
			const rows = [];
			while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) rows.push(cellsOf(lines[i++]));
			nodes.push({ kind: 'table', header, rows, line: n });
			continue;
		}
		if (DIVIDER.test(text) && !(rich && rich.lines.at(-1)?.trim())) {
			flush();
			nodes.push({ kind: 'drop', what: 'a divider', text, line: n });
			i++;
			continue;
		}
		const whole = IMAGE_LINE.exec(text);
		if (whole) {
			flush();
			nodes.push({ kind: 'image', alt: unescapeMd(whole[2]), src: whole[3], title: whole[4] ? unescapeMd(whole[4]) : '', href: whole[5], line: n });
			i++;
			continue;
		}
		// An image inside a paragraph: the text before it ends the paragraph, the image is its own, the rest goes on.
		const re = INLINE_IMAGE();
		let pos = 0;
		let m;
		let split = false;
		while ((m = re.exec(text))) {
			split = true;
			const before = text.slice(pos, m.index);
			if (before.trim()) addRich(before.trimEnd(), n);
			flush();
			nodes.push({ kind: 'image', alt: unescapeMd(m[1]), src: m[2], title: m[3] ? unescapeMd(m[3]) : '', inline: true, line: n });
			pos = m.index + m[0].length;
		}
		if (split) {
			const after = text.slice(pos);
			if (after.trim()) addRich(after.trimStart(), n);
			i++;
			continue;
		}
		addRich(text, n);
		i++;
	}
	flush();
	return nodes;
}

/** What a body's nodes hold that rich text can't, and only a block can (`templates`: the MDX components Tina's schema declares). */
export function bodyNeeds(nodes, templates = []) {
	const needs = new Set();
	for (const node of nodes) {
		if (node.kind === 'image' || node.kind === 'code' || node.kind === 'quote' || node.kind === 'table') needs.add(node.kind);
		if (node.kind === 'component' && templates.some((t) => t.name === node.name)) needs.add(`<${node.name}>`);
	}
	return needs;
}

/** A media value in caracms's key order (media-value.ts → mediaToJson). */
function imageValue(key, alt, { decorative = false, focal } = {}) {
	const out = { key, alt: decorative ? '' : (alt ?? '') };
	if (decorative) out.decorative = true;
	if (focal) out.focal = focal;
	return out;
}

/**
 * Convert documents, by their compiled specs. One converter per run: it collects the
 * media keys it uses (for the key map) and each file link's old address (for the redirects) as it goes.
 */
/**
 * A "where" label one level down, as `caracms validate` prints one: the file, ` › `, then the
 * path in it (`content/pages/home.json › sections[0].heading`, `content/products/tee.json › shot`).
 */
export const at = (where, key) => (where.includes(' › ') ? `${where}.${key}` : `${where} › ${key}`);

/**
 * Where an image value's bytes are: `{ source: 'bucket', key }` (the media bucket, imageKey),
 * `{ source: 'local', key: './<path in the checkout>', file }` (a file in the Tina checkout: a
 * site path under its public folder, or a path relative to the document; `file` is null when
 * it isn't on disk), `{ source: 'remote', key: <the URL> }` (another site), or `{ problem }`.
 * `doc.file` is the document's own file, for a relative path.
 */
export function imageSource(src, { from = '.', publicFolder = 'public', doc } = {}) {
	if (typeof src !== 'string' || src.trim() === '') return null;
	const s = src.trim();
	const bucket = imageKey(s);
	if (bucket) return { source: 'bucket', key: bucket, name: path.posix.basename(bucket) };
	if (/^data:/i.test(s)) return { problem: "is a data: URL, which caracms's media can't hold" };
	if (/^(https?:)?\/\//i.test(s)) {
		const url = s.startsWith('//') ? `https:${s}` : s;
		let name = 'image';
		try {
			name = decodeURIComponent(path.posix.basename(new URL(url).pathname)) || 'image';
		} catch {
			return { problem: "isn't an address the script can read" };
		}
		return { source: 'remote', key: url, name };
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return { problem: "isn't an image in the media bucket, in the site's files or on another site" };
	let rel = s.replace(/[?#].*$/, '');
	try {
		rel = decodeURI(rel);
	} catch {
		// kept as written
	}
	const root = path.resolve(from);
	const candidates = rel.startsWith('/') ? [path.join(root, publicFolder, rel)] : [doc?.file ? path.resolve(path.dirname(doc.file), rel) : null, path.join(root, publicFolder, rel)].filter(Boolean);
	const inside = candidates.filter((c) => c === root || c.startsWith(`${root}${path.sep}`));
	if (!inside.length) return { problem: 'is outside the Tina checkout' };
	const found = inside.find((c) => existsSync(c) && statSync(c).isFile());
	const file = found ?? inside[0];
	return { source: 'local', key: `./${path.relative(root, file).split(path.sep).join('/')}`, file: found ?? null, name: path.basename(file) };
}

/** A Tina datetime (an instant, or a day) → caracms's day (`2026-10-15`) in `timeZone`, or null when it isn't one. */
export function dayOf(raw, timeZone = 'UTC') {
	if (typeof raw !== 'string') return null;
	const s = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
	if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(s)) return null;
	const when = new Date(s);
	if (Number.isNaN(when.getTime())) return null;
	// en-CA writes a day as 2026-10-15.
	return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(when);
}

export function converter({ collections, keys = {}, site = SITE, from = '.', publicFolder = 'public', fetchImages = false, blocks = new Map() }) {
	const warnings = [];
	/**
	 * Every media key the content uses → `{ kind: 'image' | 'file', name, where, source, file }`,
	 * for the key map: a bucket key (`source` 'bucket' or absent), a file in the checkout
	 * (`'local'`), or another site's URL (`'remote'`).
	 */
	const media = new Map();
	/** Each file link's old address → its Tina key, for the redirects. */
	const fileHrefs = new Map();
	const warn = (where, message) => warnings.push(`${where}: ${message}`);
	const use = (key, kind, name, where, extra = {}) => {
		if (!media.has(key)) media.set(key, { kind, name, where, ...extra });
	};

	/** A Tina file link → its caracms address (the key map's); until the map has it, the link as it was. */
	const rewriteHref = (href, where = '') => {
		const f = fileLink(href, site);
		if (!f) return href;
		use(f.sourceKey, 'file', f.name, where);
		const mapped = keys[f.sourceKey];
		if (!mapped) return href;
		fileHrefs.set(href, f.sourceKey);
		return fileAddress(mapped.key) ?? href;
	};

	/** A reference (`content/products/x.json`) → the document's path in its collection (`x`). */
	const refPath = (value, to, where) => {
		if (typeof value !== 'string' || !value) return undefined;
		const c = collections[to];
		const folder = c ? `${c.tina.path.replace(/\/+$/, '')}/` : '';
		let rel = value.startsWith(folder) ? value.slice(folder.length) : path.posix.basename(value);
		rel = rel.replace(/\.[^./]+$/, '');
		if (c?.sections && rel === site.homeFile) rel = 'index';
		if (!c) warn(where, `a reference to "${value}" in an unknown collection`);
		return rel;
	};

	const image = (src, alt, where, opts, doc) => {
		const found = imageSource(src, { from, publicFolder, doc });
		if (!found) return undefined;
		if (found.problem) {
			warn(where, `"${src}" ${found.problem}, so it's left out`);
			return undefined;
		}
		const { source, key, name } = found;
		if (source === 'local' && !found.file && !keys[key]) {
			warn(where, `"${src}" isn't a file in the Tina checkout (looked for ${key}), so it's left out`);
			return undefined;
		}
		if (source === 'remote' && !keys[key] && !fetchImages) {
			warn(where, `"${src}" is an image on another site, so it's left out: run with --fetch-images to fetch it into the site's media`);
			return undefined;
		}
		use(key, 'image', name, where, source === 'bucket' ? {} : { source, ...(found.file ? { file: found.file } : {}) });
		const mapped = keys[key];
		const value = imageValue(mapped?.key ?? key, alt, opts);
		if (mapped?.w && mapped?.h) Object.assign(value, { w: mapped.w, h: mapped.h });
		return value;
	};

	function value(spec, raw, parent, where, doc) {
		const at = spec.at;
		if (spec.kind === 'link' && spec.pair) {
			const label = parent?.linkLabel ?? '';
			const href = parent?.href ?? '';
			if (!label && !href) return undefined;
			return { label, href: rewriteHref(href, where) };
		}
		if (raw === undefined || raw === null || (raw === '' && spec.kind !== 'text')) {
			const fallback = site.fieldDefaults[at];
			if (fallback !== undefined && (spec.kind === 'select' || spec.kind === 'toggle' || spec.kind === 'text' || spec.kind === 'number')) return fallback;
			if (spec.kind === 'richText' && raw === '') return [];
			return undefined;
		}
		switch (spec.kind) {
			case 'text':
				if (typeof raw !== 'string') warn(where, `expected text, found ${JSON.stringify(raw)}`);
				return raw;
			case 'select': {
				const ok = optionValues({ options: spec.options }).includes(raw);
				if (!ok) {
					warn(where, `"${raw}" isn't one of the options, so it's left out (the field's default applies)`);
					return undefined;
				}
				return raw;
			}
			case 'toggle':
			case 'number':
				return raw;
			case 'date': {
				const day = dayOf(raw, site.timeZone ?? 'UTC');
				if (day === null) warn(where, `"${raw}" isn't a date, so it's left out`);
				return day ?? undefined;
			}
			case 'address':
				return { href: rewriteHref(String(raw), where) };
			case 'richText':
				if (raw instanceof Body) return bodyRich(spec, raw.nodes, where, { builder: !!collections[doc?.collection]?.sections });
				return richText(raw, { rewriteHref: (h) => rewriteHref(h, where), warn: (m) => warn(where, m) });
			case 'reference':
				return refPath(raw, spec.to, where);
			case 'buttons':
				return Array.isArray(raw) ? raw.map((b) => ({ label: b?.label ?? '', href: rewriteHref(b?.href ?? '', where), style: b?.style ?? spec.styles[0] })) : undefined;
			case 'media': {
				if (spec.object) return mediaObject(raw, where, doc);
				const alt = spec.alt ? (parent?.[spec.alt] ?? '') : spec.titleAlt ? (doc.title ?? '') : '';
				return image(raw, alt, where, { decorative: !spec.alt && !spec.titleAlt }, doc);
			}
			case 'list': {
				if (!Array.isArray(raw)) return undefined;
				if (spec.item?.kind === 'link') return raw.map((r) => ({ label: r?.label ?? '', href: rewriteHref(r?.href ?? '', where) }));
				// A list of images (Tina's `image` with `list: true`): each a decorative image.
				if (spec.item?.kind === 'media' && !spec.unwrap) return raw.map((r, i) => image(r, '', `${where}[${i}]`, { decorative: true }, doc)).filter((v) => v !== undefined);
				// The unwrap comes first (M9 port friction 9): a list of one-text-field objects
				// (`facts: [{ label: 'size M' }]`) has a text item too, and isn't a list of strings.
				if (spec.unwrap) {
					return raw.map((r, i) => value(spec.item, r?.[spec.unwrap], r, `${where}[${i}]`, doc)).filter((v) => v !== undefined && v !== '');
				}
				if (spec.item?.kind === 'select' || spec.item?.kind === 'text') return raw.filter((s) => typeof s === 'string');
				return raw.map((r, i) => object(spec.fields, r, `${where}[${i}]`, doc));
			}
			case 'group':
				return object(spec.fields, raw, where, doc);
			default:
				throw new Error(`${at}: no conversion for "${spec.kind}"`);
		}
	}

	function mediaObject(raw, where, doc) {
		if (!raw || typeof raw !== 'object') return undefined;
		const kind = raw.kind ?? (raw.src ? 'image' : raw.playbackId ? 'video' : undefined);
		if (kind === 'image') {
			const focal = Number.isFinite(raw.focusX) && Number.isFinite(raw.focusY) ? [raw.focusX / 100, raw.focusY / 100] : undefined;
			return image(raw.src, raw.alt ?? '', where, { focal }, doc);
		}
		if (kind === 'video' && raw.playbackId) {
			const out = { video: raw.playbackId, play: raw.playAs === 'player' ? 'player' : 'loop' };
			if (Number.isFinite(raw.posterTime) && raw.posterTime >= 0) out.poster = raw.posterTime;
			if (raw.name) out.name = raw.name;
			if (Number.isFinite(raw.duration) && raw.duration > 0) out.duration = raw.duration;
			if (raw.mono) warn(where, 'a black-and-white clip: caracms has no mono, so it plays in colour');
			return out;
		}
		return undefined;
	}

	/** One level of fields → caracms's object, keys in schema order. Unknown keys in Tina's file are dropped with a warning. */
	function object(specs, raw, where, doc) {
		const out = {};
		for (const spec of specs) {
			const v = value(spec, raw?.[spec.name], raw, at(where, spec.name), doc);
			if (v !== undefined) out[spec.name] = v;
		}
		if (raw && typeof raw === 'object') {
			const known = new Set(specs.flatMap((s) => [s.name, ...(s.pair ? ['linkLabel', 'href'] : []), ...(s.alt ? [s.alt] : [])]));
			for (const k of Object.keys(raw)) if (!known.has(k) && k !== '_template' && raw[k] !== null) warn(where, `"${k}" isn't in Tina's schema any more, so it's left out`);
		}
		return out;
	}

	/** Text kept as rich text's plain text: caracms escapes only `\ * [ ]`. */
	const plain = (s) => String(s).replace(/[\\*[\]]/g, (c) => `\\${c}`);
	const richOf = (md, where) => richText(md, { rewriteHref: (h) => rewriteHref(h, where), warn: (m) => warn(where, m) });
	const lineOf = (where, node) => `${where}, ${node.kind === 'rich' ? 'the text from line' : 'line'} ${node.line}`;
	const declared = (spec, node) => spec.templates?.find((t) => t.name === node.name);

	/**
	 * A Markdown body held as one rich-text field: every document of its collection holds only
	 * what rich text holds, or the collection is a section builder already (`builder`), whose
	 * blocks are Tina's templates, so the body can't become blocks too. What rich text can't
	 * hold is kept as its text where it has some, else left out, and named either way.
	 */
	function bodyRich(spec, nodes, where, { builder = false } = {}) {
		const out = [];
		const why = builder ? ' (the collection is a section builder, so its body stays rich text)' : '';
		for (const node of nodes) {
			const say = (m) => warn(lineOf(where, node), m);
			if (node.kind === 'rich') out.push(...richOf(node.md, lineOf(where, node)));
			else if (node.kind === 'drop') say(`${node.what} (${short(node.text)}), left out`);
			else if (node.kind === 'html') {
				say(`raw HTML (${short(node.text)}), kept as plain text`);
				out.push({ p: plain(node.text) });
			} else if (node.kind === 'component') say(declared(spec, node) ? `the MDX component <${node.name}>, left out${why}` : `an MDX component <${node.name}> that Tina's schema doesn't declare for this body, left out`);
			else if (node.kind === 'image') say(`an image (${short(node.src)}), left out${why}`);
			else if (node.kind === 'code') {
				say(`a code block, kept as a plain paragraph${why}`);
				if (node.code.trim()) out.push({ p: plain(node.code) });
			} else if (node.kind === 'quote') {
				say(`a block quote, kept as its paragraphs${why}`);
				out.push(...richOf(node.md, where));
			} else if (node.kind === 'table') {
				say(`a table, kept as a paragraph per row${why}`);
				for (const row of [node.header, ...node.rows]) out.push(...richOf(row.join(' | '), where));
			}
		}
		return out.filter((b) => {
			const v = Object.values(b)[0];
			return Array.isArray(v) ? v.length > 0 : v !== '';
		});
	}

	/**
	 * A Markdown body as blocks (its collection's rule: some document holds more than rich text):
	 * runs of rich text → the text block, an image → the image block (its title the caption), a
	 * fenced code block → the code block, a block quote → the quote block, a table → the table
	 * block, a declared MDX component → its own block (attributes as fields, its children as a
	 * `children` field). The rest is named and left out, as bodyRich does.
	 */
	function bodyBlocks(spec, nodes, where, doc) {
		const role = { ...DEFAULT_BODY_BLOCKS, ...(site.bodyBlocks ?? {}) };
		const out = [];
		const text = (units) => {
			if (!units.length) return;
			const last = out.at(-1);
			if (last?.type === role.text) last.body.push(...units);
			else out.push({ type: role.text, body: units });
		};
		const cell = (src, w) => (src === '' ? [] : richOf(src.replace(/<br\s*\/?>/gi, '\n'), w));
		for (const node of nodes) {
			const w = lineOf(where, node);
			if (node.kind === 'rich') text(richOf(node.md, w));
			else if (node.kind === 'drop') warn(w, `${node.what} (${short(node.text)}), left out`);
			else if (node.kind === 'html') {
				warn(w, `raw HTML (${short(node.text)}), kept as plain text`);
				text([{ p: plain(node.text) }]);
			} else if (node.kind === 'image') {
				if (node.href) warn(w, `the image's link (${node.href}) is left out: an image block has no link`);
				const value = image(node.src, node.alt, w, { decorative: !node.alt }, doc);
				if (value) out.push({ type: role.image, image: value, ...(node.title ? { caption: node.title } : {}) });
			} else if (node.kind === 'code') out.push({ type: role.code, code: node.code, ...(node.lang ? { language: node.lang } : {}) });
			else if (node.kind === 'quote') out.push({ type: role.quote, body: richOf(node.md, w) });
			else if (node.kind === 'table') {
				const width = Math.max(node.header.length, ...node.rows.map((r) => r.length));
				const padded = (cells) => [...cells, ...Array(Math.max(0, width - cells.length)).fill('')];
				out.push({ type: role.table, header: padded(node.header).map((c) => cell(c, w)), rows: node.rows.map((r) => ({ cells: padded(r).map((c) => cell(c, w)) })) });
			} else if (node.kind === 'component') {
				const template = declared(spec, node);
				if (!template) {
					warn(w, `an MDX component <${node.name}> that Tina's schema doesn't declare for this body, left out`);
					continue;
				}
				const key = blockKey(template.name, site);
				const block = blocks.get(key);
				for (const u of node.unread) warn(w, `<${node.name}>'s ${short(u)} isn't a value the script can read, so it's left out`);
				const raw = { ...node.attrs };
				const childField = template.fields?.find((f) => f.name === 'children');
				if (childField) raw.children = node.children;
				else if (node.children.trim()) warn(w, `<${node.name}>'s inner text is left out: Tina's schema gives it no children field`);
				out.push({ type: key, ...object(block?.specs ?? [], raw, w, doc) });
			}
		}
		return out;
	}

	return { warnings, warn, media, fileHrefs, object, value, rewriteHref, image, bodyRich, bodyBlocks };
}

// ── Layout: the editor's save (serialize.ts → savedForm, toJson), written out again ──────

const pad = (depth) => '  '.repeat(depth);
const objectText = (members, depth) => (members.length === 0 ? '{}' : `{\n${members.map(([k, v]) => `${pad(depth + 1)}${JSON.stringify(k)}: ${v}`).join(',\n')}\n${pad(depth)}}`);
const arrayText = (items, depth) => (items.length === 0 ? '[]' : `[\n${items.map((v) => pad(depth + 1) + v).join(',\n')}\n${pad(depth)}]`);

/** Canonical JSON: two-space indent, one member per line, a list of strings on one line. */
export function toJson(value, depth = 0) {
	if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
	if (Array.isArray(value)) {
		if (value.length === 0) return '[]';
		if (value.every((v) => typeof v === 'string')) return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
		return arrayText(value.map((v) => toJson(v, depth + 1)), depth);
	}
	return objectText(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toJson(v, depth + 1)]), depth);
}

function inlineText(value) {
	if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
	if (Array.isArray(value)) return `[${value.map(inlineText).join(', ')}]`;
	const entries = Object.entries(value);
	return entries.length ? `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inlineText(v)}`).join(', ')} }` : '{}';
}

const PLAIN = { kind: 'plain' };
const INLINE = { kind: 'inline' };

/** How a field's value is laid out (serialize.ts → shapeOf). */
export function shapeOf(spec) {
	switch (spec.kind) {
		case 'media':
			return INLINE;
		case 'richText':
			return { kind: 'rich' };
		case 'group':
			return { kind: 'object', keys: shapesOf(spec.fields) };
		case 'list':
			if (spec.item) return spec.item.kind === 'media' ? { kind: 'list', item: INLINE } : spec.item.kind === 'richText' ? { kind: 'list', item: { kind: 'rich' } } : PLAIN;
			return { kind: 'list', item: { kind: 'object', keys: shapesOf(spec.fields) } };
		default:
			return PLAIN;
	}
}
export const shapesOf = (specs) => new Map(specs.map((s) => [s.name, shapeOf(s)]));

/** A value laid out by its shape (serialize.ts → layout). A list's `item` may be a function of the item (a block's shape is its type's). */
export function layout(value, shape, depth = 0) {
	if (value === null || typeof value !== 'object') return toJson(value, depth);
	switch (shape.kind) {
		case 'inline':
			return inlineText(value);
		case 'rich':
			if (!Array.isArray(value)) return toJson(value, depth);
			return arrayText(value.map((e) => (e && typeof e === 'object' && !Array.isArray(e) ? `{ ${Object.entries(e).map(([k, v]) => `${JSON.stringify(k)}: ${toJson(v)}`).join(', ')} }` : toJson(e))), depth);
		case 'list': {
			if (!Array.isArray(value)) return toJson(value, depth);
			const item = typeof shape.item === 'function' ? shape.item : () => shape.item;
			return arrayText(value.map((v) => layout(v, item(v), depth + 1)), depth);
		}
		case 'object':
			if (Array.isArray(value)) return toJson(value, depth);
			return objectText(Object.entries(value).map(([k, v]) => [k, layout(v, shape.keys.get(k) ?? PLAIN, depth + 1)]), depth);
		default:
			return toJson(value, depth);
	}
}

// ── Reading Tina's schema and content ──────────────────────────────────────────────────

/**
 * Tina's schema → what the conversion and the scaffold need: each collection (sections
 * or fields) with its compiled fields, the blocks by caracms key, and Site Settings.
 */
/** A Tina template (a section's, or a body's MDX component) → its block, added to `blocks` once by its key. Returns the key. */
function addTemplate(blocks, t, warnings, site) {
	const k = blockKey(t.name, site);
	const description = templateDescription(t);
	const specs = withoutBlockDescription(compileFields(t.fields ?? [], `blocks.${t.name}`, site), description);
	if (specs.some((s) => s.name === 'type')) throw new Error(`blocks.${t.name}: a field named "type" clashes with caracms's block type`);
	const known = blocks.get(k);
	if (known && known.template !== t.name) throw new Error(`Tina templates "${known.template}" and "${t.name}" both become the block "${k}": rename one in SITE.blockRenames`);
	if (known && JSON.stringify(known.specs.map(strip)) !== JSON.stringify(specs.map(strip))) warnings.push(`blocks.${t.name}: its fields differ between collections; the first one's are used`);
	if (!known) blocks.set(k, { template: t.name, label: t.label ?? t.name, help: blockHelp(description), specs });
	return k;
}

/** The file extensions of each of Tina's collection formats. */
const FORMAT_EXTENSIONS = { json: ['.json'], md: ['.md', '.markdown'], markdown: ['.md', '.markdown'], mdx: ['.mdx'], yaml: ['.yaml', '.yml'], yml: ['.yaml', '.yml'], toml: ['.toml'] };
/** A collection with no `format` in the schema: any document file. */
const ANY_DOCUMENT = ['.json', '.md', '.markdown', '.mdx', '.yaml', '.yml', '.toml'];

/** A Tina collection's folder → its caracms key: the folder under `content/` (or an Astro site's `src/content/`), kebab case. */
export const collectionKey = (tinaPath) => kebab(tinaPath.replace(/^(src\/)?content(\/|$)/, '').replace(/\/+$/, ''));

export function readSchema(schema, site = SITE) {
	/** @type {Record<string, any>} */
	const collections = {};
	const blocks = new Map(); // key → { template, label, specs }
	const warnings = [];
	const SETTINGS = settingsName(site);
	for (const c of schema.collections) {
		if (c.name === SETTINGS) continue;
		const key = collectionKey(c.path);
		const templates = c.fields.find((f) => f.type === 'object' && f.list && f.templates);
		const own = c.fields.filter((f) => f !== templates && !f.isTitle && !(templates && (f.name === 'seo' || (f.name === 'hidden' && f.type === 'boolean'))) && !(!templates && f.name === 'seo'));
		const specs = compileFields(own, c.name, site);
		const bodyField = c.fields.find((f) => f.isBody && f.type === 'rich-text');
		const entry = {
			tina: c,
			key,
			label: c.label ?? c.name,
			sections: !!templates,
			blocksField: templates?.name,
			titleField: c.fields.find((f) => f.isTitle)?.name,
			hasSeo: c.fields.some((f) => f.name === 'seo' && f.type === 'object'),
			hasHidden: !!templates && c.fields.some((f) => f.name === 'hidden' && f.type === 'boolean'),
			specs,
			blockKeys: [],
			extensions: c.format ? (FORMAT_EXTENSIONS[c.format] ?? []) : ANY_DOCUMENT,
			// The Markdown body's field (Tina's `isBody`), and how it's held: 'rich' until a document needs blocks (decideBodies).
			body: bodyField ? { name: bodyField.name, spec: specs.find((s) => s.name === bodyField.name), mode: 'rich', needs: [] } : null,
		};
		if (c.format && !FORMAT_EXTENSIONS[c.format]) warnings.push(`${c.path}: Tina's format "${c.format}" isn't one the script reads, so the collection has no documents`);
		if (c.match?.include || c.match?.exclude) warnings.push(`${c.path}: Tina's match (${JSON.stringify(c.match)}) isn't applied: every document file in the folder is read`);
		if (templates) for (const t of templates.templates) entry.blockKeys.push(addTemplate(blocks, t, warnings, site));
		collections[c.name] = entry;
	}
	const settings = schema.collections.find((c) => c.name === SETTINGS);
	const allSettingsSpecs = settings ? compileFields(settings.fields.filter((f) => !OWN_SETTINGS.has(f.name)), SETTINGS, site) : [];
	const sharedBlocks = readShared(allSettingsSpecs, blocks, site);
	const settingsSpecs = withoutPaths(allSettingsSpecs, sharedBlocks.flatMap((b) => b.moved));
	/** @type {string[]} Hint lines `findHolders` fills in. */
	const holderCandidates = [];
	// Tina's public folder (media.tina.publicFolder), where a site path's file is: the adapt table's, else the schema's, else `public`.
	const media = schema.config?.media?.tina ?? schema.media?.tina;
	const publicFolder = site.publicFolder ?? (typeof media?.publicFolder === 'string' ? media.publicFolder : 'public');
	return { collections, blocks, settings, settingsSpecs, sharedBlocks, warnings, holderCandidates, publicFolder };
}

/** The synthetic specs of a rich body's blocks (`spec`: the body's rich-text field, for its headings and links). */
export function bodyBlockSpecs(spec) {
	const rich = (name, label, extra = {}) => ({ name, label, kind: 'richText', headings: [], links: spec?.links ?? true, ...extra });
	return {
		text: { label: 'Text', specs: [rich('body', 'Text', { headings: spec?.headings ?? ['h2', 'h3'] })] },
		image: { label: 'Image', specs: [{ name: 'image', label: 'Image', kind: 'media', only: 'image', alt: null }, { name: 'caption', label: 'Caption', kind: 'text' }] },
		code: { label: 'Code', specs: [{ name: 'code', label: 'Code', kind: 'text', multiline: true }, { name: 'language', label: 'Language', kind: 'text', help: 'The language it’s written in, for its colours: js, css, bash…' }] },
		quote: { label: 'Quote', specs: [rich('body', 'Quote')] },
		table: {
			label: 'Table',
			specs: [
				{ name: 'header', label: 'Header row', kind: 'list', item: rich('cell', 'Heading cell') },
				{ name: 'rows', label: 'Rows', kind: 'list', fields: [{ name: 'cells', label: 'Cells', kind: 'list', item: rich('cell', 'Cell') }] },
			],
		},
	};
}

/**
 * The rich-body rule, per collection (so every document of one has one shape): a collection
 * whose `isBody` field holds, in any of its documents, what only a block holds (an image, a
 * code block, a block quote, a table, a declared MDX component) has its body as blocks: it
 * becomes a section builder whose blocks are the body's (text, image, code, quote, table, and
 * each MDX component Tina declares for the body), its other fields the page's. Otherwise the
 * body stays one rich-text field. A collection that is a section builder already keeps its
 * body as rich text, with a warning (its blocks are Tina's templates). `docs`: the loaded
 * documents by collection name.
 */
export function decideBodies(read, docs, site = SITE) {
	const role = { ...DEFAULT_BODY_BLOCKS, ...(site.bodyBlocks ?? {}) };
	for (const c of Object.values(read.collections)) {
		if (!c.body) continue;
		const templates = c.body.spec?.templates ?? [];
		const needs = new Set();
		for (const d of docs[c.tina.name] ?? []) {
			const body = d.raw[c.body.name];
			if (body instanceof Body) for (const n of bodyNeeds(body.nodes, templates)) needs.add(n);
		}
		c.body.needs = [...needs].sort();
		if (!needs.size) continue;
		if (c.sections) {
			read.warnings.push(`${c.tina.path}: its body (${c.body.name}) holds ${c.body.needs.join(', ')} in some documents, but the collection is a section builder already (its blocks are Tina's templates), so the body stays rich text; each thing it can't hold is named below`);
			continue;
		}
		c.body.mode = 'blocks';
		c.sections = true;
		c.blocksField = c.body.name;
		// A section builder's `hidden` is the document's own (a hidden page), as for Tina's templates.
		c.hasHidden = c.tina.fields.some((f) => f.name === 'hidden' && f.type === 'boolean');
		c.specs = c.specs.filter((s) => s.name !== c.body.name && !(c.hasHidden && s.name === 'hidden'));
		const synthetic = bodyBlockSpecs(c.body.spec);
		for (const [r, b] of Object.entries(synthetic)) {
			const key = role[r];
			const known = read.blocks.get(key);
			if (known && !known.body) throw new Error(`The body block "${key}" (${r}) is also Tina's template "${known.template}": give the body's another key in SITE.bodyBlocks`);
			if (!known) read.blocks.set(key, { template: null, body: true, label: b.label, specs: b.specs.map((s) => ({ ...s, at: `blocks.${key}.${s.name}` })) });
			c.blockKeys.push(key);
		}
		for (const t of templates) c.blockKeys.push(addTemplate(read.blocks, t, read.warnings, site));
	}
}

/** The spec at a dotted path in one level's specs (`newsletter.heading`), or undefined. */
export function specAt(specs, dotted) {
	const [head, ...rest] = dotted.split('.');
	const spec = specs.find((s) => s.name === head);
	if (!spec || rest.length === 0) return spec;
	return spec.kind === 'group' ? specAt(spec.fields, rest.join('.')) : undefined;
}

/** The specs without the dotted paths; a group left with no fields goes too. */
export function withoutPaths(specs, paths) {
	const out = [];
	for (const s of specs) {
		if (paths.includes(s.name)) continue;
		const inner = paths.filter((p) => p.startsWith(`${s.name}.`)).map((p) => p.slice(s.name.length + 1));
		if (s.kind === 'group' && inner.length) {
			const fields = withoutPaths(s.fields, inner);
			if (fields.length) out.push({ ...s, fields });
			continue;
		}
		out.push(s);
	}
	return out;
}

/** The value at a dotted path, or undefined. */
export const valueAt = (raw, dotted) => dotted.split('.').reduce((o, k) => (o && typeof o === 'object' && !Array.isArray(o) ? o[k] : undefined), raw);

/** A copy of Tina's object without the dotted paths; an object left with no keys goes too. */
export function withoutValues(raw, paths) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
	const out = {};
	for (const [k, v] of Object.entries(raw)) {
		if (paths.includes(k)) continue;
		const inner = paths.filter((p) => p.startsWith(`${k}.`)).map((p) => p.slice(k.length + 1));
		if (inner.length && v && typeof v === 'object' && !Array.isArray(v)) {
			const kept = withoutValues(v, inner);
			if (Object.keys(kept).length) out[k] = kept;
			continue;
		}
		out[k] = v;
	}
	return out;
}

/**
 * The adapt table's shared blocks → `{ name, title, type, label, slot, specs, moved }`: each field's
 * spec, a moved Site Settings field keeping its own (and its schema path, so the address and
 * default rules still find it), a word a text or link spec holding the code's words.
 */
export function readShared(settingsSpecs, blocks, site = SITE) {
	return Object.entries(site.shared ?? {}).map(([name, b]) => {
		if (blocks.has(b.type)) throw new Error(`SITE.shared.${name}: "${b.type}" is already a block from Tina's templates`);
		const moved = [];
		const specs = Object.entries(b.fields).map(([field, f]) => {
			const at = `shared.${name}.${field}`;
			if (f.from) {
				const spec = specAt(settingsSpecs, f.from);
				if (!spec) throw new Error(`SITE.shared.${name}.${field}: Site Settings has no field "${f.from}" in Tina's schema`);
				moved.push(f.from);
				return { ...spec, name: field, from: f.from, ...(f.label ? { label: f.label } : {}), ...(f.help ? { help: f.help } : {}) };
			}
			const label = f.label ?? titleCase(field);
			if (typeof f.text === 'string') return { name: field, at, label, help: f.help, kind: 'text', multiline: !!f.multiline, lines: !!f.lines, heading: !!f.lines || site.headingFields.includes(field), word: f.text };
			if (f.link && typeof f.link.label === 'string') {
				if (f.link.hrefFrom) {
					if (!specAt(settingsSpecs, f.link.hrefFrom)) throw new Error(`SITE.shared.${name}.${field}: Site Settings has no field "${f.link.hrefFrom}" in Tina's schema`);
					moved.push(f.link.hrefFrom);
				}
				return { name: field, at, label, help: f.help, kind: 'link', word: f.link };
			}
			throw new Error(`SITE.shared.${name}.${field}: give it \`from\`, \`text\` or \`link\``);
		});
		return { name, title: b.title, type: b.type, label: b.label ?? b.title, slot: b.slot, specs, moved };
	});
}

/** `contactHeading` → `Contact heading`. */
const titleCase = (key) => {
	const words = kebab(key).split('-').join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
};
/** A Tina template's own description (`ui.description`, or `description`), or ''. */
const templateDescription = (t) => String(t.ui?.description ?? t.description ?? '').trim();

/**
 * A template's description → the block's help (M6c G8): its first sentence, and the next
 * while the two stay short, since the block's help sits at the top of its sidebar level.
 * Undefined when the template has none.
 */
export function blockHelp(description) {
	const text = String(description ?? '').replace(/\s+/g, ' ').trim();
	if (!text) return undefined;
	const sentences = text.match(/[^.!?]+(?:[.!?]+["”’)]*|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
	let help = sentences[0];
	if (sentences[1] && help.length + sentences[1].length + 1 <= 160) help = `${help} ${sentences[1]}`;
	return help;
}

/**
 * A template's fields with the template's description taken out of their help. Some Tina
 * sites (the template's \`aboutText\`) put it in front of the first field's own
 * description ("About this block: <description> <the field's help>"), the only place
 * Tina's editor showed it; in caracms it's the block's help, so each field keeps its own.
 */
export function withoutBlockDescription(specs, description) {
	if (!description) return specs;
	return specs.map((spec) => {
		const at = typeof spec.help === 'string' ? spec.help.indexOf(description) : -1;
		if (at < 0) return spec;
		const own = spec.help.slice(at + description.length).trim();
		const { help: _h, ...rest } = spec;
		return own ? { ...rest, help: own } : rest;
	});
}

const strip = ({ tina: _t, at: _a, ...rest }) => JSON.stringify(rest, (k, v) => (k === 'tina' || k === 'at' ? undefined : v));

/** Every file under a folder with one of `extensions`, as posix paths relative to it, sorted. */
export function contentFiles(root, extensions = ['.json'], rel = '') {
	const dir = path.join(root, rel);
	if (!existsSync(dir)) return [];
	const out = [];
	for (const name of readdirSync(dir).sort()) {
		const r = rel ? `${rel}/${name}` : name;
		if (statSync(path.join(root, r)).isDirectory()) out.push(...contentFiles(root, extensions, r));
		else if (extensions.includes(path.extname(name).toLowerCase())) out.push(r);
	}
	return out;
}
/** A document file's name in its collection: its path without the extension. */
const docName = (file) => file.slice(0, file.length - path.extname(file).length);

/** The `yaml` package's parser: from beside this script (the package's copy), else through the site's caracms. Sync, so the conversion stays sync. */
export function loadYaml(root = process.cwd()) {
	const tries = [() => createRequire(import.meta.url)('yaml'), () => createRequire(path.join(path.dirname(createRequire(path.join(root, 'package.json')).resolve('caracms')), '..', 'package.json'))('yaml')];
	for (const t of tries) {
		try {
			return t().parse;
		} catch {
			// next
		}
	}
	throw new Error(`The yaml package can't be found (a dependency of caracms): run this from the site's root after an install.`);
}

/**
 * A Markdown or MDX file → `{ data, body, first }` (the frontmatter's fields, the body, and
 * the body's first line in the file), or `{ skip }` with why: only YAML frontmatter is read.
 */
export function splitFrontmatter(text, parse) {
	const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	if (/^\+\+\+[ \t]*\n/.test(src)) return { skip: 'its frontmatter is TOML (+++), which the script reads only as YAML' };
	if (/^(---[ \t]*json[ \t]*\n|;;;[ \t]*\n|\{)/i.test(src)) return { skip: 'its frontmatter is JSON, which the script reads only as YAML' };
	const m = /^---[ \t]*(?:ya?ml)?[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(src);
	if (!m) return { data: {}, body: src, first: 1 };
	let data;
	try {
		data = parse(m[1] ?? '') ?? {};
	} catch (error) {
		throw new Error(`its frontmatter isn't YAML the script can read: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
	}
	if (typeof data !== 'object' || Array.isArray(data)) throw new Error("its frontmatter isn't a list of fields");
	return { data, body: src.slice(m[0].length), first: (m[0].match(/\n/g)?.length ?? 0) + 1 };
}

/**
 * One document file → its raw fields as Tina's JSON would hold them, or `{ skip }`: JSON and
 * YAML files as they are; Markdown and MDX from their frontmatter, the body under the
 * collection's `isBody` field as a Body. `where` names it in errors.
 */
export function readDocument(file, c, { parseYaml, where }) {
	const ext = path.extname(file).toLowerCase();
	const text = readFileSync(file, 'utf8');
	const fail = (why) => new Error(`${where}: ${why}`);
	if (ext === '.json') {
		try {
			return { raw: JSON.parse(text) };
		} catch (error) {
			throw fail(`it isn't JSON the script can read: ${error instanceof Error ? error.message : error}`);
		}
	}
	if (ext === '.toml') return { skip: "it's TOML, which the script doesn't read" };
	const parse = parseYaml ?? loadYaml();
	if (ext === '.yaml' || ext === '.yml') {
		let raw;
		try {
			raw = parse(text) ?? {};
		} catch (error) {
			throw fail(`it isn't YAML the script can read: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
		}
		return { raw };
	}
	let split;
	try {
		split = splitFrontmatter(text, parse);
	} catch (error) {
		throw fail(error instanceof Error ? error.message : String(error));
	}
	if (split.skip) return { skip: split.skip };
	const raw = { ...split.data };
	const warnings = [];
	if (c?.body) raw[c.body.name] = new Body(split.body, { first: split.first, mdx: ext === '.mdx' });
	else if (split.body.trim()) warnings.push(`${where}: it has a body, but Tina's schema gives the collection no body field (isBody), so the body is left out`);
	return { raw, warnings };
}

/**
 * Every document of every collection, read (nothing converted): `{ docs, settings, warnings }`,
 * `docs` by collection name, each `{ file, rel, where, raw }`. A skipped file is a warning.
 */
export function loadDocuments(read, from, { parseYaml, site = SITE } = {}) {
	const warnings = [];
	const docs = {};
	const load = (c, folderRel, extensions) => {
		const folder = path.join(from, folderRel);
		const out = [];
		const seen = new Map();
		for (const file of contentFiles(folder, extensions)) {
			const where = `${folderRel.replace(/\/+$/, '')}/${file}`;
			const name = docName(file);
			if (seen.has(name)) {
				warnings.push(`${where}: ${seen.get(name)} has the same name, so this one is skipped`);
				continue;
			}
			const got = readDocument(path.join(folder, file), c, { parseYaml, where });
			if (got.skip) {
				warnings.push(`${where}: skipped, since ${got.skip}`);
				continue;
			}
			warnings.push(...(got.warnings ?? []));
			if (!got.raw || typeof got.raw !== 'object' || Array.isArray(got.raw)) {
				warnings.push(`${where}: skipped, since it isn't a list of fields`);
				continue;
			}
			seen.set(name, where);
			out.push({ file: path.join(folder, file), rel: file, name, where, raw: got.raw });
		}
		return out;
	};
	for (const c of Object.values(read.collections)) docs[c.tina.name] = load(c, c.tina.path, c.extensions);
	const settings = read.settings ? load(null, read.settings.path, read.settings.format ? (FORMAT_EXTENSIONS[read.settings.format] ?? []) : ANY_DOCUMENT)[0] : undefined;
	return { docs, settings, warnings };
}

const seoOf = (raw, conv, where, doc) => {
	if (!raw || typeof raw !== 'object') return undefined;
	const out = {};
	if (raw.metaTitle) out.title = raw.metaTitle;
	if (raw.metaDescription) out.description = raw.metaDescription;
	if (raw.ogImage) {
		const image = conv.image(raw.ogImage, raw.ogImageAlt ?? '', at(where, 'ogImage'), {}, doc);
		if (image) out.image = image;
	}
	return Object.keys(out).length ? out : undefined;
};
const SEO_SHAPE = { kind: 'object', keys: new Map([['image', INLINE]]) };

/**
 * The collections held by a page (collections under pages). The source is the adapt table
 * `SITE.holders` (collection key → page file name) and nothing else: a collection the table
 * names, whose page exists in the pages folder, is held by that page. The scaffold writes
 * `heldBy: 'pages'` (and no `urlBase`) for it, and the conversion writes `"holds": "<key>"`
 * on the page, both from this one decision. A collection the table doesn't name is a prefix
 * in code and keeps its `urlBase` (so a site ported before this change, with an empty table,
 * comes out the same). Sets `holder` (the page's file name) on each collection it finds;
 * Home never holds one. A table entry naming a page that doesn't exist is a warning in
 * `read.warnings`. `read.holderCandidates` lists the *sections* collections that aren't in
 * the table but have a same-named page, as hint lines (a fields collection is never
 * suggested). Returns the page name → collection key map.
 */
export function findHolders(read, from, site = SITE) {
	const holders = new Map();
	read.holderCandidates.length = 0;
	const pages = Object.values(read.collections).find((c) => c.key === 'pages' && c.sections);
	if (!pages) return holders;
	const names = new Set(contentFiles(path.join(from, pages.tina.path), pages.extensions ?? ['.json']).map(docName));
	for (const c of Object.values(read.collections)) {
		if (c === pages || c.key === 'pages') continue;
		const page = site.holders?.[c.key];
		if (page === undefined) {
			if (c.sections && names.has(c.key) && c.key !== site.homeFile && c.key !== 'index') {
				read.holderCandidates.push(`${c.key} has a page at ${pages.tina.path}/${c.key}.json: to have that page hold it, add ${c.key}: '${c.key}' to SITE.holders, then re-run with --scaffold-config --force`);
			}
			continue;
		}
		if (!names.has(page)) {
			read.warnings.push(`SITE.holders: ${c.key} is held by the page "${page}", but there's no ${pages.tina.path}/${page}.json, so it isn't held`);
			continue;
		}
		if (page === site.homeFile || page === 'index' || holders.has(page)) continue;
		c.holder = page;
		holders.set(page, c.key);
	}
	return holders;
}

/**
 * Convert every document. Returns `{ read, conv, docs }`; nothing is written.
 * `keys`: the key map (a Tina media key → `{ key, w, h }`); a key it lacks is kept as Tina's,
 * and `conv.media` lists every key used, so the run can fill the map and convert again.
 * `recipients`: the `--recipients` address, or undefined. `fetchImages`: `--fetch-images`.
 * `parseYaml`: the YAML parser (loadYaml's, when left out).
 * @param {{ from: string, schema: any, keys?: Record<string, { key: string, w?: number, h?: number }>, site?: SiteTable, recipients?: string, fetchImages?: boolean, parseYaml?: (text: string) => unknown }} args
 */
export function convertAll({ from, schema, keys = {}, site = SITE, recipients, fetchImages = false, parseYaml }) {
	const read = readSchema(schema, site);
	const loaded = loadDocuments(read, from, { parseYaml, site });
	decideBodies(read, loaded.docs, site);
	const holders = findHolders(read, from, site);
	const conv = converter({ collections: read.collections, keys, site, from, publicFolder: read.publicFolder, fetchImages, blocks: read.blocks });
	conv.warnings.push(...read.warnings, ...loaded.warnings);
	const docs = []; // { rel, data, shape }

	for (const c of Object.values(read.collections)) {
		for (const d of loaded.docs[c.tina.name] ?? []) {
			const { where, raw } = d;
			let name = d.name;
			if (c.sections && name === site.homeFile) name = 'index';
			const rel = `content/${c.key}/${name}.json`;
			const title = (c.titleField ? raw[c.titleField] : undefined) ?? name;
			const doc = { title, file: d.file, collection: c.tina.name };
			const data = { $schema: `${'../'.repeat(rel.split('/').length - 1)}schemas/${c.key}.schema.json`, title };
			if (c.hasHidden && raw.hidden === true) {
				if (name === 'index') conv.warn(where, "the home page can't be hidden in caracms, so it's shown");
				else data.hidden = true;
			}
			// The page that holds a collection says so, after its title and hidden (the editor's order).
			if (c.key === 'pages' && holders.has(name)) data.holds = holders.get(name);
			const own = Object.fromEntries(Object.entries(raw).filter(([k]) => ![c.titleField, c.blocksField, ...(c.hasSeo ? ['seo'] : []), ...(c.hasHidden ? ['hidden'] : [])].includes(k)));
			Object.assign(data, conv.object(c.specs, own, where, doc));
			if (c.body?.mode === 'blocks') {
				const body = raw[c.body.name];
				data.blocks = body instanceof Body ? conv.bodyBlocks(c.body.spec, body.nodes, at(where, c.body.name), doc) : [];
			} else if (c.sections) {
				const blocksRaw = raw[c.blocksField] ?? [];
				data.blocks = blocksRaw.map((b, i) => {
					const w = at(where, `${c.blocksField}[${i}]`);
					const key = blockKey(b?._template, site);
					const block = read.blocks.get(key);
					if (!block) throw new Error(`${w}: no template "${b?._template}" in Tina's schema`);
					return { type: key, ...conv.object(block.specs, b, w, doc) };
				});
			}
			const seo = c.hasSeo ? seoOf(raw.seo, conv, at(where, 'seo'), doc) : undefined;
			if (seo) data.seo = seo;
			const keys = shapesOf(c.specs);
			keys.set('seo', SEO_SHAPE);
			if (c.sections) keys.set('blocks', { kind: 'list', item: (b) => ({ kind: 'object', keys: shapesOf(read.blocks.get(b.type)?.specs ?? []) }) });
			docs.push({ rel, data, shape: { kind: 'object', keys } });
		}
	}

	const settingsFile = loaded.settings;
	const settingsWhere = settingsFile ? settingsFile.where : 'Site Settings';
	const settingsRaw = settingsFile ? settingsFile.raw : {};
	const settingsDoc = { title: 'Site Settings', file: settingsFile?.file };

	// The shared blocks: moved Site Settings fields converted as they were, and the code's words.
	for (const b of read.sharedBlocks) {
		const where = `content/shared/${b.name}.json`;
		const block = { type: b.type };
		for (const spec of b.specs) {
			let v;
			if (spec.from) {
				const parentPath = spec.from.split('.').slice(0, -1).join('.');
				const parent = parentPath ? valueAt(settingsRaw, parentPath) : settingsRaw;
				v = conv.value(spec, valueAt(settingsRaw, spec.from), parent, `${settingsWhere}.${spec.from}`, { title: b.title, file: settingsFile?.file });
			} else if (spec.kind === 'text') v = spec.word;
			else {
				const href = spec.word.hrefFrom ? valueAt(settingsRaw, spec.word.hrefFrom) : spec.word.href;
				v = { label: spec.word.label, href: conv.rewriteHref(typeof href === 'string' ? href : '', where) };
			}
			if (v !== undefined) block[spec.name] = v;
		}
		const data = { $schema: '../../schemas/shared.schema.json', title: b.title };
		if (b.slot) data.default = true;
		data.block = block;
		docs.push({ rel: where, data, shape: { kind: 'object', keys: new Map([['block', { kind: 'object', keys: shapesOf(b.specs) }]]) } });
	}

	if (settingsFile) {
		const where = settingsWhere;
		const raw = withoutValues(settingsRaw, read.sharedBlocks.flatMap((b) => b.moved));
		const rows = (list, key) => (Array.isArray(list) ? list.map((r) => r?.[key]).filter((v) => typeof v === 'string' && v.trim() !== '') : []);
		const forms = raw.formNotifications && typeof raw.formNotifications === 'object' ? raw.formNotifications : {};
		const brand = { name: raw.adminBranding?.name || raw.defaultSeo?.metaTitle?.trim() || 'Site' };
		if (raw.adminBranding?.accent) brand.accent = raw.adminBranding.accent;
		if (raw.adminBranding?.logo || raw.adminBranding?.favicon) conv.warn(where, "the editor branding's logo and favicon aren't carried over: upload them in the editor (Site Settings → Brand)");
		const data = {
			$schema: '../schemas/site-settings.schema.json',
			title: 'Site Settings',
			editors: rows(raw.adminAccess?.allow, 'entry'),
			brand,
		};
		const seo = seoOf(raw.defaultSeo, conv, at(where, 'defaultSeo'), settingsDoc);
		if (seo) data.seo = seo;
		if (raw.googleTag) data.googleTag = raw.googleTag;
		data.formRecipients = Object.fromEntries(Object.keys(forms).sort().map((form) => [form, recipients ? [recipients] : rows(forms[form], 'address')]));
		const own = conv.object(read.settingsSpecs, Object.fromEntries(Object.entries(raw).filter(([k]) => !OWN_SETTINGS.has(k))), where, settingsDoc);
		// Every file link's old address goes to its new one (the whole site's links are converted by now), then the table's own.
		const fileRedirects = [...conv.fileHrefs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([href, sourceKey]) => ({ from: href, to: fileAddress(keys[sourceKey].key) }));
		const redirects = [...fileRedirects, ...(site.redirects ?? [])];
		if (redirects.length) data.redirects = redirects;
		Object.assign(data, own);
		if (site.formWords && Object.keys(site.formWords).length) data.formWords = site.formWords;
		const shapes = shapesOf(read.settingsSpecs);
		shapes.set('seo', SEO_SHAPE);
		shapes.set('brand', { kind: 'object', keys: new Map([['logo', INLINE], ['icon', INLINE]]) });
		shapes.set('redirects', { kind: 'list', item: INLINE });
		docs.push({ rel: 'content/site-settings.json', data, shape: { kind: 'object', keys: shapes } });
	}
	return { read, conv, docs };
}

/** The documents' text. */
export const renderDocs = (docs) => new Map(docs.map((d) => [d.rel, `${layout(d.data, d.shape, 0)}\n`]));

// ── The key map and the bucket copies (the only network the script does) ───────────────

function readKeys(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return {};
	}
}

/** The key map's text: sorted by Tina key, one entry per line. */
export const keysText = (map) => `{\n${Object.keys(map).sort().map((k) => `  ${JSON.stringify(k)}: ${inlineText(map[k])}`).join(',\n')}\n}\n`;

/** An S3 ETag without its quotes (and a weak one's `W/`), or undefined when there's none. */
const etagOf = (res) => res.headers.get('etag')?.replace(/^W\//, '').replace(/"/g, '') || undefined;

/** One object's bytes from the bucket, with its ETag, or null when it can't be read. */
async function readObject(key, tools, creds) {
	try {
		const signed = tools.signS3(creds, { method: 'GET', key });
		const res = await fetch(signed.url, { headers: signed.headers, signal: AbortSignal.timeout(120_000) });
		if (!res.ok) return null;
		return { bytes: new Uint8Array(await res.arrayBuffer()), etag: etagOf(res) };
	} catch {
		return null;
	}
}

/** One object's ETag and size from a HEAD: null when it isn't there, and a throw on any other failure. */
async function headObject(key, tools, creds) {
	const signed = tools.signS3(creds, { method: 'HEAD', key });
	const res = await fetch(signed.url, { method: 'HEAD', headers: signed.headers, signal: AbortSignal.timeout(60_000) });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`checking ${key} in the bucket failed: ${res.status}`);
	const size = Number(res.headers.get('content-length'));
	return { etag: etagOf(res), size: Number.isFinite(size) ? size : undefined };
}

/**
 * An object's caracms key from its bytes, by the upload route's rule (bin/media.mjs): an
 * image's `uploads/<hash>/<name>.<the sniffed type>` with its `w`/`h`, a file's
 * `uploads/<hash>/<name>.<its extension>`. Null when an image's bytes aren't an image.
 */
export function keyFromBytes(bytes, { kind, name }, tools) {
	if (kind === 'image') {
		const k = tools.keyFor(bytes, name);
		return k.ok ? { key: k.key, w: k.sniffed.w, h: k.sniffed.h } : null;
	}
	const clean = tools.cleanName(name);
	const dot = clean.lastIndexOf('.');
	const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
	return { key: `uploads/${hash}/${tools.keyName(clean, 'file')}.${clean.slice(dot + 1).toLowerCase()}` };
}

/** A map entry from an object's bytes, with the ETag and size it was read at (null: not an image where one is used). */
function entryFromObject(obj, media, tools) {
	const entry = keyFromBytes(obj.bytes, media, tools);
	if (!entry) return null;
	if (obj.etag) entry.etag = obj.etag;
	entry.size = obj.bytes.length;
	return entry;
}

/**
 * Fill the key map for every key the content uses: the map's entry, else the bucket's bytes.
 * With S3_* settings, a key the map has is checked too, since Tina replaces a file in place
 * under the same key: a HEAD, against the ETag and size in its entry. When they match,
 * nothing more is read. When they don't (or the entry has none yet), the bytes are read and
 * hashed again: the same key just gains the ETag and size (`stamped`), a new one replaces the
 * entry (`rekeyed`). Without S3_* settings the map is used as it is, so a run reads nothing.
 * Then, with S3_* settings and every key known, make each copy within the bucket: skipped when
 * the key exists, never a delete or an overwrite (an old copy stays where it is). `unreadable`
 * lists the keys whose bytes couldn't be read (or weren't an image); the run stops on any.
 */
export async function resolveKeys(allMedia, map, tools, creds) {
	const learned = [];
	const unreadable = [];
	const rekeyed = [];
	const stamped = [];
	// Only the bucket's keys: the checkout's files and other sites' images are resolveOutside's.
	const media = new Map([...allMedia].filter(([, m]) => !m.source || m.source === 'bucket'));
	for (const old of [...media.keys()].sort()) {
		const had = map[old];
		if (had && !creds) continue;
		if (had) {
			const head = await headObject(old, tools, creds);
			if (!head) {
				unreadable.push(old);
				continue;
			}
			if (had.etag && head.etag === had.etag && head.size === had.size) continue;
		}
		const obj = creds ? await readObject(old, tools, creds) : null;
		const entry = obj && entryFromObject(obj, media.get(old), tools);
		if (!entry) {
			unreadable.push(old);
			continue;
		}
		map[old] = entry;
		if (!had) learned.push(old);
		else if (entry.key !== had.key || entry.w !== had.w || entry.h !== had.h) rekeyed.push(old);
		else stamped.push(old);
	}
	const copied = [];
	const kept = [];
	if (creds && unreadable.length === 0) {
		for (const old of [...media.keys()].sort()) {
			const { key, etag } = map[old];
			if (copied.includes(key) || kept.includes(key)) continue;
			if (await headObject(key, tools, creds)) {
				kept.push(key);
				continue;
			}
			// The copy is of the bytes the key was hashed from: if the source changed since, it fails.
			const source = `/${creds.S3_BUCKET}/${old.split('/').map(encodeURIComponent).join('/')}`;
			const headers = { 'x-amz-copy-source': source, ...(etag ? { 'x-amz-copy-source-if-match': `"${etag}"` } : {}) };
			const put = tools.signS3(creds, { method: 'PUT', key, headers });
			const res = await fetch(put.url, { method: 'PUT', headers: put.headers });
			const text = await res.text();
			if (!res.ok || /<Error>/.test(text)) throw new Error(`copying ${old} to ${key} failed: ${res.status} ${text.slice(0, 300)}`);
			copied.push(key);
		}
	}
	return { learned, unreadable, rekeyed, stamped, copied, kept };
}

/** An image from another site: its bytes, or null when it can't be fetched (`--fetch-images` only). */
async function fetchImage(url) {
	try {
		const res = await fetch(url, { headers: { accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
		if (!res.ok) return { problem: `answered ${res.status}` };
		return { bytes: new Uint8Array(await res.arrayBuffer()) };
	} catch (error) {
		return { problem: `couldn't be fetched (${error instanceof Error ? error.message : error})` };
	}
}

/** The hash part of an upload-shaped key (`uploads/<12 hex>/…`), or null. */
const hashOf = (key) => /^uploads\/([0-9a-f]{12})\//.exec(key ?? '')?.[1] ?? null;

/**
 * The images that aren't in the media bucket: each file in the Tina checkout, and each image
 * on another site, keyed by its bytes as the upload route keys them (`checkImage`), and then,
 * with a `target`, uploaded into the site's media (`importImage`, as `caracms media import`).
 *
 * - A checkout's file is read and hashed on every run, so a file changed in Tina gets its new
 *   key. While its bytes hash as its map entry's key does, the entry stands (its key may be one
 *   the site's media already held for those bytes under another name).
 * - An image on another site is fetched once (`media.get(url)` is only there with
 *   `--fetch-images`, or when the map has it): the map then answers. It's fetched again only to
 *   be uploaded, and only with `fetchImages`.
 * - With `target` (`{ cloud }` or `{ creds }`), each is uploaded unless something is already
 *   under its `uploads/<hash>/`, which is then its key. `unchecked` names those that couldn't
 *   be checked (a fetched image from the map, without `fetchImages`).
 * `unreadable`: `[{ key, why }]`, the images whose bytes couldn't be read or aren't an image
 * the library takes. The run stops on any, as for the bucket's.
 */
/**
 * @param {Map<string, any>} allMedia
 * @param {Record<string, { key: string, w?: number, h?: number }>} map
 * @param {any} tools
 * @param {{ target?: { cloud?: { key: string, url: string }, creds?: Record<string, string> } | null, fetchImages?: boolean, fetcher?: (url: string) => Promise<{ bytes?: Uint8Array, problem?: string }> }} [options]
 */
export async function resolveOutside(allMedia, map, tools, { target = null, fetchImages = false, fetcher = fetchImage } = {}) {
	/** @type {{ learned: string[], rekeyed: string[], unreadable: { key: string, why: string }[], uploaded: string[], existed: string[], unchecked: string[] }} */
	const out = { learned: [], rekeyed: [], unreadable: [], uploaded: [], existed: [], unchecked: [] };
	const media = [...allMedia].filter(([, m]) => m.source === 'local' || m.source === 'remote').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	const checked = new Map();
	for (const [old, m] of media) {
		const had = map[old];
		let bytes = null;
		if (m.source === 'local' && m.file) bytes = new Uint8Array(readFileSync(m.file));
		else if (m.source === 'remote' && !had && fetchImages) {
			const got = await fetcher(old);
			if (!got.bytes) {
				out.unreadable.push({ key: old, why: got.problem });
				continue;
			}
			bytes = got.bytes;
		}
		if (!bytes) continue; // the map's entry stands (a file gone from the checkout, a fetched image)
		const keyed = tools.checkImage(bytes, m.name);
		if (!keyed.ok) {
			out.unreadable.push({ key: old, why: keyed.message });
			continue;
		}
		checked.set(old, { ...keyed, bytes });
		if (had && hashOf(had.key) === keyed.hash) continue;
		map[old] = { key: keyed.key, w: keyed.sniffed.w, h: keyed.sniffed.h };
		(had ? out.rekeyed : out.learned).push(old);
	}
	if (!target || out.unreadable.length) return out;
	for (const [old, m] of media) {
		let item = checked.get(old);
		if (!item && m.source === 'remote' && fetchImages) {
			const got = await fetcher(old);
			const keyed = got.bytes ? tools.checkImage(got.bytes, m.name) : null;
			if (keyed?.ok) item = { ...keyed, bytes: got.bytes };
		}
		if (!item) {
			out.unchecked.push(old);
			continue;
		}
		const put = await tools.importImage(target, { ...item, name: m.name });
		(put.existed ? out.existed : out.uploaded).push(put.key);
		if (put.key !== map[old].key || put.w !== map[old].w || put.h !== map[old].h) map[old] = { key: put.key, w: put.w, h: put.h };
	}
	return out;
}

/** The installed caracms's plain-JS tools (bin/media.mjs): keyFor, keyName, cleanName, signS3, readS3Env, checkImage, importImage, readCloudEnv; and `yaml`'s parser. */
async function caracmsTools(root) {
	const require = createRequire(path.join(root, 'package.json'));
	let entry;
	try {
		entry = require.resolve('caracms');
	} catch {
		throw new Error(`caracms isn't installed in ${root}. Run this from the site's root after \`caracms init --write\` and an install.`);
	}
	const pkg = path.resolve(path.dirname(entry), '..');
	const media = await import(pathToFileURL(path.join(pkg, 'bin/media.mjs')).href);
	if (typeof media.checkImage !== 'function' || typeof media.importImage !== 'function') throw new Error(`The installed caracms is older than this script (its bin/media.mjs has no checkImage and importImage): install the caracms this script came with.`);
	const parseYaml = createRequire(path.join(pkg, 'package.json'))('yaml').parse;
	return { ...media, parseYaml, packageRoot: pkg };
}

// ── The scaffold: a starting caracms.config.ts from the same specs ─────────────────────

const q = (s) => JSON.stringify(s);
const pascal = (key) => key.replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase());

function optionsText(options) {
	return `[${options.map((o) => (typeof o === 'string' ? q(o) : `{ value: ${q(o.value)}, label: ${q(o.label ?? o.value)} }`)).join(', ')}]`;
}

/** One spec → its caracms field helper call, as TypeScript. */
export function fieldConfig(spec, read, used, indent) {
	const common = [`label: ${q(spec.label)}`];
	if (spec.help) common.push(`help: ${q(spec.help)}`);
	const opts = (...extra) => `{ ${[...extra, ...common].join(', ')} }`;
	const use = (name) => (used.add(name), name);
	switch (spec.kind) {
		case 'text': {
			const extra = [];
			// `lines` takes several lines on its own (text() makes it multiline).
			if (spec.lines) extra.push('lines: true');
			else if (spec.multiline) extra.push('multiline: true');
			if (spec.heading) extra.push('heading: true');
			return `${use('text')}(${opts(...extra)})`;
		}
		case 'select':
			return `${use('select')}(${opts(`options: ${optionsText(spec.options)}`, ...(spec.default !== undefined ? [`default: ${q(spec.default)}`] : []))})`;
		case 'toggle':
			return `${use('toggle')}(${opts(...(spec.default !== undefined ? [`default: ${q(spec.default)}`] : []))})`;
		case 'number':
			return `${use('number')}(${opts()})`;
		case 'date':
			return `${use('date')}(${opts()})`;
		case 'address':
			return `${use('link')}(${opts('addressOnly: true')})`;
		case 'link':
			return `${use('link')}(${opts()})`;
		case 'richText':
			return `${use('richText')}(${opts(`headings: ${q(spec.headings)}`, `links: ${spec.links}`)})`;
		case 'reference':
			return `${use('reference')}(${opts(`to: ${q(read.collections[spec.to]?.key ?? spec.to)}`)})`;
		case 'media':
			return `${use('media')}(${opts(...(spec.only ? [`only: '${spec.only}'`] : []))})`;
		case 'buttons':
			return `${use('buttons')}(${opts(`styles: ${q(spec.styles)}`)})`;
		case 'group':
			return `${use('group')}(${fieldsConfig(spec.fields, read, used, indent)}, ${opts()})`;
		case 'list': {
			if (spec.item) {
				const item =
					spec.item.kind === 'link'
						? `${use('link')}()`
						: spec.item.kind === 'select'
							? `${use('select')}({ options: ${optionsText(spec.item.options)} })`
							: spec.item.kind === 'text' && !spec.item.label
								? `${use('text')}()`
								: fieldConfig(spec.item, read, used, indent);
				return `${use('list')}(${item}, ${opts()})`;
			}
			const label = spec.fields.find((s) => s.kind === 'text')?.name;
			return `${use('list')}(${fieldsConfig(spec.fields, read, used, indent)}, ${opts(...(label ? [`itemLabel: ${q(label)}`] : []))})`;
		}
		default:
			throw new Error(`${spec.at}: no field helper for "${spec.kind}"`);
	}
}

function fieldsConfig(specs, read, used, indent) {
	if (specs.length === 0) return '{}';
	return `{\n${specs.map((s) => `${indent}\t${s.name}: ${fieldConfig(s, read, used, `${indent}\t`)},`).join('\n')}\n${indent}}`;
}

/**
 * The Tina site's forms config → caracms's form definitions. Each field keeps its on-page
 * `label` (a separate `emailLabel` goes: the email and the inbox use the page's), and the keys
 * caracms's forms take; anything else is named in `notes`, for a person to place.
 *
 * Form rows and sourced selects (Decision 16): a select's `source: '<name>'` becomes
 * `source: { collection: '<name>' }` (the converted collection of that name), with no `where`:
 * the template filtered in code, so a note names the toggle to add (the collection's own toggle
 * when it has one) and says a blank one read as on there. A field's `watermark` becomes
 * `suffix`; `placeholder` carries over (a select's is its blank first choice). A field whose
 * type caracms doesn't have (the template's `orderLines`) is left out, with a note naming
 * `rows` and showing the template's field.
 *
 * @param {unknown} list the template's `FORMS`
 * @param {Record<string, { toggles: string[] }>} [collections] the converted collections by key, each with its toggle fields' names
 */
export function formsFromTina(list, collections = {}) {
	const notes = [];
	const FIELD_KEYS = ['label', 'type', 'optional', 'options', 'help', 'autocomplete', 'error', 'placeholder', 'prefix', 'rows'];
	const TYPES = ['text', 'email', 'tel', 'textarea', 'select', 'files'];
	const forms = (Array.isArray(list) ? list : []).map((f) => {
		for (const k of Object.keys(f)) if (!['id', 'label', 'email', 'fields'].includes(k)) notes.push(`${f.id}.${k} has no place in caracms's form definition, so it's left out${k === 'onSubmit' ? ' (a form\'s own server step: carry it over by hand)' : ''}`);
		const fields = [];
		for (const field of f.fields ?? []) {
			if (field.type !== undefined && !TYPES.includes(field.type)) {
				notes.push(
					`${f.id}.${field.name} is a "${field.type}" field, which caracms doesn't have, so it's left out. If it's rows of a few columns, declare it as a rows field (type: 'rows', with columns: select, number or text; a column can narrow its choices by another's pick with from), as the caracms-blocks skill's Forms section shows. The template's field: ${JSON.stringify(field)}`,
				);
				continue;
			}
			const out = Object.fromEntries(FIELD_KEYS.filter((k) => field[k] !== undefined && !(k === 'type' && field[k] === 'text')).map((k) => [k, field[k]]));
			for (const k of Object.keys(field)) {
				if (k === 'name' || FIELD_KEYS.includes(k)) continue;
				if (k === 'emailLabel') {
					if (field.emailLabel !== field.label) notes.push(`${f.id}.${field.name}: the email's label "${field.emailLabel}" goes; the on-page "${field.label}" names it everywhere`);
				} else if (k === 'watermark' && typeof field.watermark === 'string') {
					out.suffix = field.watermark;
				} else if (k === 'source' && typeof field.source === 'string') {
					out.source = { collection: field.source };
					const known = Object.hasOwn(collections, field.source) ? collections[field.source] : null;
					const toggles = known?.toggles ?? [];
					notes.push(
						known
							? `${f.id}.${field.name} lists every document of "${field.source}". The template filtered them in code; if it offered only some, add ${toggles.length ? `where: ${toggles.map((t) => `'${t}'`).join(' or ')}` : `a toggle to "${field.source}" and where: '<its name>'`} to the source, and give the toggle a default of on (a blank one read as on in the template)`
							: `${f.id}.${field.name}'s source "${field.source}" isn't a collection the conversion made: point source.collection at the right one by hand`,
					);
				} else notes.push(`${f.id}.${field.name}.${k} has no place in caracms's form field, so it's left out`);
			}
			fields.push([field.name, out]);
		}
		return { id: f.id, label: f.label ?? f.id, subject: f.email?.subject ?? `New ${String(f.label ?? f.id).toLowerCase()} submission`, fields };
	});
	return { forms, notes };
}

/** The Tina site's forms config (the adapt table's `formsConfig`), read from the `--from` checkout, as caracms's forms; `read` names the collections a select's source can be. */
async function readForms(from, site = SITE, read = null) {
	if (!site.formsConfig) return { forms: [], notes: [] };
	const file = path.join(from, site.formsConfig.file);
	if (!existsSync(file)) return { forms: [], notes: [`no ${site.formsConfig.file} in the Tina checkout, so the config has no forms`] };
	const mod = await import(pathToFileURL(file).href);
	const collections = Object.fromEntries(Object.values(read?.collections ?? {}).map((c) => [c.key, { toggles: (c.specs ?? []).filter((spec) => spec.kind === 'toggle').map((spec) => spec.name) }]));
	return formsFromTina(mod[site.formsConfig.export], collections);
}

/** The config's `forms`, as TypeScript. */
function formsText(forms) {
	if (!forms.length) return '';
	const value = (v) =>
		Array.isArray(v) ? `[${v.map((o) => `{ value: ${q(o.value)}, label: ${q(o.label)} }`).join(', ')}]` : v && typeof v === 'object' ? `{ ${Object.entries(v).map(([k, x]) => `${k}: ${q(x)}`).join(', ')} }` : q(v);
	const lines = forms.map((f) => {
		const fields = f.fields.map(([name, field]) => `\t\t\t\t${name}: { ${Object.entries(field).map(([k, v]) => `${k}: ${value(v)}`).join(', ')} },`).join('\n');
		return `\t\t${f.id}: {\n\t\t\tlabel: ${q(f.label)},\n\t\t\temail: { subject: ${q(f.subject)} },\n\t\t\tfields: {\n${fields}\n\t\t\t},\n\t\t},`;
	});
	return `\tforms: {\n${lines.join('\n')}\n\t},\n`;
}

/**
 * The starting caracms.config.ts.
 * @param {any} read
 * @param {{ forms?: ReturnType<typeof formsFromTina>['forms'], services?: string }} [options] the config's forms, and init's hosting mode to keep
 */
export function scaffoldConfig(read, { forms = [], services } = {}) {
	const used = new Set(['defineSite']);
	const allBlocks = [...read.blocks.keys()];
	const cols = Object.values(read.collections).map((c) => {
		const parts = [`label: ${q(c.label)}`];
		if (c.sections) {
			// A page at the collection's base holds it (heldBy); with no page the prefix stays in code (urlBase).
			parts.push(`kind: 'sections'`, `folder: ${q(`content/${c.key}`)}`, c.holder ? `heldBy: 'pages'` : `urlBase: ${q(c.key === 'pages' ? '/' : `/${c.key}/`)}`);
			if (c.key === 'pages') parts.push('nested: true');
			if (c.blockKeys.length !== allBlocks.length) parts.push(`blocks: ${q(c.blockKeys)}`);
			if (c.specs.length) parts.push(`fields: ${fieldsConfig(c.specs, read, used, '\t\t\t')}`);
		} else {
			parts.push(`kind: 'fields'`, `folder: ${q(`content/${c.key}`)}`, ...(c.holder ? [`heldBy: 'pages'`] : []), `component: ${q(`src/components/caracms/${pascal(c.key)}.astro`)}`, `fields: ${fieldsConfig(c.specs, read, used, '\t\t\t')}`);
		}
		return `\t\t${/^[a-z][a-z0-9]*$/.test(c.key) ? c.key : q(c.key)}: {\n\t\t\t${parts.join(',\n\t\t\t')},\n\t\t},`;
	});
	const blocks = [...read.blocks.entries()].map(([key, b]) => {
		const name = /^[a-z][a-z0-9]*$/.test(key) ? key : q(key);
		const help = b.help ? `\t\t\thelp: ${q(b.help)},\n` : '';
		return `\t\t${name}: {\n\t\t\tlabel: ${q(b.label)},\n${help}\t\t\tcomponent: ${q(`src/blocks/${pascal(key)}.astro`)},\n\t\t\tfields: ${fieldsConfig(b.specs, read, used, '\t\t\t')},\n\t\t},`;
	});
	for (const b of read.sharedBlocks ?? []) {
		const name = /^[a-z][a-z0-9]*$/.test(b.type) ? b.type : q(b.type);
		const slot = b.slot ? `\t\t\tslot: ${q(b.slot)},\n` : '';
		blocks.push(`\t\t${name}: {\n\t\t\tlabel: ${q(b.label)},\n${slot}\t\t\tcomponent: ${q(`src/blocks/${pascal(b.type)}.astro`)},\n\t\t\tfields: ${fieldsConfig(b.specs, read, used, '\t\t\t')},\n\t\t},`);
	}
	const settings = read.settingsSpecs.length ? `\tsettings: { fields: ${fieldsConfig(read.settingsSpecs, read, used, '\t')} },\n` : '';
	return `import { ${[...used].sort().join(', ')} } from 'caracms/config';

/**
 * caracms's config for this site, first scaffolded from Tina's schema by
 * scripts/tina-to-caracms.mjs --scaffold-config (Tina's labels and help carried over).
 * From here on it's the site's own: edit it by hand. The conversion never writes it again.
 *
 * Still to do by hand: each block's component (src/blocks/*.astro, drawn through Text,
 * RichText, Media and Block), heading options, page-wide rules in the page component,
 * the text styles. Trim Tina's longer help as you go.
 */
export default defineSite({
${services ? `\tservices: ${q(services)},\n` : ''}	collections: {
${cols.join('\n')}
	},
	blocks: {
${blocks.join('\n')}
	},
${formsText(forms)}${settings}	textStyles: {},
	page: 'src/components/caracms/Page.astro',
});
`;
}

// ── The run ────────────────────────────────────────────────────────────────────────────

export function parseArgs(argv) {
	const out = { flags: new Set() };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--scaffold-config' || a === '--force' || a === '--fetch-images') out.flags.add(a.slice(2));
		else if (a === '--from' || a === '--to' || a === '--recipients') out[a.slice(2)] = argv[++i];
		else throw new Error(`Unknown argument: ${a}`);
	}
	return out;
}

const USAGE = 'Usage: node scripts/tina-to-caracms.mjs --from <a built Tina checkout> [--to .] [--recipients <address>] [--fetch-images] [--scaffold-config [--force]]';

async function main() {
	let args;
	try {
		args = parseArgs(process.argv.slice(2));
	} catch (error) {
		console.error(`${error.message}\n${USAGE}`);
		return 2;
	}
	if (!args.from) {
		console.error(USAGE);
		return 2;
	}
	const FROM = path.resolve(args.from);
	const TO = path.resolve(args.to ?? '.');
	if (FROM === TO) {
		console.error('--from and --to are the same folder: the run would delete the Tina content it reads. Run it from the caracms site against a separate checkout.');
		return 2;
	}
	if (args.recipients !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.recipients)) {
		console.error(`--recipients takes one email address, not "${args.recipients}".`);
		return 2;
	}
	const schemaFile = path.join(FROM, 'tina/__generated__/_schema.json');
	if (!existsSync(schemaFile)) {
		console.error(`No ${schemaFile}: build the Tina checkout first (its build generates the schema).`);
		return 1;
	}
	const schema = JSON.parse(readFileSync(schemaFile, 'utf8'));
	const tools = await caracmsTools(TO);
	const { values: creds, missing: credsMissing } = tools.readS3Env(process.env, TO);
	const s3 = credsMissing.length === 0 ? creds : null;

	// Two passes: the first finds every bucket key the content uses, the key map is filled
	// (from the bucket's bytes for a key it lacks), and the second converts with the new keys.
	const keysFile = path.join(TO, KEYS_FILE);
	const map = readKeys(keysFile);
	const mapBefore = JSON.stringify(map);
	const fetchImages = args.flags.has('fetch-images');
	const options = { from: FROM, schema, recipients: args.recipients, fetchImages, parseYaml: tools.parseYaml };
	const first = convertAll({ ...options, keys: map });
	const keys = await resolveKeys(first.conv.media, map, tools, s3);
	if (keys.unreadable.length) {
		const why = s3 ? "can't be read from the bucket (missing, or not an image where an image is used)" : `aren't in ${KEYS_FILE}, and there are no S3_* settings (${credsMissing.join(', ')}) to read them`;
		console.error(`These media keys ${why}, so nothing was written. Fix them in the Tina content, or run with the bucket's S3_* settings:\n  ${keys.unreadable.map((k) => `${k} (${first.conv.media.get(k).where})`).join('\n  ')}`);
		return 1;
	}
	// The images that aren't in the bucket go into the site's media: its CaraCMS Cloud folder
	// with the key (unless the config says self-hosted), else its own bucket with S3_*.
	const configFile = path.join(TO, 'caracms.config.ts');
	const services = existsSync(configFile) ? (/^\s*services:\s*['"]([a-z-]+)['"]/m.exec(readFileSync(configFile, 'utf8'))?.[1] ?? null) : null;
	const cloud = tools.readCloudEnv(process.env, TO, services);
	const target = cloud ? { cloud } : s3 ? { creds: s3 } : null;
	const outside = await resolveOutside(first.conv.media, map, tools, { target, fetchImages });
	if (outside.unreadable.length) {
		console.error(`These images can't be read, so nothing was written. Fix them in the Tina content:\n  ${outside.unreadable.map((u) => `${u.key}: ${u.why} (${first.conv.media.get(u.key).where})`).join('\n  ')}`);
		return 1;
	}
	// Written when an entry moved (and so, on a first run, only when there are entries).
	if (JSON.stringify(map) !== mapBefore) {
		mkdirSync(path.dirname(keysFile), { recursive: true });
		writeFileSync(keysFile, keysText(map));
	}

	const { read, conv, docs } = convertAll({ ...options, keys: map });

	if (args.flags.has('scaffold-config')) {
		const file = path.join(TO, 'caracms.config.ts');
		const starting = readFileSync(path.join(tools.packageRoot, 'bin/templates/caracms.config.ts.txt'), 'utf8');
		// init writes its starting config with the hosting mode in it: that line aside, it's the same.
		if (existsSync(file) && readFileSync(file, 'utf8').replace(/^\s*services:.*\n/m, '') !== starting.replace(/^\s*services:.*\n/m, '') && !args.flags.has('force')) {
			console.error("caracms.config.ts isn't caracms init's starting config, so --scaffold-config leaves it (it's the site's own now). Add --force to replace it.");
			return 1;
		}
		const forms = await readForms(FROM, SITE, read);
		// init's hosting mode (`services: 'cloud'`) is kept.
		const services = existsSync(file) ? /^\s*services:\s*['"]([a-z-]+)['"]/m.exec(readFileSync(file, 'utf8'))?.[1] : undefined;
		writeFileSync(file, scaffoldConfig(read, { ...forms, services }));
		console.log('Wrote caracms.config.ts from Tina\'s schema.');
		for (const note of forms.notes) console.log(`Forms: ${note}.`);
	}

	const texts = renderDocs(docs);
	rmSync(path.join(TO, 'content'), { recursive: true, force: true });
	for (const [rel, text] of texts) {
		mkdirSync(path.dirname(path.join(TO, rel)), { recursive: true });
		writeFileSync(path.join(TO, rel), text);
	}

	const counts = {};
	for (const rel of texts.keys()) {
		const c = rel.split('/').length > 2 ? rel.split('/')[1] : 'site settings';
		counts[c] = (counts[c] ?? 0) + 1;
	}
	console.log(`Wrote content/: ${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
	const kinds = [...conv.media.values()].filter((m) => !m.source || m.source === 'bucket');
	console.log(`Media: ${kinds.filter((m) => m.kind === 'image').length} images and ${kinds.filter((m) => m.kind === 'file').length} files by their bytes' keys; ${keys.learned.length} new in ${KEYS_FILE}.`);
	const others = [...conv.media.values()].filter((m) => m.source === 'local' || m.source === 'remote');
	if (others.length) {
		const local = others.filter((m) => m.source === 'local').length;
		const where = cloud ? 'CaraCMS Cloud' : `the site's bucket (${s3?.S3_BUCKET})`;
		const upload = target
			? `${outside.uploaded.length} uploaded to ${where}, ${outside.existed.length} already there${outside.unchecked.length ? `; ${outside.unchecked.length} not checked (fetched before: run with --fetch-images to check they're there): ${outside.unchecked.join(', ')}` : ''}`
			: "not uploaded yet: run again with CARACMS_CLOUD_KEY (on CaraCMS Cloud) or the site's S3_* settings before the site shows them";
		console.log(`Images not in the bucket: ${local} from the Tina checkout's files and ${others.length - local} from other sites, by their bytes' keys (${outside.learned.length} new in ${KEYS_FILE}, ${outside.rekeyed.length} changed in Tina); ${upload}.`);
	}
	const bodies = Object.values(read.collections).filter((c) => c.body?.mode === 'blocks');
	if (bodies.length) console.log(`Bodies as blocks: ${bodies.map((c) => `${c.key} (its ${c.body.name} holds ${c.body.needs.join(', ')}: a section builder with the blocks ${c.blockKeys.join(', ')})`).join('; ')}.`);
	if (s3) {
		console.log(`Bucket: every source checked against its ETag: ${keys.rekeyed.length} replaced in Tina and re-keyed by their new bytes, ${keys.stamped.length} unchanged with their ETag recorded; ${keys.copied.length} copied to their caracms keys, ${keys.kept.length} already there.`);
		if (keys.rekeyed.length) console.log(`Re-keyed (the old copy stays in the bucket):\n  ${keys.rekeyed.map((k) => `${k} → ${map[k].key}`).join('\n  ')}`);
	}
	else console.log(`Bucket: not checked (no S3_* settings: ${credsMissing.join(', ')}). Every key was in ${KEYS_FILE}; run with them to make any copy still missing and to notice a file replaced in Tina.`);
	const held = Object.values(read.collections).filter((c) => c.holder);
	if (held.length) console.log(`Held by a page: ${held.map((c) => `${c.key} (the ${c.holder} page says "holds": "${c.key}")`).join(', ')}.`);
	for (const line of read.holderCandidates ?? []) console.log(`Hint: ${line}.`);
	if (read.sharedBlocks.length) console.log(`Shared: ${read.sharedBlocks.map((b) => `${b.name}${b.moved.length ? ` (from Site Settings: ${b.moved.join(', ')})` : ''}`).join(', ')}.`);
	if (args.recipients) console.log(`Form recipients: every form's are ${args.recipients} (--recipients).`);
	if (conv.warnings.length) console.log(`Warnings:\n  ${conv.warnings.join('\n  ')}`);
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main().then(
		(code) => {
			process.exitCode = code;
		},
		(error) => {
			console.error(error instanceof Error ? error.message : error);
			process.exitCode = 1;
		},
	);
}
