import { env, applyD1Migrations, createExecutionContext, waitOnExecutionContext, type D1Migration } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index';
import type { FetchFn } from '../src/http';
import type { ResolvedEntry } from '../src/types';

const SP_ID = '2qQ3IRCPx3aESBFomT2n2N';

const ENTRY: ResolvedEntry = {
  kind: 'track',
  title: 'Ouelli El Darek',
  artist: 'Khaled',
  album: 'Sahra',
  durationMs: 189360,
  releaseYear: 1996,
  art: 'https://i.scdn.co/image/ab67616d0000b273e1b1864f0ac9fc86215c3c85',
  resolvedAt: '2026-10-26T00:00:00.000Z',
  appleMode: 'itunes',
  links: {
    spotify: { url: `https://open.spotify.com/track/${SP_ID}`, match: 'exact' },
    apple: { url: 'https://music.apple.com/song/1444130134', match: 'fuzzy' },
    deezer: { url: 'https://www.deezer.com/track/515038112', match: 'fuzzy' },
    youtubeMusic: { url: 'https://music.youtube.com/search?q=Ouelli%20El%20Darek%20Khaled', match: 'search' },
    amazon: { url: 'https://music.amazon.com/search/Ouelli%20El%20Darek%20Khaled', match: 'search' },
  },
};

/** Upstream fetch that fails the test if called. */
const noUpstream: FetchFn = async (url) => {
  throw new Error(`unexpected upstream call: ${url}`);
};

async function request(
  path: string,
  init: RequestInit = {},
  fetchFn: FetchFn = noUpstream,
  origin = 'http://localhost',
  envOverrides: Partial<typeof env> = {},
) {
  const app = createApp({ fetch: fetchFn });
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(origin + path, { redirect: 'manual', ...init }), { ...env, ...envOverrides }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.LINKS.put(`sp:t:${SP_ID}`, JSON.stringify(ENTRY));
});

