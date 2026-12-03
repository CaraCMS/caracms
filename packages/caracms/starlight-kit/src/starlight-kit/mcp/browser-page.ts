/**
 * What a browser gets at `/mcp`: the setup page for connecting the site to Claude or ChatGPT
 * (a page that only gave the address would leave people stuck).
 *
 * - What you get, led by an example question when the site gives one (`mcp: { example }`).
 * - The connector URL with a Copy button.
 * - **Claude** (`#claude`): a "Connect to Claude" button, Claude's install link that opens its
 *   "Add custom connector" dialog filled in (links.ts), the line for Team and Enterprise plans
 *   (an Owner adds it, with the admin link), and how to turn it on in a chat.
 * - **ChatGPT** (`#chatgpt`): its steps, from OpenAI's developer docs, since ChatGPT has no
 *   install link for a custom server. Kept short: OpenAI moves these menus.
 *
 * No Starlight, inline CSS with a dark variant, `noindex`. Generic words: the site's name is
 * passed in. The page actions' "Connect to ChatGPT" links to `#chatgpt`.
 *
 * On a private site (`access`, access.ts) a signed-in person gets their key instead of the
 * one-click links, which would hand over `/mcp` with no key, and the "nothing to sign in to" line:
 * - one line saying the help is private, the key is theirs, and it ends with their access
 * - the connector URL and the key, each with a Copy button
 * - **Claude**: add a custom connector with the URL, and the `Authorization` request header
 * - **Tools set up with a file** (`#config`: Claude Code, Cursor): a snippet with both filled in
 * - **ChatGPT**: the same steps with their personal address (`/mcp/<key>`, which caracms
 *   start's gate takes as the key) and "No authentication", and a line not to share it
 * With no key to give (the shared backup account, keys off under the pre-launch password, or a
 * key that couldn't be made) the page says why, and nothing else.
 *
 * The site's look: `css` (`starlightKit({ mcp: { css } })`) is the site's own stylesheet, added
 * after the page's styles so it wins. What there is to style:
 * - the variables on `:root`: `--bg`, `--fg`, `--muted`, `--box` (the URL and the example),
 *   `--line`, `--btn`, `--btn-fg`. The dark variant sets the same ones, so a stylesheet that
 *   sets them all (and `color-scheme: light`) makes the page one theme.
 * - the markup: `main`, `h1`, `h2`, `.lead`, `blockquote` (the example), `.url` (its `code` and
 *   Copy `button.quiet`), `section` (`#claude`, `#chatgpt`, and on a private site `#config`),
 *   `a.button`, `.note`, and on a private site `pre` (the config snippet).
 */
import type { PageAccess } from './access.ts';
import { claudeInstallUrl, claudeOrgInstallUrl } from './links.ts';

const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A value shown in a box with a Copy button (the connector URL, the key, a header). */
const copyBox = (value: string): string => {
	const text = escapeHtml(value);
	return `<div class="url"><code>${text}</code><button type="button" class="quiet" data-copy="${text}">Copy</button></div>`;
};

/** The ChatGPT steps: the same for everyone but the address to paste and what follows it. */
const chatgptSteps = (site: string, address: string): string => `<li>On the web, go to <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer">chatgpt.com/plugins</a>.</li>
<li>Click <strong>+</strong>, then <strong>Add custom MCP server</strong>.</li>
<li>Name it ${site}, and paste ${address} as the <strong>Server URL</strong>.</li>
<li>Choose <strong>No authentication</strong>, confirm the warning, and click <strong>Create as a plugin</strong>.</li>
<li>In a chat, type <strong>@</strong> and choose ${site}.</li>`;

const CHATGPT_PLANS = `<p class="note">Whether you can add one depends on your ChatGPT plan, and in a work workspace an admin may need to allow it.</p>`;

/** A name for the server in a config file: the site's name in lowercase words joined by dashes. */
const serverKey = (name: string): string =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '') || 'docs';

