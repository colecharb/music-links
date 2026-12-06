// Shared by the content script, the background script and the settings page.
var UNISON = {
  /** Where Unison is deployed. Overridable on the settings page (for local testing). */
  DEFAULT_HOST: 'https://unison.colecharb.workers.dev',
  /** Services whose links can be opened in Unison. */
  SERVICES: [
    { id: 'spotify', name: 'Spotify' },
    { id: 'apple', name: 'Apple Music' },
    { id: 'youtubeMusic', name: 'YouTube Music' },
    { id: 'deezer', name: 'Deezer' },
  ],

  /**
   * The service a page belongs to, when it is a single track or album that Unison can open.
   * Artist pages, playlists, search and the web players' home pages are left alone.
   */
  sourceOf(loc) {
    const host = loc.hostname.replace(/^www\./, '');
    const path = loc.pathname;
    if (host === 'open.spotify.com' && /^\/(intl-[\w-]+\/)?(track|album)\/[A-Za-z0-9]{22}\b/.test(path)) return 'spotify';
    if ((host === 'music.apple.com' || host === 'geo.music.apple.com') && /^\/([a-z]{2}\/)?(album|song)\/./.test(path)) return 'apple';
    if (host === 'deezer.com' && /^\/([a-z]{2}(-[a-z]{2})?\/)?(track|album)\/\d+/.test(path)) return 'deezer';
    if (host === 'music.youtube.com' && path === '/watch' && new URLSearchParams(loc.search).has('v')) return 'youtubeMusic';
    return null;
  },

  async settings() {
    const api = globalThis.browser ?? globalThis.chrome;
    const s = await api.storage.local.get(['skip', 'host', 'enabled']);
    return {
      /** Services whose links open as usual (the visitor's own, typically). */
      skip: Array.isArray(s.skip) ? s.skip : [],
      host: (s.host || UNISON.DEFAULT_HOST).replace(/\/+$/, ''),
      enabled: s.enabled !== false,
    };
  },
};
