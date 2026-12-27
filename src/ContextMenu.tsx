import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  Check,
  CircleCheck,
  Download,
  FolderPlus,
  LayoutTemplate,
  ListMinus,
  ListPlus,
  Pencil,
  Play,
  Plus,
  Save,
  Sunrise,
  Timer,
  Trash2,
  Undo2,
} from 'lucide-react';
import { OVERLAY, placeInWindow } from './overlay';
import { usePhone } from './phone';

// On a phone a line of a menu starts with a small picture of what it does. The first that fits
// the line's words is the one drawn.
const ICONS: [RegExp, ReactNode][] = [
  [/삭제/, <Trash2 />],
  [/보관 해제|되살리/, <ArchiveRestore />],
  [/보관/, <Archive />],
  [/완료 취소/, <Undo2 />],
  [/완료/, <CircleCheck />],
  [/바로 시작/, <Play />],
  [/큐에서 빼기/, <ListMinus />],
  [/큐에 담기|새 업무|업무 추가/, <ListPlus />],
  [/시간 계획/, <CalendarClock />],
  [/집중 기록 추가/, <Timer />],
  [/새 프로젝트/, <FolderPlus />],
  [/계획 열기|날짜 정하기/, <CalendarDays />],
  [/위로/, <ArrowUp />],
  [/아래로/, <ArrowDown />],
  [/미루기/, <Sunrise />],
  [/구성 저장/, <Save />],
  [/구성 불러오기/, <LayoutTemplate />],
  [/내보내기/, <Download />],
  [/수정|바꾸기/, <Pencil />],
  [/^새 |추가/, <Plus />],
  [/열기/, <ArrowUpRight />],
];
const picture = (label: string) => ICONS.find(([words]) => words.test(label))?.[1];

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
  const box = useRef<HTMLDivElement>(null),
    phone = usePhone();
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
      {(phone ? groups(menu.items) : [menu.items]).map((items, group) => {
        const lines = items.map((item, index) =>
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
              {phone && item.checked === undefined ? (
                <i className="menu-picture" aria-hidden="true">
                  {picture(item.label)}
                </i>
              ) : (
                <i>{item.checked ? phone ? <Check /> : '✓' : ''}</i>
              )}
              {item.label}
            </button>
          ),
        );
        // A phone draws each group between the dividing lines as a block of its own.
        return phone ? (
          <div className="menu-group" key={group}>
            {lines}
          </div>
        ) : (
          lines
        );
      })}
    </div>
  );
}

/** The entries between dividing lines, each run as its own list. */
function groups(items: MenuEntry[]) {
  const out: MenuEntry[][] = [[]];
  for (const item of items) item === null ? out.push([]) : out.at(-1)!.push(item);
  return out.filter((group) => group.length);
}
