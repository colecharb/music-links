const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const ORIGINS = api.runtime.getManifest().host_permissions;

function say(text) {
  $('status').textContent = text;
}

async function save(patch) {
  await api.storage.local.set(patch);
  const s = await UNISON.settings();
  const name = UNISON.SERVICES.find((x) => x.id === s.service)?.name;
  say(!s.service ? 'Pick your service to start.' : s.enabled ? `Music links will open on ${name}.` : 'Paused.');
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
    input.type = 'radio';
    input.name = 'service';
    input.value = svc.id;
    input.checked = s.service === svc.id;
    input.addEventListener('change', () => save({ service: svc.id }));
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
    if (v && !/^https?:\/\/[^/]+/.test(v)) return say('Enter a full address, like https://example.com');
    save({ host: v });
  });
  await checkAccess();
  save({});
})();
