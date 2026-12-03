# {{title}}

A docs site on CaraCMS and Starlight. Every page is a CaraCMS page, a JSON file in `content/pages/` edited at `/admin`, drawn inside Starlight's layout. The `caracms-starlight` skill has how the two fit together.

## Where things are

- **`src/starlight-kit/`** is caracms's docs kit, copied from the package (`node_modules/caracms/starlight-kit/`): the page component, the docs blocks, the sidebar, the `.md` copies, `llms.txt`, the page actions and `/mcp`. It holds no site names. Keep it that way, so a newer kit can be copied over it.
- **The look** is `src/styles/site.css` (Starlight's variables, and the asides) and `starlight({ … })` in `astro.config.mjs` (logo, favicon, components).
- **The title is in three places**, which start the same: `starlight({ title })` in `astro.config.mjs`, Home's title (`content/pages/index.json`), and Site Settings' brand name (`content/site-settings.json`, which the sign-in page and form emails use). Change all three together.
- **`/mcp` is on** (`starlightKit({ mcp: true })` in `astro.config.mjs`): read-only over the public pages, and rate-limited. The page actions' Connect links and Home's Ask your AI card point at it. `starlightKit()` with no options turns it off. `mcp: { product, example, css }` gives it the product's name, an example question, and a stylesheet for its setup page (the page a browser gets at `/mcp`, which stands outside Starlight and `site.css`).
- **`docs/decisions.md`**: the calls this site rests on.

## Running it

- `{{dev}}`: the dev server, with the editor at `/admin`.
- **Search only works on a built site.** `{{built}}`, then open port 4322. `.claude/launch.json` has both.

- **`SITE_URL` must be set when the site is built, not only where it runs.** The pages are built ahead of time, so with no `SITE_URL` at build the page actions' Connect links, the `/mcp` address and the Ask your AI prompts point at `localhost`.

## Checks

`{{validate}}`, `{{check}}` and `{{test}}`. The tests are the kit's (`test/kit/`, `test/markdown/`) and `test/site/sample.test.ts`, which builds the site and checks the sample pages on it: when the samples are edited or deleted, edit or delete it with them. The build warns that Starlight's `docs` collection is empty (expected: the pages are CaraCMS's) and that a chunk is over 500 kB (expected too).
{{emnapi}}
## Deploying

{{deploys}}

