import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton, ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import defaultComponents from 'fumadocs-ui/mdx';
import { OldAnchors } from '@/components/docs/old-anchors';
import { source } from '@/lib/docs-source';

type Props = { params: Promise<{ slug?: string[] }> };
const pageOf = async ({ params }: Props) => source.getPage((await params).slug) ?? notFound();

export default async function DocsSlugPage(props: Props) {
  const page = await pageOf(props);
  const { body: Content, toc } = await page.data.load();
  const markdownUrl = `${page.url}.md`;
  return <DocsPage toc={toc}>
    {page.url === '/docs' && <OldAnchors />}
    <DocsTitle>{page.data.title}</DocsTitle>
    <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
    <div className="flex items-center gap-2 border-b pb-6">
      <MarkdownCopyButton markdownUrl={markdownUrl} />
      <ViewOptionsPopover markdownUrl={markdownUrl} />
    </div>
    <DocsBody><Content components={defaultComponents} /></DocsBody>
  </DocsPage>;
}

export const dynamicParams = false;
export const generateStaticParams = () => source.generateParams();

export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = await pageOf(props);
  return {
    // The layout's title template doesn't suit the front page.
    title: page.url === '/docs' ? { absolute: 'Documentation · Finance Tracker' } : page.data.title,
    description: page.data.description,
    alternates: { types: { 'text/markdown': `${page.url}.md` } },
  };
}
