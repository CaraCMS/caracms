// Empty on purpose: the pages are CaraCMS's, in content/pages, drawn inside Starlight's
// <StarlightPage> (src/starlight-kit/DocsPage.astro). Starlight still needs the collection
// defined to start, and its build warns that it's empty: that's expected.
import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

export const collections = {
	docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
};
