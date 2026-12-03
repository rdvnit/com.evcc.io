'use strict';

/**
 * evcc's /api/state payload shape has drifted across releases (arrays of
 * meters vs. flattened power fields, "limitSoc" vs "effectiveLimitSoc", ...).
 * This module tolerates the known variants instead of hard-coding one, so a
 * point release doesn't quietly break every capability.
 */

function pick(obj, keys, fallback) {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return fallback;
}

function sumPower(entries, key = 'power') {
  if (!Array.isArray(entries)) return undefined;
  return entries.reduce((sum, e) => sum + (Number(e && e[key]) || 0), 0);
}

function avg(entries, key) {
  if (!Array.isArray(entries) || entries.length === 0) return undefined;
  const vals = entries.map((e) => Number(e && e[key])).filter((v) => !Number.isNaN(v));
  if (!vals.length) return undefined;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function isConfigured(entry) {
  if (Array.isArray(entry)) return entry.length > 0;
  return entry !== null && entry !== undefined;
}

function batteryPowerOf(state) {
  const direct = pick(state, ['batteryPower']);
  if (direct !== null && direct !== undefined) return direct;
  if (Array.isArray(state.battery)) return sumPower(state.battery);
  if (state.battery && typeof state.battery === 'object' && 'power' in state.battery) return state.battery.power;
  return undefined;
}

function normalizeSite(state) {
  if (!state) return {};

  const rawBatteryPower = batteryPowerOf(state);
  const batteryConfigured = isConfigured(state.battery) || rawBatteryPower !== null && rawBatteryPower !== undefined;
  const gridConfigured = Boolean(pick(state, ['gridConfigured'], isConfigured(state.grid)));

  const pvPower = pick(state, ['pvPower']) ?? sumPower(state.pv);
  const gridPower = pick(state, ['gridPower']) ?? (state.grid && state.grid.power);
  const homePower = pick(state, ['homePower']);
  const batteryPower = rawBatteryPower;
  const batterySoc = pick(state, ['batterySoc']) ?? (Array.isArray(state.battery) ? avg(state.battery, 'soc') : (state.battery && state.battery.soc) || null);
  const batteryMode = pick(state, ['batteryMode', 'batteryModeExternal']);
  const batteryDischargeControl = pick(state, ['batteryDischargeControl', 'batteryDischargeAllowed']);
  const batteryBufferSoc = pick(state, ['bufferSoc', 'batteryBufferSoc']);
  const batteryBufferStartSoc = pick(state, ['bufferStartSoc', 'batteryBufferStartSoc']);
  const batteryPrioritySoc = pick(state, ['prioritySoc', 'batteryPrioritySoc']);
  const gridResidualPower = pick(state, ['residualPower', 'gridResidualPower']);
  const batteryGridChargeLimit = pick(state, ['batteryGridChargeLimit', 'batteryGridChargeLimitCost']);

  return {
    siteTitle: pick(state, ['siteTitle', 'title'], 'evcc'),
    pvPower: numOrNull(pvPower),
    gridPower: gridConfigured ? numOrNull(gridPower) : null,
    homePower: numOrNull(homePower),
    batteryPower: batteryConfigured ? numOrNull(batteryPower) : null,
    batterySoc: batteryConfigured ? numOrNull(batterySoc) : null,
    greenShareHome: numOrNull(pick(state, ['greenShareHome'])),
    batteryMode: typeof batteryMode === 'string' ? batteryMode : null,
    batteryDischargeControl: typeof batteryDischargeControl === 'boolean' ? batteryDischargeControl : null,
    batteryBufferSoc: numOrNull(batteryBufferSoc),
    batteryBufferStartSoc: numOrNull(batteryBufferStartSoc),
    batteryPrioritySoc: numOrNull(batteryPrioritySoc),
    gridResidualPower: numOrNull(gridResidualPower),
    batteryGridChargeLimit: numOrNull(batteryGridChargeLimit),
    batteryGridChargeActive: Boolean(pick(state, ['batteryGridChargeActive'], false)),
    batteryConfigured,
    gridConfigured,
  };
}

function normalizeLoadpoint(lp, index) {
  if (!lp) return null;

  const connected = pick(lp, ['connected', 'vehiclePresent'], false);
  const charging = pick(lp, ['charging'], false);
  const targetSoc = pick(lp, ['effectiveLimitSoc', 'limitSoc', 'vehicleTargetSoc', 'planSoc']);
  const vehicleSoc = pick(lp, ['vehicleSoc', 'soc']);
  const vehicleRange = pick(lp, ['vehicleRange', 'range']);
  const chargePower = pick(lp, ['chargePower', 'power']);
  const chargedEnergy = pick(lp, ['chargedEnergy', 'sessionEnergy']);
  const sessionEnergy = pick(lp, ['sessionEnergy', 'chargedEnergy']);
  const chargeTotalImport = pick(lp, ['chargeTotalImport']);
  const phasesActive = pick(lp, ['phasesActive']);
  const chargeRemainingDuration = pick(lp, ['chargeRemainingDuration']);
  const smartModeSchema = Object.prototype.hasOwnProperty.call(lp, 'alwaysCharge');
  const alwaysChargeValid = smartModeSchema && ['off', 'on', 'once'].includes(lp.alwaysCharge);
  const alwaysCharge = alwaysChargeValid ? lp.alwaysCharge : null;
  const switchDevice = Boolean(lp.chargerFeatureSwitchDevice);
  const continuous = Boolean(lp.chargerFeatureContinuous);
  const alwaysChargeSupported = smartModeSchema && !switchDevice;
  const rawMode = pick(lp, ['mode']);
  const allowedModes = smartModeSchema
    ? ['off', 'smart', 'now']
    : ['off', 'pv', 'minpv', 'now'];
  if (!allowedModes.includes(rawMode)) {
    throw new Error(`Invalid evcc loadpoint mode: ${String(rawMode)}`);
  }
  const legacyMode = rawMode === 'smart'
    ? alwaysChargeValid ? alwaysCharge === 'off' ? 'pv' : 'minpv' : null
    : rawMode;

  return {
    index,
    title: pick(lp, ['title'], `Loadpoint ${index}`),
    mode: rawMode,
    legacyMode,
    smartModeSchema,
    alwaysCharge,
    alwaysChargeValid,
    alwaysChargeSupported,
    switchDevice,
    continuous,
    connected: Boolean(connected),
    charging: Boolean(charging),
    targetSoc: numOrNull(targetSoc),
    vehicleSoc: numOrNull(vehicleSoc),
    vehicleRange: numOrNull(vehicleRange),
    vehicleTitle: pick(lp, ['vehicleTitle', 'vehicleName']),
    chargePower: numOrNull(chargePower),
    chargedEnergy: whToKwh(numOrNull(chargedEnergy)), // evcc reports this in Wh
    sessionEnergy: whToKwh(numOrNull(sessionEnergy)), // Wh in evcc
    chargeTotalImport: numOrNull(chargeTotalImport), // already kWh in evcc
    vehicleName: pick(lp, ['vehicleName'], null),
    vehicleOdometer: numOrNull(pick(lp, ['vehicleOdometer'])),
    vehicleLimitSoc: numOrNull(pick(lp, ['vehicleLimitSoc'])),
    limitSoc: numOrNull(pick(lp, ['limitSoc'])),
    minSoc: numOrNull(pick(lp, ['minSoc'])),
    effectivePlanTime: pick(lp, ['effectivePlanTime', 'planTime'], null),
    effectivePlanSoc: numOrNull(pick(lp, ['effectivePlanSoc', 'planSoc'])),
    planActive: Boolean(pick(lp, ['planActive'], false)),
    enabled: Boolean(pick(lp, ['enabled'], charging)),
    heating: Boolean(lp.chargerFeatureHeating),
    integratedDevice: Boolean(lp.chargerFeatureIntegratedDevice),
    chargerIcon: pick(lp, ['chargerIcon'], null),
    uiMinTemp: numOrNull(lp.ui && lp.ui.minTemp),
    uiMaxTemp: numOrNull(lp.ui && lp.ui.maxTemp),
    phasesActive: numOrNull(phasesActive),
    chargeRemainingDuration: numOrNull(chargeRemainingDuration),
  };
}

function numOrNull(v) {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

function whToKwh(v) {
  return typeof v === 'number' ? v / 1000 : v;
}

function normalizeState(rawState) {
  const site = normalizeSite(rawState);
  const loadpointsRaw = Array.isArray(rawState && rawState.loadpoints) ? rawState.loadpoints : [];
  const loadpoints = loadpointsRaw.map((lp, i) => normalizeLoadpoint(lp, i + 1));
  return { site, loadpoints };
}

/** Kind of device a loadpoint drives, used to route it to the right Homey driver. */
function loadpointKind(lp) {
  if (!lp) return 'charger';
  if (lp.heating || lp.integratedDevice) return 'heating';
  if (lp.switchDevice) return 'switch';
  return 'charger';
}

function validTime(value) {
  if (!value) return null;
  const date = new Date(value);
  // evcc sends the Go zero time (0001-01-01T00:00:00Z) when no plan is set
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2000) return null;
  return date.toISOString();
}

/**
 * evcc publishes vehicles as a map keyed by vehicle name. Very old releases
 * sent an array of titles instead; those get their title as name.
 * Live telemetry (soc, range, odometer) only exists on the loadpoint the
 * vehicle is currently assigned to.
 */
function normalizeVehicles(rawState, loadpoints = []) {
  const raw = rawState && rawState.vehicles;
  let entries = [];
  if (Array.isArray(raw)) {
    entries = raw.map((v) => (typeof v === 'string' ? [v, { title: v }] : [v && (v.name || v.title), v || {}]));
  } else if (raw && typeof raw === 'object') {
    entries = Object.entries(raw);
  }

  return entries
    .filter(([name]) => typeof name === 'string' && name.length > 0)
    .map(([name, v]) => {
      const lp = loadpoints.find((l) => l && l.vehicleName === name)
        || loadpoints.find((l) => l && !l.vehicleName && l.vehicleTitle && l.vehicleTitle === (v.title || name));
      const plan = v.plan && typeof v.plan === 'object' ? v.plan : null;
      return {
        name,
        title: v.title || name,
        icon: v.icon || 'car',
        capacity: numOrNull(v.capacity),
        limitSoc: numOrNull(v.limitSoc),
        minSoc: numOrNull(v.minSoc),
        planSoc: plan ? numOrNull(plan.soc) : null,
        planTime: plan ? validTime(plan.time) : null,
        loadpointIndex: lp ? lp.index : null,
        loadpointTitle: lp ? lp.title : null,
        connected: Boolean(lp && lp.connected),
        charging: Boolean(lp && lp.charging),
        chargePower: lp ? lp.chargePower : null,
        soc: lp ? lp.vehicleSoc : null,
        range: lp ? lp.vehicleRange : null,
        odometer: lp ? lp.vehicleOdometer : null,
        planActive: Boolean(lp && lp.planActive),
      };
    });
}

const METER_TYPES = ['pv', 'aux', 'ext'];

/** PV, aux and ext meters. Each gets a stable id from its evcc device name. */
function normalizeMeters(rawState) {
  if (!rawState) return [];
  const meters = [];
  for (const type of METER_TYPES) {
    const list = rawState[type];
    if (!Array.isArray(list)) continue;
    list.forEach((m, i) => {
      if (!m || typeof m !== 'object') return;
      const index = i + 1;
      meters.push({
        type,
        index,
        id: `${type}-${m.name || index}`,
        name: m.name || null,
        title: m.title || m.name || `${type.toUpperCase()} ${index}`,
        hasTitle: Boolean(m.title || m.name),
        power: numOrNull(m.power),
        energy: numOrNull(m.energy), // kWh
        returnEnergy: numOrNull(m.returnEnergy), // kWh
      });
    });
  }
  return meters;
}

/** Individual battery meters from battery.devices (evcc 0.200+). */
function normalizeBatteries(rawState) {
  const battery = rawState && rawState.battery;
  let list = [];
  if (Array.isArray(battery)) list = battery; // older releases sent an array
  else if (battery && Array.isArray(battery.devices)) list = battery.devices;

  return list
    .filter((b) => b && typeof b === 'object')
    .map((b, i) => ({
      index: i + 1,
      id: `battery-${b.name || i + 1}`,
      name: b.name || null,
      title: b.title || b.name || `Battery ${i + 1}`,
      power: numOrNull(b.power), // W, positive = discharging (evcc convention)
      soc: numOrNull(b.soc),
      capacity: numOrNull(b.capacity) || null, // kWh, 0 means unknown
      energy: numOrNull(b.energy), // kWh discharged
      returnEnergy: numOrNull(b.returnEnergy), // kWh charged
      controllable: typeof b.controllable === 'boolean' ? b.controllable : null,
    }));
}

module.exports = {
  normalizeState,
  normalizeSite,
  normalizeLoadpoint,
  normalizeVehicles,
  normalizeMeters,
  normalizeBatteries,
  loadpointKind,
  validTime,
};
