import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { OVERLAY } from './overlay';
import { usePhone, usePullDown } from './phone';
import { dayKey, fromDay } from './utils';

/**
 * Fields for choosing a day, a time or one of a list. In the desktop window they are the system's
 * own controls, as before. On a phone each is a row that says what is chosen and opens a sheet to
 * choose in: a month to tap a day on, wheels for the time, a list with a tick.
 */

const pad = (value: number) => String(value).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

/** 12월 27일 (일), with the year when it is not this one. */
export function dayText(day: string) {
  const date = fromDay(day);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}년 `;
  return `${year}${date.getMonth() + 1}월 ${date.getDate()}일 (${WEEK[date.getDay()]})`;
}
/** A time of day the way the rest of the app writes it: 15:05, on the 24-hour clock. */
export function clockText(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return '';
  return `${pad(hour)}:${pad(minute)}`;
}
const shift = (day: string, days: number) => {
  const date = fromDay(day);
  date.setDate(date.getDate() + days);
  return dayKey(date);
};
/** Today and the days next to it are called by name. */
function near(day: string) {
  const today = dayKey(new Date());
  return day === today
    ? '오늘'
    : day === shift(today, 1)
      ? '내일'
      : day === shift(today, -1)
        ? '어제'
        : '';
}

/* ---- The sheet a choice is made in ---- */
function PickSheet({
  title,
  onClose,
  onClear,
  children,
}: {
  title: string;
  onClose: () => void;
  onClear?: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null),
    handle = useRef<HTMLButtonElement>(null);
  // It slides out before it is taken away; what to do then is kept for after.
  const [leaving, setLeaving] = useState(false),
    then = useRef(onClose),
    shut = useRef(onClose);
  shut.current = onClose;
  const leave = (after: () => void) => {
    then.current = after;
    setLeaving(true);
  };
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => then.current(), 180);
    return () => clearTimeout(timer);
  }, [leaving]);
  useEffect(() => {
    // Escape closes this sheet and nothing under it.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      leave(() => shut.current());
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, []);
  usePullDown(handle, panel, () => leave(() => shut.current()));
  return createPortal(
    <div
      className={`sheet-backdrop pick-backdrop${leaving ? ' leaving' : ''}`}
      {...{ [OVERLAY]: '' }}
      onClick={(event) => {
        if (event.target === event.currentTarget) leave(onClose);
      }}
    >
      <div
        ref={panel}
        className="sheet pick-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <button
          type="button"
          ref={handle}
          className="sheet-grab"
          aria-label="닫기"
          onClick={() => leave(onClose)}
        >
          <i />
        </button>
        <header className="pick-head">
          <h2>{title}</h2>
          {onClear && (
            <button type="button" className="pick-clear" onClick={() => leave(onClear)}>
              지우기
            </button>
          )}
          <button
            type="button"
            className="pick-x"
            aria-label={`${title} 닫기`}
            onClick={() => leave(onClose)}
          >
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.querySelector('.desktop-app') ?? document.body,
  );
}

/* ---- A month to tap a day on ---- */
function Month({
  value,
  min,
  max,
  onPick,
}: {
  value: string;
  min?: string;
  max?: string;
  onPick: (day: string) => void;
}) {
  const today = dayKey(new Date());
  const [shown, setShown] = useState(() => {
    const date = fromDay(value || today);
    return { year: date.getFullYear(), month: date.getMonth() };
  });
  const lead = new Date(shown.year, shown.month, 1).getDay(),
    count = new Date(shown.year, shown.month + 1, 0).getDate();
  const turn = (by: number) => {
    const date = new Date(shown.year, shown.month + by, 1);
    setShown({ year: date.getFullYear(), month: date.getMonth() });
  };
  return (
    <div className="cal">
      <div className="cal-head">
        <b>
          {shown.year}년 {shown.month + 1}월
        </b>
        <button type="button" aria-label="이전 달" onClick={() => turn(-1)}>
          <ChevronLeft size={22} />
        </button>
        <button type="button" aria-label="다음 달" onClick={() => turn(1)}>
          <ChevronRight size={22} />
        </button>
      </div>
      <div className="cal-week" aria-hidden="true">
        {WEEK.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div className="cal-grid">
        {Array.from({ length: lead }, (_, index) => (
          <i key={`lead${index}`} />
        ))}
        {Array.from({ length: count }, (_, index) => {
          const day = dayKey(new Date(shown.year, shown.month, index + 1));
          return (
            <button
              type="button"
              key={day}
              className={`${day === value ? 'on' : ''}${day === today ? ' today' : ''}`}
              aria-label={dayText(day)}
              aria-pressed={day === value}
              disabled={(!!min && day < min) || (!!max && day > max)}
              onClick={() => onPick(day)}
            >
              <b>{index + 1}</b>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---- Wheels ---- */
const ROW = 40;
function Wheel({
  label,
  items,
  index,
  onIndex,
  shown,
  className = '',
}: {
  label: string;
  items: string[];
  index: number;
  onIndex: (index: number) => void;
  /** What a row says; the one under the band can say more. */
  shown?: (item: string, under: boolean) => ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null),
    timer = useRef(0);
  // Which row is under the band right now, while the wheel is still turning.
  const [under, setUnder] = useState(index);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = index * ROW;
    // Only where it starts: after that the finger moves it.
  }, []);
  const turned = () => {
    const at = Math.round((box.current?.scrollTop ?? 0) / ROW),
      next = Math.max(0, Math.min(items.length - 1, at));
    setUnder(next);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (next !== index) onIndex(next);
    }, 90);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const go = (to: number) => box.current?.scrollTo({ top: to * ROW, behavior: 'smooth' });
  return (
    <div
      className={`wheel ${className}`}
      ref={box}
      role="listbox"
      aria-label={label}
      tabIndex={0}
      onScroll={turned}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') go(Math.min(items.length - 1, under + 1));
        else if (event.key === 'ArrowUp') go(Math.max(0, under - 1));
        else return;
        event.preventDefault();
      }}
    >
      {items.map((item, at) => (
        <button
          type="button"
          key={item}
          role="option"
          tabIndex={-1}
          aria-selected={at === under}
          className={at === under ? 'on' : ''}
          onClick={() => go(at)}
        >
          {shown ? shown(item, at === under) : item}
        </button>
      ))}
    </div>
  );
}
/** The hour and the minute. `step` is how many minutes apart the choices are. */
function Clock({
  value,
  step,
  onChange,
}: {
  value: string;
  step: number;
  onChange: (time: string) => void;
}) {
  const [hour, minute] = value.split(':').map(Number);
  // The minutes offered, and the one already set even when it falls between them.
  const [minutes] = useState(() =>
    [...new Set([...Array.from({ length: 60 / step }, (_, index) => index * step), minute])].sort(
      (a, b) => a - b,
    ),
  );
  const set = (h: number, m: number) => onChange(`${pad(h)}:${pad(m)}`);
  return (
    <div className="wheels clock">
      <Wheel
        label="시"
        items={Array.from({ length: 24 }, (_, index) => pad(index))}
        index={hour}
        onIndex={(index) => set(index, minute)}
      />
      <b aria-hidden="true">:</b>
      <Wheel
        label="분"
        items={minutes.map(pad)}
        index={Math.max(0, minutes.indexOf(minute))}
        onIndex={(index) => set(hour, minutes[index])}
      />
    </div>
  );
}
/**
 * When something starts, on one wheel: every five minutes of the day, and under the band the
 * whole stretch it would take, start to end.
 */
export function StartWheel({
  label,
  value,
  minutes,
  onChange,
}: {
  label: string;
  value: string;
  /** How long it runs, for the end shown beside the start. */
  minutes: number;
  onChange: (time: string) => void;
}) {
  const [times] = useState(() =>
    [
      ...new Set([
        ...Array.from(
          { length: 288 },
          (_, index) => `${pad(Math.floor(index / 12))}:${pad((index % 12) * 5)}`,
        ),
        value,
      ]),
    ].sort(),
  );
  const end = (time: string) => {
    const [hour, minute] = time.split(':').map(Number),
      total = (hour * 60 + minute + minutes) % 1440;
    return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
  };
  const range = (time: string) => `${clockText(time)} – ${clockText(end(time))}`;
  return (
    <div className="wheels">
      <Wheel
        className="range"
        label={label}
        items={times}
        index={Math.max(0, times.indexOf(value))}
        onIndex={(index) => onChange(times[index])}
        shown={(time, under) => (under ? range(time) : clockText(time))}
      />
    </div>
  );
}

/* ---- The row, or in the desktop window the labelled control ---- */
type Labels = {
  /** What the field is called, on the row and above the desktop control. */
  label: ReactNode;
  /** A few grey words after the label in the desktop window. */
  hint?: ReactNode;
  /** Drawn at the start of the row on a phone. */
  icon?: ReactNode;
  /** The sheet's title, and how a screen reader names the row. */
  title: string;
  disabled?: boolean;
};
function Row({
  labels,
  shown,
  none,
  open,
}: {
  labels: Labels;
  shown: ReactNode;
  none?: boolean;
  open: () => void;
}) {
  return (
    <button
      type="button"
      className="field-row"
      aria-label={labels.title}
      disabled={labels.disabled}
      onClick={open}
    >
      {labels.icon && (
        <i className="field-row-icon" aria-hidden="true">
          {labels.icon}
        </i>
      )}
      <span className="field-row-label">{labels.label}</span>
      <span className={`field-row-value${none ? ' none' : ''}`}>{shown}</span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}
const Above = ({ labels }: { labels: Labels }) => (
  <span>
    {labels.label}
    {labels.hint ? <> {<small>{labels.hint}</small>}</> : null}
  </span>
);

/** The sheet a day is picked in: days named outright, then a month. */
export function DaySheet({
  title,
  value,
  min,
  max,
  onPick,
  onClose,
  onClear,
}: {
  title: string;
  value: string;
  min?: string;
  max?: string;
  onPick: (day: string) => void;
  onClose: () => void;
  onClear?: () => void;
}) {
  const today = dayKey(new Date());
  const quick = [
    ['오늘', today],
    ['내일', shift(today, 1)],
    ['다음 주', shift(today, 7)],
  ].filter(([, day]) => (!min || day >= min) && (!max || day <= max));
  return (
    <PickSheet title={title} onClose={onClose} onClear={onClear}>
      {quick.length > 0 && (
        <div className="pick-quick">
          {quick.map(([word, day]) => (
            <button
              type="button"
              key={word}
              aria-pressed={day === value}
              onClick={() => onPick(day)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      <Month value={value} min={min} max={max} onPick={onPick} />
    </PickSheet>
  );
}

/**
 * A day where the row is drawn by whoever uses it: only the control. In the desktop window the
 * system's own; on a phone a button that says the day and opens the month.
 */
export function DateField({
  title,
  value,
  onChange,
  min,
  max,
  required,
  disabled,
}: {
  /** Its accessible name, and the sheet's title on a phone. */
  title: string;
  value: string;
  onChange: (day: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const phone = usePhone(),
    [open, setOpen] = useState(false);
  if (!phone)
    return (
      <input
        type="date"
        aria-label={title}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  const pick = (day: string) => {
    onChange(day);
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        className={`pick${value ? '' : ' none'}`}
        aria-label={title}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span>{value ? dayText(value) : '없음'}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      {open && (
        <DaySheet
          title={title}
          value={value}
          min={min}
          max={max}
          onPick={pick}
          onClose={() => setOpen(false)}
          onClear={value && !required ? () => pick('') : undefined}
        />
      )}
    </>
  );
}

/** A day. Empty means none chosen, unless it is required. */
export function DateRow({
  value,
  onChange,
  required,
  min,
  max,
  empty = '없음',
  name,
  ...labels
}: Labels & {
  value: string;
  onChange: (day: string) => void;
  required?: boolean;
  min?: string;
  max?: string;
  /** What the row says with no day chosen. */
  empty?: string;
  /** The desktop control's accessible name, when the label is not enough. */
  name?: string;
}) {
  const phone = usePhone(),
    [open, setOpen] = useState(false);
  if (!phone)
    return (
      <label className="field">
        <Above labels={labels} />
        <input
          type="date"
          aria-label={name}
          required={required}
          disabled={labels.disabled}
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    );
  const pick = (day: string) => {
    onChange(day);
    setOpen(false);
  };
  return (
    <>
      <Row
        labels={labels}
        none={!value}
        shown={
          value ? (
            <>
              {near(value) && <em>{near(value)}</em>}
              {dayText(value)}
            </>
          ) : (
            empty
          )
        }
        open={() => setOpen(true)}
      />
      {open && (
        <DaySheet
          title={labels.title}
          value={value}
          min={min}
          max={max}
          onPick={pick}
          onClose={() => setOpen(false)}
          onClear={value && !required ? () => pick('') : undefined}
        />
      )}
    </>
  );
}

/** A day and a time together, as YYYY-MM-DDTHH:MM. */
export function DateTimeRow({
  value,
  onChange,
  required,
  min,
  max,
  ...labels
}: Labels & {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  min?: string;
  max?: string;
}) {
  const phone = usePhone(),
    [open, setOpen] = useState(false);
  if (!phone)
    return (
      <label className="field">
        <Above labels={labels} />
        <input
          type="datetime-local"
          required={required}
          disabled={labels.disabled}
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    );
  const now = new Date();
  const [day = '', time = ''] = value.split('T');
  const said = (
    <>
      {near(day) && <em>{near(day)}</em>}
      {dayText(day)} {clockText(time)}
    </>
  );
  return (
    <>
      <Row
        labels={labels}
        none={!day || !time}
        shown={day && time ? said : '없음'}
        open={() => {
          if (!day || !time)
            onChange(`${dayKey(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`);
          setOpen(true);
        }}
      />
      {open && day && time && (
        <PickSheet title={labels.title} onClose={() => setOpen(false)}>
          <p className="pick-now num">{said}</p>
          <Month
            value={day}
            min={min?.slice(0, 10)}
            max={max?.slice(0, 10)}
            onPick={(next) => onChange(`${next}T${time}`)}
          />
          <Clock value={time} step={1} onChange={(next) => onChange(`${day}T${next}`)} />
        </PickSheet>
      )}
    </>
  );
}

export type Option = {
  value: string;
  label: string;
  /** A heading the option stands under. */
  group?: string;
  /** A project's colour, drawn as a dot before it. */
  color?: string;
  /** Grey words after it. */
  note?: string;
};
/** The desktop control for a list of options, grouped where they name a group. */
function Select({
  options,
  value,
  onChange,
  name,
  required,
  disabled,
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const groups = [...new Set(options.map((option) => option.group || ''))];
  const item = (option: Option) => (
    <option key={option.value} value={option.value}>
      {option.label}
      {option.note ? ` · ${option.note}` : ''}
    </option>
  );
  return (
    <select
      aria-label={name}
      required={required}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {groups.map((group) =>
        group ? (
          <optgroup key={group} label={group}>
            {options.filter((option) => option.group === group).map(item)}
          </optgroup>
        ) : (
          options.filter((option) => !option.group).map(item)
        ),
      )}
    </select>
  );
}
function List({
  options,
  value,
  onPick,
}: {
  options: Option[];
  value: string;
  onPick: (value: string) => void;
}) {
  const groups = [...new Set(options.map((option) => option.group || ''))];
  const on = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => on.current?.scrollIntoView({ block: 'center' }), []);
  return (
    <div className="pick-list">
      {groups.map((group) => (
        <section key={group}>
          {group && <h3>{group}</h3>}
          {options
            .filter((option) => (option.group || '') === group)
            .map((option) => (
              <button
                type="button"
                key={option.value}
                ref={option.value === value ? on : undefined}
                aria-pressed={option.value === value}
                onClick={() => onPick(option.value)}
              >
                {option.color && <i className="dot" style={{ background: option.color }} />}
                <span>{option.label}</span>
                {option.note && <small>{option.note}</small>}
                {option.value === value && <Check size={20} aria-hidden="true" />}
              </button>
            ))}
        </section>
      ))}
    </div>
  );
}

/** One of a list. */
export function ChoiceRow({
  options,
  value,
  onChange,
  required,
  empty = '없음',
  name,
  ...labels
}: Labels & {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  empty?: string;
  name?: string;
}) {
  const phone = usePhone(),
    [open, setOpen] = useState(false);
  if (!phone)
    return (
      <label className="field">
        <Above labels={labels} />
        <Select
          options={options}
          value={value}
          onChange={onChange}
          name={name}
          required={required}
          disabled={labels.disabled}
        />
      </label>
    );
  const chosen = options.find((option) => option.value === value);
  return (
    <>
      <Row
        labels={labels}
        none={!chosen}
        shown={
          chosen ? (
            <>
              {chosen.color && <i className="dot" style={{ background: chosen.color }} />}
              {chosen.label}
            </>
          ) : (
            empty
          )
        }
        open={() => setOpen(true)}
      />
      {open && (
        <PickSheet title={labels.title} onClose={() => setOpen(false)}>
          <List
            options={options}
            value={value}
            onPick={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </PickSheet>
      )}
    </>
  );
}

/**
 * One of a list where the row is drawn by whoever uses it (a settings line, a toolbar): only the
 * control. In the desktop window it is the system's own; on a phone a button that opens the list.
 */
export function Choice({
  options,
  value,
  onChange,
  title,
  disabled,
  required,
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  /** Its accessible name, and the sheet's title on a phone. */
  title: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const phone = usePhone(),
    [open, setOpen] = useState(false);
  if (!phone)
    return (
      <Select
        options={options}
        value={value}
        onChange={onChange}
        name={title}
        required={required}
        disabled={disabled}
      />
    );
  const chosen = options.find((option) => option.value === value);
  return (
    <>
      <button
        type="button"
        className="pick"
        aria-label={title}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span>{chosen?.label ?? '없음'}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      {open && (
        <PickSheet title={title} onClose={() => setOpen(false)}>
          <List
            options={options}
            value={value}
            onPick={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </PickSheet>
      )}
    </>
  );
}

/** A few choices on one track, pressed in place: lengths of time, for one. */
export function Segments({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="pick-track" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
