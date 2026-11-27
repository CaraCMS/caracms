/**
 * Links that add the site's MCP server to an AI app, shared by the page actions' "Use with AI"
 * menu and the `/mcp` setup page.
 *
 * Claude documents an install link that opens its "Add custom connector" dialog with the name
 * and URL filled in; the person checks them and confirms, and a signed-out person signs in
 * first. Owners of Team and Enterprise plans get the same dialog on the admin path, which adds
 * the connector for everyone (Claude's connector docs, "directory vs custom").
 * ChatGPT has no such link for a custom server, so the setup page gives its steps instead.
 */
const claude = (path: string, name: string, endpoint: string): string =>
	`https://claude.ai/${path}?modal=add-custom-connector&connectorName=${encodeURIComponent(name)}&connectorUrl=${encodeURIComponent(endpoint)}`;

/** Adds the connector to the person's own Claude. */
export const claudeInstallUrl = (name: string, endpoint: string): string => claude('customize/connectors', name, endpoint);

/** Adds the connector for a whole Team or Enterprise organisation (Owners only). */
export const claudeOrgInstallUrl = (name: string, endpoint: string): string => claude('admin-settings/connectors', name, endpoint);

/** The server's address under a site's public address. */
export const mcpEndpoint = (siteUrl: string): string => `${siteUrl.replace(/\/+$/, '')}/mcp`;
