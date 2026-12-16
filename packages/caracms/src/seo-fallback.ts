/**
 * What a blank part of a page's `seo` falls back to: one rule, used by the head
 * (head.ts → `headOf`) and by the editor (the per-page SEO group's placeholders and the SEO
 * screen's greyed cells), so what the editor says a blank will be is what the page renders.
 *
 * - **Title:** for the home page, Site Settings' `seo.title`, then the brand's name, then the
 *   document's title; for any other page `<document title><separator><brand name>`. With the
 *   config's `titleFallback: 'site'`, every page falls back as the home page does.
 * - **Description and share image:** Site Settings' `seo` defaults, or nothing.
 *
 * Browser-safe: nothing here reads a file or the config (the caller passes the two settings).
 */
import type { Seo, SeoImage } from './seo.ts';

/** The config's `titleFallback` values. */
export type TitleFallback = 'page-and-brand' | 'site';

/** The fallback title's separator when the config sets none. */
export const DEFAULT_TITLE_SEPARATOR = ' · ';

export interface SeoFallbackInput {
	/** The home page (its address is `/`). */
	home: boolean;
	/** The document's own title. */
	docTitle: string;
	/** The brand's name (Site Settings). */
	brandName: string;
	/** Site Settings' `seo`, parsed (seo.ts → `parseSeo`). */
	defaults: Seo;
	/** The config's `titleFallback`; `'page-and-brand'` when left out. */
	titleFallback?: TitleFallback;
	/** The config's `titleSeparator`, spaces included; ` · ` when left out. */
	titleSeparator?: string;
	/** A paged listing's page: from 2, the page's own part says " — page N". */
	listPage?: number;
}

/** A paged listing's " — page N", after the page's own part of a title. */
export const pagedTitle = (text: string, listPage?: number): string => (listPage && listPage > 1 && text ? `${text} — page ${listPage}` : text);

/** The title a page with no search title of its own renders. */
export function fallbackTitle(input: SeoFallbackInput): string {
	const docTitle = input.docTitle.trim();
	const paged = (text: string) => pagedTitle(text, input.listPage);
	if (input.home || input.titleFallback === 'site') return paged(input.defaults.title || input.brandName || docTitle);
	return [paged(docTitle), input.brandName].filter(Boolean).join(input.titleSeparator ?? DEFAULT_TITLE_SEPARATOR);
}

/** The description a page with none of its own renders; null for none. */
export const fallbackDescription = (defaults: Seo): string | null => defaults.description ?? null;

/** The share image a page with none of its own renders; null for none. */
export const fallbackImage = (defaults: Seo): SeoImage | null => defaults.image ?? null;
