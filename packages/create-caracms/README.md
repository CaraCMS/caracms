# create-caracms

`npm create caracms` makes a new [caracms](https://www.npmjs.com/package/caracms) site: a blank Astro site, or a Starlight docs site, with caracms on it, ready to run.

```sh
pnpm create caracms
```

(or `npm create caracms`, `yarn create caracms`, `bun create caracms`: it uses whichever it was run with.)

It asks these:

- **The site's folder.** Made new, beside where you ran the command.
- **What kind of site?** Blank (an Astro site with caracms on it) or Docs (Starlight), described below. Outside a terminal the default is Blank.
- **Tailwind?** Yes by default. Not asked for a docs site, whose look is Starlight's own variables.
- **Where it runs.** CaraCMS Cloud (sign-in, media, email and forms come from the cloud) or Standalone (the site brings its own GitHub access, buckets and imgproxy).
- **Where it's deployed.** Railway, which writes `.railway/railway.ts`, or decide later, which lists the variables any host needs.

For a blank site it then runs, in the new folder:

1. `create-astro` with the minimal template (no install, no git, no agent files).
2. An install of the newest published Astro, Tailwind if asked for, and caracms pinned to an exact version.
3. `git init` and a first commit.
4. `caracms init --write`, with your answers. This is the same command an existing site runs, so a new site gets the same config, page component, catch-all route, schemas, skills and `CLAUDE.md` block.
5. A Home page as a caracms document (`content/pages/index.json`) in place of Astro's `src/pages/index.astro`, and Tailwind's stylesheet imported in the page component.
6. A second commit.

When it's done, `pnpm dev` runs the site, with the editor at `/admin`. A Cloud site needs a key (`CARACMS_CLOUD_KEY` in `.env`, from app.caracms.com) before it will build.

## A docs site

```sh
pnpm create caracms my-docs --template docs --title "My Docs" --cloud
```

A docs site is every page as a caracms page, drawn inside [Starlight](https://starlight.astro.build)'s layout, with caracms's docs kit. It starts from `create-astro`'s Starlight template, emptied, and is made in the same two commits as a blank site. Starlight is pinned to the exact version that caracms tests its kit against. A caracms too old to have the kit stops the run with a sentence naming the version it needs.

It gets:

- **The docs kit** in `src/starlight-kit/`: the sidebar from the page tree, six docs blocks (text, aside, steps, table, screenshot, code) and an Ask your AI block, each page's `.md` copy, `/llms.txt`, page actions (Copy page, Use with AI), and a read-only MCP server at `/mcp`, so readers can connect Claude or ChatGPT to the docs.
- **`astro.config.mjs`**, written whole: caracms, the kit and Starlight, with the title and the kit's components.
- **`src/styles/site.css`**, the one place the site's look goes: the accent, a font, and asides drawn with a thin border and a wash.
- **A Home page and two sample pages** under Guides, about writing pages in the site. Delete them when you have your own.
- **Tests**: the kit's, and a sample test that builds the site and checks the sample pages. `pnpm test`, and `pnpm check` for Astro's own.
- **`.claude/launch.json`** with the dev server and a built one (search only works on a built site), **a `CLAUDE.md` top**, **`docs/decisions.md`** and a **`README.md`**.

The title comes from `--title`, or from the folder name (`my-docs` is "My Docs"). It's in three places, which start the same: `starlight({ title })` in `astro.config.mjs`, Home's title, and Site Settings' brand name. Change all three together.

A docs site works on pnpm, npm, yarn and bun. The `caracms-starlight` skill, copied into every site, explains how the kit fits Starlight, and has the steps for adding it to a Starlight site that already exists.

## Flags

Every question has a flag, so a script or an agent can run it without a terminal. Outside a terminal nothing is asked: the folder and `--cloud` or `--standalone` are required, and the rest take their defaults.

```sh
pnpm create caracms my-site --cloud --deploy railway
```

- `--template blank|docs`: default `blank`
- `--title <words>`: a docs site's title (default: from the folder name)
- `--cloud` / `--standalone`
- `--deploy railway` (default) or `--deploy none`
- `--tailwind` (default) / `--no-tailwind`: for a docs site, `--tailwind` is an error and `--no-tailwind` changes nothing
- `--pm pnpm|npm|yarn|bun`: default, the one the command was run with
- `--caracms <version|path>`: for testing a caracms build: install this version, or a packed tarball (`pnpm pack`), instead of the newest
- `--dry-run`: print the commands and run nothing
- `--help`

`--title` is only for a docs site: with a blank one it's an error.

With npm, flags go after a `--`: `npm create caracms my-site -- --template docs --cloud`.

## An existing site

Run inside an Astro site, it stops and points at `npx caracms init`, which adds caracms to the site that's there.

If a step fails, what was made so far stays in the folder, with the command that failed and what it printed.

MIT licensed. Bug reports are welcome as [issues](https://github.com/CaraCMS/caracms/issues); pull requests aren't being taken for now.

CaraCMS is a trademark of Caracode. The MIT license covers the code, not the name: a fork or a hosted service needs a name of its own.
