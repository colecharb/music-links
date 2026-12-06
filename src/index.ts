import { Hono, type Context } from 'hono';
import { UpstreamError, UPSTREAM_TIMEOUT_MS, type FetchFn, type UpstreamCtx } from './http';
import { cacheKey, canonicalPath, extractUrlFromPath, parseInput, refFromParams } from './parse';
import { renderErrorPage, renderHomePage, renderSharePage } from './render';
import { resolveRef, xrefIdentifiers, type ResolveResult } from './resolve';
import { getAppleAuth } from './sources/apple';
import { logMisses, readEntry, writeEntry } from './store';
import type { AppEnv, ResolvedEntry, Service, SourceRef } from './types';
import { isDirect, SERVICE_NAMES, SERVICES } from './types';
import { d1Xref, recordXref } from './xref';

export interface AppDeps {
  /** Upstream fetch; tests inject recorded fixtures. */
  fetch?: FetchFn;
}

type C = Context<{ Bindings: AppEnv }>;

/** Recently resolved entries kept in isolate memory: KV writes land asynchronously, and a reload
 *  right after the first view must not trigger a second resolution. */
const MEMORY_TTL_MS = 5 * 60 * 1000;
const MEMORY_MAX = 500;
/** Longer than any resolve can take (a few sequential 2.5 s upstream calls). */
const INFLIGHT_MAX_MS = 20 * 1000;
/** Matches the RESOLVE_LIMITER period in wrangler.toml. */
const RATE_LIMIT_PERIOD_S = 60;

/** A visitor started too many new resolutions; cached links are never limited. */
class RateLimited extends Error {}

