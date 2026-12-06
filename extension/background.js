// Open settings on first install, so the visitor sees what it does and can turn off their own service.
const api = globalThis.browser ?? globalThis.chrome;
api.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') api.runtime.openOptionsPage();
});
