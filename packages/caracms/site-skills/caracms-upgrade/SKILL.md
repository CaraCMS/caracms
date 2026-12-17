---
name: caracms-upgrade
description: Move a caracms site onto a newer caracms release — the steps in order (the version bump, pnpm's release-age rule, init refreshing the skills, validate, audit, the walk), and what each release asks of a site, newest first, from 0.9.0 on - what breaks, what to run, what shows in the editor, and what's worth adopting later. Use whenever a site's caracms version changes, before running `pnpm add caracms@…`, or when `astro dev` or `caracms validate` says the skills are behind.
---

# Moving a site onto a new caracms release

An upgrade is a version bump with a few checks. Most releases need nothing from the site;
the notes below say which ones do. A release can also bring features worth adopting
(slots, `caracms audit`): adopting is separate site work, done when it's scheduled, never
part of the bump.

**Read the notes from the new version, not this copy.** Until `init` runs, this file is
the old release's. After step 3 the new one is at
`node_modules/caracms/site-skills/caracms-upgrade/SKILL.md`: read every version between
the site's old one and the new one there before going on. To read them before installing,
`npm view caracms@<version>` names the version, and the package's tarball holds the same
file.

## The steps

1. **Find out what a push sets off.** The site's `CLAUDE.md` (or `AGENTS.md`) says; on a
   client site a push to `main` is usually a production deploy. Do the upgrade locally and
   push only once every check below passes.
2. **Set aside unrelated work.** Commit only what the upgrade changes; another edit in
   `.claude/skills/` (a skill that isn't caracms's) stays out of both commits.
3. **Bump.** `pnpm add caracms@<version>`, pinned exact (`"caracms": "0.13.0"`, no `^`):
   a site moves when someone moves it, not when an install runs.
   pnpm holds back a release younger than its `minimumReleaseAge` (a day by default).
   The site's `pnpm-workspace.yaml` lets caracms through by name, which covers every
   version:

   ```yaml
   minimumReleaseAgeExclude:
     - caracms
   ```

   A site whose list names caracms version by version (`caracms@0.8.3 || 0.9.0 || …`, which
   pnpm writes when it asks) gets that line replaced by the bare name. Other packages in
   the list stay as they are.
4. **Fix what the release breaks.** The notes below list it; `pnpm astro check` (or the
   site's typecheck) finds the type breaks. Then commit the bump and its fixes together:
   `caracms <version>`, with a line on what had to change if anything did.
5. **Refresh the skills.** `npx caracms init --write`, then commit what it wrote on its
   own: `caracms init: the skills from <version>`, so the skills' diff reads apart from
   the site's. init leaves a skill file someone edited alone and says so: carry the new
   release's changes into it by hand. "Nothing to copy" is normal when a release didn't
   touch the skills.
6. **Check.**
   - `npx caracms validate`: 0 errors. A warning that a file isn't in the editor's layout,
     or that an order names something gone, is fixed by `npx caracms validate --fix`
     (no values change); commit that alone. Content warnings (alt text, a link to a
     hidden page) predate the upgrade: leave them for the people editing.
   - `npx caracms audit` when the notes say audit changed. Lines the site already
     accepted are in its `docs/decisions.md`; a new line is either the release's doing
     (say so) or adopt work for later.
   - The site's build and its own tests.
7. **Walk the editor** on what the notes say shows: `astro dev`, `/admin`, and the pages
   the release touches. Restart `astro dev` after the bump, or the editor keeps the old
   code. Leave the content as it was (`git status` clean after the walk).
8. **Push** by the site's own rules (pull first), and check the deploy it sets off.

## What each release asks of a site

Newest first. **Breaks** must be fixed in step 4; **Run** is anything beyond the steps;
**Shows** is what to look at in the walk; **Adopt** is optional, for later; **Worth
knowing** is a change around the package (the cloud, a skill) that asks nothing of the
upgrade itself.

### 0.31.0

- **Breaks:** nothing. No content changes until someone uses the new screen, and a public
  page renders as before.
- **Run:** nothing.
- **Shows:** the editor's documents list has a new row, **SEO**, under Site-wide (and Site
  Settings' Default SEO section links to it). It opens a table of every page and every
  entry with an address: search title, description and share image, with Site Settings'
  defaults as the first row. A blank cell shows, greyed, what the page falls back to, by the
  same rule the page's `<title>` uses. Typed changes are marked and kept in the tab until
  **Review N changes…** then **Apply** in the bottom bar: Apply writes only each document's
  `seo` (drafts in live mode, which go live on Publish; the content files in local mode).
  Rows someone else is editing are read-only. For the walk: open it, type a title, Cancel
  and drop it, so the content stays as it was.
- **Worth knowing:** the greyed fallback in a page's own SEO group now follows the site's
  `titleFallback` and `titleSeparator` too, so on a site that sets either it reads
  differently from before (and now matches the page). `contentReader().documents()`
  entries carry a document's own `seo` when it has one.

### 0.30.1

- **Breaks:** nothing. Nothing in content or on a public page changes.
- **Run:** nothing.
- **Shows:** in the editor's Pages list, a collection a page holds is no longer a row with an
  icon and the collection's name under its page. It is a smaller line that says what's inside:
  "15 projects", "3 journal entries". It opens the collection, as the row did. Sites with no
  held collection look the same.

### 0.30.0

- **Breaks:** a Cloudflare rule that caches pages ("Cache Everything", or a cache rule
  covering HTML) would now keep them for a day, since pages say `s-maxage=86400` and a
  Publish never clears Cloudflare's cache. Before upgrading a site behind Cloudflare, check
  its zone and remove any such rule. Nothing else: no code change.
- **Shows:** nothing new in the editor. The start-up banner has a `page caching:` line. A
  built public page answers `Cache-Control: public, max-age=0, s-maxage=86400`; whatever
  the pre-launch password lets through answers `private, no-cache`, files as well as pages.
- **Adopt:** in a site's `.railway/railway.ts`, give the `site` service its `cdn` line, so a
  later apply doesn't switch the CDN off: `const SITE_CDN = true;` in the names block (`false`
  if the service's CDN is off in Railway's dashboard, or it has no public domain yet) and
  `cdn: { enabled: SITE_CDN, htmlCaching: "auto", purgeOnDeploy: "html" },` beside its
  `deploy` line, as `caracms init` now writes it. Do not apply for this: a service
  with the CDN on already has these settings, and the file may have drifted from the
  dashboard. After the deploy, check a page with GET twice (HEAD isn't cached): the second
  answer shows `x-cache: HIT`.
- **Worth knowing:** on Railway, pages are kept at the edge for a day and cleared after
  every successful deploy; a Publish shows a few seconds after the editor says it's live,
  as the clear reaches the edge. `CARACMS_PAGE_CACHE=off` turns it off; a whole number of
  seconds sets the lifetime, on any host; off Railway it's off unless set. After switching
  a site to private or adding a pre-launch password, check the old pages are gone (GET twice:
  no `x-cache: HIT`), and run `railway cdn purge html` if not.

### 0.29.0

- **Breaks:** nothing. The package gains two dependencies (`@modelcontextprotocol/server`,
  `zod`), which the install brings in.
- **Shows:** on a site on CaraCMS Cloud in live mode, the account menu has **Connect Claude**
  (`/admin/connect`): each editor makes their own key there and adds the site to Claude as a
  connector, and Claude then reads and edits the site's content as that person, as drafts. A
  self-hosted site shows the page with a line saying the connector needs CaraCMS Cloud; local
  mode has no connector.
- **Run:** nothing. The connector answers at `/_caracms/mcp` once the site is on this version
  and the Cloud has its key routes (it does from the release that ships with this one).
- **Adopt:** tell the site's editors it's there, and point them at
  https://docs.caracms.com/editor/claude/. A private site needs nothing extra: the connector's
  address is let through the gate and checks its own key.

### 0.28.0

- **Breaks:** nothing. `<Head>` writes the Google tag as it did, now through the new component.
- **Shows:** nothing new in the editor. With a Google tag in Site Settings, a production page's
  source has the same one snippet as before.
- **Adopt:** `<GoogleTag />` (`caracms/components/GoogleTag.astro`) writes Site Settings' Google
  tag in a code route's own `<head>` (a thank-you page, a 404 that doesn't render through the
  page component), by the same rules as `<Head>`: Tag Manager for a `GTM-` ID, gtag.js for a
  `G-` ID, nothing in dev, a preview (`preview`) or for anything that isn't an ID. A site whose
  layout or code routes hand-roll the tag (importing `content/site-settings.json` and pasting
  the snippet) can switch to it: delete the copy, drop in `<GoogleTag />`, and check a
  production build's code route carries one snippet, not two. The caracms-blocks skill has the
  example.

### 0.27.0

- **Breaks:** nothing. A site that isn't on Starlight needs nothing beyond the steps.
- **Run:** on a Starlight site only, take two files of the docs kit, after the install:

      cp node_modules/caracms/starlight-kit/src/starlight-kit/{middleware,tab-icon}.ts src/starlight-kit/
      cp node_modules/caracms/starlight-kit/test/kit/tab-icon.test.ts test/kit/

  `tab-icon.ts` is new and `middleware.ts` changed. If the site edited its own `middleware.ts`
  (`diff` it against the package's first), carry the change across by hand instead. With them,
  a tab icon uploaded in Site Settings (Brand → Tab icon) is the icon on every docs page and
  the 404, in place of the icon links Starlight writes (its `favicon` setting, and any icon
  links in its `head`). Until one is uploaded nothing changes: Starlight's own icon shows.
  0.26.0 did this for sites that use `<Head>`; a Starlight site doesn't, so it was left with an
  icon that showed in the editor only.
- **Shows:** on a Starlight site with a tab icon uploaded, that icon in the tab of a public
  page (view the source: one `<link rel="icon">`, a 192px PNG, and no `shortcut icon`). With
  none uploaded, the head is as it was.
- **Adopt:** `siteTabIcon(site, Astro.locals)` from `caracms/content` gives the uploaded tab
  icon's URL (null when there is none), for a head that neither `<Head>` nor the docs kit
  writes.

### 0.26.0

- **Breaks:** nothing. A site with no tab icon uploaded in Site Settings is unchanged.
- **Run:** move the site's own icon links (`<link rel="icon" …>`, in the page component or the
  layout) inside `<Head>`, each with `slot="icon"` or together in one `<Fragment slot="icon">`:

      <Head document={document} collection={collection} preview={preview} listPage={listPage}>
        <link slot="icon" rel="icon" href="/favicon.svg" />
      </Head>

  `<Head>` now writes the tab icon uploaded in Site Settings (Brand → Tab icon) as the page's
  icon, and the slot is what shows until one is uploaded. Links left outside `<Head>` sit beside
  the uploaded one, and the browser picks between them. Where the layout holds the links and
  `<Head>` arrives through a slot of the layout, pass them on from the page component instead. A
  site with no icon links of its own has nothing to move.
- **Shows:** on a site with a tab icon uploaded, every public page's tab shows it (before, only
  the editor's and the sign-in page's did). The link is a 192-pixel PNG from the site's media;
  an SVG is passed through. Without the media variables there's no link, and the slot shows.
  The field's help in Site Settings now says where the icon shows.
