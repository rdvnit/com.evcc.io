'use strict';

const EvccDevice = require('./EvccDevice');
const { normalizeState } = require('./normalize');

const MODES = ['off', 'smart', 'now'];

/**
 * A loadpoint that drives an appliance rather than an EV: a heat pump or
 * heater (chargerFeatureHeating / chargerFeatureIntegratedDevice) or a smart
 * socket (chargerFeatureSwitchDevice). Subclasses add their own capabilities
 * in `applyAppliance(lp)`.
 */
class ApplianceDevice extends EvccDevice {

  async onEvccInit() {
    this._loadpointIndex = this.getStore().loadpointIndex;
    this._prev = null;
    this.registerCapabilityListener('evcc_charge_mode', async (value) => {
      await this.setMode(value);
    });
    if (typeof this.onApplianceInit === 'function') await this.onApplianceInit();
  }

  get loadpointIndex() {
    return this._loadpointIndex;
  }

  /** Legacy evcc (before Smart mode) used pv / minpv; both mean "smart" here. */
  static displayMode(lp) {
    if (lp.mode === 'pv' || lp.mode === 'minpv') return 'smart';
    return lp.mode;
  }

  async applyState(rawState) {
    const { loadpoints } = normalizeState(rawState);
    const lp = loadpoints.find((l) => l.index === this._loadpointIndex);
    if (!lp) throw new Error(`Loadpoint ${this._loadpointIndex} not found on evcc instance`);

    const mode = ApplianceDevice.displayMode(lp);
    await this.safeSet('evcc_charge_mode', mode);
    await this.safeSet('measure_power', lp.chargePower ?? 0);
    await this.safeSet('evcc_charging', lp.charging);

    // meter_power must only ever grow for Homey Energy, so it is fed from the
    // charger's lifetime import. Session energy gets its own sensor.
    const hasTotal = typeof lp.chargeTotalImport === 'number' && lp.chargeTotalImport > 0;
    await this.syncCapability('meter_power', hasTotal);
    if (hasTotal) await this.safeSet('meter_power', lp.chargeTotalImport);
    await this.safeSet('evcc_session_energy', lp.sessionEnergy ?? lp.chargedEnergy ?? 0);

    await this.applyAppliance(lp);

    this._triggerChanges(lp, mode);
    this._prev = { ...lp, displayMode: mode };
    return this._prev;
  }

  // eslint-disable-next-line no-unused-vars
  async applyAppliance(lp) {}

  _triggerChanges(lp, mode) {
    const prev = this._prev;
    if (!prev) return;
    const prefix = this.flowPrefix;

    if (prev.displayMode !== mode) {
      this.triggerCard(`${prefix}_mode_changed`, { mode }, { mode });
    }
    if (prev.charging !== lp.charging) {
      this.triggerCard(lp.charging ? `${prefix}_started` : `${prefix}_stopped`);
    }
  }

  async setMode(mode) {
    if (!MODES.includes(mode)) throw new Error(`Unsupported mode "${mode}"`);
    return this.enqueue(async () => {
      let apiMode = mode;
      // Pre Smart mode evcc has no "smart"; its closest equivalent is pv.
      if (mode === 'smart' && this._prev && this._prev.smartModeSchema === false) apiMode = 'pv';
      await this._api.setLoadpointMode(this._loadpointIndex, apiMode);
      return this.refreshAfterCommand();
    });
  }

  isMode(mode) {
    return Boolean(this._prev) && this._prev.displayMode === mode;
  }

  isRunning() {
    return Boolean(this._prev && this._prev.charging);
  }

}

module.exports = ApplianceDevice;
module.exports.MODES = MODES;
