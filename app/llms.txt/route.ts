import { llmsIndex } from '@/lib/docs-source';

export const revalidate = false;
/** An index of the docs for agents. */
export const GET = async () => new Response(await llmsIndex(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