describe('home', () => {
  it('renders the form', async () => {
    const res = await request('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('name="u"');
  });

  it('redirects a submitted link to its canonical path', async () => {
    const u = encodeURIComponent(`https://open.spotify.com/intl-fr/track/${SP_ID}?si=abc`);
    const res = await request(`/?u=${u}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/sp/t/${SP_ID}`);
  });

  it.each(['not a link', 'https://example.com/song/1', 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'])(
    're-renders the form with an error for %s',
    async (u) => {
      const res = await request(`/?u=${encodeURIComponent(u)}`);
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain('role="alert"');
      expect(html).toContain('name="u"');
    },
  );
});

describe('prefix trick', () => {
  it.each([
    `/https://open.spotify.com/track/${SP_ID}`,
    `/https://open.spotify.com/track/${SP_ID}?si=123`,
    `/open.spotify.com/track/${SP_ID}`,
    `/${encodeURIComponent(`https://open.spotify.com/track/${SP_ID}`)}`,
    // iOS Shortcuts "URL Encode": ?, = and & escaped, : and / not.
    `/https://open.spotify.com/track/${SP_ID}%3Fsi%3DQui67vvkS5qgQiB5FZNUkA%26utm_source%3Dnative-share-menu`,
  ])('%s -> 301 canonical', async (path) => {
    const res = await request(path);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`/sp/t/${SP_ID}`);
  });

  it('reads a half-encoded Apple ?i= track link (iOS Shortcuts)', async () => {
    const res = await request('/https://music.apple.com/us/album/sahra/1444129774%3Fi%3D1444130134');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/am/t/1444130134');
  });

  it('keeps the embedded query string (Apple ?i= track links)', async () => {
    const res = await request('/https://music.apple.com/us/album/sahra/1444129774?i=1444130134');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/am/t/1444130134');
  });

  it('404s for paths that are not links', async () => {
    expect((await request('/favicon.ico')).status).toBe(404);
  });
});

describe('share page', () => {
  it('serves a cache hit without upstream calls and with preview tags', async () => {
    const res = await request(`/sp/t/${SP_ID}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('og:title');
    expect(html).toContain('Ouelli El Darek — Khaled');
    expect(html).toContain('<h1 dir="auto">Ouelli El Darek</h1>'); // right-to-left titles keep their order
    expect(html).toContain(ENTRY.art);
    expect(html).toContain(`href="${ENTRY.links.apple.url}"`);
    expect(new TextEncoder().encode(html).length).toBeLessThan(15000);
  });

  it('always shows the page, even with a preference cookie from an earlier version', async () => {
    const res = await request(`/sp/t/${SP_ID}`, { headers: { cookie: 'pref=apple' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('still serves old ?stay links, with the canonical URL to copy', async () => {
    const res = await request(`/sp/t/${SP_ID}?stay`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`data-url="http://localhost/sp/t/${SP_ID}"`);
    expect(html).toContain(`<link rel="canonical" href="http://localhost/sp/t/${SP_ID}">`);
  });

  it('falls through to the prefix handler for invalid ids', async () => {
    expect((await request('/sp/t/short')).status).toBe(404);
  });

  it('shows not-found when the source item does not exist', async () => {
    const fetchFn: FetchFn = async () =>
      new Response('<html><head><title>Spotify</title></head><body></body></html>', {
        status: 404,
        headers: { 'content-type': 'text/html' },
      });
    const res = await request('/sp/t/0000000000000000000000', {}, fetchFn);
    expect(res.status).toBe(404);
    expect(await env.LINKS.get('sp:t:0000000000000000000000')).toBeNull();
  });

  it.each([401, 403])('treats a private or non-embeddable YouTube video (oEmbed %i) as not found', async (status) => {
    const fetchFn: FetchFn = async () => new Response('Unauthorized', { status });
    const res = await request('/yt/t/Pr1vateVid0', {}, fetchFn);
    expect(res.status).toBe(404);
  });

  it('shows a retry page and caches nothing when the source is unreachable', async () => {
    const fetchFn: FetchFn = async () => {
      throw new TypeError('network down');
    };
    const res = await request('/sp/t/1111111111111111111111', {}, fetchFn);
    expect(res.status).toBe(502);
    expect(await env.LINKS.get('sp:t:1111111111111111111111')).toBeNull();
  });
});

describe('go route', () => {
  it('redirects to the stored link without setting a cookie (pages rendered before direct buttons)', async () => {
    const res = await request(`/go/deezer/sp/t/${SP_ID}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(ENTRY.links.deezer.url);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('also redirects to search links', async () => {
    const res = await request(`/go/amazon/sp/t/${SP_ID}`);
    expect(res.headers.get('location')).toBe(ENTRY.links.amazon.url);
  });

  it('404s for unknown services', async () => {
    expect((await request(`/go/napster/sp/t/${SP_ID}`)).status).toBe(404);
  });
});

describe('rate limit on new resolutions', () => {
  const VISITOR = { headers: { 'cf-connecting-ip': '203.0.113.7' } };
  const limiter = (outcome: () => Promise<{ success: boolean }>) => {
    const keys: string[] = [];
    const RESOLVE_LIMITER = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return outcome();
      },
    } as RateLimit;
    return { keys, overrides: { RESOLVE_LIMITER } };
  };

  it('refuses a cache miss over the limit without calling upstream or caching', async () => {
    const { keys, overrides } = limiter(async () => ({ success: false }));
    const res = await request('/sp/t/2222222222222222222222', VISITOR, noUpstream, 'http://localhost', overrides);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('Slow down');
    expect(keys).toEqual(['203.0.113.7']);
    expect(await env.LINKS.get('sp:t:2222222222222222222222')).toBeNull();
  });

  it('never limits cached links', async () => {
    const { keys, overrides } = limiter(async () => ({ success: false }));
    const page = await request(`/sp/t/${SP_ID}`, VISITOR, noUpstream, 'http://localhost', overrides);
    expect(page.status).toBe(200);
    const go = await request(`/go/deezer/sp/t/${SP_ID}`, VISITOR, noUpstream, 'http://localhost', overrides);
    expect(go.status).toBe(302);
    expect(keys).toEqual([]);
  });

  it('fails open when the limiter errors', async () => {
    const { overrides } = limiter(async () => {
      throw new Error('limiter down');
    });
    const fetchFn: FetchFn = async () => {
      throw new TypeError('network down');
    };
    // Gets past the limiter to the upstream call (which fails here: 502, not 429).
    const res = await request('/sp/t/3333333333333333333333', VISITOR, fetchFn, 'http://localhost', overrides);
    expect(res.status).toBe(502);
  });
});

describe('extension route', () => {
  it('redirects to the chosen service when its match is direct', async () => {
    const res = await request(`/to/deezer/https://open.spotify.com/track/${SP_ID}?si=abc`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(ENTRY.links.deezer.url);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('accepts intl paths and URL-encoded links', async () => {
    for (const path of [
      `/to/apple/https://open.spotify.com/intl-fr/track/${SP_ID}`,
      `/to/apple/${encodeURIComponent(`https://open.spotify.com/track/${SP_ID}`)}`,
    ]) {
      const res = await request(path);
      expect(res.headers.get('location')).toBe(ENTRY.links.apple.url);
    }
  });

  it('shows the share page when the chosen service only has a search link', async () => {
    const res = await request(`/to/amazon/https://open.spotify.com/track/${SP_ID}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/sp/t/${SP_ID}`);
  });

  it('404s for unknown services and missing links', async () => {
    expect((await request(`/to/napster/https://open.spotify.com/track/${SP_ID}`)).status).toBe(404);
    expect((await request('/to/apple/')).status).toBe(404);
  });

  it('explains unsupported links', async () => {
    const res = await request('/to/apple/https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
    expect(res.status).toBe(400);
  });
});

describe('debug api', () => {
  it('is disabled unless DEBUG_API=1', async () => {
    expect((await request(`/api/resolve/sp/t/${SP_ID}`)).status).toBe(404);
  });
});
