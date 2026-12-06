# Unison browser extension

Opens Spotify, Apple Music, Deezer and YouTube Music track and album links on their Unison share page,
which has a button for every service. Each service can be turned off on the settings page (typically
the one you use, so its links open straight in its app). Playlists, artists and the web players' home
pages are left alone.

Works in Chrome, Edge and Firefox (128+) from the same files. Safari needs an Xcode wrapper app
(`xcrun safari-web-extension-converter extension/`), not set up yet.

## Unison address

`DEFAULT_HOST` in `config.js` is the deployed Unison address. It can be changed per browser
under Advanced on the settings page, which is how to point it at `http://localhost:8787` while testing.

## Try it

- Chrome / Edge: `chrome://extensions` → Developer mode → Load unpacked → pick this folder.
- Firefox: `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → pick `manifest.json`.

The settings page opens on install. It works right away; turn off your own service there if you like.

## How it works

- `content.js` runs at `document_start` on the music sites. If the page is a track or album
  (`config.js` → `sourceOf`) on a service that isn't turned off, it calls
  `location.replace(<host>/<url>)`: the server's prefix route, which redirects to the share page.
- Loop guard: pages opened from a Unison page (its service buttons) are left alone, judged by
  `document.referrer`, so the service buttons on a share page still work with the extension on.
- A content script is used instead of `declarativeNetRequest` redirects because Safari's support for
  `regexSubstitution` and initiator conditions is unreliable; the cost is that the original page starts
  loading for a moment before the redirect.
