const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createFold,
  inside,
  reach,
  OPEN_AFTER,
  CLOSE_AFTER,
  GREET,
  FOLDING,
} = require('../electron/mini.cjs');

// A bar 320 × 40 at (100, 100); folded, its left 42 are the mark.
const bar = { x: 100, y: 100, width: 320, height: 40 },
  mark = { x: 100, y: 100, width: 42, height: 40 };
const onMark = { x: 120, y: 120 },
  onStop = { x: 395, y: 120 },
  away = { x: 900, y: 600 };
function fixture() {
  let time = 1000;
  const fold = createFold({ now: () => time });
  return {
    fold,
    wait: (ms) => (time += ms),
    look: (point) => fold.look(point, bar, mark),
    /** Folds it the plain way: the pointer away for long enough, past the greeting. */
    folded() {
      fold.look(away, bar, mark);
      time += Math.max(CLOSE_AFTER, GREET);
      assert.equal(fold.look(away, bar, mark), 'fold');
      time += FOLDING;
    },
  };
}

test('the mini timer folds only after the pointer has been away for a while', () => {
  const f = fixture();
  assert.equal(f.fold.open, true);
  assert.equal(f.look(away), null);
  f.wait(CLOSE_AFTER - 1);
  assert.equal(f.look(away), null, 'not yet');
  f.wait(1);
  assert.equal(f.look(away), 'fold');
  assert.equal(f.fold.open, false);
  assert.equal(f.look(away), null, 'said once');
});

test('slipping just off the bar on the way to a button never folds it', () => {
  const f = fixture();
  const pad = reach(bar);
  assert.equal(pad, 24);
  // A little under, over and beside the bar still counts as on it, for as long as it lasts.
  for (const point of [
    { x: 395, y: bar.y + bar.height + pad - 1 },
    { x: 395, y: bar.y - pad },
    { x: bar.x + bar.width + pad - 1, y: 120 },
    onStop,
  ]) {
    assert.equal(f.look(point), null);
    f.wait(CLOSE_AFTER * 5);
    assert.equal(f.look(point), null);
  }
  // Farther off, coming back in time starts the wait over.
  assert.equal(f.look({ x: 395, y: bar.y + bar.height + pad }), null);
  f.wait(CLOSE_AFTER - 50);
  assert.equal(f.look(onStop), null);
  f.wait(CLOSE_AFTER - 50);
  assert.equal(f.look(away), null);
  f.wait(CLOSE_AFTER - 50);
  assert.equal(f.look(away), null, 'the wait began when it left the second time');
  f.wait(50);
  assert.equal(f.look(away), 'fold');
  // A bar drawn larger forgives as much for its size.
  assert.equal(reach({ ...bar, height: 120 }), 72);
});

test('resting on the mark opens the bar; passing over it does not', () => {
  const f = fixture();
  f.folded();
  assert.equal(f.look(onMark), null);
  f.wait(OPEN_AFTER - 10);
  assert.equal(f.look(away), null, 'crossed and gone');
  f.wait(500);
  assert.equal(f.look(onMark), null, 'the rest starts over');
  f.wait(OPEN_AFTER - 1);
  assert.equal(f.look(onMark), null);
  f.wait(1);
  assert.equal(f.look(onMark), 'open');
  assert.equal(f.fold.open, true);
  // Where the rest of the bar would be opens nothing while it is folded.
  f.folded();
  assert.equal(f.look(onStop), null);
  f.wait(OPEN_AFTER * 10);
  assert.equal(f.look(onStop), null);
  assert.equal(f.fold.open, false);
});

test('coming back while the bar is still folding opens it at once', () => {
  const f = fixture();
  f.look(away);
  f.wait(GREET);
  assert.equal(f.look(away), 'fold');
  assert.equal(f.fold.folding, true);
  f.wait(FOLDING - 1);
  assert.equal(f.look(onStop), 'open');
  assert.equal(f.fold.folding, false);
});

test('it stays open for a moment after it appears', () => {
  const f = fixture();
  f.fold.greet();
  f.look(away);
  f.wait(GREET - 1);
  assert.equal(f.look(away), null);
  f.wait(1);
  assert.equal(f.look(away), 'fold');
});

test('a menu, a drag, the keyboard or the setting keep it open, and open it', () => {
  const f = fixture();
  f.fold.hold('menu', true);
  f.look(away);
  f.wait(CLOSE_AFTER * 10);
  assert.equal(f.look(away), null);
  // Once the last reason is gone the wait starts from then.
  f.fold.hold('resize', true);
  f.fold.hold('menu', false);
  assert.equal(f.fold.held, true);
  f.fold.hold('resize', false);
  assert.equal(f.look(away), null);
  f.wait(CLOSE_AFTER - 1);
  assert.equal(f.look(away), null);
  f.wait(1);
  assert.equal(f.look(away), 'fold');
  f.wait(FOLDING);
  // Folded, a reason to be open opens it wherever the pointer is.
  f.fold.hold('page', true);
  assert.equal(f.look(away), 'open');
  f.fold.hold('page', false);
  // A click on the mark opens it without the wait.
  f.folded();
  assert.equal(f.fold.openNow(), true);
  assert.equal(f.fold.openNow(), false);
  assert.equal(f.fold.open, true);
  // A window that is gone leaves nothing held.
  f.fold.hold('pinned', true);
  f.fold.reset();
  assert.equal(f.fold.held, false);
});

test('a pointer that cannot be read changes nothing', () => {
  const f = fixture();
  f.wait(CLOSE_AFTER * 10);
  assert.equal(f.look(null), null);
  assert.equal(f.fold.open, true);
  f.folded();
  f.wait(OPEN_AFTER * 10);
  assert.equal(f.look(null), null);
  assert.equal(f.fold.open, false);
  assert.equal(inside(bar, null), false);
  assert.equal(inside(null, onMark), false);
});
