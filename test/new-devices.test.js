'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const {
  normalizeState, normalizeVehicles, normalizeMeters, normalizeBatteries, loadpointKind, validTime,
} = require('../lib/normalize');
const { nextOccurrence, formatPlanLabel } = require('../lib/time');
const EvccApi = require('../lib/EvccApi');

class FakeDevice {
  constructor(store = {}, capabilities = [], deviceClass = 'other') {
    this._store = store;
    this._caps = new Map(capabilities.map((c) => [c, null]));
    this._class = deviceClass;
    this._available = true;
    this.triggers = [];
    this.listeners = {};
    this.options = {};
    this.homey = {
      clock: { getTimezone: () => 'Europe/Amsterdam' },
      flow: {
        getDeviceTriggerCard: (id) => ({
          trigger: async (device, tokens, state) => { this.triggers.push({ id, tokens, state }); },
        }),
      },
      setInterval: () => null,
      clearInterval: () => {},
      setTimeout: (fn) => fn(),
    };
  }

  getStore() { return this._store; }
  getSettings() { return { host: 'http://evcc.local:7070', pollInterval: 10 }; }
  getClass() { return this._class; }
  async setClass(value) { this._class = value; }
  hasCapability(c) { return this._caps.has(c); }
  async addCapability(c) { this._caps.set(c, null); }
  async removeCapability(c) { this._caps.delete(c); }
  getCapabilityValue(c) { return this._caps.has(c) ? this._caps.get(c) : null; }
  async setCapabilityValue(c, v) {
    if (!this._caps.has(c)) throw new Error(`missing capability ${c}`);
    this._caps.set(c, v);
  }
  async setCapabilityOptions(c, o) { this.options[c] = o; }
  registerCapabilityListener(c, fn) { this.listeners[c] = fn; }
  getAvailable() { return this._available; }
  async setAvailable() { this._available = true; }
  async setUnavailable(message) { this._available = false; this.unavailableMessage = message; }
  log() {}
  error() {}
}

