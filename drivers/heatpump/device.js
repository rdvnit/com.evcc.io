'use strict';

const ApplianceDevice = require('../../lib/ApplianceDevice');

/**
 * Heat pump or heater loadpoint. For heating chargers evcc reuses the vehicle
 * fields: vehicleSoc is the current temperature and the SoC limit is the
 * temperature limit, both in degrees Celsius.
 */
class HeatpumpDevice extends ApplianceDevice {

  get flowPrefix() {
    return 'heatpump';
  }

  async onApplianceInit() {
    this._temperatureListener = false;
    this._registerTemperatureListener();
  }

  _registerTemperatureListener() {
    if (this._temperatureListener || !this.hasCapability('target_temperature')) return;
    this.registerCapabilityListener('target_temperature', async (value) => {
      await this.setTemperatureLimit(value);
    });
    this._temperatureListener = true;
  }

  async applyAppliance(lp) {
    // SG Ready style heat pumps (integrated device without heating feature)
    // report no temperature at all.
    const hasTemperature = lp.heating;
    await this.syncCapability('measure_temperature', hasTemperature);
    await this.syncCapability('target_temperature', hasTemperature);
    if (!hasTemperature) return;
    this._registerTemperatureListener();

    await this._syncTemperatureRange(lp);
    if (typeof lp.vehicleSoc === 'number') await this.safeSet('measure_temperature', lp.vehicleSoc);
    if (typeof lp.targetSoc === 'number' && lp.targetSoc > 0) {
      await this.safeSet('target_temperature', lp.targetSoc);
    }
  }

  async _syncTemperatureRange(lp) {
    const min = typeof lp.uiMinTemp === 'number' ? lp.uiMinTemp : 20;
    const max = typeof lp.uiMaxTemp === 'number' && lp.uiMaxTemp > min ? lp.uiMaxTemp : 90;
    const signature = `${min}-${max}`;
    if (this._rangeSignature === signature) return;
    await this.setCapabilityOptions('target_temperature', { min, max, step: 1 })
      .catch((err) => this.error('setCapabilityOptions(target_temperature)', err.message));
    this._rangeSignature = signature;
  }

  /** Temperature limit in degrees Celsius; 0 clears the session limit. */
  async setTemperatureLimit(temperature) {
    const value = Math.round(Number(temperature));
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Invalid temperature');
    return this.enqueue(async () => {
      await this._api.setLoadpointSessionLimit(this.loadpointIndex, value);
      return this.refreshAfterCommand();
    });
  }

}

module.exports = HeatpumpDevice;
