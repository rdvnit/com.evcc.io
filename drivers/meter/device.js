'use strict';

const EvccDevice = require('../../lib/EvccDevice');
const { normalizeMeters } = require('../../lib/normalize');

/** Homey device class per evcc meter type. Only PV feeds Homey Energy as solar. */
const CLASS_BY_TYPE = {
  pv: 'solarpanel',
  aux: 'other',
  ext: 'other',
};

class MeterDevice extends EvccDevice {

  async onEvccInit() {
    const store = this.getStore();
    this._meterType = store.meterType;
    this._meterId = store.meterId;
    this._meterIndex = store.meterIndex;

    const wantedClass = CLASS_BY_TYPE[this._meterType] || 'other';
    if (this.getClass() !== wantedClass) {
      await this.setClass(wantedClass).catch((err) => this.error('setClass', err.message));
    }
  }

  _findMeter(meters) {
    const ofType = meters.filter((m) => m.type === this._meterType);
    // Prefer the evcc device name; fall back to position for unnamed meters.
    return ofType.find((m) => m.id === this._meterId)
      || ofType.find((m) => !m.name && m.index === this._meterIndex);
  }

  async applyState(rawState) {
    const meter = this._findMeter(normalizeMeters(rawState));
    if (!meter) throw new Error('This meter is no longer configured in evcc');

    let power = meter.power ?? 0;
    // A PV inverter can report a few watts of standby draw at night. Homey
    // Energy would book that as solar consumption, so clamp it to 0.
    if (this._meterType === 'pv') power = Math.max(0, power);
    await this.safeSet('measure_power', power);

    const hasEnergy = typeof meter.energy === 'number';
    await this.syncCapability('meter_power', hasEnergy);
    if (hasEnergy) await this.safeSet('meter_power', meter.energy);

    return meter;
  }

}

module.exports = MeterDevice;