function loadWithFakeHomey(path) {
  const originalLoad = Module._load;
  Module._load = function mockHomey(request, parent, isMain) {
    if (request === 'homey') return { Device: FakeDevice, Driver: class {}, App: class {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require(path);
  } finally {
    Module._load = originalLoad;
  }
}

const VehicleDevice = loadWithFakeHomey('../drivers/vehicle/device');
const MeterDevice = loadWithFakeHomey('../drivers/meter/device');
const BatteryUnitDevice = loadWithFakeHomey('../drivers/battery_unit/device');
const HeatpumpDevice = loadWithFakeHomey('../drivers/heatpump/device');
const SocketDevice = loadWithFakeHomey('../drivers/socket/device');
const BatteryDevice = loadWithFakeHomey('../drivers/battery/device');

function stubApi(device, state, calls = []) {
  device._api = {
    getState: async () => (typeof state === 'function' ? state() : state),
    setVehicleLimitSoc: async (...args) => calls.push(['limitsoc', ...args]),
    setVehicleMinSoc: async (...args) => calls.push(['minsoc', ...args]),
    setVehiclePlanSoc: async (...args) => calls.push(['plan', ...args]),
    deleteVehiclePlanSoc: async (...args) => calls.push(['deleteplan', ...args]),
    assignLoadpointVehicle: async (...args) => calls.push(['assign', ...args]),
    setLoadpointMode: async (...args) => calls.push(['mode', ...args]),
    setLoadpointSessionLimit: async (...args) => calls.push(['sessionlimit', ...args]),
  };
  device._operationQueue = Promise.resolve();
  return calls;
}

const STATE = {
  pvPower: 4200,
  pv: [
    { name: 'pv1', title: 'Roof south', power: 3000, energy: 12345.6 },
    { name: 'pv2', power: 1200, energy: 2000 },
  ],
  aux: [{ name: 'sauna', title: 'Sauna', power: 1500, energy: 300 }],
  ext: [{ power: 80 }],
  battery: {
    soc: 60, power: -2000, capacity: 20,
    devices: [
      { name: 'byd', title: 'BYD', soc: 50, power: -1500, capacity: 10, energy: 400, returnEnergy: 450 },
      { name: 'tesla', soc: 70, power: -500, capacity: 0 },
    ],
  },
  vehicles: {
    ioniq: {
      title: 'Ioniq 5', limitSoc: 80, minSoc: 20, plan: { soc: 90, time: '2026-12-04T06:30:00Z' },
    },
    zoe: { title: 'Zoe', limitSoc: 100, minSoc: 0, plan: { soc: 0, time: '0001-01-01T00:00:00Z' } },
  },
  loadpoints: [
    {
      title: 'Garage', mode: 'smart', alwaysCharge: 'off', connected: true, charging: true,
      chargePower: 11000, vehicleName: 'ioniq', vehicleTitle: 'Ioniq 5', vehicleSoc: 55,
      vehicleRange: 240, vehicleOdometer: 31234, chargedEnergy: 5300, chargeTotalImport: 1873.4,
    },
    {
      title: 'Heat pump', mode: 'smart', alwaysCharge: 'off', connected: true, charging: false,
      chargePower: 0, vehicleSoc: 48.5, limitSoc: 55, effectiveLimitSoc: 55,
      chargerFeatureHeating: true, chargerFeatureIntegratedDevice: true, chargeTotalImport: 900,
      sessionEnergy: 1200, ui: { minTemp: 30, maxTemp: 70 },
    },
    {
      title: 'Boiler socket', mode: 'now', alwaysCharge: 'off', connected: true, charging: true, enabled: true,
      chargePower: 2000, chargerFeatureSwitchDevice: true, chargerFeatureIntegratedDevice: false,
      chargeTotalImport: 50, chargedEnergy: 700,
    },
  ],
};

test('normalizeVehicles joins vehicle config with loadpoint telemetry', () => {
  const { loadpoints } = normalizeState(STATE);
  const vehicles = normalizeVehicles(STATE, loadpoints);
  const ioniq = vehicles.find((v) => v.name === 'ioniq');
  assert.equal(ioniq.title, 'Ioniq 5');
  assert.equal(ioniq.loadpointIndex, 1);
  assert.equal(ioniq.soc, 55);
  assert.equal(ioniq.odometer, 31234);
  assert.equal(ioniq.planSoc, 90);
  assert.equal(ioniq.planTime, '2026-12-04T06:30:00.000Z');

  const zoe = vehicles.find((v) => v.name === 'zoe');
  assert.equal(zoe.loadpointIndex, null);
  assert.equal(zoe.connected, false);
  assert.equal(zoe.planTime, null, 'Go zero time means no plan');
});

test('normalizeVehicles accepts the old array of titles', () => {
  const vehicles = normalizeVehicles({ vehicles: ['Model 3'] }, []);
  assert.deepEqual(vehicles.map((v) => [v.name, v.title]), [['Model 3', 'Model 3']]);
});

test('normalizeMeters lists pv, aux and ext meters with stable ids', () => {
  const meters = normalizeMeters(STATE);
  assert.deepEqual(meters.map((m) => m.id), ['pv-pv1', 'pv-pv2', 'aux-sauna', 'ext-1']);
  assert.equal(meters[0].energy, 12345.6);
  assert.equal(meters[3].hasTitle, false);
});

test('normalizeBatteries reads battery.devices and treats capacity 0 as unknown', () => {
  const batteries = normalizeBatteries(STATE);
  assert.equal(batteries.length, 2);
  assert.equal(batteries[0].id, 'battery-byd');
  assert.equal(batteries[1].capacity, null);
  assert.deepEqual(normalizeBatteries({ battery: [{ power: 5 }] }).map((b) => b.id), ['battery-1']);
});

test('loadpointKind routes heaters, sockets and chargers', () => {
  const { loadpoints } = normalizeState(STATE);
  assert.deepEqual(loadpoints.map(loadpointKind), ['charger', 'heating', 'switch']);
});

test('validTime rejects missing and zero times', () => {
  assert.equal(validTime(null), null);
  assert.equal(validTime('0001-01-01T00:00:00Z'), null);
  assert.equal(validTime('garbage'), null);
});

test('nextOccurrence handles today, tomorrow and DST', () => {
  const tz = 'Europe/Amsterdam';
  assert.equal(nextOccurrence('07:30', tz, Date.parse('2026-12-03T05:00:00Z')).toISOString(), '2026-12-03T06:30:00.000Z');
  assert.equal(nextOccurrence('07:30', tz, Date.parse('2026-12-03T07:00:00Z')).toISOString(), '2026-12-04T06:30:00.000Z');
  assert.equal(nextOccurrence('07:30', tz, Date.parse('2026-03-28T22:00:00Z')).toISOString(), '2026-03-29T05:30:00.000Z');
  assert.throws(() => nextOccurrence('25:00', tz), /Invalid time/);
  assert.equal(formatPlanLabel('2026-12-04T06:30:00Z', tz, 90), '90% by Fri 07:30');
});

test('vehicle device shows telemetry, limits and plan', async () => {
  const device = new VehicleDevice({ vehicleName: 'ioniq' }, [
    'measure_battery', 'ev_charging_state', 'evcc_vehicle_range', 'evcc_vehicle_odometer', 'evcc_target_soc',
    'evcc_min_soc', 'evcc_vehicle_plan', 'evcc_vehicle_loadpoint', 'evcc_connected', 'evcc_charging',
  ]);
  device._vehicleName = 'ioniq';
  stubApi(device, STATE);
  await device._pollOnce({ throwOnError: true });

  assert.equal(device.getCapabilityValue('measure_battery'), 55);
  assert.equal(device.getCapabilityValue('evcc_vehicle_range'), 240);
  assert.equal(device.getCapabilityValue('evcc_vehicle_odometer'), 31234);
  assert.equal(device.getCapabilityValue('evcc_target_soc'), 0.8);
  assert.equal(device.getCapabilityValue('evcc_min_soc'), 0.2);
  assert.equal(device.getCapabilityValue('evcc_vehicle_plan'), '90% by Fri 07:30');
  assert.equal(device.getCapabilityValue('evcc_vehicle_loadpoint'), 'Garage');
  assert.equal(device.getCapabilityValue('ev_charging_state'), 'plugged_in_charging');
});

test('vehicle device keeps last known soc after unplugging and triggers', async () => {
  const device = new VehicleDevice({}, ['measure_battery', 'ev_charging_state', 'evcc_connected', 'evcc_charging',
    'evcc_vehicle_loadpoint', 'evcc_vehicle_range']);
  device._vehicleName = 'ioniq';
  let state = STATE;
  stubApi(device, () => state);
  await device._pollOnce({ throwOnError: true });

  state = {
    ...STATE,
    loadpoints: [{ ...STATE.loadpoints[0], vehicleName: '', vehicleTitle: '', connected: false, charging: false, vehicleSoc: 0 }],
  };
  await device._pollOnce({ throwOnError: true });

  assert.equal(device.getCapabilityValue('measure_battery'), 55);
  assert.equal(device.getCapabilityValue('ev_charging_state'), 'plugged_out');
  assert.equal(device.getCapabilityValue('evcc_vehicle_loadpoint'), 'Not assigned');
  assert.deepEqual(device.triggers.map((t) => t.id), ['vehicle_unplugged', 'vehicle_charging_stopped']);
});

test('vehicle device commands use the vehicle API', async () => {
  const device = new VehicleDevice();
  device._vehicleName = 'ioniq';
  device._prev = null;
  const calls = stubApi(device, STATE);
  device.refreshAfterCommand = async () => null;

  await device.setLimitSoc(85);
  await device.setMinSoc(120);
  await device.setPlan(80, '07:00');
  await device.clearPlan();
  await device.assignToLoadpoint(1);

  assert.deepEqual(calls[0], ['limitsoc', 'ioniq', 85]);
  assert.deepEqual(calls[1], ['minsoc', 'ioniq', 100]);
  assert.equal(calls[2][0], 'plan');
  assert.equal(calls[2][2], 80);
  assert.ok(calls[2][3] instanceof Date && calls[2][3] > new Date());
  assert.deepEqual(calls[3], ['deleteplan', 'ioniq']);
  assert.deepEqual(calls[4], ['assign', 1, 'ioniq']);
});

test('vehicle device goes unavailable when the vehicle is removed from evcc', async () => {
  const device = new VehicleDevice();
  device._vehicleName = 'gone';
  stubApi(device, STATE);
  await device._pollOnce({ throwOnError: false });
  assert.equal(device.getAvailable(), false);
  assert.match(device.unavailableMessage, /no longer configured/);
});

test('pv meter reports production as a solar panel and clamps standby draw', async () => {
  const device = new MeterDevice({ meterType: 'pv', meterId: 'pv-pv1', meterIndex: 1 }, ['measure_power', 'meter_power']);
  await device.onEvccInit();
  assert.equal(device.getClass(), 'solarpanel');
  let state = STATE;
  stubApi(device, () => state);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('measure_power'), 3000);
  assert.equal(device.getCapabilityValue('meter_power'), 12345.6);

  state = { ...STATE, pv: [{ ...STATE.pv[0], power: -4 }] };
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('measure_power'), 0);
});

