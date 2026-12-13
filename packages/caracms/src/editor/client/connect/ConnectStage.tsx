/**
 * Connect Claude, on the stage: what the connector is, Make a key (the key itself, once, in
 * that slot), how to add it to Claude, and the person's keys with End. One page, top to
 * bottom, the same in every state that has keys to give; a site with no connector, the
 * backup account and an unreachable cloud each get one note instead.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useEditor, useStore } from '../context.tsx';
import { openDialog } from '../documents/dialogs.tsx';
import { Icon } from '../shell/Icons.tsx';
import type { ConnectorKeyView } from '../../types.ts';
import { connectFor, dayOf, serverName, usedOf, workingKeys } from './store.ts';

export const CONNECT_DOCS = 'https://docs.caracms.com/editor/claude/';
const CLOUD_DOCS = 'https://docs.caracms.com/develop/cloud/';
const DOCS_MCP = 'https://docs.caracms.com/mcp';
const CLAUDE_CONNECTORS = 'https://claude.ai/customize/connectors';

const lower = (text: string) => text.replace(/^(Today|Yesterday|Just now|Not yet)/, (m) => m.toLowerCase());

function CopyButton({ value }: { value: string | null }) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	if (value === null) {
		return (
			<button type="button" className="btn sm" disabled title="Make a key first">
				<Icon name="copy" size="sm" />
				<span>Copy</span>
			</button>
		);
	}
	return (
		<button type="button" className="btn sm" data-act="copy" onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}>
			<Icon name={copied ? 'check' : 'copy'} size="sm" />
			<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
		</button>
	);
}

/** A value with Copy beside it. */
function CopyBox({ value, big }: { value: string; big?: boolean }) {
	return (
		<div className={big ? 'cx-copy big' : 'cx-copy'}>
			<code>{value}</code>
			<CopyButton value={value} />
		</div>
	);
}

const Placeholder = () => (
	<span className="cx-ph" title="Make a key and it goes here">
		your key
	</span>
);

/**
 * A value holding the key (`before` + key + `after`), with Copy: until there's a key its
 * place is the "your key" chip and Copy is off, so a half-made value is never copied.
 */
function KeyCopy({ before, after = '', keyText, pre }: { before: string; after?: string; keyText: string | null; pre?: boolean }) {
	const shown: ReactNode = keyText ? <span className="k">{keyText}</span> : <Placeholder />;
	const value = keyText ? `${before}${keyText}${after}` : null;
	if (pre) {
		return (
			<div className="cx-pre">
				<pre className={before.includes('\n') ? undefined : 'wrap'}>
					<code>
						{before}
						{shown}
						{after}
					</code>
				</pre>
				<CopyButton value={value} />
			</div>
		);
	}
	return (
		<div className={keyText ? 'cx-copy' : 'cx-copy ph'}>
			<code>
				{before}
				{shown}
				{after}
			</code>
			<CopyButton value={value} />
		</div>
	);
}

function Lead({ site, you }: { site: string; you: string }) {
	return (
		<div>
			<p className="cx-lead">Tell Claude what to change on {site}, in your own words, and it makes the edits here for you.</p>
			<ul className="cx-points">
				<li>
					<Icon name="check" />
					<span>Every edit arrives as a draft under your name, waiting for Publish, as if you’d made it yourself.</span>
				</li>
				<li>
					<Icon name="check" />
					<span>Nothing goes live unless you ask Claude to publish.</span>
				</li>
				<li>
					<Icon name="check" />
					<span>If someone else is editing a page, Claude leaves it alone and tells you.</span>
				</li>
			</ul>
			{you ? (
				<p className="cx-as">
					Keys you make here are yours: Claude edits as <b>{you}</b>.
				</p>
			) : null}
		</div>
	);
}

function MakeKey() {
	const editor = useEditor();
	const connect = connectFor(editor);
	const busy = useStore(connect.state, (s) => s.busy === 'make');
	const error = useStore(connect.state, (s) => s.makeError);
	const [label, setLabel] = useState('');
	const submit = (event: FormEvent) => {
		event.preventDefault();
		const name = label.trim();
		if (!name) return;
		void connect.make(name).then((made) => made && setLabel(''));
	};
	return (
		<section className="cx-card" data-connect="make">
			<div className="cx-hd">
				<h3>Make a key</h3>
			</div>
			<form className="cx-make" onSubmit={submit}>
				<div>
					<label className="field-label" htmlFor="cx-label">
						What’s it for?
					</label>
					<input className="input" id="cx-label" name="label" autoComplete="off" placeholder="Claude on my laptop" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} aria-describedby="cx-label-help" />
				</div>
				<button type="submit" className="btn ink" data-act="make-key" disabled={busy || !label.trim()}>
					<Icon name="key" size="sm" />
					Make a key
				</button>
				{error ? (
					<p className="err" role="alert">
						{error}
					</p>
				) : null}
			</form>
			<p className="field-help" id="cx-label-help">
				A name so you can tell your keys apart, such as the computer it’s on. You’ll see the key once.
			</p>
		</section>
	);
}

