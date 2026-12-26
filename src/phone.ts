import { useEffect, useState } from 'react';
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
    fired = false;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  document.addEventListener(
    'touchstart',
    (event) => {
      cancel();
      fired = false;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0],
        target = event.target as Element | null;
      // Text being edited keeps the system's own press-and-hold.
      if (!target || target.closest('input, textarea, select, [contenteditable]')) return;
      start = { x: touch.clientX, y: touch.clientY };
      timer = window.setTimeout(() => {
        fired = true;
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
      if (!fired) return;
      fired = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