test('ext meter without a name is matched by position and is not solar', async () => {
  const device = new MeterDevice({ meterType: 'ext', meterId: 'ext-1', meterIndex: 1 }, ['measure_power', 'meter_power'], 'solarpanel');
  await device.onEvccInit();
  assert.equal(device.getClass(), 'other');
  stubApi(device, STATE);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('measure_power'), 80);
  assert.equal(device.hasCapability('meter_power'), false, 'no energy reading, no meter');
});

test('single battery flips evcc sign for Homey and maps energy meters', async () => {
  const device = new BatteryUnitDevice({ batteryId: 'battery-byd', batteryIndex: 1 }, [
    'measure_power', 'measure_battery', 'battery_charging_state', 'evcc_battery_capacity',
    'meter_power.charged', 'meter_power.discharged',
  ]);
  await device.onEvccInit();
  stubApi(device, STATE);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('measure_power'), 1500, 'charging is positive in Homey');
  assert.equal(device.getCapabilityValue('battery_charging_state'), 'charging');
  assert.equal(device.getCapabilityValue('measure_battery'), 50);
  assert.equal(device.getCapabilityValue('evcc_battery_capacity'), 10);
  assert.equal(device.getCapabilityValue('meter_power.charged'), 450);
  assert.equal(device.getCapabilityValue('meter_power.discharged'), 400);

  const second = new BatteryUnitDevice({ batteryId: 'battery-tesla', batteryIndex: 2 }, [
    'measure_power', 'measure_battery', 'battery_charging_state', 'evcc_battery_capacity',
    'meter_power.charged', 'meter_power.discharged',
  ]);
  await second.onEvccInit();
  stubApi(second, STATE);
  await second._pollOnce({ throwOnError: true });
  assert.equal(second.hasCapability('evcc_battery_capacity'), false);
  assert.equal(second.hasCapability('meter_power.charged'), false);
});

