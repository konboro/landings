// tycoon.live is static assets; this Worker runs first for /r/* and /t/* (assets.run_worker_first in wrangler.jsonc) and, for any
// other path, only when no asset matches it.
// A shared map place https://tycoon.live/r/@<lat>,<lon> (the link the game shares) gets the place page. _redirects cannot
// split it from invite codes: Cloudflare stores a rule like /r/@* as /r/%40*, which never matches a literal @.
// A shared training https://tycoon.live/t/<token> (and /t/<token>.gpx) is proxied to the Supabase edge function training-share:
// on the supabase.co domain an HTML response to GET goes out as text/plain, so the card page only renders through this proxy.
// The function trims the route around start and finish on the server (privacy), so nothing here changes the data.
// Everything else goes to the assets unchanged (_redirects: /r/* serves the invite page), except a missing image below.

// _headers caches images under these folders for a year (immutable). Its rule also lands on the 404 for a file that is not
// there (yet), so a phone would remember the missing image for a year; that 404 must not be cached at all.
const IMMUTABLE_DIRS = ['/cards/', '/stadiums/'];

// Edge function behind /t/ (public, no JWT): GET .../training-share/<token> = card page, .../<token>.gpx = GPX file.
const TRAINING_SHARE = 'https://xvbeklwkznsgckoozfgp.supabase.co/functions/v1/training-share/';
const TRAINING_TOKEN = /^\/t\/([0-9a-f]{24})(\.gpx)?\/?$/;

async function trainingShare(match) {
  const [, token, gpx] = match;
  let up;
  try {
    up = await fetch(TRAINING_SHARE + token + (gpx ? '.gpx' : ''), { headers: { Accept: gpx ? 'application/gpx+xml' : 'text/html' } });
  } catch (e) {
    return new Response('Training unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!up.ok) {
    return new Response('Not found', { status: up.status === 404 ? 404 : 502, headers: { 'Cache-Control': 'no-store' } });
  }
  const headers = new Headers({
    'Cache-Control': up.headers.get('Cache-Control') || 'public, max-age=300',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
  });
  if (gpx) {
    headers.set('Content-Type', 'application/gpx+xml; charset=utf-8');
    headers.set('Content-Disposition', `attachment; filename="tycoon-${token}.gpx"`);
  } else {
    headers.set('Content-Type', 'text/html; charset=utf-8');
    // the page is self-contained: inline styles and SVG, no scripts, no external resources
    headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'");
  }
  return new Response(up.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let path = url.pathname;
    try { path = decodeURIComponent(path); } catch (e) { /* malformed escape: leave it to the invite page */ }
    if (path.startsWith('/r/@')) {
      // The address bar keeps /r/@lat,lon; the page reads the place from it.
      return env.ASSETS.fetch(new Request(new URL('/place/', url), request));
    }
    if (path.startsWith('/t/')) {
      const m = path.match(TRAINING_TOKEN);
      if (!m || (request.method !== 'GET' && request.method !== 'HEAD')) {
        return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      }
      return trainingShare(m);
    }
    const res = await env.ASSETS.fetch(request);
    if (res.status === 404 && IMMUTABLE_DIRS.some((d) => path.startsWith(d))) {
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'no-store');
      return out;
    }
    return res;
  },
};
