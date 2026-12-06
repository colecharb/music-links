// Open settings on first install so the visitor picks their service.
const api = globalThis.browser ?? globalThis.chrome;
api.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') api.runtime.openOptionsPage();
});