- **Worth knowing:** a logo with no tab icon still sets the editor's tab only. The public site
  takes the tab icon alone, so a wide logo never replaces a site's own favicon.

### 0.25.0

- **Breaks:** Astro older than 7.4.7 is outside the range caracms works with, and so is
  `@astrojs/node` older than 11.1.12. Move both in the same commit as the bump, as a pair:
  the adapter's 11.2 line needs Astro 7.5, so either `astro@^7.5.0` with
  `@astrojs/node@^11.2.0`, or, staying on Astro 7.4, a 7.4 pin of at least 7.4.7 with
  `@astrojs/node@~11.1.12`. `caracms init` on a new site picks the adapter the same way.
- **Breaks:** `CARACMS_SECRET` shorter than 32 characters: `/admin` answers 503 and says so.
  Check the length on the host before deploying; `caracms init` now prints a fresh one to
  copy (`openssl rand -base64 48` does too). Changing it signs everyone out, which this
  release does anyway.
- **Breaks:** `CARACMS_PRELAUNCH` set to anything but `user:password` (a name, a colon, a
  password) stops `caracms start` with a sentence. Before, such a value was read as "no
  password" and the site ran open: a site that fails to start on this was open.
- **Breaks:** `CARACMS_DEPLOY_HOOK_URL` must be an `https://` address, and so must
  `CARACMS_CLOUD_URL` where a site sets it (plain http on localhost is still fine): the key and
  the hook are never sent in the clear.
