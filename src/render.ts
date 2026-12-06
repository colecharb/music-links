// Server-rendered pages. Each page is one small self-contained response: inline CSS, and on the
// share page one tiny inline script. Every interpolation goes through hono/html, which escapes it.
import { html, raw } from 'hono/html';
import { isDirect, SERVICE_NAMES, SERVICES } from './types';
import type { ResolvedEntry, Service, SourceRef } from './types';
import { WORDMARK_HEIGHT, WORDMARK_LETTERS, WORDMARK_OPACITY, WORDMARK_STRINGS, WORDMARK_STROKE, WORDMARK_VIEWBOX, WORDMARK_WIDTH } from './wordmark';

type Html = ReturnType<typeof html>;

export const SITE_NAME = 'Unison';
/** Rendered art size; the img carries it as width/height so the layout never shifts. */
export const ART_SIZE_PX = 300;
/** Link previews cut long descriptions anyway; keep ours whole. */
export const MAX_DESCRIPTION_CHARS = 200;
export const THEME_COLOR_LIGHT = '#ffffff';
export const THEME_COLOR_DARK = '#121212';
export const COPIED_LABEL_MS = 1500;
/** The view must shrink by more than this for it to count as an on-screen keyboard. */
export const KEYBOARD_MIN_PX = 120;
/** Space kept above and below the home page content when centring it over the keyboard. */
export const KEYBOARD_FIT_MARGIN_PX = 16;
export const HOME_PLACEHOLDER = 'Paste a song or album link';
export const SEP = ' · ';
export const LISTEN_ON = `Listen on ${SERVICES.map((s) => SERVICE_NAMES[s]).join(', ')}`;

export interface SharePageOptions {
  entry: ResolvedEntry;
  canonicalUrl: string;
  /** absolute origin, e.g. https://example.com */
  origin: string;
}

export interface ServiceButton {
  service: Service;
  href: string;
  label: string;
  direct: boolean;
}

const CSS = `:root{--bg:${THEME_COLOR_LIGHT};--fg:#111;--mut:#6b6f76;--line:#e3e5e8;--field:#f3f4f6;--btn:#111;--btnfg:#fff;--errc:#c5221f}
@media(prefers-color-scheme:dark){:root{--bg:${THEME_COLOR_DARK};--fg:#f1f1f1;--mut:#9aa0a6;--line:#2f3236;--field:#1e2022;--btn:#f1f1f1;--btnfg:#111;--errc:#f28b82}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
.top{width:100%;max-width:640px;margin:0 auto;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{display:block;flex:none;border-radius:6px}
.logo .wm{display:block;width:auto;height:34px}
.new{padding:8px 14px;border:1px solid var(--line);border-radius:999px;font-size:.875rem;font-weight:600;text-decoration:none;white-space:nowrap}
.new:hover,.copy:hover{background:var(--field)}
main{flex:1;width:100%;max-width:440px;margin:0 auto;padding:8px 16px 40px;text-align:center}
.center{display:flex;flex-direction:column;justify-content:center;padding-bottom:12vh}
.home.center{padding-bottom:8px;transition:transform .25s ease-out}
@media(prefers-reduced-motion:reduce){.home.center{transition:none}}
@media(min-height:320px){.lock{overflow:hidden;overscroll-behavior:none}}
h1{font-size:1.5rem;line-height:1.2;margin:0}
.home h1 .wm{display:block;width:min(260px,70vw);height:auto;margin:0 auto 14px}
h1,p,.btn{overflow-wrap:anywhere}
p{margin:6px 0 0}
a{color:inherit}
.art{display:block;width:100%;max-width:${ART_SIZE_PX}px;height:auto;aspect-ratio:1;margin:8px auto 20px;border-radius:10px;background:var(--line);object-fit:cover}
.artist{font-size:1.1rem}
.mut,.album{color:var(--mut)}.album{font-size:.875rem}
ul{list-style:none;margin:24px 0 0;padding:0;display:grid;gap:10px}
.btn{display:block;width:100%;padding:14px 16px;border:2px solid var(--btn);border-radius:12px;background:var(--btn);color:var(--btnfg);font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.alt{background:none;border-color:var(--line);color:var(--mut);font-weight:500}
.tools{margin-top:24px;font-size:.875rem}
.copy{padding:8px 16px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--fg);font:inherit;cursor:pointer}
.small{margin-top:16px;font-size:.875rem;color:var(--mut)}
form{margin-top:28px}
.field{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 18px;background:var(--field);border:2px solid transparent;border-radius:16px}
.field:focus-within{border-color:var(--fg)}
.field:has([aria-invalid]){border-color:var(--errc)}
.field input{flex:1;min-width:0;padding:10px 0;border:0;background:none;color:var(--fg);font:inherit;text-align:left;outline:none}
.field input::placeholder{color:var(--mut)}
.go{flex:none;width:44px;height:44px;display:grid;place-items:center;border:0;border-radius:12px;background:var(--btn);color:var(--btnfg);cursor:pointer}
.err{margin:10px 0 0;text-align:left;color:var(--errc)}
.services{margin-top:16px;font-size:.8125rem;color:var(--mut)}
a:focus-visible,button:focus-visible{outline:3px solid #4c8bf5;outline-offset:2px}`;

