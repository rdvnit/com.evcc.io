'use strict';

const EvccDevice = require('../../lib/EvccDevice');
const { normalizeBatteries } = require('../../lib/normalize');

/**
 * One battery out of evcc's battery.devices list. Read only: evcc's battery
 * controls (mode, buffer, priority) act on all batteries together and stay on
 * the combined "Home battery" device.
 */
class BatteryUnitDevice extends EvccDevice {

  async onEvccInit() {
    const store = this.getStore();
    this._batteryId = store.batteryId;
    this._batteryIndex = store.batteryIndex;
  }

  _findBattery(batteries) {
    return batteries.find((b) => b.id === this._batteryId)
      || batteries.find((b) => !b.name && b.index === this._batteryIndex);
  }

  async applyState(rawState) {
    const battery = this._findBattery(normalizeBatteries(rawState));
    if (!battery) throw new Error('This battery is no longer configured in evcc');

    // evcc: positive = discharging. Homey: positive = charging.
    const evccPower = battery.power ?? 0;
    await this.safeSet('measure_power', evccPower === 0 ? 0 : -evccPower);
    await this.safeSet('measure_battery', battery.soc);
    await this.safeSet('battery_charging_state', chargingState(evccPower));

    await this.syncCapability('evcc_battery_capacity', typeof battery.capacity === 'number');
    await this.safeSet('evcc_battery_capacity', battery.capacity);

    const hasEnergy = typeof battery.energy === 'number' || typeof battery.returnEnergy === 'number';
    await this.syncCapability('meter_power.charged', hasEnergy);
    await this.syncCapability('meter_power.discharged', hasEnergy);
    if (hasEnergy) {
      await this.safeSet('meter_power.charged', battery.returnEnergy ?? 0);
      await this.safeSet('meter_power.discharged', battery.energy ?? 0);
    }

    return battery;
  }

}

/** Small dead band so a few watts of standby flow don't flip the state. */
function chargingState(evccPower) {
  if (evccPower < -10) return 'charging';
  if (evccPower > 10) return 'discharging';
  return 'idle';
}

module.exports = BatteryUnitDevice;
module.exports.chargingState = chargingState;
