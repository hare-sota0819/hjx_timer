import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { OVERLAY, placeInWindow } from './overlay';

/** One line of a menu. `null` draws a dividing line; `heading` names the group below it. */
export type MenuEntry =
  | {
      label: string;
      onSelect: () => void;
      disabled?: boolean;
      /** Draws a tick, for choices where one of several is in force. */
      checked?: boolean;
      /** Deletes something: drawn in red. */
      danger?: boolean;
    }
  | { heading: string }
  | null;
export type MenuState = { x: number; y: number; label: string; items: MenuEntry[] };

/** Where a menu opens for a right-click, or under the element when it was asked for by keyboard. */
export function menuPoint(event: MouseEvent) {
  if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: rect.left + 24, y: rect.bottom };
}

export default function ContextMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = box.current;
    if (!panel) return;
    const before = document.activeElement as HTMLElement | null;
    panel.showPopover?.();
    const at = placeInWindow(
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { left: menu.x, top: menu.y },
    );
    panel.style.left = `${at.left}px`;
    panel.style.top = `${at.top}px`;
    panel.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const outside = (event: Event) => {
      if (!panel.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      // Back to where the keyboard was, unless something else has taken the focus meanwhile.
      if (!document.activeElement || document.activeElement === document.body) before?.focus?.();
    };
  }, [menu]);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const buttons = [
      ...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') || []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'ArrowDown'
        ? buttons[(at + 1) % buttons.length]
        : event.key === 'ArrowUp'
          ? buttons[(at - 1 + buttons.length) % buttons.length]
          : event.key === 'Home'
            ? buttons[0]
            : event.key === 'End'
              ? buttons.at(-1)
              : null;
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  return (
    <div
      ref={box}
      popover="manual"
      className="context-menu"
      role="menu"
      aria-label={menu.label}
      onKeyDown={keys}
      onContextMenu={(event) => event.preventDefault()}
      {...{ [OVERLAY]: '' }}
    >
      {/* A phone's menu comes up as a sheet, away from what it is for: it says what that is. */}
      <p className="menu-title" aria-hidden="true">
        {menu.label}
      </p>
      {menu.items.map((item, index) =>
        item === null ? (
          <hr key={index} />
        ) : 'heading' in item ? (
          <small key={index}>{item.heading}</small>
        ) : (
          <button
            type="button"
            key={index}
            className={item.danger ? 'danger' : undefined}
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={() => {
              close();
              item.onSelect();
            }}
          >
            <i>{item.checked ? '✓' : ''}</i>
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}