// The copy button is hidden until this runs, so without JS there is no dead control.
const COPY_SCRIPT = `(function(){var b=document.getElementById('copy');if(!b)return;var t=b.textContent,u=b.getAttribute('data-url');b.hidden=false;b.onclick=function(){function done(){b.textContent='Copied';setTimeout(function(){b.textContent=t},${COPIED_LABEL_MS})}function ask(){prompt('Copy this link:',u)}if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(u).then(done,ask);else ask()}})()`;

// Back/forward restores the typed link (bfcache or form restoration); show the page as served instead:
// empty, or the rejected value after an error.
const HOME_SCRIPT = `(function(){var i=document.querySelector('input[name=u]');if(!i)return;addEventListener('pageshow',function(e){var n=performance.getEntriesByType&&performance.getEntriesByType('navigation')[0];if(e.persisted||(n&&n.type==='back_forward'))i.value=i.defaultValue})})()`;

/** The wordmark, inline so it takes the text colour (light and dark mode) and costs no extra request. */
const WORDMARK = raw(
  `<svg class="wm" viewBox="${WORDMARK_VIEWBOX}" width="${WORDMARK_WIDTH}" height="${WORDMARK_HEIGHT}" role="img" aria-label="${SITE_NAME}">` +
    `<g fill="none" stroke="currentColor" stroke-width="${WORDMARK_STROKE}" stroke-opacity="${WORDMARK_OPACITY}" stroke-linecap="round" stroke-linejoin="round">` +
    WORDMARK_STRINGS.map((d) => `<path d="${d}"/>`).join('') +
    `</g><path d="${WORDMARK_LETTERS}" fill="currentColor" fill-opacity="${WORDMARK_OPACITY}"/></svg>`,
);

