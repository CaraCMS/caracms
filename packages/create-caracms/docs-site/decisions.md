# Decisions

The calls this site rests on that the code doesn't show. One line each, with the why.

- **Pages are CaraCMS's, drawn in `<StarlightPage>`.** Starlight's `docs` collection (`src/content.config.ts`) is empty on purpose: every page is a JSON file in `content/pages/`, edited at `/admin`, and `src/starlight-kit/DocsPage.astro` draws it inside Starlight's layout. Don't add Markdown pages to `src/content/docs/`: they'd get a Starlight route the editor can't reach.
- **`src/starlight-kit/` holds no site names.** It's caracms's docs kit, copied from the package, so a newer kit can be copied over it. The site's own words go in `astro.config.mjs` (`starlight({ … })`, `starlightKit({ … })`), `src/styles/site.css` and the content.
