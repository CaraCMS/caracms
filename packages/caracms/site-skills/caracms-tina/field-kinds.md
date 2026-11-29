# Tina field kinds → caracms

How `tina-to-caracms.mjs` maps each kind of Tina field. The script reads Tina's own generated schema (`tina/__generated__/_schema.json`) and applies this table to every field it finds, so nothing is written per block. The same table drives the content it writes and the starting config `--scaffold-config` writes. It holds for any Tina site: a field's value is read the same from a JSON file (a template site's) as from a Markdown or MDX file's YAML frontmatter (a starter's).

"Schema path" below is how the script's adapt table names a field: `blocks.<template>.<field>` for a block's, `<collection>.<field>` for a collection's, `siteSettings.<field>` for Site Settings', with dots for nesting (`blocks.columns.items.media`).

## Fields

| Tina field | caracms field | Stored value |
|---|---|---|
| `string` | `text()` | copied as it is |
| `string`, `ui.component: 'textarea'` | `text({ multiline: true })` | copied (`\n` between lines) |
| `string` whose name is in the adapt table's `headingFields` (in a block) | `text({ heading: true, … })` | copied |
| `string` with `options` | `select({ options })` (Tina's labels kept) | copied. A blank or unknown value is left out, so caracms's default applies (the first option, as Tina's "blank reads as the first option"), or the adapt table's `fieldDefaults` value |
| `string`, `list`, with `options` | `list(select({ options }))` | copied |
| `string`, `list` | `list(text())` | copied |
| `string` named `href`, or listed in `addressFields` | `link({ addressOnly: true })` | `{ "href": "…" }` |
| `number` | `number()` | copied |
| `boolean` | `toggle()` | copied; `fieldDefaults` fills a missing one (a default that lived in the mapper's code) |
| `datetime` | `date()` | the day (`2026-10-15`): an instant (`2026-10-15T23:00:00.000Z`) becomes its day in the adapt table's `timeZone`; anything else is left out, with a warning |
| `image` with a sibling `<name>Alt` string | `media({ only: 'image' })` | `{ key, alt, w, h }`: the pair becomes one value, the `…Alt` field goes |
| `image` with no alt sibling | `media({ only: 'image' })` | `{ key, alt: "", decorative: true, w, h }`, or the document's title as alt when listed in `docTitleAlt` |
| `image`, `list` | `list(media({ only: 'image' }))` | `[{ key, alt: "", decorative: true, w, h }]` |
| `object` with `kind` and an image `src` (the template's `media()`) | `media()`, or `media({ only: 'image' })` when it has no `playbackId` | an image: `{ key, alt, focal, w, h }` (Tina's whole-percent `focusX`/`focusY` become `focal` 0–1). A Mux clip: `{ video, play, poster, name, duration }` (`playAs` → `play`, `posterTime` → `poster`) |
| `linkLabel` + `href` side by side | one `link()` named `link`, where `linkLabel` stood | `{ label, href }` |
| `object` list of `{ label, href, style }` | `buttons({ styles })` | `[{ label, href, style }]` |
| `object` list of `{ label, href }` | `list(link())` | `[{ label, href }]` |
| `object` list of one field (after the pairs merge) that is text, a reference or an image | a list of that field | flattened: `[{ line: "a" }]` → `["a"]`, `[{ game: "content/products/x.json" }]` → `["x"]`, `[{ image, imageAlt }]` → `[{ key, alt, w, h }]` |
| `object` list (anything else) | `list({ … })`, `itemLabel` the first text field | a list of objects, keys in schema order |
| `object` | `group({ … })` | an object, keys in schema order |
| `reference` | `reference({ to })` | the document's path in its collection: `content/products/x.json` → `x` (Tina's home file → `index`) |
| `rich-text` | `richText({ headings, links })`: headings from Tina's `overrides.headingLevels` (h2 and h3 only), links on when the toolbar has `link`; Tina's default (no overrides) is h2, h3 and links | caracms's rich text (below) |
| `rich-text`, `isBody` (a Markdown document's body) | the same `richText()`, or, when any document of the collection holds more than rich text, the collection's blocks (Markdown bodies, below) | the body as rich text, or as `blocks` |
| `displayOnly` | — | dropped |
| a collection's `isTitle` field | the document's own `title` | copied |

Every label and help (`description`) is carried into the scaffolded config. A template's own description (`ui.description`) becomes its block's `help`, cut to a sentence or two; where the site also put it in front of a field's help ("About this block: …"), the field keeps only its own.

## Rich text

Tina stores Markdown in a JSON string. Each blank-line-separated chunk becomes caracms blocks:

- a line starting `## ` or `### ` → `{ "h2": … }` / `{ "h3": … }`; any other heading level becomes a paragraph, with a warning (caracms never holds an `h1`);
- runs of `* `, `- ` or `+ ` lines → `{ "ul": [ … ] }`, runs of `1. ` lines → `{ "ol": [ … ] }`; an indented item is flattened into its list, with a warning (caracms has no nested lists);
- everything else → `{ "p": … }`.

A fenced code block, a block quote, a table or an image in a rich-text field that isn't a body is kept as its plain text, with a warning naming it.

Inline, `**bold**`, `*italic*` and `[text](href)` carry over (Tina's `__bold__` and `_italic_` become `**`/`*`). Tina's two forms of a line break, a trailing `\` or two spaces before a newline, become `\n`, and so does a bare newline inside a paragraph. **Tina's escapes are undone** (`R\&D` → `R&D`, `mailto\:` → `mailto:`) except before `*`, `[`, `]` and `\`, the only characters caracms escapes. Units are trimmed, so a rich heading's trailing `\n` goes, and an empty value becomes `[]`.

## Markdown bodies

A Markdown or MDX document's body is the collection's `isBody` rich-text field. Read as blocks of Markdown, in order:

| In the body | As rich text (the collection's bodies hold nothing more) | As blocks (the rule, below) |
|---|---|---|
| paragraphs, `##`/`###`, flat lists, bold, italic, links, line breaks | the rich text above | runs of them → `{ "type": "text", "body": [ … ] }` |
| `![alt](src "title")` on its own line, or a lone `<img src alt>` | — | `{ "type": "image", "image": { key, alt, w, h }, "caption": "title" }`; an empty alt is decorative; a linked image's link is left out, with a warning |
| an image inside a paragraph | — | the paragraph ends there, the image is its own block, the rest of the line a new paragraph |
| a fenced code block | — | `{ "type": "code", "code": "…", "language": "js" }` |
| `> a block quote` | — | `{ "type": "quote", "body": [ … ] }` |
| a GFM table | — | `{ "type": "table", "header": [[{ "p": … }]], "rows": [{ "cells": [[{ "p": … }]] }] }`; `<br>` in a cell is a line break; short rows are padded |
| an MDX component Tina declares for the body (the field's `templates`) | — | `{ "type": "<kebab name>", …its attributes as its fields, "children": [ … ] }`: string attributes, `{true}`, `{3}` and JSON-like `{{ … }}` are read; an attribute that is code is left out, named; inner Markdown is the template's `children` rich-text field (left out, named, when it has none) |
| an MDX component Tina doesn't declare, an `import`/`export` line, an `{expression}`, a divider, an HTML comment | left out, named | left out, named |
| other raw HTML | kept as plain text, named | the same, in a text block |
| `####` and deeper, a nested list | as in rich text above, named | the same |

**The rule, per collection** (so every document of one has one shape): when any document's body holds an image, a code block, a block quote, a table or a declared MDX component, the whole collection's body is blocks. The collection becomes a section builder (`kind: 'sections'`) with the blocks `text`, `image`, `code`, `quote` and `table` (the adapt table's `bodyBlocks`, all offered whether used yet or not) and one per declared MDX component, its frontmatter fields its page fields, and a plain document in it is one text block. Otherwise the body stays one `richText()` field. A collection that's a section builder already (its own templates list) keeps its body as rich text, with a warning for the collection and one per thing it can't hold. Every warning names the file, the field and the line.

The body blocks' fields, as the scaffold declares them:

| Block | Fields |
|---|---|
| `text` | `body: richText({ headings, links })`, from the body field's own |
| `image` | `image: media({ only: 'image' })`, `caption: text()` |
| `code` | `code: text({ multiline: true })`, `language: text()` |
| `quote` | `body: richText({ headings: [] })` |
| `table` | `header: list(richText())`, `rows: list({ cells: list(richText()) })` (the docs kit's table) |
| an MDX component | its template's fields, by this file's tables |

## Documents and collections

- **Files, by Tina's `format`:** `json` → JSON; `md`/`markdown`/`mdx` → YAML frontmatter as the fields, the body as the `isBody` field; `yaml` → YAML. With no `format`, any of them. A Markdown file with TOML (`+++`) or JSON (`---json`, `{`) frontmatter, and a `.toml` file, is skipped with a warning naming it. A body in a collection with no `isBody` field is left out, with a warning. Tina's `match` (include/exclude) isn't applied: every document file in the folder is read, and a warning says so.
- A Tina collection with a list of templates (a section builder) → `kind: 'sections'`: `_template` → `type`, the templates list (`sections`) → `blocks`, its other fields are page fields (stored after `title`, before `blocks`). Any other collection → `kind: 'fields'`.
- The collection's key and folder are its Tina folder under `content/` (or an Astro site's `src/content/`) in kebab case (`content/clientLogos` → `client-logos`, `src/content/blog` → `blog`).
- Tina's home file (the adapt table's `homeFile`, `home.json` or `home.mdx`) → `index.json`. Folders under a collection are kept; a document's name is its path without its extension.
- **Block types** take the adapt table's `blockRenames`, and otherwise go from camelCase to kebab case (`textMedia` → `text-media`).
- `seo { metaTitle, metaDescription, ogImage, ogImageAlt }` → caracms's `seo { title, description, image }`.
- **Hidden:** a section builder's boolean `hidden` → `"hidden": true` at the top level of the document, beside `title` and `blocks` (absent means shown). The home page can't be hidden: it's left shown, with a warning.
- **Holds:** the page the adapt table's `holders` names for a collection (`products: 'products'`, `posts: 'blog'`; the table is the only source, with no default from names) gets `"holds": "<collection>"` after `title` and `hidden`, and the scaffolded config gives that collection `heldBy: 'pages'` in place of `urlBase`. The home page never holds one. A table entry whose page doesn't exist is a warning. For each sections collection with a same-named page that isn't in the table, the script prints a hint line saying what to add (a fields collection is never suggested).
- Every file starts with its `$schema` (`../../schemas/<collection>.schema.json`), as `caracms schemas` stamps it.
- A key in a Tina file that its schema no longer has is left out, with a warning.

## Site Settings

The adapt table's `settings` names the Tina collection (`siteSettings` on a template site; a starter's site-wide collection is often `global`). Its one document:

| Tina (`siteSettings`) | caracms (`content/site-settings.json`) |
|---|---|
| `adminAccess.allow[].entry` | `editors` |
| `adminBranding { name, accent }` | `brand { name, accent }`. The logo and favicon aren't carried (a warning says so): upload them in the editor |
| `defaultSeo` | `seo` |
| `googleTag` | `googleTag` |
| `formNotifications.<form>[].address` | `formRecipients.<form>`; `--recipients <address>` makes every form's list that one address |
| `submissionsLink` | dropped (caracms's inbox is in the editor) |
| everything else | Site Settings' own fields, by the table above |

## Images and files

- **Where an image is.** A URL over a template's bucket (`https://img…/unsafe/plain/s3://site-media/uploads/photos/a.jpg`, or `s3://…`) → its bucket key, `uploads/photos/a.jpg`. A site path (`/uploads/a.jpg`) → the file under the Tina checkout's public folder (Tina's `media.tina.publicFolder`, from the generated schema, else the adapt table's `publicFolder`, else `public`); a relative path → beside the document first, then under the public folder; named in the key map `./public/uploads/a.jpg`. Another site's URL → fetched with `--fetch-images` only, named in the map by its URL; without the flag and the map, left out with a warning. A `data:` URL, or a path outside the checkout, is left out with a warning.
- **A file in the checkout, or a fetched image**, is keyed by its bytes as the upload route keys them (the same code as `caracms media import`), on every run for a file, and uploaded into the site's media: its CaraCMS Cloud folder with `CARACMS_CLOUD_KEY`, else its own bucket with `S3_*`, nothing written when the bytes are already there (that key is the answer). Not an image the library takes, or not fetched: the run fails, naming it, before anything is written.
- **Images and files in a template's bucket take new keys, by their bytes.** Each key the content uses is read from the bucket once and given the upload route's key, `uploads/<first 12 hex of the bytes' SHA-256>/<slugified name>.<ext>` (an image's extension is its sniffed type), the only shape `caracms media push` and the cloud take. The object is copied within the bucket to that key; the copy is skipped when the key exists, and nothing is ever deleted or overwritten (the live Tina site keeps serving the old keys).
- **The key map**, `scripts/tina-media-keys.json`: each Tina key → `{ key, w, h }` (an image, sized by caracms's own sniffer, EXIF orientation included) or `{ key }` (a file), sorted, one per line. It's read first; a key it lacks is read from the bucket (the site's `S3_*` settings). Commit it: with every key in it, a run needs no bucket. A key whose bytes can't be read (not in the bucket, no `S3_*` settings, or not an image where one is used) fails the run, named with where it's used, before anything is written.
- **File links** the Tina site served itself (`/files/<name>`, from `uploads/<name>`; the adapt table's `fileLinks`) become caracms file addresses, `/files/<hex>/<name>`, by the key map, wherever an address can be: links, buttons, address fields and rich text. Site Settings' `redirects` sends each old address to its new one.

## The adapt table

At the top of the script, under "ADAPT HERE". Everything else is generic.

| Entry | What it's for |
|---|---|
| `blockRenames` | the approved block table: a Tina template's caracms key where it isn't the kebab-case rule |
| `fieldDefaults` | a value Tina's files leave out but the site's mapper code reads as set: a per-block background default that isn't the first option, a toggle that reads as on |
| `addressFields` | strings that are addresses but aren't named `href` (social links, a privacy link, a YouTube link). Tina's schema doesn't say which strings are links |
| `headingFields` | text field names that are headings (scaffold only) |
| `docTitleAlt` | bare images whose alt is the document's title (a client's logo) |
| `fileLinks` | the Tina site's own file route and the bucket key behind it |
| `homeFile` | Tina's home page file |
| `holders` | a collection key → the page file that holds it (`products: 'products'`, `posts: 'blog'`); the only source of holding, so a collection not listed keeps its `urlBase` |
| `shared` | shared blocks (`content/shared/<name>.json`): Site Settings fields that are one piece's own (`{ from: 'footer.columns' }`, moved out of Site Settings; a group left empty goes), and words the Tina site's code drew (`{ text: 'Contact' }`, `{ link: { label, href \| hrefFrom } }`), each now a field. `slot: 'header'` or `'footer'` makes the block that slot's default. The scaffold adds each to `blocks` |
| `formWords` | Site Settings › Forms: only the words the Tina site's code said differently from caracms's defaults, by form id |
| `redirects` | addresses the Tina site served that caracms doesn't (`/sitemap-index.xml` → `/sitemap.xml`), after each file link's, which the script writes |
| `formsConfig` | the Tina site's forms config (`forms.config.mjs`, its `FORMS`), which `--scaffold-config` turns into the config's `forms` |
| `settings` | the Tina collection that becomes Site Settings (`siteSettings`, `global`) |
| `publicFolder` | the folder served at `/` in the Tina checkout, where a site path's image is read from, when Tina's generated schema doesn't carry `media.tina.publicFolder` (null: the schema's, else `public`) |
| `timeZone` | the zone Tina's editors picked dates in: a `datetime` becomes its day there (default `UTC`) |
| `bodyBlocks` | a rich body's block keys by role (`text`, `image`, `code`, `quote`, `table`); rename one only when it's already one of Tina's templates (the run stops and says which) |

## Flags

| Flag | What it does |
|---|---|
| `--from <checkout>` | the built Tina checkout (its generated schema and content) |
| `--to <site>` | the caracms site's root (default: here) |
| `--recipients <address>` | every form's recipients in Site Settings become this one address (a branch environment) |
| `--fetch-images` | fetch images on other sites into the site's media; off, each is a warning and left out |
| `--scaffold-config [--force]` | write a starting `caracms.config.ts` from the schema, once |