// With the keyboard up, the phone pans the page to put the input mid-screen, which leaves the wordmark at
// the top edge. Shift the whole block instead so it is centred in the visible area above the keyboard. Only
// while the input has focus, the keyboard (not zoom) has shrunk the view, and everything fits; otherwise
// the browser's own scrolling stands. The keyboard shows as the visible height falling below the layout
// viewport's (clientHeight); not innerHeight, which iOS Safari shrinks along with the visible area.
// Positions come from layout (offsetTop), which ignores the shift and its animation, so repeated events
// land on the same answer.
const KEYBOARD_SCRIPT = `(function(){var v=window.visualViewport,m=document.querySelector('main'),i=document.querySelector('input[name=u]'),h=document.querySelector('h1'),f=document.querySelector('.services');if(!v||!m||!i||!h||!f)return;function top(e){for(var t=0;e;e=e.offsetParent)t+=e.offsetTop;return t}var y=0;function fit(){var t=0;if(document.activeElement===i&&Math.abs(v.scale-1)<.01&&document.documentElement.clientHeight-v.height>${KEYBOARD_MIN_PX}){var a=top(h),s=top(f)+f.offsetHeight-a;if(s+${KEYBOARD_FIT_MARGIN_PX * 2}<=v.height)t=Math.round(v.pageTop+(v.height-s)/2-a)}if(t!==y){y=t;m.style.transform=t?'translateY('+t+'px)':''}}v.addEventListener('resize',fit);v.addEventListener('scroll',fit);i.addEventListener('focus',fit);i.addEventListener('blur',fit)})()`;

const ARROW = raw('<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>');

/** Direct links first (in SERVICES order), then search fallbacks (in SERVICES order). Each button links
 *  straight to the service: iOS opens the app for a tapped link, not for a redirect. */
export function serviceButtons(entry: ResolvedEntry): ServiceButton[] {
  const all = SERVICES.map((service) => {
    const link = entry.links[service];
    const direct = isDirect(link);
    const name = SERVICE_NAMES[service];
    return { service, href: link.url, label: direct ? name : `Search on ${name}`, direct };
  });
  return [...all.filter((b) => b.direct), ...all.filter((b) => !b.direct)];
}

/** "Title — Artist" */
export function displayTitle(entry: ResolvedEntry): string {
  return `${entry.title} — ${entry.artist}`;
}

/** Album line for tracks; omitted for singles whose release shares the track's title. */
export function albumLine(entry: ResolvedEntry): string | undefined {
  const album = entry.kind === 'track' ? entry.album?.trim() : undefined;
  if (!album || album.toLowerCase() === entry.title.trim().toLowerCase()) return undefined;
  return album;
}

/** Tracks: "Song · Album · Year · Listen on …"; albums: "Album · Year · Listen on …". */
export function describeEntry(entry: ResolvedEntry): string {
  const label = entry.kind === 'track' ? 'Song' : 'Album';
  const year = validYear(entry.releaseYear);
  const album = albumLine(entry);
  const fixed = [label, year, LISTEN_ON].filter((p): p is string => !!p);
  if (!album) return fixed.join(SEP);
  // Only the album name is free text of unbounded length; shorten it to fit.
  const budget = MAX_DESCRIPTION_CHARS - fixed.join(SEP).length - SEP.length;
  return [label, truncate(album, budget), year, LISTEN_ON].filter((p): p is string => !!p).join(SEP);
}

export async function renderSharePage(o: SharePageOptions): Promise<string> {
  const { entry, canonicalUrl, origin } = o;
  const title = displayTitle(entry);
  const description = describeEntry(entry);
  const art = safeHttpUrl(entry.art);
  const artAlt = `Cover art for ${entry.title} by ${entry.artist}`;
  const album = albumLine(entry);

  const head = html`<meta name="description" content="${description}">
<link rel="canonical" href="${canonicalUrl}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:type" content="${entry.kind === 'track' ? 'music.song' : 'music.album'}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonicalUrl}">
${art ? html`<meta property="og:image" content="${art}">
<meta property="og:image:alt" content="${artAlt}">
` : ''}<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
${art ? html`<meta name="twitter:image" content="${art}">
<meta name="twitter:image:alt" content="${artAlt}">
` : ''}`;

  const body = html`${art
    ? html`<img class="art" src="${art}" width="${ART_SIZE_PX}" height="${ART_SIZE_PX}" alt="${artAlt}" decoding="async" fetchpriority="high">`
    : html`<div class="art" aria-hidden="true"></div>`}
<h1 dir="auto">${entry.title}</h1>
<p class="artist" dir="auto">${entry.artist}</p>
${album ? html`<p class="album" dir="auto">${album}</p>` : ''}
<ul>
${serviceButtons(entry).map(
  (b) => html`<li><a class="${b.direct ? 'btn' : 'btn alt'}" href="${b.href}" rel="nofollow">${b.label}</a></li>
`,
)}</ul>
<p class="tools"><button type="button" id="copy" class="copy" data-url="${canonicalUrl}" hidden>Copy link</button></p>
<script>${raw(COPY_SCRIPT)}</script>`;

  const top = html`<a class="logo" href="${origin}/">${WORDMARK}</a><a class="new" href="${origin}/">+ New link</a>`;
  return layout({ title, head, body, top });
}

