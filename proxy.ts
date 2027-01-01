import { type NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { isMarkdownPreferred, rewritePath } from 'fumadocs-core/negotiation'
import { updateSession } from '@/lib/supabase/middleware'

const { rewrite: docsMarkdown } = rewritePath('/docs{/*path}', '/llms.mdx/docs{/*path}.md')

export async function proxy(request: NextRequest) {
  // An agent that asks for Markdown gets it at the page's own address.
  const { pathname } = request.nextUrl
  const markdown = isMarkdownPreferred(request) && !pathname.endsWith('.md') && docsMarkdown(pathname)
  if (markdown) return NextResponse.rewrite(new URL(markdown, request.nextUrl), { headers: { Vary: 'Accept' } })
  return await updateSession(request)
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
