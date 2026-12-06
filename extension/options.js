const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const ORIGINS = api.runtime.getManifest().host_permissions;

async function save(patch) {
  await api.storage.local.set(patch);
  const s = await UNISON.settings();
  const on = UNISON.SERVICES.filter((x) => !s.skip.includes(x.id)).map((x) => x.name);
  $('status').textContent = !s.enabled
    ? 'Paused.'
    : on.length
      ? `${on.join(', ')} links will open in Unison.`
      : 'No links will open in Unison.';
}

// Firefox and Safari can leave host access ungranted at install.
async function checkAccess() {
  const granted = await api.permissions.contains({ origins: ORIGINS }).catch(() => true);
  $('grant').hidden = granted;
}

$('grant-btn').addEventListener('click', async () => {
  await api.permissions.request({ origins: ORIGINS }).catch(() => false);
  checkAccess();
});

(async () => {
  const s = await UNISON.settings();
  for (const svc of UNISON.SERVICES) {
    const label = document.createElement('label');
    label.className = 'svc';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = svc.id;
    input.checked = !s.skip.includes(svc.id);
    input.addEventListener('change', async () => {
      const skip = new Set((await UNISON.settings()).skip);
      if (input.checked) skip.delete(svc.id);
      else skip.add(svc.id);
      save({ skip: [...skip] });
    });
    label.append(input, svc.name);
    $('services').append(label);
  }
  $('enabled').checked = s.enabled;
  $('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
  const stored = (await api.storage.local.get('host')).host;
  $('host').value = stored ?? '';
  $('host').placeholder = UNISON.DEFAULT_HOST;
  $('host').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    if (v && !/^https?:\/\/[^/]+/.test(v)) {
      $('status').textContent = 'Enter a full address, like https://example.com';
      return;
    }
    save({ host: v });
  });
  await checkAccess();
  save({});
})();