export async function renderHomePage(o: { error?: string; value?: string } = {}): Promise<string> {
  const head = html`<meta name="description" content="Paste a song or album link and get one link that opens on every music service.">
<meta property="og:title" content="${SITE_NAME}">
<meta property="og:description" content="One link for every music service.">`;
  const body = html`<h1>${WORDMARK}</h1>
<p class="mut">One link that opens on every music service.</p>
<form method="get" action="/">
<div class="field"><input name="u" type="text" inputmode="url" placeholder="${HOME_PLACEHOLDER}" aria-label="Song or album link" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" autofocus required${o.value ? html` value="${o.value}"` : ''}${o.error ? raw(' aria-invalid="true" aria-describedby="err"') : ''}><button type="submit" class="go" aria-label="Get links">${ARROW}</button></div>
${o.error ? html`<p id="err" class="err" role="alert">${o.error}</p>
` : ''}</form>
<p class="services">Spotify · Apple Music · Deezer · YouTube</p>
<script>${raw(HOME_SCRIPT)};${raw(KEYBOARD_SCRIPT)}</script>`;
  // The home page always fits the screen: no scrolling or bounce (short landscape screens excepted).
  return layout({ title: SITE_NAME, head, body, mainClass: 'home center', lock: true });
}

export async function renderErrorPage(o: { status: number; title: string; message: string }): Promise<string> {
  const head = html`<meta name="robots" content="noindex">`;
  // Server-side failures are often transient: offer a reload of the same URL.
  const retry = o.status >= 500 ? html`<a class="btn" href="">Try again</a>` : '';
  const body = html`<p class="mut">${o.status}</p>
<h1>${o.title}</h1>
<p>${o.message}</p>
<ul>${retry ? html`<li>${retry}</li>` : ''}<li><a class="btn alt" href="/">Paste another link</a></li></ul>`;
  return layout({ title: `${o.title} · ${SITE_NAME}`, head, body, mainClass: 'center' });
}

async function layout(o: {
  title: string;
  head: Html;
  body: Html;
  top?: Html;
  mainClass?: string;
  /** No page scrolling (for pages whose content always fits). */
  lock?: boolean;
}): Promise<string> {
  const page = html`<!doctype html>
<html lang="en"${o.lock ? raw(' class="lock"') : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${THEME_COLOR_LIGHT}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${THEME_COLOR_DARK}" media="(prefers-color-scheme: dark)">
<title>${o.title}</title>
${o.head}
<style>${raw(CSS)}</style>
</head>
<body>
${o.top ? html`<header class="top">${o.top}</header>
` : ''}<main${o.mainClass ? html` class="${o.mainClass}"` : ''}>
${o.body}
</main>
</body>
</html>`;
  return String(await page);
}

function validYear(y: number | undefined): string | undefined {
  return y !== undefined && Number.isInteger(y) && y > 0 ? String(y) : undefined;
}

/** Shorten to at most `max` code points, ending with an ellipsis. */
function truncate(s: string, max: number): string {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…';
}

/** Only absolute http(s) URLs reach src/content attributes. */
function safeHttpUrl(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try {
    const p = new URL(u).protocol;
    return p === 'https:' || p === 'http:' ? u : undefined;
  } catch {
    return undefined;
  }
}
