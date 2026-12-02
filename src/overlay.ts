// Things that open over the window on their own: the calendar and the right-click menu. While one
// is open, Escape and a click outside belong to it, not to the dialog or drawer underneath.
export const OVERLAY = 'data-overlay';
export function overlayOpen() {
  return !!document.querySelector(`[${OVERLAY}]`);
}
/** Where to put a floating box of the given size so that it stays inside the window. */
export function placeInWindow(
  box: { width: number; height: number },
  at: { left: number; top: number; bottom?: number },
) {
  // The title bar is a drag area: clicks there never reach the page, so nothing may sit over it.
  const top = 52,
    edge = 8;
  let y = at.bottom === undefined ? at.top : at.bottom + 4;
  if (y + box.height > innerHeight - edge) {
    const above = at.top - box.height - (at.bottom === undefined ? 0 : 4);
    y = above >= top ? above : Math.max(top, innerHeight - box.height - edge);
  }
  return {
    left: Math.max(edge, Math.min(at.left, innerWidth - box.width - edge)),
    top: Math.max(top, y),
  };
}
