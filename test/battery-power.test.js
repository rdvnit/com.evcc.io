'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const test = require('node:test');
const { normalizeState } = require('../lib/normalize');
const compose = require('../drivers/battery/driver.compose.json');

// Execute the real device module, replacing only the Homey runtime base class.
const filename = path.join(__dirname, '../drivers/battery/device.js');
const requireFromDevice = createRequire(filename);
const deviceModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
  module: deviceModule,
  require: (id) => id === 'homey' ? { Device: class {} } : requireFromDevice(id),
}, { filename });
const BatteryDevice = deviceModule.exports;

// Exercise the registered app listeners, not a duplicate of their sign logic.
const appFilename = path.join(__dirname, '../app.js');
const appModule = { exports: {} };
const requireFromApp = createRequire(appFilename);
vm.runInNewContext(fs.readFileSync(appFilename, 'utf8'), {
  module: appModule,
  require: (id) => id === 'homey' ? { App: class {} } : requireFromApp(id),
}, { filename: appFilename });
const conditions = {};
const app = new appModule.exports();
app.homey = { flow: {
  getDeviceTriggerCard: () => ({ registerRunListener: () => {} }),
  getActionCard: () => ({ registerRunListener() { return this; }, registerArgumentAutocompleteListener() { return this; } }),
  getConditionCard: (id) => ({ registerRunListener: (listener) => { conditions[id] = listener; } }),
} };
app._registerFlowCards();

async function assertDirection(device, power) {
  assert.equal(await conditions.battery_is_charging({ device }), power < 0, 'canonical charging condition');
  assert.equal(await conditions.battery_is_discharging({ device }), power > 0, 'canonical discharging condition');
}