const PLATFORM_NAMES: Record<SourceRef['platform'], string> = {
  sp: SERVICE_NAMES.spotify,
  am: SERVICE_NAMES.apple,
  dz: SERVICE_NAMES.deezer,
  yt: 'YouTube',
};

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<{ Bindings: AppEnv }>();
  const memory = new Map<string, { entry: ResolvedEntry; at: number }>();
  const inflight = new Map<string, { p: Promise<ResolveResult>; at: number }>();

  async function upstream(c: C): Promise<UpstreamCtx> {
    const country = (c.req.raw as { cf?: { country?: unknown } }).cf?.country;
    return {
      fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      apple: await getAppleAuth(c.env),
      storefront: typeof country === 'string' && /^[a-z]{2}$/i.test(country) ? country.toLowerCase() : 'us',
    };
  }

  function remember(key: string, entry: ResolvedEntry) {
    if (memory.size >= MEMORY_MAX) memory.delete(memory.keys().next().value as string);
    memory.set(key, { entry, at: Date.now() });
  }

  function fresh(key: string): ResolvedEntry | undefined {
    const mem = memory.get(key);
    return mem && Date.now() - mem.at < MEMORY_TTL_MS ? mem.entry : undefined;
  }

  /** Resolve once per key per isolate at a time; persist the result in the background. */
  async function resolveAndStore(c: C, ref: SourceRef): Promise<ResolveResult> {
    const key = cacheKey(ref);
    const joinable = () => {
      const running = inflight.get(key);
      // A resolve whose request was cancelled could hang; never join one that is older than possible.
      return running && Date.now() - running.at < INFLIGHT_MAX_MS ? running.p : undefined;
    };
    const running = joinable();
    if (running) return running;
    // Only a resolve that actually starts counts against the visitor's limit.
    if (!(await allowResolve(c))) throw new RateLimited();
    const started = joinable(); // another request may have started one while the limiter answered
    if (started) return started;
    const xref = d1Xref(c.env.DB);
    const p = upstream(c)
      .then((ctx) => resolveRef(ctx, ref, { xref }))
      .finally(() => {
        if (inflight.get(key)?.p === p) inflight.delete(key);
      });
    inflight.set(key, { p, at: Date.now() });
    // Keep the shared resolve alive even if the request that started it goes away.
    background(
      c,
      p.then(
        async (result) => {
          remember(key, result.entry);
          await Promise.all([writeEntry(c.env.LINKS, key, result.entry), logMisses(c.env.DB, result.misses)]);
          // After the entry is written: learn Spotify mappings (and back-fill), or wait for one.
          const identifiers = xrefIdentifiers(result);
          const xrefResult = { key, source: result.source, entry: result.entry, spotify: result.details.spotify, identifiers };
          await recordXref(xref, c.env.LINKS, xrefResult, (k, patched) => {
            // Only the resolution that was patched: never replace a newer one held here.
            if (memory.get(k)?.entry.resolvedAt === patched.resolvedAt) remember(k, patched);
          });
        },
        () => undefined, // the requests awaiting p report the failure
      ),
    );
    return p;
  }

  async function getEntry(c: C, ref: SourceRef): Promise<ResolvedEntry> {
    const key = cacheKey(ref);
    const mem = fresh(key);
    if (mem) return mem;
    const cached = await readEntry(c.env.LINKS, key);
    if (cached) {
      remember(key, cached);
      return cached;
    }
    // A resolve for this key may have finished while KV was being read; its write may not have landed.
    return fresh(key) ?? (await resolveAndStore(c, ref)).entry;
  }

  async function failurePage(c: C, ref: SourceRef, err: unknown) {
    const where = PLATFORM_NAMES[ref.platform];
    const what = ref.kind === 'track' ? 'song' : 'album';
    if (err instanceof RateLimited) {
      c.header('retry-after', String(RATE_LIMIT_PERIOD_S));
      c.header('cache-control', 'no-store');
      return c.html(
        await renderErrorPage({
          status: 429,
          title: 'Slow down',
          message: 'Too many new links from your network in the last minute. Try again in a minute.',
        }),
        429,
      );
    }
    if (err instanceof UpstreamError && err.status === 404) {
      return c.html(
        await renderErrorPage({ status: 404, title: 'Not found', message: `We couldn't find that ${what} on ${where}.` }),
        404,
      );
    }
    console.error('resolve failed', cacheKey(ref), err);
    return c.html(
      await renderErrorPage({
        status: 502,
        title: 'Try again',
        message: `We couldn't reach ${where} right now. Try again in a moment.`,
      }),
      502,
    );
  }

  app.get('/', async (c) => {
    const u = c.req.query('u');
    if (u === undefined) return c.html(await renderHomePage());
    const parsed = await parseInput(await upstream(c), u);
    if (!parsed.ok) return c.html(await renderHomePage({ error: parsed.error, value: u }), 400);
    return c.redirect(canonicalPath(parsed.ref), 302);
  });

  // The buttons link straight to each service (a tapped link is what opens the app on iOS). This route
  // stays for pages rendered before that, and for any old links to it.
  app.get('/go/:service/:p/:k/:id', async (c) => {
    const service = c.req.param('service') as Service;
    const ref = refFromParams(c.req.param('p'), c.req.param('k'), c.req.param('id'));
    if (!SERVICES.includes(service) || !ref) return c.html(await notFound(), 404);
    let entry: ResolvedEntry;
    try {
      entry = await getEntry(c, ref);
    } catch (err) {
      return failurePage(c, ref, err);
    }
    c.header('cache-control', 'no-store');
    return c.redirect(entry.links[service].url, 302);
  });

  // Browser extension entry point: /to/<service>/<any streaming URL>. Opens the item on <service> when
  // its match is direct, otherwise shows the share page. The extension only sends track and album
  // links from services other than the visitor's own, so this never redirects back to the source.
  app.get('/to/:service/*', async (c) => {
    const service = c.req.param('service') as Service;
    if (!SERVICES.includes(service)) return c.html(await notFound(), 404);
    const url = new URL(c.req.url);
    const rest = url.pathname.slice(`/to/${service}/`.length) + url.search;
    const embedded = extractUrlFromPath(rest);
    if (!embedded) return c.html(await notFound(), 404);
    const parsed = await parseInput(await upstream(c), embedded);
    if (!parsed.ok) return c.html(await renderHomePage({ error: parsed.error, value: embedded }), 400);
    let entry: ResolvedEntry;
    try {
      entry = await getEntry(c, parsed.ref);
    } catch (err) {
      return failurePage(c, parsed.ref, err);
    }
    c.header('cache-control', 'no-store');
    const link = entry.links[service];
    return c.redirect(isDirect(link) ? link.url : canonicalPath(parsed.ref), 302);
  });

  // Fresh resolution with full diagnostics, for scripts/smoke.ts. Disabled unless DEBUG_API=1.
  app.get('/api/resolve/:p/:k/:id', async (c) => {
    if ((c.env as { DEBUG_API?: string }).DEBUG_API !== '1') return c.html(await notFound(), 404);
    const ref = refFromParams(c.req.param('p'), c.req.param('k'), c.req.param('id'));
    if (!ref) return c.json({ error: 'bad ref' }, 400);
    try {
      return c.json(await resolveAndStore(c, ref));
    } catch (err) {
      const status = err instanceof RateLimited ? 429 : err instanceof UpstreamError && err.status === 404 ? 404 : 502;
      return c.json({ error: String(err) }, status);
    }
  });

  app.get('/:p{sp|am|dz|yt}/:k{t|a}/:id', async (c, next) => {
    const ref = refFromParams(c.req.param('p'), c.req.param('k'), c.req.param('id'));
    if (!ref) return next();
    let entry: ResolvedEntry;
    try {
      entry = await getEntry(c, ref);
    } catch (err) {
      return failurePage(c, ref, err);
    }
    const url = new URL(c.req.url);
    const canonicalUrl = url.origin + canonicalPath(ref);
    return c.html(await renderSharePage({ entry, canonicalUrl, origin: url.origin }));
  });

  // Prefix trick: /https://open.spotify.com/track/..., /open.spotify.com/..., URL-encoded forms.
  app.get('*', async (c) => {
    const url = new URL(c.req.url);
    const embedded = extractUrlFromPath(url.pathname.slice(1) + url.search);
    if (!embedded) return c.html(await notFound(), 404);
    const parsed = await parseInput(await upstream(c), embedded);
    if (!parsed.ok) return c.html(await renderHomePage({ error: parsed.error, value: embedded }), 400);
    return c.redirect(canonicalPath(parsed.ref), 301);
  });

  app.onError(async (err, c) => {
    console.error('unhandled', err);
    return c.html(
      await renderErrorPage({ status: 500, title: 'Something went wrong', message: 'Please try again.' }),
      500,
    );
  });

  return app;
}

function notFound() {
  return renderErrorPage({ status: 404, title: 'Not found', message: 'There is nothing at this address.' });
}

/** Per-IP limit on new resolutions. Fails open: a limiter outage must not take the site down.
 *  Cloudflare always sets cf-connecting-ip on visitor requests; only local tools lack it. */
async function allowResolve(c: C): Promise<boolean> {
  const ip = c.req.header('cf-connecting-ip');
  if (!ip || !c.env.RESOLVE_LIMITER) return true;
  try {
    return (await c.env.RESOLVE_LIMITER.limit({ key: ip })).success;
  } catch (err) {
    console.error('rate limiter failed', err);
    return true;
  }
}

/** waitUntil when there is an execution context (always in Workers); logging failures never surface. */
function background(c: C, p: Promise<unknown>) {
  const guarded = p.catch((err) => console.error('background task failed', err));
  try {
    c.executionCtx.waitUntil(guarded);
  } catch {
    // No execution context (e.g. app.request() in tests): let it run detached.
  }
}

export default createApp();
