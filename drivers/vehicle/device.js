'use strict';

const EvccDevice = require('../../lib/EvccDevice');
const { normalizeState, normalizeVehicles } = require('../../lib/normalize');
const { nextOccurrence, formatPlanLabel } = require('../../lib/time');

function clampPercent(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) throw new Error('Invalid percentage');
  return Math.min(100, Math.max(0, n));
}

class VehicleDevice extends EvccDevice {

  async onEvccInit() {
    this._vehicleName = this.getStore().vehicleName;
    this._prev = null;

    this.registerCapabilityListener('evcc_target_soc', async (value) => {
      await this.setLimitSoc(Math.round(value * 100));
    });
    this.registerCapabilityListener('evcc_min_soc', async (value) => {
      await this.setMinSoc(Math.round(value * 100));
    });
  }

  get vehicleName() {
    return this._vehicleName;
  }

  _timeZone() {
    try {
      return this.homey.clock.getTimezone() || 'UTC';
    } catch (err) {
      return 'UTC';
    }
  }

  async applyState(rawState) {
    const { loadpoints } = normalizeState(rawState);
    const vehicle = normalizeVehicles(rawState, loadpoints).find((v) => v.name === this._vehicleName);
    if (!vehicle) throw new Error(`Vehicle "${this._vehicleName}" is no longer configured in evcc`);

    // evcc only knows soc, range and odometer while the vehicle is assigned to a
    // loadpoint. Keep the last known values otherwise: a parked car's battery
    // level is still useful, and evcc reports 0 placeholders when disconnected.
    if (vehicle.loadpointIndex !== null && vehicle.connected) {
      await this.safeSet('measure_battery', vehicle.soc);
      await this.safeSet('evcc_vehicle_range', vehicle.range);
      if (vehicle.odometer) await this.safeSet('evcc_vehicle_odometer', vehicle.odometer);
    }

    await this.safeSet('ev_charging_state', this._chargingState(vehicle));
    if (typeof vehicle.limitSoc === 'number' && vehicle.limitSoc > 0) {
      await this.safeSet('evcc_target_soc', vehicle.limitSoc / 100);
    }
    await this.safeSet('evcc_min_soc', typeof vehicle.minSoc === 'number' ? vehicle.minSoc / 100 : 0);
    await this.safeSet('evcc_vehicle_plan', vehicle.planTime
      ? formatPlanLabel(vehicle.planTime, this._timeZone(), vehicle.planSoc)
      : 'No plan');
    await this.safeSet('evcc_vehicle_loadpoint', vehicle.loadpointTitle || 'Not assigned');
    await this.safeSet('evcc_connected', vehicle.connected);
    await this.safeSet('evcc_charging', vehicle.charging);

    this._triggerChanges(vehicle);
    this._prev = vehicle;
    return vehicle;
  }

  _chargingState(vehicle) {
    if (!vehicle.connected) return 'plugged_out';
    if (vehicle.charging) return 'plugged_in_charging';
    return 'plugged_in';
  }

  _triggerChanges(vehicle) {
    const prev = this._prev;
    if (!prev) return;

    if (prev.connected !== vehicle.connected) {
      const tokens = { loadpoint: vehicle.loadpointTitle || prev.loadpointTitle || '' };
      this.triggerCard(vehicle.connected ? 'vehicle_plugged_in' : 'vehicle_unplugged', tokens);
    }
    if (prev.charging !== vehicle.charging) {
      this.triggerCard(vehicle.charging ? 'vehicle_charging_started' : 'vehicle_charging_stopped');
    }
    if (typeof vehicle.soc === 'number' && typeof vehicle.limitSoc === 'number' && vehicle.limitSoc > 0
      && vehicle.connected && prev.connected
      && typeof prev.soc === 'number' && prev.soc < vehicle.limitSoc && vehicle.soc >= vehicle.limitSoc) {
      this.triggerCard('vehicle_limit_reached', { soc: vehicle.soc });
    }
  }

  async setLimitSoc(soc) {
    return this.enqueue(async () => {
      const value = clampPercent(soc);
      await this._api.setVehicleLimitSoc(this._vehicleName, value);
      return this.refreshAfterCommand();
    });
  }

  async setMinSoc(soc) {
    return this.enqueue(async () => {
      const value = clampPercent(soc);
      await this._api.setVehicleMinSoc(this._vehicleName, value);
      return this.refreshAfterCommand();
    });
  }

  /** Charge to `soc` % by the next occurrence of `time` ("HH:mm", Homey's time zone). */
  async setPlan(soc, time) {
    return this.enqueue(async () => {
      const value = clampPercent(soc);
      if (value <= 0) throw new Error('The plan target must be above 0%');
      const when = nextOccurrence(time, this._timeZone());
      await this._api.setVehiclePlanSoc(this._vehicleName, value, when);
      return this.refreshAfterCommand();
    });
  }

  async clearPlan() {
    return this.enqueue(async () => {
      await this._api.deleteVehiclePlanSoc(this._vehicleName);
      return this.refreshAfterCommand();
    });
  }

  /** Assigns this vehicle to a loadpoint (1-based index). */
  async assignToLoadpoint(loadpointIndex) {
    return this.enqueue(async () => {
      await this._api.assignLoadpointVehicle(loadpointIndex, this._vehicleName);
      return this.refreshAfterCommand();
    });
  }

  /** Loadpoints for the "assign to charging point" autocomplete. */
  async listLoadpoints() {
    const rawState = await this._api.getState();
    const { loadpoints } = normalizeState(rawState);
    return loadpoints.map((lp) => ({ id: lp.index, name: lp.title }));
  }

  isConnected() {
    return Boolean(this._prev && this._prev.connected);
  }

  hasPlan() {
    return Boolean(this._prev && this._prev.planTime);
  }

}

module.exports = VehicleDevice;
