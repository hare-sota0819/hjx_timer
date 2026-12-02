import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { OVERLAY, placeInWindow } from './overlay';
import { dayKey, daysBetween, fromDay } from './utils';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (value: number) => String(value).padStart(2, '0');
function shift(key: string, days: number) {
  const date = fromDay(key);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}
/** The same day some months away, or that month's last day when it is shorter. */
function shiftMonth(key: string, months: number) {
  const date = fromDay(key),
    day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  return dayKey(date);
}
/** "12.05 (토)", with the year in front when it is not this one. */
export function dayText(key: string) {
  const date = fromDay(key),
    year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}.`;
  return `${year}${pad(date.getMonth() + 1)}.${pad(date.getDate())} (${WEEKDAYS[date.getDay()]})`;
}
const spoken = (key: string) => {
  const date = fromDay(key);
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 ${WEEKDAYS[date.getDay()]}요일`;
};
/** "12.31", "2027-1-5", "20270105": a date as it is typed. '' when it is not a real day. */
function parseDay(text: string) {
  const compact = /^\d{8}$/.test(text.trim())
    ? [text.trim().slice(0, 4), text.trim().slice(4, 6), text.trim().slice(6)]
    : text.split(/\D+/).filter(Boolean);
  if (compact.length < 2 || compact.length > 3) return '';
  const parts = compact.map(Number),
    [y, m, d] = parts.length === 3 ? parts : [new Date().getFullYear(), ...parts],
    year = y < 100 ? 2000 + y : y,
    date = new Date(year, m - 1, d);
  return year >= 1970 &&
    year <= 9999 &&
    date.getFullYear() === year &&
    date.getMonth() === m - 1 &&
    date.getDate() === d
    ? dayKey(date)
    : '';
}

export type Period = { start: string; end: string };
type Slot = 'start' | 'end';
type Common = {
  /** What the field is for; read out with its value. */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Shown inside the field in place of the chosen date, e.g. a heading that opens the calendar. */
  children?: ReactNode;
};

/** One day, picked from a calendar. */
export function DateField({
  value,
  onChange,
  required = true,
  ...common
}: Common & { value: string; onChange: (value: string) => void; required?: boolean }) {
  return (
    <Picker
      {...common}
      range={false}
      period={{ start: '', end: value }}
      primary="end"
      names={{ start: '', end: '' }}
      required={required}
      onChange={(next) => onChange(next.end)}
    />
  );
}
/**
 * One day or a stretch of days. `primary` is the date a plain click sets and the one that stands
 * alone; the other is optional and is reached by pressing its name, or by dragging across days.
 */
export function PeriodField({
  period,
  onChange,
  primary,
  names,
  required = false,
  ...common
}: Common & {
  period: Period;
  onChange: (period: Period) => void;
  primary: Slot;
  names: Period;
  required?: boolean;
}) {
  return (
    <Picker
      {...common}
      range
      period={period}
      primary={primary}
      names={names}
      required={required}
      onChange={onChange}
    />
  );
}

