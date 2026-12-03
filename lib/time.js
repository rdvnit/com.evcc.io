'use strict';

/** Offset in ms of `timeZone` from UTC at the given instant. */
function zoneOffset(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Converts a wall clock time in `timeZone` to a UTC instant (ms). */
function wallTimeToInstant(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month, day, hour, minute);
  let instant = guess - zoneOffset(guess, timeZone);
  // Second pass corrects for a DST switch between the guess and the result.
  instant = guess - zoneOffset(instant, timeZone);
  return instant;
}

function localDate(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return { year: get('year'), month: get('month') - 1, day: get('day') };
}

/**
 * Next occurrence of a "HH:mm" wall clock time in `timeZone`, strictly after
 * `now`. Used for "charge to X% by HH:mm" plan cards.
 */
function nextOccurrence(hhmm, timeZone = 'UTC', now = Date.now()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!match) throw new Error(`Invalid time "${hhmm}", expected HH:mm`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new Error(`Invalid time "${hhmm}", expected HH:mm`);

  const today = localDate(now, timeZone);
  for (let offsetDays = 0; offsetDays < 3; offsetDays++) {
    const instant = wallTimeToInstant(today.year, today.month, today.day + offsetDays, hour, minute, timeZone);
    if (instant > now) return new Date(instant);
  }
  throw new Error('Could not compute plan time');
}

/** Short local label like "Wed 07:30" for showing a plan in a sensor. */
function formatPlanLabel(iso, timeZone = 'UTC', soc = null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const label = new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
  return typeof soc === 'number' && soc > 0 ? `${Math.round(soc)}% by ${label}` : label;
}

module.exports = { nextOccurrence, formatPlanLabel, zoneOffset };
