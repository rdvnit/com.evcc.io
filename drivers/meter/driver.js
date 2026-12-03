'use strict';

const Homey = require('homey');
const { normalizeMeters } = require('../../lib/normalize');
const { registerEvccPairing, deviceSettings } = require('../../lib/pairing');

const TYPE_LABEL = {
  pv: 'Solar',
  aux: 'Auxiliary',
  ext: 'Extra',
};

const CLASS_BY_TYPE = {
  pv: 'solarpanel',
  aux: 'other',
  ext: 'other',
};

class MeterDriver extends Homey.Driver {

  async onInit() {
    this.log('Meter driver initialized');
  }

  async onPair(session) {
    registerEvccPairing(this, session, {
      emptyMessage: 'No solar, auxiliary or extra meters are configured in this evcc instance.',
      buildDevices: ({ rawState, host, password, hostSlug }) => {
        const meters = normalizeMeters(rawState);
        return meters.map((meter) => {
          const label = TYPE_LABEL[meter.type];
          const sameTypeCount = meters.filter((m) => m.type === meter.type).length;
          const fallback = sameTypeCount > 1 ? `${label} ${meter.index}` : label;
          const base = meter.hasTitle ? meter.title : fallback;
          return {
            // Make aux/ext meters recognisable in Homey; PV names speak for themselves.
            name: meter.type !== 'pv' && meter.hasTitle ? `${base} (${label.toLowerCase()})` : base,
            class: CLASS_BY_TYPE[meter.type],
            data: { id: `${hostSlug}-meter-${meter.id}` },
            store: {
              host, password, meterType: meter.type, meterId: meter.id, meterIndex: meter.index,
            },
            settings: deviceSettings(host, password),
          };
        });
      },
    });
  }

}

module.exports = MeterDriver;
