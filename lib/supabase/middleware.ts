import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { Database } from '@/types/supabase'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  // Docs are public, for people and agents: pages, their .md twins and the llms.txt files.
  if (/^\/(docs(\.md)?|docs\/.*|llms\.txt|llms-full\.txt|llms\.mdx\/.*)$/.test(request.nextUrl.pathname)) return supabaseResponse

  // The public Actions/API contracts contain no user data and must be importable
  // without a browser session. The expense endpoints still verify their key.
  if (request.nextUrl.pathname === '/chatgpt-actions.json' || request.nextUrl.pathname === '/finance-api.json' || request.nextUrl.pathname === '/demo' || request.nextUrl.pathname.startsWith('/demo/') || request.nextUrl.pathname.startsWith('/api/')) return supabaseResponse
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const url = request.nextUrl.clone(); url.pathname = '/demo'; url.search = ''; return NextResponse.redirect(url)
  }

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data } = await supabase.auth.getClaims()
  const user = data?.claims?.sub ? data.claims : null

  // Redirect to login if not authenticated (except for auth pages)
  if (
    !user &&
    !request.nextUrl.pathname.startsWith('/login') &&
    !request.nextUrl.pathname.startsWith('/register') &&
    !request.nextUrl.pathname.startsWith('/auth')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // Redirect to dashboard if authenticated and on auth pages
  if (
    user &&
    (request.nextUrl.pathname.startsWith('/login') ||
      request.nextUrl.pathname.startsWith('/register'))
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
