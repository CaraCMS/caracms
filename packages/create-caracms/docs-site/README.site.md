# {{title}}

A docs site made with [CaraCMS](https://www.npmjs.com/package/caracms) and [Starlight](https://starlight.astro.build). The pages are in `content/pages/`, edited in the editor at `/admin`.

## Running it

```sh
{{install}}
{{dev}}
```

The site is at http://localhost:4321, and the editor at http://localhost:4321/admin.

Search only works on a built site. To try it, build it and run the built server:

```sh
{{built}}
```

Then open http://127.0.0.1:4322.

## Deploying

Set `SITE_URL` to the site's public address when the site is built, not only where it runs. The pages are built ahead of time, so without it the page actions' Connect links and the Ask your AI prompts point at `localhost`.

## Checks

```sh
{{validate}}
{{check}}
{{test}}
```
