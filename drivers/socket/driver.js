'use strict';

const Homey = require('homey');
const { normalizeState, loadpointKind } = require('../../lib/normalize');
const { registerEvccPairing, deviceSettings } = require('../../lib/pairing');

class SocketDriver extends Homey.Driver {

  async onInit() {
    this.log('SocketDriver initialized');
  }

  async onPair(session) {
    registerEvccPairing(this, session, {
      emptyMessage: 'No switchable sockets are controlled by this evcc instance.',
      buildDevices: ({ rawState, host, password, hostSlug }) => {
        const { loadpoints } = normalizeState(rawState);
        return loadpoints
          .filter((lp) => loadpointKind(lp) === 'switch')
          .map((lp) => ({
            name: lp.title,
            data: { id: `${hostSlug}-socket-${lp.index}` },
            store: { host, password, loadpointIndex: lp.index },
            settings: deviceSettings(host, password),
          }));
      },
    });
  }

}

module.exports = SocketDriver;
