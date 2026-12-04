<div align="center">

# caracms

**Edit your site by clicking on it.**

A visual editor for [Astro](https://astro.build) sites. Editors click the words on the real
page, type, and press Publish. What they publish is JSON files in the site's own git
repository.

[![npm](https://img.shields.io/npm/v/caracms?color=cb3837&label=npm)](https://www.npmjs.com/package/caracms)
[![licence](https://img.shields.io/npm/l/caracms?color=blue&label=licence)](LICENSE)
[![node](https://img.shields.io/node/v/caracms?label=node)](https://nodejs.org)
[![Astro 7](https://img.shields.io/badge/astro-7-ff5d01)](https://astro.build)

[Website](https://caracms.com) · [Docs](https://docs.caracms.com) · [Getting started](https://docs.caracms.com/develop/getting-started) · [npm](https://www.npmjs.com/package/caracms)

<br>

<img src=".github/readme/editor.png" alt="The caracms editor: a page's fields on the left, and the page itself on the right with its heading being typed into" width="100%">

</div>

<br>

## Quick start

```sh
npm create caracms@latest
```

It asks a few questions, then makes an Astro site with the editor built in. Run `npm run dev`
and open `/admin`.

On your own machine the editor writes straight to the files on disk, so you can try
everything with no accounts, no database and nothing to sign up for.

<details>
<summary><b>Already have an Astro site?</b></summary>

<br>

From the site's root, in a clean git checkout (Astro 7, Node 22.12 or later):

```sh
npm install caracms --save-exact
git add package.json package-lock.json && git commit -m "Add caracms"

npx caracms init            # prints every change it would make, as a diff
npx caracms init --write    # makes them
npm install
```

`init` adds the plumbing and leaves your pages alone. Bringing them into the editor is one
page at a time, and the package ships a skill that walks a coding agent through it. More in
[Porting from Astro](https://docs.caracms.com/porting/from-astro).

</details>

<details>
<summary><b>Want a docs site?</b></summary>

<br>

```sh
npm create caracms@latest my-docs -- --template docs
```

A [Starlight](https://starlight.astro.build) site where every page is edited in caracms,
with a sidebar from the page tree, docs blocks (asides, steps, tables, code), a Markdown
copy of each page, `/llms.txt`, and a read-only MCP server so readers can connect their AI
to the docs. [docs.caracms.com](https://docs.caracms.com) is one.

</details>

## Why caracms

- **No back office.** Editors work on the page their visitors see. There's no separate form
  that looks nothing like the site, and no preview tab to open.
- **Your markup stays yours.** Blocks are your own Astro components. You say which parts
  are editable; caracms never rewrites your HTML or CSS.
- **Content is files.** One JSON file per page, in your repo. Diff it, review it, branch
  it, roll it back with `git revert`.
- **Publish is a commit.** Changes wait as drafts for as long as you like. One Publish puts
  them on `main`, and your host deploys it like any other push.
- **You can leave.** MIT licensed, on any host that runs Node, in a GitHub repository you
  own. Nothing is locked in someone else's database.

## What's in the box

<table>
<tr>
<td width="50%" valign="top">

### For the people who edit

- **Type on the page.** Click a heading or a paragraph and type over it.
- **Blocks.** Add, move and remove the sections of a page.
- **Desktop, tablet and phone.** Switch the preview width while you work.
- **Drafts and Publish.** No Save button: each change is kept as you make it, and nothing
  goes live until you publish.
- **Pages that move safely.** Change an address and the links to it are updated, with a
  redirect from the old one.
- **Pictures and video.** Upload once; the site makes every size it needs, with a focal
  point for crops.
- **Forms.** Each message is emailed, and kept in an inbox in the editor.
- **It tells you first.** A heading that won't fit on a phone, a picture with no
  description.
- **Working together.** You see who else is on a page, and nobody overwrites anybody.
- **Sign in by email link.** No passwords to forget.

</td>
<td width="50%" valign="top">

### For the people who build

- **One config file.** Collections, blocks, forms and Site Settings, all in
  `caracms.config.ts`, typed.
- **Collections.** Pages, posts, tags, case studies, or records with no page of their own.
- **One route.** A single catch-all serves every document that has an address.
- **SEO per page.** Title, description and share picture, plus a sitemap.
- **Shared blocks.** A header, footer or call to action edited once and used everywhere.
- **JSON schemas.** Generated from your config, so your editor and your agent both know
  the shape.
- **`caracms validate`.** Checks the content against the config. Good in CI.
- **Runs anywhere.** Railway, Render, Fly or a VPS: one Node server behind HTTPS.
- **Skills for coding agents.** Shipped in the package and copied into your site.
- **Site visibility.** Public, unlisted or private, and a password before launch.

</td>
</tr>
</table>

## How a block works

A block is two files that sit side by side: what's editable, and how it's drawn.

```ts
// src/blocks/cta.ts
import { buttons, lockup, text, type BlockConfig, type BlockData } from 'caracms/config';

export const cta = {
	label: 'Call to action',
	component: 'src/blocks/Cta.astro',
	fields: {
		heading: lockup({ style: 'display', label: 'Heading' }),
		text: text({ multiline: true, label: 'Text' }),
		buttons: buttons({ label: 'Buttons', max: 2, styles: ['primary', 'secondary'] }),
	},
} satisfies BlockConfig;

export type CtaData = BlockData<typeof cta.fields>;
```

```astro
---
// src/blocks/Cta.astro
import Block from 'caracms/components/Block.astro';
import Buttons from 'caracms/components/Buttons.astro';
import Lockup from 'caracms/components/Lockup.astro';
import Text from 'caracms/components/Text.astro';
import type { BlockProps } from 'caracms/document';
import type { CtaData } from './cta.ts';

type Props = BlockProps<CtaData>;
const { block, cms } = Astro.props;
---

<Block cms={cms} class="cta">
	<Lockup cms={cms} field="heading" value={block.heading} />
	<Text cms={cms} field="text" value={block.text} class="lead" />
	<Buttons cms={cms} field="buttons" value={block.buttons} buttonClass="btn" />
</Block>
```

Add it to `blocks` in `caracms.config.ts` and it shows up under "Add block" in the editor.
On the public site those components print plain HTML. In the editor, the same components
are what make each field clickable.

What an editor publishes is this, committed to your repo:

```json
{
  "title": "About",
  "blocks": [
    {
      "type": "cta",
      "heading": { "lines": ["An editor that", "stays out of the way"] },
      "text": "Free under the MIT licence.",
      "buttons": [{ "label": "Get started", "href": "/start", "style": "primary" }]
    }
  ]
}
```

## Built for coding agents

Content is files and the config is typed, so a coding agent can read and change a caracms
site like the rest of your code. The package ships skills (in
[`packages/caracms/site-skills`](packages/caracms/site-skills)) that `caracms init` copies
into your site:

| Skill | What it covers |
|---|---|
| `caracms-content` | Collections, pages, addresses and Site Settings |
| `caracms-blocks` | Writing blocks and fields |
| `caracms-adopt` | Bringing an existing Astro site's pages into the editor, one at a time |
| `caracms-tina` | Moving a site over from TinaCMS |
| `caracms-starlight` | The docs kit, and adding it to an existing Starlight site |
| `caracms-hosting` | Putting a site live, on your own services or on CaraCMS Cloud |
| `caracms-upgrade` | Moving to a newer release, and what each release asks of a site |

## Going live

A live site is one Node server behind HTTPS, with a GitHub repository to publish to. You
can run it two ways, and the editor is the same either way.

| | Standalone | [CaraCMS Cloud](https://caracms.com) |
|---|---|---|
| **What you set up** | Your own GitHub token or App, Redis, an S3 bucket and imgproxy for images, Resend for email, Mux for video | Redis and one key |
| **Cost** | Free. You pay your own providers | Invite-only for now; paid when it's released |
| **Features** | Everything | Everything |

Cloud is the plumbing, not a bigger edition: nothing in the editor is held back for it.
Leaving means setting up your own services, flipping one config line and copying a folder of images.

The full list of variables and the notes for each host are in
[Hosting](https://docs.caracms.com/develop/hosting) and in
[the package's README](packages/caracms/README.md#hosting).

## Docs

- **[Getting started](https://docs.caracms.com/develop/getting-started)**: a new site, start to finish
- **[Building a site](https://docs.caracms.com/develop/building-a-site)**: collections, blocks and fields
- **[Commands](https://docs.caracms.com/develop/commands)**: `init`, `validate`, `schemas`, `media`, `start`
- **[Hosting](https://docs.caracms.com/develop/hosting)**, **[Standalone](https://docs.caracms.com/develop/standalone)** and **[Cloud](https://docs.caracms.com/develop/cloud)**
- **[Porting](https://docs.caracms.com/porting)**: from a plain Astro site, or from TinaCMS
- **[The editor](https://docs.caracms.com/editor)**: the guide for the people who edit

## Status

caracms is at 0.x and runs real client sites every week. It moves fast: a minor release can
ask something of a site, and every release says what in the
[upgrade notes](packages/caracms/site-skills/caracms-upgrade/SKILL.md).

Being worked on: 1-click deploys for Railway, Render and Fly, and more frameworks than
Astro.

## This repo

| Folder | What it is |
|---|---|
| [`packages/caracms`](packages/caracms) | The package: the editor, its server routes, sign-in, Publish, and the skills |
| [`packages/create-caracms`](packages/create-caracms) | `npm create caracms` |
| [`starter`](starter) | A small site about CaraCMS itself, which uses the package from this workspace |

```sh
pnpm install
pnpm dev          # the starter at http://localhost:4326, the editor at /admin
pnpm build        # builds the package's dependents and the starter
pnpm start        # serves the built starter
```

`AGENTS.md` says which tests to run when.

Planning notes (the spec, the milestone plan, each feature's decisions) are kept privately
and aren't in this repo. Older code comments name a feature and a decision number
("runs-anywhere Decision 17"), which doesn't point at a file here; newer ones give the
reason in words.

## Contributing

Pull requests aren't being taken for now. Bug reports are welcome as
[issues](https://github.com/CaraCMS/caracms/issues).

## Licence and name

The code is MIT-licensed: see [`LICENSE`](LICENSE).

CaraCMS is a trademark of Caracode. The MIT license covers the code, not the name: a fork
or a hosted service needs a name of its own.
