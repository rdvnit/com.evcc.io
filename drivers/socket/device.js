'use strict';

const ApplianceDevice = require('../../lib/ApplianceDevice');

/**
 * Switchable socket loadpoint. "On" shows whether evcc has the socket powered
 * right now (also in Smart mode); switching it on or off sets the mode to
 * On or Off.
 */
class SocketDevice extends ApplianceDevice {

  get flowPrefix() {
    return 'socket';
  }

  async onApplianceInit() {
    this.registerCapabilityListener('onoff', async (value) => {
      await this.setMode(value ? 'now' : 'off');
    });
  }

  async applyAppliance(lp) {
    await this.safeSet('onoff', Boolean(lp.enabled || lp.charging));
  }

}

module.exports = SocketDevice;
