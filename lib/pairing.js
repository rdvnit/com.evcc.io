'use strict';

const EvccApi = require('./EvccApi');
const slug = require('./slug');

/**
 * Wires the shared connect_v8 pairing view to a driver.
 *
 * `buildDevices({ rawState, host, password, hostSlug })` returns the Homey
 * device list, and may throw a user facing error when nothing fits.
 * `emptyMessage` is shown when it returns an empty list.
 */
function registerEvccPairing(driver, session, { buildDevices, emptyMessage }) {
  let host;
  let password;

  async function fetchState() {
    const api = new EvccApi({ host, password });
    if (password) await api.login();
    return api.getState({ fresh: true });
  }

  session.setHandler('get-prefill', async () => {
    const lastHost = driver.homey.settings.get('lastHost');
    if (lastHost) session.emit('prefill', { host: lastHost });
    return true;
  });

  session.setHandler('connect', async (data) => {
    host = ((data && data.host) || '').trim();
    password = (data && data.password) || '';
    if (!host) throw new Error('Please enter the evcc URL.');

    const rawState = await fetchState();
    const devices = await buildDevices({ rawState, host, password, hostSlug: slug(host) });
    if (!devices.length) throw new Error(emptyMessage);

    driver.homey.settings.set('lastHost', host);
    return true;
  });

  session.setHandler('list_devices', async () => {
    if (!host) throw new Error('Enter the evcc URL and press Connect first.');
    const rawState = await fetchState();
    const devices = await buildDevices({ rawState, host, password, hostSlug: slug(host) });
    if (!devices.length) throw new Error(emptyMessage);
    return devices;
  });
}

function deviceSettings(host, password, extra = {}) {
  return {
    host,
    password: password || '',
    pollInterval: 10,
    ...extra,
  };
}

module.exports = { registerEvccPairing, deviceSettings };
