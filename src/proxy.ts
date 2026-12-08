import { NextResponse, type NextRequest } from 'next/server';
import { config as app } from './lib/config';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const hostOf = (url: string) => { try { return new URL(url).host.toLowerCase(); } catch { return ''; } };
const nameOf = (host: string) => host.replace(/:\d+$/, '');

/** Why a request is refused, or null. The app has no login, so it only answers requests meant for it: a Host that is
 *  not this machine or APP_URL is refused (DNS rebinding), and so is a state-changing request sent by another site
 *  (cross-site request forgery). Requests without an Origin header (curl, PayPal's webhook) are not from a browser page. */
export function refused(request: NextRequest): string | null {
  const host = (request.headers.get('host') ?? '').toLowerCase();
  if (!LOCAL.has(nameOf(host)) && nameOf(host) !== nameOf(hostOf(app.appUrl))) return 'unknown host';
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return null;
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return 'cross-site request';
  const origin = request.headers.get('origin');
  if (origin !== null && hostOf(origin) !== host) return 'cross-site request';
  return null;
}

// DEMO_ONLY=1 is the hosted tour: only /tour is served, every other page redirects to it and the API is closed,
// so a public deployment has no PayPal, model or database access.
export function proxy(request: NextRequest) {
  if (process.env.DEMO_ONLY !== '1') {
    const why = refused(request);
    return why ? NextResponse.json({ error: `Refused: ${why}` }, { status: 403 }) : NextResponse.next();
  }
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Not available in the hosted tour' }, { status: 404 });
  if (pathname === '/tour') return NextResponse.next();
  return NextResponse.redirect(new URL('/tour', request.url));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
