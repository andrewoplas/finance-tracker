import { docsLlms } from '@/lib/docs-source';

export const revalidate = false;
export const dynamicParams = false;

/** The Markdown twin of a docs page. Reached through the /docs/….md rewrite. */
export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return (await docsLlms.serve(`/${(await params).path.join('/')}`)) ?? new Response(null, { status: 404 });
}

export async function generateStaticParams() {
  return (await docsLlms.files()).filter(file => !/^\/llms(-full)?\.txt$/.test(file)).map(file => ({ path: decodeURI(file).slice(1).split('/') }));
}