- **Breaks:** a built site is a production server whatever `NODE_ENV` says. A site that ran its
  build with `NODE_ENV` set to something else (a staging server) had sign-in links written to
  its log and submissions kept in a folder on its disk; it now emails the links, or says it
  can't, and needs the production submissions store (the bucket or the cloud key) like any
  other. Under `astro dev`, nothing changes.
- **Breaks:** in redirects and link fields, an address with a backslash or a control character
  is no longer valid: a redirect written that way is dropped, and a link field holding one is
  a validation error. Rare; search `content/` for a backslash in an address if unsure.
- **Breaks:** on a Starlight site made with `create caracms --template docs`, `astro check`
  crashes ("convertToTsx is not a function") once the install brings today's
  `@astrojs/check`, because the site pins `@emnapi/runtime` to 1.x. Remove the pin and its
  comment (`overrides` in `pnpm-workspace.yaml` or `package.json`, or yarn's `resolutions`),
  then reinstall. create-caracms 0.3.2 no longer writes it.
- **Run:** nothing beyond the steps. Everyone signs in again once after the deploy: a session
  from an older caracms isn't one any more.
- **Shows:** nothing new in the editor. Signing out now ends that session everywhere, not just
  in that browser, and a session ends 90 days after sign-in however often it's used (still 30
  days unused).
