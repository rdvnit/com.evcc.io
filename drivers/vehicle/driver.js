'use strict';

const Homey = require('homey');
const { normalizeState, normalizeVehicles } = require('../../lib/normalize');
const { registerEvccPairing, deviceSettings } = require('../../lib/pairing');

class VehicleDriver extends Homey.Driver {

  async onInit() {
    this.log('Vehicle driver initialized');
  }

  async onPair(session) {
    registerEvccPairing(this, session, {
      emptyMessage: 'No vehicles are configured in this evcc instance.',
      buildDevices: ({ rawState, host, password, hostSlug }) => {
        const { loadpoints } = normalizeState(rawState);
        return normalizeVehicles(rawState, loadpoints).map((vehicle) => ({
          name: vehicle.title,
          data: { id: `${hostSlug}-vehicle-${vehicle.name}` },
          store: { host, password, vehicleName: vehicle.name },
          settings: deviceSettings(host, password),
        }));
      },
    });
  }

}

module.exports = VehicleDriver;