function Picker({
  label,
  placeholder = '날짜 선택',
  disabled = false,
  className = '',
  children,
  range,
  period,
  primary,
  names,
  required,
  onChange,
}: Common & {
  range: boolean;
  period: Period;
  primary: Slot;
  names: Period;
  /** The primary date cannot be taken away. */
  required: boolean;
  onChange: (period: Period) => void;
}) {
  const { start, end } = period;
  const today = dayKey(new Date());
  const [open, setOpen] = useState(false),
    // The day the keyboard is on. The month shown is always this day's month.
    [cursor, setCursor] = useState(today),
    // Which of the two dates a click sets.
    [slot, setSlot] = useState<Slot>(primary),
    [drag, setDrag] = useState<{ from: string; to: string } | null>(null),
    [typed, setTyped] = useState(''),
    [mistyped, setMistyped] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    box = useRef<HTMLDivElement>(null),
    focusGrid = useRef(false);

  const show = () => {
    if (disabled) return;
    setSlot(primary);
    setCursor(period[primary] || start || end || today);
    setTyped('');
    setMistyped(false);
    focusGrid.current = true;
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    setDrag(null);
    if (refocus) trigger.current?.focus();
  };
  // The earlier day is always the start. A stretch of one day is just that day.
  const set = (next: Period) => {
    let { start: a, end: b } = next;
    if (a && b && a > b) [a, b] = [b, a];
    if (a && b && a === b) {
      if (primary === 'end') a = '';
      else b = '';
    }
    if (primary === 'start' && !a && b) [a, b] = [b, ''];
    onChange({ start: a, end: b });
    return { start: a, end: b };
  };
  const pick = (day: string) => {
    setCursor(day);
    if (!range) {
      onChange({ start: '', end: day });
      close();
      return;
    }
    const next = set({ start, end, [slot]: day });
    // The optional date was set first: the one that matters is still missing, so it comes next.
    if (slot !== primary && !next[primary]) setSlot(primary);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const panel = box.current,
      anchor = trigger.current;
    if (!panel || !anchor) return;
    panel.showPopover?.();
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const at = placeInWindow(
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { left: rect.left, top: rect.top, bottom: rect.bottom },
      );
      panel.style.left = `${at.left}px`;
      panel.style.top = `${at.top}px`;
    };
    place();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.contains(target) && !anchor.contains(target)) close(false);
    };
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open || !focusGrid.current) return;
    focusGrid.current = false;
    box.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [open, cursor]);
  // Dragging from one day to another sets both ends at once.
  useEffect(() => {
    if (!drag) return;
    const up = () => {
      setDrag(null);
      if (drag.from === drag.to) return;
      const [a, b] = drag.from < drag.to ? [drag.from, drag.to] : [drag.to, drag.from];
      set({ start: a, end: b });
      setCursor(b);
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, [drag]);

  const text = !range
    ? end && dayText(end)
    : start && end
      ? `${dayText(start)} ~ ${dayText(end)} · ${daysBetween(start, end) + 1}일`
      : end
        ? dayText(end)
        : start
          ? primary === 'start'
            ? dayText(start)
            : `${dayText(start)}부터`
          : '';
  // What is drawn as chosen: the stretch being dragged out, or the saved one.
  const [from, to] = drag
    ? drag.from < drag.to
      ? [drag.from, drag.to]
      : [drag.to, drag.from]
    : range
      ? [start || end, end || start]
      : [end, end];
  const first = fromDay(`${cursor.slice(0, 7)}-01`),
    gridStart = shift(dayKey(first), -first.getDay());
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const next = step
      ? shift(cursor, step)
      : event.key === 'PageUp'
        ? shiftMonth(cursor, event.shiftKey ? -12 : -1)
        : event.key === 'PageDown'
          ? shiftMonth(cursor, event.shiftKey ? 12 : 1)
          : event.key === 'Home'
            ? shift(cursor, -fromDay(cursor).getDay())
            : event.key === 'End'
              ? shift(cursor, 6 - fromDay(cursor).getDay())
              : '';
    if (!next) return;
    event.preventDefault();
    focusGrid.current = true;
    setCursor(next);
  };
  const removable = (name: Slot) => !!period[name] && !(required && name === primary);

  return (
    <span
      className="date-field-wrap"
      onKeyDown={(event) => {
        // Escape closes the calendar only; the dialog underneath stays.
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close();
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !event.currentTarget.contains(next)) close(false);
      }}
    >
      <button
        type="button"
        ref={trigger}
        className={`date-field ${className}${text ? '' : ' empty'}`}
        aria-label={text ? `${label}: ${text}` : label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            show();
          }
        }}
      >
        {children ?? (
          <>
            <CalendarDays size={14} />
            <span>{text || placeholder}</span>
          </>
        )}
      </button>
      {open && (
        <div
          ref={box}
          popover="manual"
          className="calendar"
          role="dialog"
          aria-label={`${label} 달력`}
          {...{ [OVERLAY]: '' }}
        >
          {range && (
            <div className="period-slots">
              {(['start', 'end'] as Slot[]).map((name) => (
                <div key={name} className={`period-slot${slot === name ? ' active' : ''}`}>
                  <button
                    type="button"
                    aria-pressed={slot === name}
                    aria-label={`${names[name]} ${period[name] ? dayText(period[name]) : '없음'}`}
                    onClick={() => {
                      setSlot(name);
                      if (period[name]) setCursor(period[name]);
                    }}
                  >
                    <small>{names[name]}</small>
                    <b>{period[name] ? dayText(period[name]) : '없음'}</b>
                  </button>
                  {removable(name) && (
                    <button
                      type="button"
                      className="slot-clear"
                      aria-label={`${names[name]} 지우기`}
                      onClick={() => set({ start, end, [name]: '' })}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="calendar-head">
            <button
              type="button"
              aria-label="이전 달"
              onClick={() => setCursor(shiftMonth(cursor, -1))}
            >
              <ChevronLeft size={14} />
            </button>
            <b aria-live="polite">
              {first.getFullYear()}년 {first.getMonth() + 1}월
            </b>
            <button
              type="button"
              aria-label="다음 달"
              onClick={() => setCursor(shiftMonth(cursor, 1))}
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="calendar-grid" onKeyDown={keys}>
            {WEEKDAYS.map((name) => (
              <span key={name}>{name}</span>
            ))}
            {Array.from({ length: 42 }, (_, index) => {
              const day = shift(gridStart, index),
                picked = !!from && (day === from || day === to),
                between = !!from && day > from && day < to;
              return (
                <button
                  type="button"
                  key={day}
                  data-day={day}
                  tabIndex={day === cursor ? 0 : -1}
                  aria-label={spoken(day)}
                  aria-pressed={picked}
                  aria-current={day === today ? 'date' : undefined}
                  className={`${day.slice(0, 7) === cursor.slice(0, 7) ? '' : 'outside'}${picked ? ' picked' : ''}${between ? ' between' : ''}`}
                  onPointerDown={(event) => {
                    if (range && event.button === 0 && event.pointerType === 'mouse')
                      setDrag({ from: day, to: day });
                  }}
                  onPointerEnter={(event) => {
                    if (!drag) return;
                    // The button was let go outside the window: there is no drag any more.
                    if (!(event.buttons & 1)) setDrag(null);
                    else if (drag.to !== day) setDrag({ ...drag, to: day });
                  }}
                  onClick={() => pick(day)}
                >
                  {Number(day.slice(8))}
                </button>
              );
            })}
          </div>
          {range && (
            <p className="calendar-hint">누르면 {names[slot]}, 끌면 기간이 한 번에 정해져요.</p>
          )}
          <input
            className="calendar-type"
            aria-label="날짜 직접 입력"
            aria-invalid={mistyped}
            placeholder="직접 입력: 12.31 또는 2027.1.5 (Enter)"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setMistyped(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // Enter here chooses the date; it must not save the form around the field.
              event.preventDefault();
              if (event.nativeEvent.isComposing) return;
              const day = parseDay(typed);
              if (!day) {
                setMistyped(true);
                return;
              }
              setTyped('');
              pick(day);
            }}
          />
          <div className="calendar-foot">
            {(range ? !required && !!(start || end) : !required && !!end) && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onChange({ start: '', end: '' });
                  if (!range) close();
                }}
              >
                지우기
              </button>
            )}
            <button type="button" className="text-button" onClick={() => pick(today)}>
              오늘
            </button>
            {range && (
              <button type="button" className="secondary calendar-done" onClick={() => close()}>
                완료
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
