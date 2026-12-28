import { NextResponse, type NextRequest } from 'next/server'
import { PATH_HEADER } from '@/lib/next-path'

/** A page does not know its own address. It needs it to send someone signed out back there after signing in. */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers)
  headers.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search)
  return NextResponse.next({ request: { headers } })
}

export const config = { matcher: '/((?!api/|_next/|serwist/|icons/|health).*)' }
