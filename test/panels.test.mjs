import test from 'node:test';
import assert from 'node:assert/strict';
import { PANELS, dragTo, fit } from '../web/src/panels.js';

test('panels never squeeze the page and keep their limits', () => {
  assert.deepEqual(fit({}, 1440), { rail: 76, deck: 268, cal: 252, squeezed: false });
  for (const win of [761, 900, 1100, 1440, 2560]) for (const w of [1, 56, 300, 560, 5000]) {
    const f = fit({ rail: { w }, deck: { w }, cal: { w } }, win), main = win - f.rail - f.deck;
    assert.ok(f.deck >= PANELS.deck.min && f.deck <= PANELS.deck.max && f.rail >= PANELS.rail.min && f.rail <= PANELS.rail.max);
    assert.ok(f.deck === PANELS.deck.min || main >= 440, `${win}/${w}: ${main}`); assert.ok(!f.cal || main - f.cal >= 300);
  }
  const none = fit({ rail: { off: true }, deck: { off: true }, cal: { off: true } }, 1440); assert.deepEqual([none.rail, none.deck, none.cal], [0, 0, 0]);
});
test('dragging to the wall hides, a hidden panel remembers its width', () => {
  assert.deepEqual(dragTo('deck', 90), { off: true }); assert.deepEqual(dragTo('deck', 130), { off: false, w: 200 }); assert.deepEqual(dragTo('deck', 9999), { off: false, w: 560 });
});
test('Russian line breaks', async () => {
  const { tidy } = await import('../web/src/util.js'), n = '\u00a0';
  assert.equal(tidy('Решить, что делать с VPS'), `Решить, что делать с${n}VPS`); assert.equal(tidy('и в доме'), `и${n}в${n}доме`);
  assert.equal(tidy('ответить на 5 вопросов'), `ответить на${n}5${n}вопросов`); assert.equal(tidy('GOMINI STUDIO · черновой'), `GOMINI STUDIO${n}· черновой`); assert.equal(tidy(null), '');
});
