# evcc for Homey

Connect your [evcc](https://evcc.io) solar charging setup to Homey.

evcc is a free, open-source EV charging controller that optimizes charging
using solar surplus, dynamic electricity tariffs, and smart automation. It
runs on your own hardware (Raspberry Pi, NAS, Docker, etc.) on your local
network and speaks to your wallbox, meters, and vehicle.

This app connects Homey to your local evcc instance so you can monitor and
control charging as part of your Homey flows and dashboards.

## Features

- **Charging point device**: charge mode (Off / Smart / Fast, or Solar only /
  Min+Solar on older evcc), target charge limit, charging power, session
  energy, lifetime energy for Homey Energy, vehicle battery level, vehicle
  range, connected/charging status
- **Vehicle device** (one per evcc vehicle): battery level, range, odometer,
  charge limit, minimum charge, charging plan, the charging point it is on,
  plugged in/charging state. Flows to set the charge limit, minimum charge and
  a "charge to X% by HH:mm" plan, remove the plan, or assign the vehicle to a
  charging point. The last known battery level stays visible after unplugging.
- **Meter device** (one per evcc PV, aux or ext meter): power and total
  energy. Solar meters are added as solar panels, so they count as solar
  production in Homey Energy.
- **Single battery device** (one per battery when evcc manages several):
  power, level, capacity and charged/discharged energy
- **Heat pump device** (heat pumps and heaters): mode (Normal / Smart /
  Boost), current temperature, temperature limit, power and energy
- **Smart socket device** (switchable sockets): on/off, mode (Off / Smart /
  On), power and energy
- **Site device**: solar production, grid power, and home consumption
- **Home battery device**: combined battery power and level, plus evcc battery
  control settings when a home battery is configured
- Flow cards to set charge mode, target SoC, and min/max charging current
- Flow conditions for charge mode, charging state, and connection state
- Site flow cards: triggers when solar production, grid power or home
  consumption changes (with the value as a token), when the home starts
  exporting to or importing from the grid, and conditions to check whether
  a value is above a threshold or the home is exporting
- Local polling, no cloud dependency. All devices on the same evcc instance
  share one state request per update.

### Homey Energy notes

- The **Single battery** device follows the Homey convention: positive while
  charging, negative while discharging.
- The **Home battery** device keeps evcc's sign (positive while discharging)
  so existing Flows keep working. Turn on "Reverse battery power values" in
  its settings to use the Homey convention in Homey Energy. The charging and
  discharging Flow conditions follow evcc either way.
- The combined **Home battery** and the **Single battery** devices both report
  to Homey Energy. If you add the single batteries, turn on "Exclude from
  Energy" for the combined Home battery (or the other way round) so batteries
  are not counted twice.
- Aux and ext meters report as consumers. Exclude them from Energy if the same
  load is already measured by another Homey device.

## Requirements

- A running [evcc instance](https://github.com/evcc-io/evcc) reachable on your
  local network
- The evcc instance's base URL (and password, if configured)

## Setup

Add a device, choose "Charging point", "Vehicle", "Meter", "Heat pump", "Smart socket",
"evcc site", "Home battery" or "Single battery", and enter your evcc
instance's URL (e.g. `http://192.168.1.50:7070`) plus the optional password.

## Links

- evcc project (what this app connects to): https://evcc.io
- This integration's source: https://github.com/rdmn7/com.evcc.io
- Report an issue with this integration: https://github.com/rdmn7/com.evcc.io/issues

This app is a community integration and is not officially affiliated with
the evcc project.

## Credits

The Vehicle device icon is "Car3" from
[Shopicons](https://github.com/H2D2-Design/h2d2-shopicons) by H2D2 Design,
licensed under the Apache License 2.0. evcc uses the same icon for cars.
