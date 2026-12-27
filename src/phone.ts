import { useEffect, useRef, useState, type RefObject } from 'react';
import { platform } from './platform';

/** The app opened in a browser instead of in the desktop window. */
export const isWeb = platform === 'web';
// One column; it must match the stylesheet and App's SINGLE.
const PHONE = '(max-width: 719px)';

/** A phone-sized browser: one column, a tab bar along the bottom and the timer as a sheet. */
export function usePhone() {
  const [phone, setPhone] = useState(() => isWeb && matchMedia(PHONE).matches);
  useEffect(() => {
    if (!isWeb) return;
    const media = matchMedia(PHONE),
      update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}

/**
 * A finger has no right button: holding still on something for half a second asks for its menu,
 * the way a right-click does. Moving, lifting or scrolling before that calls it off.
 */
export function installLongPress() {
  if (!isWeb) return;
  let timer: number | undefined,
    start = { x: 0, y: 0 },
    fired = 0;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  document.addEventListener(
    'touchstart',
    (event) => {
      cancel();
      fired = 0;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0],
        target = event.target as Element | null;
      // Text being edited keeps the system's own press-and-hold; a row that can be carried has its own.
      if (!target || target.closest('input, textarea, select, [contenteditable], [data-hold]'))
        return;
      start = { x: touch.clientX, y: touch.clientY };
      timer = window.setTimeout(() => {
        fired = performance.now();
        target.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: start.x,
            clientY: start.y,
          }),
        );
      }, 500);
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (event) => {
      const touch = event.touches[0];
      if (touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) cancel();
    },
    { passive: true },
  );
  document.addEventListener('touchend', cancel, { passive: true });
  document.addEventListener('touchcancel', cancel, { passive: true });
  document.addEventListener('scroll', cancel, { passive: true, capture: true });
  // The tap that ends a long press must not also press what is under the finger.
  document.addEventListener(
    'click',
    (event) => {
      // Only the click of that same touch: a later one, by a mouse say, is its own.
      const mine = fired && performance.now() - fired < 1200;
      fired = 0;
      if (!mine) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}

/**
 * A sideways flick across something turns it: 1 for the next one (finger moving left), -1 for the
 * one before. Slow drags and anything more down than across are left to scrolling.
 */
export function useSwipe(
  ref: RefObject<HTMLElement | null>,
  turn: (step: 1 | -1) => void,
  active = true,
) {
  const latest = useRef(turn);
  latest.current = turn;
  useEffect(() => {
    const element = ref.current;
    if (!element || !active) return;
    let x = 0,
      y = 0,
      at = 0;
    const down = (event: TouchEvent) => {
      at = event.touches.length === 1 ? event.timeStamp : 0;
      if (at) ({ clientX: x, clientY: y } = event.touches[0]);
    };
    const up = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (!at || !touch) return;
      const dx = touch.clientX - x,
        dy = touch.clientY - y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 2 && event.timeStamp - at < 600)
        latest.current(dx < 0 ? 1 : -1);
      at = 0;
    };
    element.addEventListener('touchstart', down, { passive: true });
    element.addEventListener('touchend', up, { passive: true });
    return () => {
      element.removeEventListener('touchstart', down);
      element.removeEventListener('touchend', up);
    };
  }, [ref, active]);
}

/**
 * A sheet is pulled down by its handle: it follows the finger, and let go far enough down (or
 * flicked) it closes; otherwise it settles back.
 */
export function usePullDown(
  handle: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
  close: () => void,
  active = true,
) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const grip = handle.current,
      sheet = panel.current;
    if (!grip || !sheet || !active) return;
    let from = 0,
      at = 0,
      pulled = 0;
    const down = (event: TouchEvent) => {
      from = event.touches[0].clientY;
      at = event.timeStamp;
      pulled = 0;
      sheet.style.transition = 'none';
    };
    const move = (event: TouchEvent) => {
      pulled = Math.max(0, event.touches[0].clientY - from);
      sheet.style.transform = `translateY(${pulled}px)`;
      // The page behind must not scroll along.
      if (event.cancelable) event.preventDefault();
    };
    const up = (event: TouchEvent) => {
      const fast = pulled > 24 && pulled / Math.max(1, event.timeStamp - at) > 0.6;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (pulled > 96 || fast) latest.current();
      pulled = 0;
    };
    grip.addEventListener('touchstart', down, { passive: true });
    grip.addEventListener('touchmove', move, { passive: false });
    grip.addEventListener('touchend', up);
    grip.addEventListener('touchcancel', up);
    return () => {
      grip.removeEventListener('touchstart', down);
      grip.removeEventListener('touchmove', move);
      grip.removeEventListener('touchend', up);
      grip.removeEventListener('touchcancel', up);
    };
  }, [handle, panel, active]);
}
