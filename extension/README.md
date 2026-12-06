# Unison browser extension

Opens music links from other services on the one you use. With Apple Music chosen, tapping a Spotify,
Deezer or YouTube Music track or album link goes through Unison (`/to/apple/<link>`) and lands on the
same item in Apple Music. Links to your own service, playlists, artists and the web players' home pages
are left alone.

Works in Chrome, Edge and Firefox (128+) from the same files. Safari needs an Xcode wrapper app
(`xcrun safari-web-extension-converter extension/`), not set up yet.

## Before publishing

Set `DEFAULT_HOST` in `config.js` to the deployed Unison address. It can also be changed per browser
under Advanced on the settings page, which is how to point it at `http://localhost:8787` while testing.

## Try it

- Chrome / Edge: `chrome://extensions` → Developer mode → Load unpacked → pick this folder.
- Firefox: `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → pick `manifest.json`.

The settings page opens on install: pick your service.

## How it works

- `content.js` runs at `document_start` on the music sites. If the page is a track or album
  (`config.js` → `sourceOf`) on another service, it calls `location.replace(<host>/to/<service>/<url>)`.
- The server's `/to/:service/*` route resolves the link, sets the `pref` cookie, and redirects to the
  chosen service when its match is direct, or to the share page (`?stay`) when it is only a search link.
- Loop guard: pages opened from a Unison page (its service buttons) are left alone, judged by
  `document.referrer`, so "Open in Spotify" on a share page still works with the extension on.
- A content script is used instead of `declarativeNetRequest` redirects because Safari's support for
  `regexSubstitution` and initiator conditions is unreliable; the cost is that the original page starts
  loading for a moment before the redirect.
