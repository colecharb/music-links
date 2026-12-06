// Runs at document_start on music service pages. When the page is a track or album, open it in Unison
// instead: the share page there has a button for every service.
(async () => {
  const source = UNISON.sourceOf(location);
  if (!source) return;
  const { skip, host, enabled } = await UNISON.settings();
  if (!enabled || skip.includes(source)) return;
  // A button on a Unison page sent us here: the visitor asked for this service on purpose.
  try {
    if (document.referrer && new URL(document.referrer).origin === new URL(host).origin) return;
  } catch {
    return;
  }
  // Unison's prefix route: /<any streaming URL> redirects to the share page.
  location.replace(`${host}/${location.href}`);
})();
