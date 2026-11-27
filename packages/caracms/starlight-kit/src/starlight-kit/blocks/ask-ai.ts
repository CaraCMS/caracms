/**
 * The docs kit's "Ask your AI" block: a box that says what connecting Claude or ChatGPT to the
 * site's MCP server gets you, with a button for each.
 * Meant for Home, where people land with a question; an editor places it like any block.
 *
 * Stored: { "type": "askAi", "title": "…", "body": "…" }
 *
 * Both fields are optional: left empty, the box uses general words. With `/mcp` off
 * (`starlightKit()` without `mcp`) it draws nothing. Its Markdown form is one line pointing at
 * the setup page (markdown/write.ts).
 */
import { text, type BlockConfig, type BlockData } from 'caracms/config';

export const askAiBlock = {
	label: 'Ask your AI',
	component: 'src/starlight-kit/blocks/AskAi.astro',
	help: 'A box with buttons that connect Claude or ChatGPT to this help, so people can ask their AI and get answers from it.',
	fields: {
		title: text({ label: 'Title', help: 'Left empty: “Ask your AI about this help”.' }),
		body: text({ label: 'Text', multiline: true, help: 'What connecting gets you, ideally with a question someone might ask. Left empty: a general sentence.' }),
	},
} satisfies BlockConfig;

export type AskAiData = BlockData<typeof askAiBlock.fields>;

export const ASK_AI_TITLE = 'Ask your AI about this help';
export const ASK_AI_BODY = 'Connect Claude or ChatGPT once, and it answers your questions from this help, with a link to the page it used.';
