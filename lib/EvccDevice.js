'use strict';

const Homey = require('homey');
const EvccApi = require('./EvccApi');

/**
 * Shared plumbing for devices that mirror one entity from evcc's /api/state:
 * polling, settings, safe capability updates and availability handling.
 *
 * Subclasses implement `async applyState(rawState)`, which should throw when
 * the entity is gone so the device is marked unavailable with that reason.
 */
class EvccDevice extends Homey.Device {

  async onInit() {
    const settings = this.getSettings();
    this._api = new EvccApi({ host: settings.host, password: settings.password });
    this._operationQueue = Promise.resolve();
    this._lastSnapshot = null;
    if (typeof this.onEvccInit === 'function') await this.onEvccInit();
    await this.poll();
    this._startPolling(settings.pollInterval || 10);
  }

  _startPolling(seconds) {
    this._clearPolling();
    this._pollInterval = this.homey.setInterval(() => {
      this.poll().catch((err) => this.error('Poll failed', err.message));
    }, Math.max(5, Number(seconds) || 10) * 1000);
  }

  _clearPolling() {
    if (this._pollInterval) {
      this.homey.clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
  }

  /** Runs operations one at a time so a poll never races a command. */
  enqueue(operation) {
    const result = this._operationQueue.catch(() => {}).then(operation);
    this._operationQueue = result.catch(() => {});
    return result;
  }

  /** Background poll; never throws, returns the snapshot or null. */
  async poll() {
    return this.enqueue(() => this._pollOnce({ throwOnError: false }));
  }

  /** Poll after a command, bypassing the shared state cache. */
  async refreshAfterCommand() {
    return this._pollOnce({ throwOnError: true, fresh: true });
  }

  async _pollOnce({ throwOnError, fresh = false }) {
    try {
      const rawState = await this._api.getState({ fresh });
      const snapshot = await this.applyState(rawState);
      this._lastSnapshot = snapshot === undefined ? null : snapshot;
      if (!this.getAvailable()) await this.setAvailable();
      return this._lastSnapshot;
    } catch (err) {
      this.error('evcc poll error:', err.message);
      await this.setUnavailable(err.message).catch(() => {});
      if (throwOnError) throw err;
      return null;
    }
  }

  async safeSet(capability, value) {
    if (value === null || value === undefined) return;
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    if (!this.hasCapability(capability)) return;
    if (this.getCapabilityValue(capability) === value) return;
    await this.setCapabilityValue(capability, value)
      .catch((err) => this.error(`setCapabilityValue(${capability})`, err.message));
  }

  async clearIfSet(capability) {
    if (!this.hasCapability(capability)) return;
    if (this.getCapabilityValue(capability) === null) return;
    await this.setCapabilityValue(capability, null)
      .catch((err) => this.error(`setCapabilityValue(${capability})`, err.message));
  }

  async syncCapability(capability, shouldHave) {
    const has = this.hasCapability(capability);
    if (shouldHave && !has) {
      await this.addCapability(capability).catch((err) => this.error(`addCapability(${capability})`, err.message));
    } else if (!shouldHave && has) {
      await this.removeCapability(capability).catch((err) => this.error(`removeCapability(${capability})`, err.message));
    }
  }

  triggerCard(cardId, tokens = {}, state = {}) {
    this.homey.flow.getDeviceTriggerCard(cardId)
      .trigger(this, tokens, state)
      .catch((err) => this.error(`trigger ${cardId}`, err.message));
  }

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('host')) this._api.setHost(newSettings.host);
    if (changedKeys.includes('password')) this._api.setPassword(newSettings.password);
    if (changedKeys.includes('pollInterval')) this._startPolling(newSettings.pollInterval);
    // Homey applies the new settings after this resolves, so poll on the next tick.
    this.homey.setTimeout(() => this.poll(), 0);
  }

  async onDeleted() {
    this._clearPolling();
  }

  onUninit() {
    this._clearPolling();
  }

}

module.exports = EvccDevice;
