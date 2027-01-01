import { llms, loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineDocs } from 'fumadocs-mdx/macro';
import { docsIndex, plainMarkdown } from './docs-markdown';

/** The public docs: one MDX file per page in content/docs, ordered by each folder's meta.json. */
const docs = defineDocs({
  dir: 'content/docs',
  docs: { schema: pageSchema, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
});

export const source = loader(docs.toFumadocsSource(), { baseUrl: '/docs' });

/** The same pages for agents: /llms-full.txt and a .md twin per page. */
export const docsLlms = llms(source, {
  renderPage: async page => plainMarkdown(
    `# ${page.data.title}\n\nSource: ${page.url}\n\n${page.data.description ?? ''}\n\n${await page.data.getText('processed')}`),
});

/** /llms.txt: what this is, how to connect, and a link to every page. */
export const llmsIndex = async () => docsIndex(await (await docsLlms.serve('/llms.txt'))!.text());
