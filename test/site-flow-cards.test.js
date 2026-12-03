'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const originalLoad = Module._load;
Module._load = function mockHomey(request, parent, isMain) {
  if (request === 'homey') return { Device: class {}, App: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const SiteDevice = require('../drivers/site/device');
const EvccApp = require('../app');
Module._load = originalLoad;

const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8'));

function createDevice(prevSite) {
  const fired = [];
  const device = Object.create(SiteDevice.prototype);
  device._prevSite = prevSite;
  device.error = () => {};
  device.homey = {
    flow: {
      getDeviceTriggerCard: (id) => ({
        trigger: async (dev, tokens) => { fired.push({ id, tokens }); },
      }),
    },
  };
  return { device, fired };
}

const site = (overrides) => ({
  gridConfigured: true, pvPower: 0, gridPower: 0, homePower: 0, ...overrides,
});

test('app.json declares the site triggers and conditions for the site driver', () => {
  const triggers = appJson.flow.triggers.filter((c) => c.id.startsWith('site_'));
  const conditions = appJson.flow.conditions.filter((c) => c.id.startsWith('site_'));
  assert.deepEqual(triggers.map((c) => c.id).sort(), [
    'site_grid_power_changed', 'site_home_power_changed', 'site_solar_power_changed',
    'site_started_exporting', 'site_started_importing',
  ]);
  assert.deepEqual(conditions.map((c) => c.id).sort(), [
    'site_grid_power_above', 'site_home_power_above', 'site_is_exporting', 'site_solar_power_above',
  ]);
  for (const card of [...triggers, ...conditions]) {
    assert.equal(card.args[0].filter, 'driver_id=site');
  }
  for (const card of triggers) {
    assert.deepEqual(card.tokens.map((t) => [t.name, t.type]), [['power', 'number']]);
  }
});

test('does not fire anything on the first poll', () => {
  const { device, fired } = createDevice(undefined);
  device._triggerFlowChanges(site({ pvPower: 3000, gridPower: -500, homePower: 800 }));
  assert.deepEqual(fired, []);
});

test('fires changed triggers with the new power as token', () => {
  const { device, fired } = createDevice(site({ pvPower: 1000, gridPower: 200, homePower: 1200 }));
  device._triggerFlowChanges(site({ pvPower: 1500, gridPower: 150, homePower: 1200 }));
  assert.deepEqual(fired, [
    { id: 'site_solar_power_changed', tokens: { power: 1500 } },
    { id: 'site_grid_power_changed', tokens: { power: 150 } },
  ]);
});

test('fires started exporting and started importing on grid direction changes', () => {
  let ctx = createDevice(site({ gridPower: 300 }));
  ctx.device._triggerFlowChanges(site({ gridPower: -700 }));
  assert.deepEqual(ctx.fired.find((f) => f.id === 'site_started_exporting'), {
    id: 'site_started_exporting', tokens: { power: 700 },
  });
  assert.equal(ctx.fired.some((f) => f.id === 'site_started_importing'), false);

  ctx = createDevice(site({ gridPower: -700 }));
  ctx.device._triggerFlowChanges(site({ gridPower: 250 }));
  assert.deepEqual(ctx.fired.find((f) => f.id === 'site_started_importing'), {
    id: 'site_started_importing', tokens: { power: 250 },
  });

  ctx = createDevice(site({ gridPower: -700 }));
  ctx.device._triggerFlowChanges(site({ gridPower: -400 }));
  assert.equal(ctx.fired.some((f) => f.id.startsWith('site_started_')), false);
});

test('skips grid triggers when no grid meter is configured', () => {
  const { device, fired } = createDevice(site({ gridConfigured: false, gridPower: null }));
  device._triggerFlowChanges(site({ gridConfigured: false, gridPower: null }));
  assert.deepEqual(fired, []);
});

test('site conditions compare against the current capability values', async () => {
  const listeners = {};
  const app = Object.create(EvccApp.prototype);
  const card = (id) => ({
    registerRunListener: (fn) => { listeners[id] = fn; return card(id); },
    registerArgumentAutocompleteListener: () => card(id),
  });
  app.homey = {
    flow: { getDeviceTriggerCard: card, getActionCard: card, getConditionCard: card },
  };
  app._registerFlowCards();

  const values = { evcc_solar_power: 2500, evcc_grid_power: -300, evcc_home_power: 900 };
  const device = { getCapabilityValue: (cap) => values[cap] };

  assert.equal(await listeners.site_solar_power_above({ device, power: 2000 }), true);
  assert.equal(await listeners.site_solar_power_above({ device, power: 3000 }), false);
  assert.equal(await listeners.site_home_power_above({ device, power: 1000 }), false);
  assert.equal(await listeners.site_grid_power_above({ device, power: -500 }), true);
  assert.equal(await listeners.site_is_exporting({ device }), true);
  values.evcc_grid_power = 100;
  assert.equal(await listeners.site_is_exporting({ device }), false);
});
