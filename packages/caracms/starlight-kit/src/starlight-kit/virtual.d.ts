/** The kit's options, from integration.ts's `starlightKit(options)`. */
declare module 'virtual:starlight-kit/config' {
	export const groupLabels: Readonly<Record<string, string>>;
	/** Whether `/mcp` is on (`starlightKit({ mcp: true })`). */
	export const mcp: boolean;
	/** `mcp: { product, example }`: the product the help is about, and a question to show; null when unset. */
	export const mcpProduct: string | null;
	export const mcpExample: string | null;
	/** `mcp: { css }`: the text of the site's stylesheet for the setup page; null when unset. */
	export const mcpCss: string | null;
	/** The build's client folder and the project root, absolute, as Astro had them at build. */
	export const clientDir: string;
	export const rootDir: string;
}