- **Worth knowing:** `caracms start` adds response headers a site used to set by hand: on every
  response `X-Content-Type-Options: nosniff` and `Referrer-Policy:
  strict-origin-when-cross-origin`; on `/admin` and `/_caracms/` a rule that only the site's own
  pages may frame them; and over https (the proxy's `X-Forwarded-Proto`)
  `Strict-Transport-Security: max-age=31536000`, this host only. A header the site sets itself,
  in middleware or a route, stays as the site set it, so a site with its own can leave them or
  remove them. A browser remembers Strict-Transport-Security for the year: a site that must
  still answer on plain http sets `CARACMS_SECURITY_HEADERS=no-hsts`; `off` adds none; any
  other value stops the start.
- **Worth knowing:** the limits count an IPv6 /64 as one visitor (forms, sign-in links, the
  backup sign-in). Ten wrong pre-launch passwords from one visitor in ten minutes and theirs
  aren't checked again until the ten minutes are up.
- **Worth knowing:** a form with a files field takes two large posts per visitor and four per
  server at once; past that it answers 429 or 503 with `Retry-After`, and the form's own
  message asks the visitor to try again. The GitHub webhook reads at most 1 MB and refuses an
  unsigned post unread; a push bigger than that is picked up by the once-a-minute check.
- **Worth knowing:** without the pre-launch password (or a private site's sign-in), an address
  under `/admin`, `/_caracms/` or `/_astro/` with nothing behind it gets a bare 404, not the
  site's own 404 page.
- **Worth knowing:** form notification emails quote a multi-line answer with `> ` at the start
  of each line, so nothing a visitor typed reads as a line of the email's own.
- **Worth knowing:** set the backup sign-in (`CARACMS_BACKUP_USER`, `CARACMS_BACKUP_PASSWORD`)
  on every site: link requests are limited per address whoever asks, so it's how an editor
  gets in when theirs are used up. On a site with its own imgproxy, leave
  `IMGPROXY_SANITIZE_SVG` on (its default); the Railway file `caracms init --railway` writes
  now states it.

### 0.24.0

- **Breaks:** nothing. A site that doesn't set `visibility` is public, as before, and its pages,
  robots.txt, sitemap and headers are unchanged.
- **Run:** nothing.
- **Shows:** Site Settings has a "Who can read the site" section after "Who can sign in": one
  read-only line saying the site is public, unlisted or private. On a private site, a readers
  list sits in it (the editors' rules: an address or an @domain, never a public mail domain).
- **Adopt:** `visibility` in `caracms.config.ts`: `'public'` (the default), `'unlisted'` (anyone
  with the address; closed robots.txt except Claude-User and ChatGPT-User, `noindex` everywhere,
  no sitemap or canonical links) or `'private'` (only Site Settings' readers and the editors,
  signed in, or a program with a reader's key from `/mcp`). Worth it for docs sites that
  shouldn't be on the open web. Private is enforced by `caracms start`'s gate only: served any
  other way (`node dist/server/entry.mjs`, a static host) the site is open. Private needs the
  live editor's setup (`CARACMS_SECRET`, Redis, GitHub or the cloud key); without it every page
  answers 503, and `/health` still answers.
- **Adopt:** on a Starlight site, re-copy the kit (caracms-starlight → the copy step, keeping the
  site's own changes) to get the visibility handling: three new files (`visibility.ts`,
  `middleware.ts`, `mcp/access.ts`) and changes to `integration.ts`, `PageActions.astro`,
  `blocks/AskAi.astro`, `mcp/browser-page.ts`, `mcp/handler.ts` and `routes/mcp.ts`. On a
  private build the kit hides Ask Claude, Ask ChatGPT and the one-click Connect links (those
  services fetch with no pass), adds Sign out, and the `/mcp` page hands each signed-in reader
  their own key with the Claude, config-file and ChatGPT steps. Unlisted and private builds drop
  Starlight's canonical link and sitemap and say `noindex`. Then `caracms schemas`. A site whose
  own tests build it with the kit's harness (`test/site/`) passes `{ visibility: 'public' }` to
  `build()` once it goes private: a private test build has no cloud behind it, so every page
  answers 503.
- **Worth knowing:** sign-in limits were sized for a few editors: three link requests per
  address and ten per IP per 15 minutes (refused ones and "Send again" count), and a cloud site's 200 sign-in emails a day, shared by readers and editors. An
  office behind one address can hit the first on a busy morning.
- **Worth knowing:** the gate now checks any request path written with a backslash, an encoded
  dot or slash, a dot segment or a doubled slash like a page, even under `/_astro/`, `/health` or
  `/admin`: such a path could reach a page past the pre-launch password before.

### 0.23.0

- **Breaks:** nothing. Nothing in content or on a public page changes.
- **Run:** nothing.
- **Shows:** Site-wide → Media opens a full-screen library in place of the page: a big grid
  with names, sizes and a size line, find, sort and a Show filter, and a detail panel for the
  item selected. Picking a picture from a slot still opens the library in the sidebar. The
  live editor gains **Delete** for images and files (one or several): it refuses anything still
  used in a draft or on the published site, and says where. Local dev on a real bucket shows
  no Delete ("Delete works in the live editor."). Clips can't be deleted yet.
- **Adopt:** on a Starlight site only. The docs kit gains a seventh block, code (Starlight's
  `<Code>`, with a language and an optional file name), and Home's tab title is the site's name
  once. A site with its own `src/starlight-kit/` keeps its copy; to take these, re-copy the kit
  (caracms-starlight → the copy step, keeping the site's own changes), then `caracms schemas`.
- **Adopt:** the mode called self-hosted is now **standalone** everywhere: `caracms init
  --standalone`, `services: 'standalone'`. The old spelling still works, so renaming it in
  `caracms.config.ts` is optional.
- **Worth knowing:** on a standalone site, Delete removes objects from the site's own media
  bucket, so the bucket's key needs delete rights; with a key that can only read and write,
  nothing is removed and Delete says to try again. On a cloud site, the cloud does the delete.
- **Worth knowing:** caracms-tina now converts any Tina site on Astro (Markdown and MDX with
  YAML frontmatter, not only JSON). create-caracms 0.3.1 passes `--standalone` to `caracms
  init`, so it needs caracms 0.23.0 or newer.

### 0.22.0

- **Breaks:** nothing. Nothing in content, on a public page or in the editor changes.
- **Run:** nothing beyond the steps. On a pnpm site, `caracms init --write` (run by the
  upgrade) now pins `packageManager` in package.json if it isn't set, and adds
  `allowBuilds: esbuild: true` and `minimumReleaseAgeExclude: - caracms` to
  pnpm-workspace.yaml, creating the file if needed and keeping everything already there.
  Railway needs these to pick pnpm 12, to install once esbuild comes in, and to take a
  caracms release on the day it's out. Commit them with the upgrade.
- **Run:** on a Railway site, check `.railway/railway.ts` for
  `kv.deploy = { ...kv.deploy, sleepApplication: true }`. The templates no longer set Redis to
  sleep: on a live Redis that wasn't created with it, `railway config plan` shows that line as
  recreating Redis, which loses drafts and sessions. Take the line out unless the site's Redis
  was created with it. imgproxy's own sleep line stays.
- **Adopt:** on a Starlight site only. The docs kit gains a footer (with a link to
  `/llms.txt`), page actions (copy the page as Markdown, open it in an AI tool, connect one to
  the site), an "Ask your AI" block, and an MCP server at `/mcp` behind the kit's `mcp`
  option, plus a built-site test harness. A site with its own `src/starlight-kit/` keeps its
  copy and needs nothing; to take these, follow caracms-starlight → Setup, steps 3, 5 and 8,
  keeping any changes the site made to its copy. Re-copying the kit adds the `askAi` block, so
  run `caracms schemas` afterwards (caracms-starlight → Setup, step 4).
- **Worth knowing:** `npm create caracms --template docs` (create-caracms 0.3.0) makes a new
  Starlight docs site with all of this already set up; it needs caracms 0.22.0 or newer.

### 0.21.0

- **Breaks:** nothing. Nothing in content, on a public page or in the editor changes.
- **Run:** nothing.
- **Adopt:** on a Starlight site only. The docs kit now ships inside the package, at
  `node_modules/caracms/starlight-kit/`, and caracms-starlight copies it from there. A site
  that already has `src/starlight-kit/` keeps its copy and needs nothing; to take the
  package's (it adds `groupLabels` for naming the sidebar's groups), follow caracms-starlight
  → the copy step, and keep any changes the site made to its own copy.
- **Worth knowing:** the package's source is public, at `github.com/CaraCMS/caracms`, and its
  npm page links there; issues are open on that repo. The examples in the skills and the
  README use plain labels and `example.com` addresses now, which changes nothing on a site.

### 0.20.1

- **Breaks:** nothing. Nothing in content, on a public page or in the editor changes.
- **Run:** nothing.
- **Worth knowing:** `caracms audit` now renders each page through the site's own middleware,
  as its dev server does. A site whose pages read something a middleware puts in
  `Astro.locals` (every Starlight site: Starlight's sets `Astro.locals.t`) had every page fail
  with "couldn't be rendered" and nothing checked; its audit now checks them.
- **Worth knowing:** the audit's "Words no field holds" counts more as held, on every site: a
  page's title anywhere on its own page (a layout's `<h1>` outside the blocks), a document's
  title inside a link to that document (a nav, a sidebar, prev/next), and the words of a
  marked heading inside an in-page link to it (a table of contents). So a list that used to
  name every page title in a nav is shorter. On a Starlight site what's left of the chrome is
  Starlight's own fixed words (caracms-starlight → Other traps says how to read them).

### 0.20.0

- **Breaks:** nothing. Nothing in content or on a public page changes.
- **Run:** nothing.
- **Shows:** a shared block placed in a page's body (not a header or footer) now has
  clickable words in the editor's preview, as the header and footer do. The first click
  selects it as the page's block (moved and removed there, as before); a click on its words
  opens the shared block over the page, under "Changes here show on every page that uses
  it", and typing on the page edits it. As in a footer, an empty field now draws its empty
  element in the editor's preview (somewhere to click and type), which can add a little space
  there; the public page is unchanged. Separately, a click on a list item's rich text on the
  page now always puts the caret in that item's editor in the sidebar (it sometimes landed on
  the formatting bar's Bold button, and typing went nowhere).
- **Worth knowing:** nothing in the site's code is needed: the package's field components
  draw the marks. A block component that draws a field without one (plain markup, not
  `<Text>`, `<Lockup>` and the rest, or `<Block field>`) stays unclickable there, as it is
  on its own preview; `caracms audit` reports it, as before.

### 0.19.1

- **Breaks:** nothing. Nothing in content, on a public page or in the editor changes.
- **Run:** nothing.
- **Worth knowing:** `caracms media push` (and the other media commands that talk to the
  site's own bucket) no longer gets a 403 from S3 for a file whose name holds `(`, `)`,
  `!`, `'` or `*`, such as `photo (1).jpg`. A port that worked round it in its own script
  can drop the workaround.

### 0.19.0

- **Breaks:** nothing. Nothing in content or on a public page changes.
- **Run:** `npx caracms schemas` (the Site Settings schema gained `pageFolders`).
- **Shows:** Arrange pages… has New folder beside New group. Folders show in the Pages
  sidebar with their rows under them, and a folder can be put in the addresses (made a
  group) and taken out again from its row on the Arrange screen.
- **Adopt:** folders, on any site whose nav groups pages its addresses don't (a
  "Company" menu over /about and /contact): file those pages in a folder of the same name,
  in the editor or by hand (`caracms-content` → Site Settings).
- **Worth knowing:** a site moved back below 0.19.0 must remove `pageFolders` from
  `content/site-settings.json` first (and the `(<id>)` tokens from `pageOrder`): the older
  `caracms validate` refuses the unknown key.

### 0.18.0

- **Breaks:** nothing. Nothing in content or on a public page changes.
- **Run:** nothing.
- **Shows:** only on a site using CaraCMS Cloud with its spam check switched on (a
  CaraCMS admin setting, off by default). A submission the cloud flags shows "Possibly
  spam" in the inbox list, and its sheet says its email wasn't sent, with **Not spam,
  send it**, which sends it. Separately, on any version, a form email that bounced now
  shows on its submission as not delivered, with the reason.
- **Worth knowing:** folder and bucket submission stores never flag spam. The button
  needs the cloud's `/v1/submissions/not-spam` (live since 2026-11-12); older caracms
  versions show a flagged submission's email as held, with no way to send it, so move a
  site to this release before its spam check is switched on.

### 0.17.1

- **Breaks:** nothing. Only the skills changed; no code did.
- **Worth knowing:** `caracms-tina` now describes a port done in a sitting or two on a
  site nobody is editing: the script converts once, the content is then the site's, and a
  new section 12 says how to re-model it for the editor (order numbers, collections only
  one block reads, featured toggles, icon dropdowns). `caracms-blocks` → Where content
  lives gained the rules it lacked: choose and order where it's shown, a hand order over
  an order field, no words tied to another document's title, an icon is an image field,
  `help` says the limits, the preview shows what the page hides.
- **Adopt:** on a site already ported, read those rules against its collections; a port
  that copied the old CMS's shape one to one usually breaks a few.

### 0.17.0

- **Breaks:** nothing in content or on a public page. A select with no placeholder of its
  own still starts on the form's "Choose…".
- **Run:** `npx caracms schemas`, so `site-settings.schema.json` gains the new Forms words
  (`astro dev` also rewrites it when it starts). On a site part-way through a port from
  Tina: after step 5, copy the new `.claude/skills/caracms-tina/tina-to-caracms.mjs` over
  the site's `scripts/` copy and move its adapt table across. The scaffold now carries a
  template select's `source` and `placeholder` and a field's `watermark` (as `suffix`), and
  leaves a field type caracms doesn't have out with a note that names `rows`.
- **Shows:** Site Settings › Forms gives every select a "Before a choice is made" word
  (blank means the form's "Choose…"), and in the preview a click on a select's first
  choice opens that word, not the form's. An inbox submission opened by its address no
  longer logs a hydration error: the time zone's name on a submission is now the server's
  wording, so it may read "Irish Time" where the browser used to say "Ireland Time".
- **Adopt:** forms gained two things (caracms-blocks → Forms). A select can list a
  collection: `source: { collection: 'jobs', where: 'live' }`, after any fixed `options`,
  checked against the deployed content at each submission. A `type: 'rows'` field holds
  repeating rows of declared `columns` (`select`, `number`, `text`), up to `max`, and one
  column's choices can follow another's pick (`from: { column, field, else }`). The email
  and the inbox show a row a line ("Paint — 2.5 L"); a site's own form markup reads the
  words, each select's `choices` and a narrowed column's `allowed` from `cms.formWords`.
  Smaller: a select takes `placeholder`, a text or tel field takes `suffix`. A site that
  kept a field out of caracms's forms for want of these (an order's products, a job list)
  can now declare it.
- **Worth knowing:** on CaraCMS Cloud a rows submission needs the cloud's 2026-11-11
  deploy (a field's value may be a list of up to 50 rows of up to 20 text columns); it is
  live, and submissions that are all text are unchanged. `caracms audit` no longer lists a
  pageless collection as having one reader when a form's `source` reads it.

### 0.16.0

- **Breaks:** nothing for a site already on caracms. `caracms media push`'s JSON gains a
  `left` count: `{ copied, skipped, left, failed }`. A key not of the upload shape
  (`uploads/<12 hex>/<name>.<ext>`) is now counted in `left` and named on its own line
  instead of failing the run, and the exit code is 0 when nothing failed. A script that
  parses the output reads `failed` as before.
- **Run:** only on a site part-way through a port from Tina. After step 5, copy the new
  `.claude/skills/caracms-tina/tina-to-caracms.mjs` over the site's `scripts/` copy and
  move its adapt table across (the table gained `shared`, `formWords`, `redirects` and
  `formsConfig`; their defaults are the template's). Images and files now take new keys by
  their bytes, so `scripts/tina-media-sizes.json` gives way to `scripts/tina-media-keys.json`:
  the first run with the bucket's `S3_*` settings writes it (commit it, and delete the old
  sizes file). Run once with `S3_*` before relying on an offline run, so each entry
  records its ETag and a file replaced in Tina is noticed. The caracms-tina skill's
  sections 2 and 7 say how.
- **Worth knowing:** CaraCMS Cloud sends no sign-in link until the site's domains are set on
  its page in app.caracms.com (`wrong_address`), nor one to an address not among them. Set
  every address the editor is opened at, branch environments included (caracms-hosting,
  section 3 step 1 and section 4).

### 0.15.0

- **Breaks:** nothing. With the new `vivid` switch off (the default) every page is the same,
  byte for byte.
- **Adopt:** a site with Vivid, the feedback widget, on it sets `vivid: true` in
  `defineSite({ … })`. Every field drawn through `<Text>`, `<RichText>`, `<Lockup>`,
  `<Buttons>`, `<Link>`, `<Media>` or `<Block field>` then carries, on public pages only,
  `data-vivid-field` (`pages/about#blocks.2.heading`, `settings#contact.phone`,
  `shared/footer#block.address`) and `data-vivid-edit` (the document's absolute `/admin`
  address), so a pin names the field and links to it in the editor (README → Vivid feedback
  attributes). The build takes the address from Astro's `site`, else `SITE_URL`, else
  Railway's domain, and warns when it has none. Fields a block draws by hand
  (`{block.heading}` straight into the markup) aren't tagged: move them onto the package's
  components. The route must read its document with `readDocument` (the starter's
  `[...path].astro` does); a document built in code, like the 404's, has its own fields
  untagged.
- **Shows:** nothing in the editor; the preview never carries these attributes. Check one
  built page's HTML for `data-vivid-field`.

### 0.14.0

- **Breaks:** nothing on screen. Every `<h2>` and `<h3>` drawn by `<RichText>` now has an
  `id`: GitHub's slug of its text, made unique across the page with `-1`, `-2`… in page
  order. Stored content is unchanged (ids are never saved). If the site's own tests compare
  rich-text HTML exactly, add the `id` to the expected markup.
- **Shows:** in the editor's block list, a block whose words are all in rich text or in a
  list now shows them instead of "Nothing in it yet" (a block that opens with a select shows
  its choice first: "Tip · …"). Rich-text list items show their words instead of "Empty",
  and a row with no text field of its own (a table row of cells) is named by its first item.
- **Adopt:** `pageHeadings(site, document, { collection, read })` and `headingId(text, seen)`
  from `caracms/content` give a page's headings for a table of contents and matching anchors
  (README → Rich text: heading ids). `media({ altFrom: 'capture' })` names a text field beside
  an image: a picture placed with no alt starts with that field's words. A new site skill,
  `caracms-starlight`, is copied by step 5; it's only for Astro Starlight docs sites.

### 0.13.3

- **Breaks:** nothing. Nothing to change; restart `astro dev` after upgrading.
- **Shows:** the editor works in `astro dev` on a site with `@astrojs/react`. Before
  0.13.3 the sidebar drew but the preview pane never appeared, and /admin's console said
  `$RefreshSig$ is not defined`: React's Fast Refresh instrumented the editor, and /admin
  never loaded its preamble. /admin now loads the site's before-hydration scripts first,
  as an island page does. The built site (`caracms start`) was never affected.

### 0.13.2

- **Breaks:** nothing in the site. `caracms audit` now exits 1 when any document couldn't
  be rendered (those weren't checked), and its last line says how many instead of "quiet";
  a script that runs it sees the failure.
- **Run:** a site with React, Preact, Svelte, Vue or Solid islands re-runs `caracms audit`
  after upgrading. Before 0.13.2 every page holding a framework component failed with
  "Unable to render X", and the audit still said quiet; it now renders them with the
  site's own renderers, so expect findings it never showed. An island's server-rendered
  HTML counts like any other markup: a field it draws needs `data-cms-field` on its
  element (hand the island the marker as a prop, from `cms.preview`), and words of its own
  are words no field holds. A slot block (header, footer) whose component's outermost
  element is an island rather than `<Block cms={cms}>` is now reported by name: wrap the
  island in `<Block cms={cms} as="header">` (or whatever element it should be). Without
  that root nothing in the editor's preview opens the shared block, and its links' words
  count as no field's.

### 0.13.1

- **Breaks:** nothing. Adds this skill, `caracms-upgrade`: step 5 copies it, and init lists
  it in the site's `CLAUDE.md`. A site whose `minimumReleaseAgeExclude` names caracms
  version by version moves to the bare name (step 3).

### 0.13.0

- **Breaks:** nothing.
- **Shows:** the editor's restyle (warmer neutrals, a dark bar, a fixed green Publish).
  Site Settings' brand colour is a row of six presets (Navy, Slate, Petrol, Plum, Walnut,
  Ink) and paints the editor's main buttons and switches. A site whose stored colour isn't
  a preset keeps it, shown as "Current"; nothing migrates.

### 0.12.0

- **Breaks:** nothing.
- **Shows:** Replace… on an image in the library: every page using it takes the new
  picture.

### 0.11.2

- **Breaks:** nothing. The skills changed (what the first two moves onto 0.11 taught):
  step 5 copies them.

### 0.11.1

- **Breaks:** nothing. Fixes: bare boolean attributes, audit's own media (it draws
  images without the site's media set up), and links a frame builds in code.

### 0.11.0

- **Breaks:** nothing. With no words set in Site Settings, every form reads as it did.
- **Run:** `validate` may say `content/site-settings.json` isn't in the editor's layout:
  `validate --fix`, its own commit.
- **Shows:** Site Settings › Forms holds each form's words; a block with states gets a
  switch over the preview.
- **Adopt:** `order: 'manual'` on a collection kept in a hand order (in place of a number
  on each entry); `states` on a block whose look changes (a form's sent state); a form in
  the site's own markup reads its words with `cms.formWords(form)`; `caracms audit` lists
  every word no field holds. On the first two sites audit's first run listed well over a
  hundred lines: that's a scheduled job (`caracms-adopt` → the editor walk), not part of
  the bump.

### 0.10.0 (edit in context)

- **Breaks:**
  - A page or fields-collection field named `frame`: the name is now a page's pick of
    header and footer. Rename the field (and its content) before upgrading.
  - A block context built by hand is a type error: `BlockContext.settings` and `.of` are
    required. Use the page's `PageProps.cms`; a code route outside the page component (a
    design-system page) uses `siteSettingsContext(site, Astro.locals)` from
    `caracms/content`.
- **Shows:** a click on what the page shows opens where it lives; another document's
  element (a shared block, Site Settings) opens that document over the page. The preview
  is the page with scripts off: everything showing, nothing moving.
- **Adopt:** the header and footer as Shared slot blocks (`slot: 'header' | 'footer'`,
  drawn by `<Slot>`); marking sources (`cms.settings`, `cms.of(entry)`,
  `<Block cms field>`) so a click opens the right document (`caracms-blocks`).

### 0.9.1

- **Breaks:** nothing. init leaves a set-up site's deleted starter components alone.

### 0.9.0

- **Breaks:** the skills move from links to copies. **Run** `npx caracms init --write`
  before pushing: it copies the skills into `.claude/skills/`, removes pnpm's
  `pnpm-caracms-*` links and takes `permissions: caracms: skills: true` out of
  `pnpm-workspace.yaml`. Left in, that approval fails the host's install
  (`ERR_PNPM_NO_AGENT_SKILLS_DIR`).

Releases before 0.9.0 aren't covered: no site in use is on one.
