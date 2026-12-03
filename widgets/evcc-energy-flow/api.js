'use strict';

const { calculateEnergyFlow } = require('../../lib/energy-flow');

function getDevice(homey, deviceId) {
  const driver = homey.drivers.getDriver('site');
  const device = driver.getDevices().find((candidate) => candidate.getId() === deviceId);
  if (!device) throw new Error('evcc site not found');
  return device;
}

async function getState(device) {
  const snapshot = await device._poll();
  // The site device swallows poll errors (and marks itself unavailable), so a
  // missing snapshot means evcc could not be reached. Report that instead of
  // failing on the destructuring below.
  if (!snapshot || !snapshot.site) {
    const reason = device._lastPollError ? `: ${device._lastPollError}` : '';
    throw new Error(`Could not reach evcc${reason}`);
  }
  const { site, loadpoints } = snapshot;
  const normalizedLoadpoints = (loadpoints || []).map((lp) => ({
    ...lp,
    chargePower: typeof lp.chargePower === 'number' ? Math.round(lp.chargePower) : lp.chargePower,
    chargedEnergyWh: typeof lp.chargedEnergy === 'number' ? Math.round(lp.chargedEnergy * 1000) : null,
  }));

  return {
    name: device.getName(),
    available: device.getAvailable(),
    ...calculateEnergyFlow(site, normalizedLoadpoints),
  };
}

module.exports = {
  async getEnergyFlow({ homey, query }) {
    return getState(getDevice(homey, query.deviceId));
  },

  async refresh({ homey, query }) {
    return getState(getDevice(homey, query.deviceId));
  },
};
