import { NextResponse, type NextRequest } from 'next/server';

// Old addresses redirect to the canonical domain so only one address is in use.
const OLD_HOSTS = new Set(['tally-app-xi.vercel.app', 'tally-app-bibidees-projects.vercel.app']);

export function proxy(req: NextRequest) {
  const host = (req.headers.get('host') || '').toLowerCase();
  if (OLD_HOSTS.has(host)) {
    const url = new URL(req.nextUrl.pathname + req.nextUrl.search, 'https://the-tally-app.vercel.app');
    return NextResponse.redirect(url, 308);
  }
  return NextResponse.next();
}

export const config = { matcher: '/((?!_next/static|_next/image|favicon.ico).*)' };