/** The snippet for tools set up with a file (Claude Code's `.mcp.json`, Cursor's `mcp.json`). */
export const configSnippet = (name: string, endpoint: string, key: string): string =>
	JSON.stringify({ mcpServers: { [serverKey(name)]: { type: 'http', url: endpoint, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

/** The page's body for everyone on a public or unlisted site, and under `astro dev`. */
function openBody(name: string, endpoint: string, example: string | null): string {
	const site = escapeHtml(name || 'this site');
	const install = escapeHtml(claudeInstallUrl(name || 'Docs', endpoint));
	const orgInstall = escapeHtml(claudeOrgInstallUrl(name || 'Docs', endpoint));
	return `<p class="lead">Connect ${site} to your AI once, then just ask${example ? ', for example:' : '.'}</p>
${example ? `<blockquote>${escapeHtml(example)}</blockquote>
` : ''}<p>It looks the answer up in the help and links the page it used, so you can check it. It only reads the public help, so there's nothing to sign in to.</p>
<p>The connector URL:</p>
${copyBox(endpoint)}

<section id="claude">
<h2>Claude</h2>
<p>This opens Claude with the details filled in. Check them and click <strong>Add</strong>.</p>
<a class="button" href="${install}" target="_blank" rel="noopener noreferrer">Connect to Claude</a>
<p class="note">To use it in a chat, click <strong>+</strong>, then <strong>Connectors</strong>, and turn on ${site}.</p>
<p class="note">On a Team or Enterprise plan, an Owner adds connectors for everyone: <a href="${orgInstall}" target="_blank" rel="noopener noreferrer">add it for your organisation</a>. On the Free plan you can add one custom connector.</p>
</section>

<section id="chatgpt">
<h2>ChatGPT</h2>
<ol>
${chatgptSteps(site, 'the connector URL above')}
</ol>
${CHATGPT_PLANS}
</section>`;
}

/** The page's body for a person signed in to a private site, with their key. */
function keyBody(name: string, endpoint: string, example: string | null, key: string): string {
	const site = escapeHtml(name || 'this site');
	const personal = `${endpoint}/${key}`;
	return `<p class="lead">Connect ${site} to your AI once, then just ask${example ? ', for example:' : '.'}</p>
${example ? `<blockquote>${escapeHtml(example)}</blockquote>
` : ''}<p>${site} is private. The key below is yours: it lets an AI tool read the help as you, and it stops working when your access does.</p>
<p>The connector URL:</p>
${copyBox(endpoint)}
<p>Your key:</p>
${copyBox(key)}

<section id="claude">
<h2>Claude</h2>
<ol>
<li>Go to <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer">claude.ai/customize/connectors</a> and add a custom connector.</li>
<li>Name it ${site}, and paste the connector URL above as its URL.</li>
<li>Under <strong>Request headers</strong>, add <strong>Authorization</strong> with this value:
${copyBox(`Bearer ${key}`)}</li>
<li>Click <strong>Add</strong>.</li>
</ol>
<p class="note">To use it in a chat, click <strong>+</strong>, then <strong>Connectors</strong>, and turn on ${site}.</p>
</section>

<section id="config">
<h2>Claude Code, Cursor and other tools set up with a file</h2>
<p>Add this to the tool's MCP settings file (<strong>.mcp.json</strong> in Claude Code, <strong>mcp.json</strong> in Cursor):</p>
<pre><code>${escapeHtml(configSnippet(name, endpoint, key))}</code></pre>
<button type="button" class="quiet" data-copy="${escapeHtml(configSnippet(name, endpoint, key))}">Copy</button>
</section>

<section id="chatgpt">
<h2>ChatGPT</h2>
<p>ChatGPT takes your key in the address instead:</p>
${copyBox(personal)}
<ol>
${chatgptSteps(site, 'this address')}
</ol>
<p class="note">This address has your key in it, so it's yours alone: don't share it.</p>
${CHATGPT_PLANS}
</section>`;
}

/** Why a private site's page has no key for this person. */
const NO_KEY: Record<'keys-off' | 'backup' | 'no-key', (site: string) => string> = {
	'keys-off': (site) => `${site} is private, and keys are off while the site's pre-launch password is on, so there's no key to connect an AI tool with yet.`,
	backup: (site) => `${site} is private, and you're signed in with its backup account, which is shared, so it gets no key. Sign in with your own address to get one.`,
	'no-key': (site) => `${site} is private, and a key couldn't be made just now. Reload the page to try again.`,
};

/** The page's body on a private site when there's no key to give. */
function noKeyBody(name: string, why: keyof typeof NO_KEY): string {
	const site = escapeHtml(name || 'this site');
	const signOut = why === 'backup' ? `\n<form method="post" action="/admin/login/signout"><button type="submit" class="quiet">Sign out</button></form>` : '';
	return `<p class="lead">${NO_KEY[why](site)}</p>${signOut}`;
}

/** Styles only the key's page uses (the config snippet, a copy box inside a step), so the open page stays as it was. */
const KEY_STYLES = `	pre { margin: 0 0 0.5rem; padding: 0.6rem 0.8rem; background: var(--box); border: 1px solid var(--line); border-radius: 8px; font-size: 0.85rem; overflow-x: auto; color: var(--fg); }
	li > .url { margin-top: 0.4rem; }
`;

export function browserPage(name: string, endpoint: string, example: string | null = null, css: string | null = null, access: PageAccess = { kind: 'open' }): string {
	const site = escapeHtml(name || 'this site');
	const body = access.kind === 'open' ? openBody(name, endpoint, example) : access.kind === 'key' ? keyBody(name, endpoint, example, access.key) : noKeyBody(name, access.kind);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Use ${site} in Claude or ChatGPT</title>
<style>
	:root { color-scheme: light dark; --bg: #fff; --fg: #1a1a1a; --muted: #5c5c5c; --box: #f4f4f5; --line: #e2e2e5; --btn: #1a1a1a; --btn-fg: #fff; }
	@media (prefers-color-scheme: dark) { :root { --bg: #17181c; --fg: #ececec; --muted: #a3a3a3; --box: #23252b; --line: #3a3c42; --btn: #ececec; --btn-fg: #17181c; } }
	* { box-sizing: border-box; }
	body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, sans-serif; }
	main { max-width: 38rem; margin: 0 auto; padding: 3.5rem 1rem 4rem; }
	h1 { font-size: 1.6rem; line-height: 1.25; margin: 0 0 0.75rem; }
	h2 { font-size: 1.15rem; margin: 0 0 0.75rem; }
	p, li { color: var(--muted); }
	p { margin: 0 0 1rem; }
	strong { color: var(--fg); font-weight: 600; }
	a { color: inherit; }
	section { margin-top: 1.5rem; padding: 1.25rem; border: 1px solid var(--line); border-radius: 10px; }
	.url { display: flex; gap: 0.5rem; align-items: stretch; margin-bottom: 0.5rem; }
	.url code { flex: 1; min-width: 0; padding: 0.6rem 0.8rem; background: var(--box); border: 1px solid var(--line); border-radius: 8px; font-size: 0.95rem; overflow-wrap: anywhere; color: var(--fg); }
	button, .button { display: inline-flex; align-items: center; justify-content: center; padding: 0.6rem 1rem; border: 1px solid var(--btn); border-radius: 8px; background: var(--btn); color: var(--btn-fg); font: inherit; font-size: 0.95rem; font-weight: 600; text-decoration: none; cursor: pointer; white-space: nowrap; }
	button.quiet { background: transparent; color: var(--fg); border-color: var(--line); }
	.button { margin-bottom: 1rem; }
	ol { margin: 0 0 1rem; padding-left: 1.25rem; }
	li { margin-bottom: 0.4rem; }
	.lead { color: var(--fg); font-size: 1.05rem; }
	blockquote { margin: 0 0 1rem; padding: 0.75rem 1rem; background: var(--box); border: 1px solid var(--line); border-radius: 8px; color: var(--fg); font-size: 1.05rem; }
	.note { font-size: 0.9rem; margin: 0; }
	.note + .note { margin-top: 0.5rem; }
${access.kind === 'key' ? KEY_STYLES : ''}</style>
${css ? `<style>
${css.replace(/<\/(style)/gi, '<\\/$1')}
</style>
` : ''}</head>
<body>
<main>
<h1>Use ${site} in Claude or ChatGPT</h1>
${body}
</main>
<script>
	document.addEventListener('click', async (event) => {
		const button = event.target.closest('button[data-copy]');
		if (!button) return;
		try {
			await navigator.clipboard.writeText(button.dataset.copy);
			button.textContent = 'Copied';
		} catch {
			button.textContent = 'Couldn’t copy';
		}
		setTimeout(() => (button.textContent = 'Copy'), 2000);
	});
</script>
</body>
</html>
`;
}
