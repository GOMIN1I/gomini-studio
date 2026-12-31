import test from 'node:test';
import assert from 'node:assert/strict';
import { currentZone, fromWall, instant, setZone, toWall, wallYmd } from '../web/src/tz.js';

const at = (zone, v) => { setZone(zone); return instant(v).toISOString(); };

test('zone-less time is read on the pinned clock', () => {
  assert.equal(at('Asia/Tokyo', '2026-12-12T15:00'), '2026-12-12T06:00:00.000Z');
  assert.equal(at('America/New_York', '2026-07-01T09:30'), '2026-07-01T13:30:00.000Z');
  assert.equal(at('Asia/Kolkata', '2026-01-10T12:00'), '2026-01-10T06:30:00.000Z');
});

test('a time with a zone ignores the pinned clock', () => {
  assert.equal(at('Asia/Tokyo', '2026-12-12T15:00:00Z'), '2026-12-12T15:00:00.000Z');
  assert.equal(at('Asia/Tokyo', '2026-12-12T15:00+03:00'), '2026-12-12T12:00:00.000Z');
});

test('daylight saving: both sides of the change, and a skipped hour moves forward', () => {
  assert.equal(at('Europe/Berlin', '2026-03-28T12:00'), '2026-03-28T11:00:00.000Z');
  assert.equal(at('Europe/Berlin', '2026-03-29T12:00'), '2026-03-29T10:00:00.000Z');
  assert.equal(at('Europe/Berlin', '2026-03-29T02:30'), '2026-03-29T01:30:00.000Z');
});

test('the wall date can differ from the UTC date and survives a round trip', () => {
  setZone('Pacific/Auckland');
  const d = new Date('2026-06-01T20:00:00.000Z');
  assert.equal(wallYmd(toWall(d)), '2026-06-02');
  assert.equal(fromWall(toWall(d)).getTime(), d.getTime());
});

test('an unknown zone falls back to the device', () => {
  setZone(''); const own = currentZone();
  setZone('Nowhere/Land');
  assert.equal(currentZone(), own);
});