function NewKey({ made }: { made: { key: string; label: string } }) {
	const connect = connectFor(useEditor());
	return (
		<div className="cx-new" data-connect="new-key">
			<div className="cx-hd">
				<Icon name="key" />
				<h3>Your key for “{made.label}”</h3>
			</div>
			<CopyBox value={made.key} big />
			<p className="why">
				<b>Copy it now: it won’t be shown again.</b> Once you leave this page only its last four characters are. Lost it? End it and make another.
			</p>
			<div className="acts">
				<button type="button" className="btn" data-act="key-done" onClick={() => connect.done()}>
					<Icon name="check" size="sm" />
					Done, I’ve copied it
				</button>
			</div>
		</div>
	);
}

function HowTo({ site, address, keyText, context }: { site: string; address: string; keyText: string | null; context: 'empty' | 'made' | 'list' }) {
	const name = serverName(site);
	const snippetStart = JSON.stringify({ mcpServers: { [name]: { type: 'http', url: address, headers: { Authorization: 'Bearer @@' } } } }, null, 2);
	const [snippetBefore, snippetAfter] = snippetStart.split('@@') as [string, string];
	return (
		<section className="cx-connect" data-connect="how">
			<div className="cx-hd">
				<h3>Add it to Claude</h3>
			</div>
			<p className="cx-intro">
				{context === 'empty' ? (
					<>
						Make a key above and it fills in below, wherever it says <Placeholder />.
					</>
				) : context === 'made' ? (
					'Your new key is filled in below. Copy each value as you go.'
				) : (
					<>
						Put the key you copied where it says <Placeholder />. A key is only shown once, so for a new computer, make a new one above.
					</>
				)}
			</p>
			<div className="cx-how">
				<div>
					<span className="cx-lbl">The connector’s address</span>
					<CopyBox value={address} />
				</div>
				<div className="cx-card">
					<h4>In the Claude app or claude.ai</h4>
					<ol className="cx-steps">
						<li>
							<div>
								Go to{' '}
								<a href={CLAUDE_CONNECTORS} target="_blank" rel="noopener noreferrer">
									claude.ai/customize/connectors
								</a>{' '}
								and add a custom connector.
							</div>
						</li>
						<li>
							<div>
								Name it <strong>{site}</strong>, and paste the connector’s address above as its URL.
							</div>
						</li>
						<li>
							<div>
								Under <strong>Request headers</strong>, add <strong>Authorization</strong> with this value:
								<KeyCopy before="Bearer " keyText={keyText} />
							</div>
						</li>
						<li>
							<div>
								Click <strong>Add</strong>.
							</div>
						</li>
					</ol>
					<p className="cx-tip">
						To use it in a chat, click <strong>+</strong>, then <strong>Connectors</strong>, and turn on {site}.
					</p>
				</div>
				<div className="cx-card">
					<h4>In Claude Code</h4>
					<p className="cx-tip" style={{ marginTop: 'var(--space-1)' }}>
						Run this in a terminal:
					</p>
					<KeyCopy pre before={`claude mcp add --transport http ${name} ${address} --header "Authorization: Bearer `} after={'"'} keyText={keyText} />
					<p className="cx-tip">
						It’s added for the folder you run it in. Add <strong>--scope user</strong> to have it in every folder.
					</p>
					<details className="cx-alt">
						<summary>
							<Icon name="chev-r" size="xs" />
							Or add it to .mcp.json instead
						</summary>
						<KeyCopy pre before={snippetBefore} after={snippetAfter} keyText={keyText} />
					</details>
				</div>
			</div>
		</section>
	);
}

function KeyRow({ k, isNew }: { k: ConnectorKeyView; isNew: boolean }) {
	const editor = useEditor();
	const ended = k.endedAt !== null;
	const made = dayOf(k.madeAt);
	const used = usedOf(k.lastUsedAt);
	return (
		<div className={['cx-k', isNew && 'is-new', ended && 'is-ended'].filter(Boolean).join(' ')} role="row" data-key={k.id}>
			<span className="cx-k-l" role="cell">
				<b>{k.label}</b>
				{isNew ? <span className="chip live">New</span> : null}
				{ended ? <span className="chip">Ended {lower(dayOf(k.endedAt!))}</span> : null}
			</span>
			<span className="cx-k-4" role="cell">
				…{k.lastFour}
			</span>
			<span className="cx-k-m" role="cell">
				{made}
			</span>
			<span className="cx-k-u" role="cell">
				{used}
			</span>
			<span className="cx-k-meta">
				…{k.lastFour} · made {lower(made)} · {ended ? `ended ${lower(dayOf(k.endedAt!))}` : `used ${lower(used)}`}
			</span>
			<span className="cx-k-a" role="cell">
				{ended ? null : (
					<button type="button" className="btn sm ghost del" data-act="end-key" aria-label={`End ${k.label}`} onClick={() => openDialog(editor, { kind: 'connector-end', id: k.id })}>
						End
					</button>
				)}
			</span>
		</div>
	);
}

