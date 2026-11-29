/**
 * The docs kit's code block: a command, a config file or a snippet, drawn with Starlight's
 * <Code> (syntax colours, a copy button, an optional file name as its title).
 *
 * Stored: { "type": "code", "code": "npm install caracms", "lang": "sh" }
 * and, with a file name: { "type": "code", "code": "…", "lang": "ts", "title": "caracms.config.ts" }
 *
 * `code` is plain text, line breaks as `\n`, typed in the block's settings (never on the page:
 * the page shows it coloured). `lang` is one of CODE_LANGS' values; anything else reads as plain
 * text. caracms rich text has no inline code, so a command inside a sentence stays plain words.
 */
import { select, text, type BlockConfig, type BlockData } from 'caracms/config';

/** The languages offered, by the name Starlight's highlighter knows them by. Plain text first: the default. */
export const CODE_LANGS = [
	{ value: 'text', label: 'Plain text' },
	{ value: 'sh', label: 'Shell' },
	{ value: 'js', label: 'JavaScript' },
	{ value: 'ts', label: 'TypeScript' },
	{ value: 'astro', label: 'Astro' },
	{ value: 'json', label: 'JSON' },
	{ value: 'html', label: 'HTML' },
	{ value: 'css', label: 'CSS' },
	{ value: 'yaml', label: 'YAML' },
	{ value: 'md', label: 'Markdown' },
	{ value: 'diff', label: 'Diff' },
] as const;
export type CodeLang = (typeof CODE_LANGS)[number]['value'];

/** Other names a Markdown fence uses for the same languages (the reader maps them). */
const ALIASES: Record<string, CodeLang> = {
	bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', shellscript: 'sh',
	javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
	typescript: 'ts', tsx: 'ts',
	jsonc: 'json', json5: 'json',
	yml: 'yaml', markdown: 'md', mdx: 'md', txt: 'text', plaintext: 'text', plain: 'text',
};

export const codeBlock = {
	label: 'Code',
	component: 'src/starlight-kit/blocks/Code.astro',
	help: 'A command, a config file or a snippet, shown in a box with a copy button.',
	fields: {
		code: text({ label: 'Code', multiline: true }),
		lang: select({ label: 'Language', options: CODE_LANGS.map((l) => ({ value: l.value, label: l.label })), default: 'text' }),
		title: text({ label: 'File name', help: 'Optional. Shown above the code, such as astro.config.mjs.' }),
	},
} satisfies BlockConfig;

export type CodeData = BlockData<typeof codeBlock.fields>;

/** A stored or written language as one of CODE_LANGS' values; anything unknown is plain text. */
export function codeLang(lang: unknown): CodeLang {
	const name = typeof lang === 'string' ? lang.trim().toLowerCase() : '';
	if (CODE_LANGS.some((l) => l.value === name)) return name as CodeLang;
	return ALIASES[name] ?? 'text';
}

/** Whether a fence's language name is one the block has (itself or an alias); `''` (no name) is plain text. */
export function knownCodeLang(lang: string): boolean {
	const name = lang.trim().toLowerCase();
	return name === '' || CODE_LANGS.some((l) => l.value === name) || name in ALIASES;
}
