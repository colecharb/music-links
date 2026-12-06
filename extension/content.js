// Runs at document_start on music service pages. When the page is a track or album on a service other
// than the one chosen in settings, hand it to Unison, which opens the same item on the chosen service.
(async () => {
  const source = UNISON.sourceOf(location);
  if (!source) return;
  const { service, host, enabled } = await UNISON.settings();
  if (!enabled || !service || service === source) return;
  // A button on a Unison page sent us here: the visitor asked for this service on purpose.
  try {
    if (document.referrer && new URL(document.referrer).origin === new URL(host).origin) return;
  } catch {
    return;
  }
  location.replace(`${host}/to/${service}/${location.href}`);
})();
