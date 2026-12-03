'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const drivers = ['battery', 'battery_unit', 'heatpump', 'loadpoint', 'meter', 'site', 'socket', 'vehicle'];
const pages = Object.fromEntries(drivers.map((driver) => [
  driver,
  fs.readFileSync(path.join(__dirname, '..', 'drivers', driver, 'pair',
    `${require(`../drivers/${driver}/driver.compose.json`).pair[0].id}.html`), 'utf8'),
]));

const acceptedHosts = [
  '192.168.1.17:7070',
  'homebridge.local:7070',
  'evcc.local',
  'evcc.example.test:7070',
  'http://192.168.1.17:7070',
  'https://evcc.example.test:7070',
];

function hostInputMarkup(html) {
  const match = html.match(/<input\b[^>]*\bid="evcc-host"[^>]*>/);
  assert.ok(match, 'host input exists');
  return match[0];
}

function createPairingHarness(html) {
  const listeners = {};
  const emittedHosts = [];
  const classes = new Set();
  const classList = { add(name) { classes.add(name); }, remove(name) { classes.delete(name); }, toggle() {} };
  const views = [];
  const elements = {
    'evcc-form': {
      addEventListener(type, handler) { listeners[type] = handler; },
    },
    'evcc-host': { value: '', focus() {} },
    'evcc-password': { value: '' },
    'evcc-password-toggle': {
      addEventListener() {},
      getAttribute() { return 'false'; },
      setAttribute() {},
    },
    'evcc-password-field': { hidden: true },
    'evcc-submit': {
      disabled: false,
      querySelector() { return { textContent: '' }; },
      scrollIntoView() {},
    },
    'evcc-status': { className: '', classList, textContent: '' },
  };
  const document = {
    body: { classList, style: {} },
    documentElement: { classList, style: {} },
    getElementById(id) { return elements[id]; },
    querySelector() { return null; },
    createElement() { return {}; },
    head: { appendChild() {} },
  };
  const Homey = {
    on() {},
    emit(event, data) {
      if (event === 'connect') {
        emittedHosts.push(data.host);
        return Promise.resolve();
      }
      return Promise.resolve();
    },
    showView(view) {
      assert.equal(classes.has('evcc-pairing-view'), false, 'custom body class removed before navigation');
      views.push(view);
    },
  };
  const script = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(script, 'pairing script exists');
  vm.runInNewContext(script[1], {
    document,
    Homey,
    window: { matchMedia: null, innerHeight: 800 },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle() { return {}; },
    requestAnimationFrame(callback) { callback(); },
    setTimeout() {},
    console,
  });
  return { elements, emittedHosts, views, submit: listeners.submit };
}

test('all pairing pages use a text host field with URL-friendly mobile settings', () => {
  for (const [driver, html] of Object.entries(pages)) {
    const input = hostInputMarkup(html);
    assert.match(input, /\btype="text"/, `${driver} accepts bare hosts without URL validation`);
    assert.match(input, /\binputmode="url"/, `${driver} uses the URL keyboard`);
    assert.match(input, /\bautocomplete="url"/);
    assert.match(input, /\bautocapitalize="off"/);
    assert.match(input, /\bautocorrect="off"/);
    assert.match(input, /\bspellcheck="false"/);
    assert.doesNotMatch(input, /\b(?:pattern|required|minlength|maxlength)=/);
    assert.match(input, /placeholder="[^"]*(?:\.local|hostname)[^"]*"/i,
      `${driver} explains that a bare hostname is accepted`);
  }
});

test('all accepted host forms are trimmed and forwarded unchanged for every driver', async () => {
  for (const [driver, html] of Object.entries(pages)) {
    for (const host of acceptedHosts) {
      const harness = createPairingHarness(html);
      harness.elements['evcc-host'].value = `  ${host}  `;
      await harness.submit({ preventDefault() {} });
      assert.deepEqual(harness.emittedHosts, [host], `${driver} forwards ${host}`);
      assert.deepEqual(harness.views, ['list_devices'], `${driver} navigates to the native list`);
    }
  }
});

test('pairing pages remain identical except for driver-specific heading and intro copy', () => {
  const normalized = Object.fromEntries(Object.entries(pages).map(([driver, html]) => [
    driver,
    html
      // Master's site page has this explanatory comment; behavior is identical.
      .replace('    // Explicit sync of system preferences to document state for dark mode support\n', '')
      .replace(/<h1>[\s\S]*?<\/h1>/, '<h1>{{DRIVER_HEADING}}</h1>')
      .replace(/<p class="evcc-intro">[\s\S]*?<\/p>/, '<p class="evcc-intro">{{DRIVER_INTRO}}</p>'),
  ]));

  assert.equal(normalized.loadpoint, normalized.battery);
  assert.equal(normalized.site, normalized.battery);
});