function Keys({ keys, madeId }: { keys: ConnectorKeyView[]; madeId: string | null }) {
	const working = workingKeys(keys).length;
	return (
		<section data-connect="keys">
			<div className="cx-hd">
				<h3>Your keys</h3>
				<span className="n">
					{working} working{keys.length > working ? ` · ${keys.length - working} ended` : ''}
				</span>
			</div>
			<div className="cx-keys" role="table" aria-label="Your keys">
				<div className="cx-k head" role="row">
					<span role="columnheader">Label</span>
					<span role="columnheader">Key</span>
					<span role="columnheader">Made</span>
					<span role="columnheader">Last used</span>
					<span role="columnheader">
						<span className="sr">End</span>
					</span>
				</div>
				{keys.map((k) => (
					<KeyRow key={k.id} k={k} isNew={k.id === madeId} />
				))}
			</div>
		</section>
	);
}

const AlsoDocs = () => (
	<div className="cx-card cx-also">
		<div className="cx-hd" style={{ marginBottom: 'var(--space-1)' }}>
			<h4>Ask how-to questions too</h4>
		</div>
		<p className="cx-tip" style={{ marginTop: 0 }}>
			Add the CaraCMS docs as a second connector, the same way as above, with this address and no request header. Then Claude can also answer “how do I…” questions about the editor in the same chat.
		</p>
		<CopyBox value={DOCS_MCP} />
	</div>
);

const MoreHelp = () => (
	<p className="cx-foot">
		More help:{' '}
		<a href={CONNECT_DOCS} target="_blank" rel="noopener noreferrer">
			Using Claude with your site
		</a>
	</p>
);

export function ConnectStage() {
	const editor = useEditor();
	const connect = connectFor(editor);
	const { setup, made, busy } = useStore(connect.state);
	const brand = useStore(editor.brand, (b) => b.name);
	useEffect(() => {
		void connect.load();
	}, [connect]);
	const site = setup?.site || brand;
	// Opened by its address the page starts with the server's answer; opened from the menu it only ever draws in the browser.
	const address = setup?.address ?? (typeof location === 'undefined' ? '/_caracms/mcp' : `${location.origin}/_caracms/mcp`);
	const you = setup?.you ?? editor.you?.email ?? '';
	const host = address.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
	const keys = setup?.keys ?? [];
	let body: ReactNode;
	if (setup?.state === 'self-hosted') {
		body = (
			<div className="cx-none" data-connect="self-hosted">
				<div className="note">
					<Icon name="cloud-off" />
					<div>
						<b>
							The Claude connector needs CaraCMS Cloud, and {site} doesn’t use it.
						</b>
						<p>
							<a href={CLOUD_DOCS} target="_blank" rel="noopener noreferrer">
								About CaraCMS Cloud
							</a>
						</p>
					</div>
				</div>
			</div>
		);
	} else if (setup?.state === 'backup') {
		body = (
			<div className="cx-none" data-connect="backup">
				<div className="note">
					<Icon name="user" />
					<div>
						<b>The backup account gets no key.</b>
						<p>You’re signed in with {site}’s backup account, which is shared. Sign in with your own address to make a key.</p>
						<div className="acts">
							<button type="button" className="btn sm" data-act="sign-out" onClick={() => void editor.signOut()}>
								<Icon name="signout" size="sm" />
								Sign out
							</button>
						</div>
					</div>
				</div>
			</div>
		);
	} else if (setup?.state === 'unavailable') {
		body = (
			<>
				<Lead site={site} you={you} />
				<div className="note warn" role="alert" data-connect="unavailable">
					<Icon name="warn" />
					<div>
						<b>Your keys can’t be shown or made just now.</b>
						<p>{setup.reason ?? 'CaraCMS Cloud isn’t answering, and Claude can’t use your keys until it does.'} The editor itself works as usual.</p>
						<div className="acts">
							<button type="button" className="btn sm" data-act="retry" disabled={busy === 'load'} onClick={() => void connect.load()}>
								<Icon name="refresh" size="sm" />
								Try again
							</button>
						</div>
					</div>
				</div>
			</>
		);
	} else {
		// Before the first answer the page is already whole: what it is, Make a key and the steps need nothing from the server.
		body = (
			<>
				<Lead site={site} you={you} />
				{made ? <NewKey made={made} /> : <MakeKey />}
				<HowTo site={site} address={address} keyText={made?.key ?? null} context={made ? 'made' : keys.length ? 'list' : 'empty'} />
				{keys.length ? <Keys keys={keys} madeId={made?.id ?? null} /> : null}
				<AlsoDocs />
				<MoreHelp />
			</>
		);
	}
	return (
		<div className="stage-cx" data-stage="connect" data-connect-state={setup?.state ?? 'loading'}>
			<div className="ct-head">
				<div className="ct-title">
					<Icon name="chat" />
					<h2>Connect Claude</h2>
					<span className="ct-sub">{host}</span>
				</div>
				<button type="button" className="btn sm" data-act="connect-back" onClick={() => editor.goUp()}>
					<Icon name="chev-l" size="sm" />
					Back to Home
				</button>
			</div>
			<div className="cx-scroll">
				<div className="cx-col">{body}</div>
			</div>
		</div>
	);
}
