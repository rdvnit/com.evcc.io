'use strict';

const Homey = require('homey');
const { normalizeState, loadpointKind } = require('../../lib/normalize');
const { registerEvccPairing, deviceSettings } = require('../../lib/pairing');

class HeatpumpDriver extends Homey.Driver {

  async onInit() {
    this.log('HeatpumpDriver initialized');
  }

  async onPair(session) {
    registerEvccPairing(this, session, {
      emptyMessage: 'No heat pumps or heaters are controlled by this evcc instance.',
      buildDevices: ({ rawState, host, password, hostSlug }) => {
        const { loadpoints } = normalizeState(rawState);
        return loadpoints
          .filter((lp) => loadpointKind(lp) === 'heating')
          .map((lp) => ({
            name: lp.title,
            data: { id: `${hostSlug}-heatpump-${lp.index}` },
            store: { host, password, loadpointIndex: lp.index },
            settings: deviceSettings(host, password),
          }));
      },
    });
  }

}

module.exports = HeatpumpDriver;