test('heat pump shows temperature, limit range and lifetime energy', async () => {
  const device = new HeatpumpDevice({ loadpointIndex: 2 }, [
    'evcc_charge_mode', 'measure_temperature', 'target_temperature', 'measure_power', 'meter_power',
    'evcc_session_energy', 'evcc_charging',
  ]);
  await device.onEvccInit();
  const calls = stubApi(device, STATE);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('evcc_charge_mode'), 'smart');
  assert.equal(device.getCapabilityValue('measure_temperature'), 48.5);
  assert.equal(device.getCapabilityValue('target_temperature'), 55);
  assert.deepEqual(device.options.target_temperature, { min: 30, max: 70, step: 1 });
  assert.equal(device.getCapabilityValue('meter_power'), 900);
  assert.equal(device.getCapabilityValue('evcc_session_energy'), 1.2);

  await device.listeners.target_temperature(60);
  await device.setMode('now');
  assert.deepEqual(calls, [['sessionlimit', 2, 60], ['mode', 2, 'now']]);
});

test('heat pump without temperature sensor drops temperature capabilities', async () => {
  const state = {
    ...STATE,
    loadpoints: [{ ...STATE.loadpoints[1], chargerFeatureHeating: false }],
  };
  const device = new HeatpumpDevice({ loadpointIndex: 1 }, [
    'evcc_charge_mode', 'measure_temperature', 'target_temperature', 'measure_power', 'meter_power',
    'evcc_session_energy', 'evcc_charging',
  ]);
  await device.onEvccInit();
  stubApi(device, state);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.hasCapability('measure_temperature'), false);
  assert.equal(device.hasCapability('target_temperature'), false);
});

