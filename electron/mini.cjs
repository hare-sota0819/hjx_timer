// When the mini timer folds down to its mark and when it opens again. The rules live apart from
// the window so they can be tested with a clock and a pointer made by hand.
//
// Folded, only the mark shows: no digits, nothing that moves. Resting the pointer on the mark
// opens the bar. The bar then stays for as long as the pointer is on it or near it, and for a
// moment after the pointer has gone, so slipping off on the way to a button never closes it.

// How long the pointer rests on the mark before the bar opens: passing over it opens nothing.
const OPEN_AFTER = 150;
// How long the pointer may be away before the bar folds; coming back in time keeps it open.
const CLOSE_AFTER = 600;
// After the mini timer appears it stays open this long, so it is seen folding to where it rests.
const GREET = 2500;
// Folding is drawn as a short movement. Coming back to the bar before it ends opens it at once.
const FOLDING = 180;
// The pointer still counts as on the bar this far around it: a share of its height, never less
// than REACH_MIN, so a bar drawn larger is as forgiving for its size.
const REACH = 0.6,
  REACH_MIN = 24;

const inside = (bounds, point, pad = 0) =>
  !!bounds &&
  !!point &&
  point.x >= bounds.x - pad &&
  point.x < bounds.x + bounds.width + pad &&
  point.y >= bounds.y - pad &&
  point.y < bounds.y + bounds.height + pad;
const reach = (bounds) => Math.max(REACH_MIN, Math.round(bounds.height * REACH));

function createFold({ now = Date.now } = {}) {
  let open = true,
    // Since when the pointer has been where it will change things: on the mark, or away.
    since = null,
    quietUntil = 0,
    foldedAt = -Infinity;
  // Reasons to stay open whatever the pointer does: a menu, a drag, the keyboard, a setting.
  const holds = new Set();
  return {
    get open() {
      return open;
    },
    get held() {
      return holds.size > 0;
    },
    /** The mini timer has just appeared: open, and left open for a moment. */
    greet() {
      open = true;
      since = null;
      quietUntil = now() + GREET;
    },
    /** Starts or ends a reason to stay open. The wait before folding starts over either way. */
    hold(reason, on) {
      if (on) holds.add(reason);
      else holds.delete(reason);
      since = null;
    },
    /** The window is gone: what held it open went with it. */
    reset() {
      holds.clear();
      open = true;
      since = null;
      quietUntil = 0;
      foldedAt = -Infinity;
    },
    /** Opens without waiting, as a click on the mark does. True if it was folded. */
    openNow() {
      since = null;
      if (open) return false;
      open = true;
      return true;
    },
    /** Whether the bar is still being drawn folding down. */
    get folding() {
      return !open && now() - foldedAt < FOLDING;
    },
    /**
     * One look at the pointer. `bar` is where the open bar is, `mark` the part of it that is
     * left when folded. A pointer that cannot be read (null) changes nothing.
     * Returns 'open' or 'fold' when what is drawn has to change, otherwise null.
     */
    look(point, bar, mark) {
      const time = now();
      if (!open) {
        const back = time - foldedAt < FOLDING && inside(bar, point);
        if (!holds.size && !back) {
          if (!inside(mark, point)) {
            since = null;
            return null;
          }
          since ??= time;
          if (time - since < OPEN_AFTER) return null;
        }
        open = true;
        since = null;
        return 'open';
      }
      if (holds.size || !point || inside(bar, point, reach(bar))) {
        since = null;
        return null;
      }
      since ??= time;
      if (time - since < CLOSE_AFTER || time < quietUntil) return null;
      open = false;
      since = null;
      foldedAt = time;
      return 'fold';
    },
  };
}

module.exports = { createFold, inside, reach, OPEN_AFTER, CLOSE_AFTER, GREET, FOLDING };
