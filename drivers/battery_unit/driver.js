'use strict';

const Homey = require('homey');
const { normalizeBatteries } = require('../../lib/normalize');
const { registerEvccPairing, deviceSettings } = require('../../lib/pairing');

class BatteryUnitDriver extends Homey.Driver {

  async onInit() {
    this.log('Single battery driver initialized');
  }

  async onPair(session) {
    registerEvccPairing(this, session, {
      emptyMessage: 'No individual batteries are reported by this evcc instance. Use the "Home battery" device instead.',
      buildDevices: ({ rawState, host, password, hostSlug }) => {
        const batteries = normalizeBatteries(rawState);
        return batteries.map((battery) => ({
          name: battery.title,
          data: { id: `${hostSlug}-${battery.id}` },
          store: {
            host, password, batteryId: battery.id, batteryIndex: battery.index,
          },
          settings: deviceSettings(host, password),
        }));
      },
    });
  }

}

module.exports = BatteryUnitDriver;