test('socket on/off maps to evcc modes and triggers mode changes', async () => {
  const device = new SocketDevice({ loadpointIndex: 3 }, [
    'onoff', 'evcc_charge_mode', 'measure_power', 'meter_power', 'evcc_session_energy', 'evcc_charging',
  ]);
  await device.onEvccInit();
  let state = STATE;
  const calls = stubApi(device, () => state);
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('onoff'), true);
  assert.equal(device.getCapabilityValue('evcc_charge_mode'), 'now');
  assert.equal(device.getCapabilityValue('meter_power'), 50);

  await device.listeners.onoff(false);
  assert.deepEqual(calls.at(-1), ['mode', 3, 'off']);

  state = {
    ...STATE,
    loadpoints: [STATE.loadpoints[0], STATE.loadpoints[1],
      { ...STATE.loadpoints[2], mode: 'off', enabled: false, charging: false, chargePower: 0 }],
  };
  await device._pollOnce({ throwOnError: true });
  assert.equal(device.getCapabilityValue('onoff'), false);
  assert.deepEqual(device.triggers.map((t) => t.id), ['socket_mode_changed', 'socket_stopped']);
  await assert.rejects(device.setMode('boost'), /Unsupported mode/);
});

test('state requests to the same evcc instance are shared', async () => {
  EvccApi.clearStateCache();
  const a = new EvccApi({ host: 'evcc.test:7070' });
  const b = new EvccApi({ host: 'http://evcc.test:7070/' });
  let requests = 0;
  const fake = async (method, path) => {
    if (method === 'GET') {
      requests += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return { n: requests };
    }
    // mimic _request's invalidation for commands
    a.invalidateState();
    return null;
  };
  a._request = fake;
  b._request = fake;

  const [first, second] = await Promise.all([a.getState(), b.getState()]);
  assert.equal(requests, 1);
  assert.equal(first, second);
  await b.getState();
  assert.equal(requests, 1, 'cached within the window');

  await a._request('POST', '/loadpoints/1/mode/now');
  await b.getState();
  assert.equal(requests, 2, 'a command invalidates the cache');

  await a.getState({ fresh: true });
  assert.equal(requests, 3);
  EvccApi.clearStateCache();
});

test('vehicle plan timestamp is RFC3339 and URL encoded', async () => {
  const api = new EvccApi({ host: 'evcc.test' });
  const paths = [];
  api._request = async (method, path) => { paths.push(`${method} ${path}`); };
  await api.setVehiclePlanSoc('my car', 80, new Date('2026-12-04T06:30:00Z'));
  await api.assignLoadpointVehicle(2, 'my car');
  assert.deepEqual(paths, [
    'POST /vehicles/my%20car/plan/soc/80/2026-12-04T06%3A30%3A00.000Z',
    'POST /loadpoints/2/vehicle/my%20car',
  ]);
});

test('energy flow widget reports an unreachable evcc instead of crashing', async () => {
  const widgetApi = require('../widgets/evcc-energy-flow/api');
  const device = {
    getId: () => 'site-1',
    getName: () => 'evcc',
    getAvailable: () => false,
    _poll: async () => null,
    _lastPollError: 'connect ECONNREFUSED',
  };
  const homey = { drivers: { getDriver: () => ({ getDevices: () => [device] }) } };
  await assert.rejects(
    widgetApi.getEnergyFlow({ homey, query: { deviceId: 'site-1' } }),
    /Could not reach evcc: connect ECONNREFUSED/,
  );
});

test('charging point meter_power follows the lifetime total, not the session', async () => {
  const LoadpointDevice = loadWithFakeHomey('../drivers/loadpoint/device');
  const device = new LoadpointDevice({}, ['evcc_charge_mode', 'evcc_target_soc', 'measure_battery', 'measure_power',
    'meter_power', 'evcc_session_energy', 'evcc_connected', 'evcc_charging', 'evcc_vehicle_range']);
  device._prevState = {};
  const { loadpoints } = normalizeState(STATE);
  await device._applyState(loadpoints[0]);
  assert.equal(device.getCapabilityValue('meter_power'), 1873.4);
  assert.equal(device.getCapabilityValue('evcc_session_energy'), 5.3);
});
