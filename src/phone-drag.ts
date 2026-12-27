import { useEffect, useRef, type RefObject } from 'react';

/** What a held row is told while a finger carries it. */
export type Hold = {
  /** The finger has stayed half a second: the row is picked up. False refuses it. */
  lift?: (row: HTMLElement) => boolean | void;
  /** How far the finger has carried it, counting what scrolled past under it, and where it is. */
  move: (row: HTMLElement, dy: number, y: number) => void;
  /** Let go after carrying it. */
  drop: (row: HTMLElement, dy: number) => void;
  /** Put back: let go without carrying it anywhere, or the touch was taken away. */
  rest: (row: HTMLElement) => void;
};

const HOLD = 420, // ms
  SLOP = 10, // px a finger may wander and still be holding still
  EDGE = 96; // px from the scroller's end where carrying on scrolls it

/**
 * Rows a finger can pick up and carry: holding still on one lifts it, and from then on the page
 * stays put while the row is told where the finger goes. Held near the top or bottom the list
 * scrolls under it. Let go without moving, it asks for the row's menu the way a long press does.
 */
export function useHold(
  root: RefObject<HTMLElement | null>,
  selector: string,
  hold: Hold,
  active = true,
  /** Changes when the rows' parent is another element than before. */
  mount?: unknown,
) {
  const latest = useRef(hold);
  latest.current = hold;
  useEffect(() => {
    const element = root.current;
    if (!element || !active) return;
    let row: HTMLElement | null = null,
      target: Element | null = null,
      timer: number | undefined,
      frame = 0,
      lifted = false,
      carried = false,
      touching = false,
      from = { x: 0, y: 0 },
      at = { x: 0, y: 0 },
      scrolled = 0,
      swallow = 0;
    /** What scrolls the rows: the nearest thing around them with more in it than it shows. */
    const scroller = () => {
      for (let box = element.parentElement; box; box = box.parentElement)
        if (
          box.scrollHeight > box.clientHeight + 1 &&
          /auto|scroll/.test(getComputedStyle(box).overflowY)
        )
          return box;
      return null;
    };
    const dy = () => at.y - from.y + scrolled;
    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      timer = undefined;
      frame = 0;
    };
    // Near either end the list keeps coming, faster the closer the finger is to the edge.
    const creep = () => {
      frame = 0;
      const box = scroller();
      if (!box || !row || !lifted) return;
      const { top, bottom } = box.getBoundingClientRect();
      const pull =
        at.y < top + EDGE
          ? -(top + EDGE - at.y)
          : at.y > bottom - EDGE
            ? at.y - (bottom - EDGE)
            : 0;
      if (pull) {
        const before = box.scrollTop;
        box.scrollTop += Math.sign(pull) * Math.min(14, Math.ceil(Math.abs(pull) / 6));
        scrolled += box.scrollTop - before;
        if (box.scrollTop !== before) latest.current.move(row, dy(), at.y);
      }
      frame = requestAnimationFrame(creep);
    };
    const down = (event: TouchEvent) => {
      stop();
      // A second finger while one carries a row: the row goes back.
      if (row && lifted) {
        row.classList.remove('lifted');
        latest.current.rest(row);
      }
      lifted = carried = false;
      touching = event.touches.length === 1;
      target = event.target as Element | null;
      row = touching ? (target?.closest<HTMLElement>(selector) ?? null) : null;
      if (!row || !element.contains(row) || target?.closest('[data-no-hold]'))
        return void (row = null);
      const touch = event.touches[0];
      from = at = { x: touch.clientX, y: touch.clientY };
      scrolled = 0;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (!row || latest.current.lift?.(row) === false) return void (row = null);
        lifted = true;
        row.classList.add('lifted');
        navigator.vibrate?.(8);
        frame = requestAnimationFrame(creep);
      }, HOLD);
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!row || !touch) return;
      at = { x: touch.clientX, y: touch.clientY };
      if (!lifted) {
        // Moving before it lifts is scrolling.
        if (Math.hypot(at.x - from.x, at.y - from.y) > SLOP) {
          stop();
          row = null;
        }
        return;
      }
      if (event.cancelable) event.preventDefault();
      if (!carried && Math.abs(dy()) < SLOP) return;
      carried = true;
      latest.current.move(row, dy(), at.y);
    };
    const up = (event: TouchEvent) => {
      stop();
      touching = false;
      const held = row;
      row = null;
      if (!held || !lifted) return;
      held.classList.remove('lifted');
      swallow = performance.now();
      if (carried && event.type === 'touchend') return latest.current.drop(held, dy());
      latest.current.rest(held);
      // Held and let go where it was: its menu, as for anything else held down.
      if (event.type === 'touchend')
        (target ?? held).dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: from.x,
            clientY: from.y,
          }),
        );
    };
    // While a finger is down on a row the menu waits for it to let go.
    const menu = (event: Event) => {
      if (!touching || !row) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // The tap that ends a hold must not also press what is under the finger.
    const click = (event: Event) => {
      if (!swallow || performance.now() - swallow > 350) return;
      swallow = 0;
      event.preventDefault();
      event.stopPropagation();
    };
    element.addEventListener('touchstart', down, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', up);
    element.addEventListener('touchcancel', up);
    element.addEventListener('contextmenu', menu, true);
    element.addEventListener('click', click, true);
    return () => {
      stop();
      row?.classList.remove('lifted');
      element.removeEventListener('touchstart', down);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', up);
      element.removeEventListener('touchcancel', up);
      element.removeEventListener('contextmenu', menu, true);
      element.removeEventListener('click', click, true);
    };
  }, [root, selector, active, mount]);
}
