import { docsLlms } from '@/lib/docs-source';

export const revalidate = false;
/** Every docs page in one Markdown file. */
export const GET = async () => (await docsLlms.serve('/llms-full.txt'))!;