function fixture(settings, power) {
  const device = new BatteryDevice();
  const raw = {
    battery: { power, soc: 65 },
    batteryMode: 'normal',
    batteryDischargeControl: true,
    bufferSoc: 80,
    bufferStartSoc: 75,
    prioritySoc: 50,
    residualPower: 100,
    batteryGridChargeLimit: 0.2,
  };
  const values = {};
  const capabilities = new Set(compose.capabilities);
  const triggers = [];
  const errors = [];
  let reads = 0;
  device.getSettings = () => settings;
  device._api = { getState: async () => { reads += 1; return raw; } };
  device.hasCapability = (id) => capabilities.has(id);
  device.addCapability = async (id) => { capabilities.add(id); };
  device.removeCapability = async (id) => { capabilities.delete(id); };
  device.getCapabilityValue = (id) => values[id];
  device.setCapabilityValue = async (id, value) => { values[id] = value; };
  device.getAvailable = () => true;
  device.setUnavailable = async (reason) => { errors.push(reason); };
  device.error = (...args) => { errors.push(args); };
  device.homey = {
    flow: { getDeviceTriggerCard: (id) => ({ trigger: async () => { triggers.push(id); } }) },
  };
  return { device, raw, values, triggers, errors, reads: () => reads };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

for (const initial of [false, true]) {
  for (const failOldPoll of [false, true]) {
    test(`settings queue wins deferred poll: inversion ${initial}, failure ${failOldPoll}`, async () => {
      const settings = { invertBatteryPower: initial };
      const f = fixture(settings, 1200);
      const oldResponse = deferred();
      const newResponse = deferred();
      const oldStarted = deferred();
      const newStarted = deferred();
      let reads = 0;
      let settingsDone = false;
      const publications = [];
      f.device.setCapabilityValue = async (id, value) => {
        f.values[id] = value;
        if (id === 'measure_power') publications.push(value);
      };
      f.device._api.getState = () => {
        reads += 1;
        if (reads === 1) { oldStarted.resolve(); return oldResponse.promise; }
        if (reads === 2) { newStarted.resolve(); return newResponse.promise; }
        return Promise.resolve(f.raw);
      };
      const oldPoll = f.device._poll();
      await oldStarted.promise;
      const refresh = f.device.onSettings({
        newSettings: { ...settings, invertBatteryPower: !initial },
        changedKeys: ['invertBatteryPower'],
      }).then(() => { settingsDone = true; });
      // Queue another background poll while the SDK still exposes old settings.
      const laterPoll = f.device._poll();
      await new Promise(setImmediate);
      assert.equal(reads, 1, 'settings must not race the in-flight request');
      assert.equal(settingsDone, false);
      if (failOldPoll) oldResponse.reject(new Error('old request failed'));
      else oldResponse.resolve(structuredClone(f.raw));
      await oldPoll;
      await newStarted.promise;
      assert.equal(settingsDone, false, 'settings waits for its distinct refresh');
      assert.equal(reads, 2);
      newResponse.resolve(structuredClone(f.raw));
      await refresh;
      await laterPoll;
      const expected = initial ? 1200 : -1200;
      assert.equal(f.values.measure_power, expected);
      assert.deepEqual(publications, failOldPoll ? [expected] : [-expected, expected]);
      assert.equal(reads, 2, 'later background poll reuses the pending poll, not the settings refresh');
      assert.equal(f.device.getSettings(), settings, 'SDK settings remain deliberately stale');
      await assertDirection(f.device, 1200);
      assert.deepEqual(f.triggers, ['battery_started_discharging']);
      assert.equal(f.device._prevSite.batteryPower, 1200);
      if (failOldPoll) assert.ok(f.errors.some((error) => error === 'old request failed'));
      else assert.deepEqual(f.errors, []);
      await f.device._poll();
      assert.equal(f.values.measure_power, expected, 'queue remains usable');
    });
  }
}

for (const failBackground of [false, true]) {
  test(`background bursts are bounded and settings remain distinct: failure ${failBackground}`, async () => {
    const settings = { host: 'old', invertBatteryPower: false };
    const f = fixture(settings, 1200);
    const responses = Array.from({ length: 4 }, deferred);
    const started = Array.from({ length: 4 }, deferred);
    const hosts = [];
    let host = settings.host;
    f.device._api.setHost = (value) => { host = value; };
    f.device._api.getState = () => {
      const index = hosts.length;
      hosts.push(host);
      started[index]?.resolve();
      return responses[index]?.promise || Promise.resolve(f.raw);
    };
    const first = f.device._poll();
    await started[0].promise;
    const burst = () => Array.from({ length: 100 }, () => f.device._poll());
    const before = burst();
    const firstSettings = f.device.onSettings({
      newSettings: { host: 'new-one', invertBatteryPower: true },
      changedKeys: ['host', 'invertBatteryPower'],
    });
    const secondSettings = f.device.onSettings({
      newSettings: { host: 'new-two', invertBatteryPower: false },
      changedKeys: ['host', 'invertBatteryPower'],
    });
    const after = burst();
    assert.ok([...before, ...after].every((poll) => poll === first));
    assert.deepEqual(hosts, ['old']);
    if (failBackground) responses[0].reject(new Error('background timeout'));
    else responses[0].resolve(structuredClone(f.raw));
    await Promise.all([first, ...before, ...after]);
    await started[1].promise;
    assert.deepEqual(hosts, ['old', 'new-one'], 'settings is next despite hundreds of ticks');
    // A new background refresh queues behind settings, but further ticks reuse it.
    const queued = f.device._poll();
    const whileSettings = burst();
    assert.ok(whileSettings.every((poll) => poll === queued));
    responses[1].resolve(structuredClone(f.raw));
    await firstSettings;
    assert.equal(f.values.measure_power, -1200, 'first settings uses its own newSettings');
    await assertDirection(f.device, 1200);
    await started[2].promise;
    assert.deepEqual(hosts, ['old', 'new-one', 'new-two']);
    responses[2].resolve(structuredClone(f.raw));
    await secondSettings;
    assert.equal(f.values.measure_power, 1200, 'second settings remains distinct');
    await started[3].promise;
    assert.ok(burst().every((poll) => poll === queued), 'running refresh still coalesces');
    responses[3].resolve(structuredClone(f.raw));
    await Promise.all([queued, ...whileSettings]);
    assert.deepEqual(hosts, ['old', 'new-one', 'new-two', 'new-two']);
    assert.equal(f.device.getSettings(), settings, 'SDK settings remain stale');
    assert.deepEqual(f.triggers, ['battery_started_discharging']);
    await assertDirection(f.device, 1200);
    if (failBackground) assert.ok(f.errors.includes('background timeout'));
    else assert.deepEqual(f.errors, []);
    await f.device._poll();
    assert.equal(hosts.length, 5, 'settled background promise is released for future polls');
  });
}

test('rejected background operation releases coalescing slot and heals the queue', async () => {
  const f = fixture({ invertBatteryPower: false }, 1200);
  const response = deferred();
  const refresh = f.device._refreshBattery.bind(f.device);
  f.device._refreshBattery = () => response.promise;
  const first = f.device._poll();
  const duplicate = f.device._poll();
  const rejected = assert.rejects(first, /unexpected refresh failure/);
  assert.equal(duplicate, first);
  response.reject(new Error('unexpected refresh failure'));
  await rejected;
  f.device._refreshBattery = refresh;
  await f.device._poll();
  assert.equal(f.reads(), 1);
  assert.equal(f.values.measure_power, 1200);
  await f.device.onSettings({ newSettings: { invertBatteryPower: true }, changedKeys: ['invertBatteryPower'] });
  assert.equal(f.values.measure_power, -1200);
  await assertDirection(f.device, 1200);
});

test('a rejected queued settings operation does not poison later polls or settings', async () => {
  const f = fixture({ invertBatteryPower: false }, -1200);
  f.device._api.setHost = () => { throw new Error('host update failed'); };
  const failed = f.device.onSettings({ newSettings: { host: 'invalid' }, changedKeys: ['host'] });
  const poll = f.device._poll();
  await assert.rejects(failed, /host update failed/);
  await poll;
  assert.equal(f.values.measure_power, -1200);
  await f.device.onSettings({ newSettings: { invertBatteryPower: true }, changedKeys: ['invertBatteryPower'] });
  assert.equal(f.values.measure_power, 1200);
  await assertDirection(f.device, -1200);
  assert.equal(f.reads(), 2);
});

test('reset verification does not coalesce with an older background snapshot', async () => {
  const f = fixture({}, 1200);
  const response = deferred();
  const started = deferred();
  let reads = 0;
  let resets = 0;
  f.device._api.getState = () => {
    reads += 1;
    if (reads === 1) { started.resolve(); return response.promise; }
    return Promise.resolve({ ...f.raw, batteryMode: 'normal' });
  };
  f.device._api.resetBatteryMode = async () => { resets += 1; };
  const poll = f.device._poll();
  await started.promise;
  const reset = f.device.resetBatteryControl();
  await new Promise(setImmediate);
  assert.equal(resets, 1);
  assert.equal(reads, 1);
  response.resolve({ ...f.raw, batteryMode: 'hold' });
  await Promise.all([poll, reset]);
  assert.equal(reads, 2, 'reset requires its own post-write refresh');
  assert.equal(f.values.evcc_battery_mode, 'normal');
});

const invertSetting = compose.settings.find(({ id }) => id === 'invertBatteryPower');

test('battery reversal is an optional checkbox defaulting to false in Compose and build', () => {
  assert.ok(invertSetting);
  assert.equal(invertSetting.type, 'checkbox');
  assert.equal(invertSetting.value, false);
  assert.equal(invertSetting.label.en, 'Reverse battery power values');
  assert.match(invertSetting.hint.en, /only.*Homey.*power sign/i);
  const manifest = require('../app.json');
  const generated = manifest.drivers.find(({ id }) => id === 'battery');
  assert.deepEqual(generated.settings.find(({ id }) => id === 'invertBatteryPower'), invertSetting);
});

for (const [label, settings] of [
  ['missing', {}],
  ['default', { invertBatteryPower: invertSetting?.value }],
  ['false', { invertBatteryPower: false }],
  ['true', { invertBatteryPower: true }],
]) {
  for (const power of [1200, -1200, 0, -0]) {
    test(`actual poll: ${label}, power ${Object.is(power, -0) ? '-0' : power}`, async () => {
      const f = fixture(settings, power);
      const snapshot = structuredClone(f.raw);
      await f.device._poll();
      const expected = power === 0 ? 0 : settings.invertBatteryPower === true ? -power : power;
      assert.equal(f.values.measure_power, expected);
      await assertDirection(f.device, power);
      assert.equal(Object.is(f.values.measure_power, -0), false);
      assert.equal(f.reads(), 1);
      assert.deepEqual(f.errors, []);
      assert.deepEqual(f.raw, snapshot);
      assert.deepEqual(f.device._prevSite, normalizeState(snapshot).site);
      assert.deepEqual(f.triggers, power > 0 ? ['battery_started_discharging'] : power < 0 ? ['battery_started_charging'] : []);
      assert.deepEqual(f.values, {
        measure_power: expected,
        measure_battery: 65,
        evcc_battery_discharge_control: true,
        evcc_battery_mode: 'normal',
        evcc_battery_buffer_soc: 0.8,
        evcc_battery_buffer_start_soc: 0.75,
        evcc_battery_priority_soc: 0.5,
        evcc_grid_residual_power: 100,
        evcc_battery_grid_charge_limit: 0.2,
      });
    });
  }
}

for (const initial of [undefined, false, true]) {
  for (const power of [1200, -1200, 0]) {
    test(`settings refresh uses new settings over stale ${initial}, power ${power}`, async () => {
      const settings = initial === undefined ? {} : { invertBatteryPower: initial };
      const f = fixture(settings, power);
      await f.device._poll();
      f.triggers.length = 0;
      const newSettings = { ...settings, invertBatteryPower: initial !== true };
      await f.device.onSettings({ newSettings, changedKeys: ['invertBatteryPower'] });
      const expected = power === 0 ? 0 : newSettings.invertBatteryPower ? -power : power;
      assert.equal(f.values.measure_power, expected);
      assert.equal(Object.is(f.values.measure_power, -0), false);
      assert.equal(f.device.getSettings(), settings, 'getSettings intentionally remains stale');
      await assertDirection(f.device, power);
      assert.equal(f.reads(), 2, 'settings change performs a real refresh');
      assert.deepEqual(f.errors, []);
      assert.deepEqual(f.triggers, [], 'display-only change must not trigger battery transitions');
      assert.equal(f.device._prevSite.batteryPower, power);
      Object.assign(settings, newSettings);
      await f.device._poll();
      assert.equal(f.values.measure_power, expected, 'subsequent polls use persisted settings');
      await assertDirection(f.device, power);
    });
  }
}

test('reversal preserves raw charging and discharging transitions', async () => {
  const f = fixture({ invertBatteryPower: true }, 1200);
  await f.device._poll();
  f.raw.battery.power = -1200;
  await f.device._poll();
  assert.equal(f.values.measure_power, 1200);
  f.raw.battery.power = 1200;
  await f.device._poll();
  assert.equal(f.values.measure_power, -1200);
  assert.deepEqual(f.triggers, ['battery_started_discharging', 'battery_started_charging', 'battery_started_discharging']);
  assert.deepEqual(f.errors, []);
});

for (const invertBatteryPower of [undefined, false, true]) {
  for (const power of [1200, -1200, 0, null, undefined]) {
    test(`conditions before first poll: inversion ${invertBatteryPower}, canonical power ${power}`, async () => {
      const f = fixture({ invertBatteryPower }, power);
      f.values.measure_power = invertBatteryPower === true && typeof power === 'number' ? -power : power;
      await assertDirection(f.device, power ?? 0);
    });
  }

  test(`conditions agree inside raw trigger callbacks: inversion ${invertBatteryPower}`, async () => {
    const f = fixture({ invertBatteryPower }, 1200);
    const observations = [];
    f.device.homey.flow.getDeviceTriggerCard = (id) => ({ trigger: () => {
      observations.push({
        id,
        charging: conditions.battery_is_charging({ device: f.device }),
        discharging: conditions.battery_is_discharging({ device: f.device }),
      });
      return Promise.resolve();
    } });
    for (const power of [1200, -1200, 0, 1200]) {
      f.raw.battery.power = power;
      await f.device._poll();
      await assertDirection(f.device, power);
    }
    assert.deepEqual(observations.map(({ id }) => id), [
      'battery_started_discharging', 'battery_started_charging', 'battery_started_discharging',
    ]);
    for (const observation of observations) {
      assert.equal(await observation.charging, observation.id === 'battery_started_charging');
      assert.equal(await observation.discharging, observation.id === 'battery_started_discharging');
    }
    assert.deepEqual(f.errors, []);
  });
}

test('conditions are false when settings remove the battery power capability', async () => {
  const settings = { invertBatteryPower: true };
  const f = fixture(settings, -1200);
  await f.device._poll();
  await assertDirection(f.device, -1200);
  await f.device.onSettings({ newSettings: { ...settings, enabled: false }, changedKeys: ['enabled'] });
  await assertDirection(f.device, 0);
  await f.device.onSettings({ newSettings: { ...settings, enabled: true }, changedKeys: ['enabled'] });
  await assertDirection(f.device, -1200);
});
