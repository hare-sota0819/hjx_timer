import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Pipette } from 'lucide-react';
import { colourCode, fromHsv, toHsv, type Hsv } from './utils';

// Chromium's own; Safari has none, and there the button is left out.
type Dropper = new () => { open: () => Promise<{ sRGBHex: string }> };
const EyeDropper = (window as unknown as { EyeDropper?: Dropper }).EyeDropper;
const unit = (at: number) => Math.max(0, Math.min(1, at));

/** Any colour at all, chosen as most apps have it: a field from white to the full colour and down
    to black, a strip of hues under it, and under those what the colour looks like in use, a
    dropper to take one off the screen, and a code to type. */
export function ColourPanel({
  value,
  look,
  onChange,
}: {
  value: string;
  look: ReactNode;
  /** `settled` is false while the colour is still being dragged, and true once it is let go. */
  onChange: (colour: string, settled: boolean) => void;
}) {
  // Kept as hue, strength and light: a code forgets the hue of a grey and the strength of black.
  const [at, setAt] = useState<Hsv>(() => toHsv(value)),
    [seen, setSeen] = useState(value),
    [held, setHeld] = useState(false),
    [typed, setTyped] = useState<string | null>(null);
  if (value !== seen) {
    setSeen(value);
    if (!held && fromHsv(at) !== value) setAt(toHsv(value));
  }
  const colour = fromHsv(at);
  const move = (next: Hsv, settled: boolean) => {
    setAt(next);
    setTyped(null);
    onChange(fromHsv(next), settled);
  };
  const take = (code: string) => {
    setAt(toHsv(code));
    setTyped(null);
    onChange(code, true);
  };
  /** What the field and the strip share: pressed or dragged anywhere, or moved with the arrows. */
  const slider = (
    read: (x: number, y: number) => Partial<Hsv>,
    step: (x: number, y: number, by: number) => Partial<Hsv>,
  ) => {
    const drag = (event: PointerEvent<HTMLElement>, settled: boolean) => {
      const box = event.currentTarget.getBoundingClientRect();
      move(
        {
          ...at,
          ...read(
            unit((event.clientX - box.left) / box.width),
            unit((event.clientY - box.top) / box.height),
          ),
        },
        settled,
      );
    };
    return {
      role: 'slider',
      tabIndex: 0,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setHeld(true);
        drag(event, false);
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => held && drag(event, false),
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        if (!held) return;
        setHeld(false);
        drag(event, true);
      },
      onPointerCancel: () => {
        if (!held) return;
        setHeld(false);
        move(at, true);
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const [x, y] = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, 1],
          ArrowDown: [0, -1],
        }[event.key] ?? [0, 0];
        if (!x && !y) return;
        event.preventDefault();
        move({ ...at, ...step(x, y, event.shiftKey ? 10 : 1) }, true);
      },
    };
  };
  return (
    <div className="color-own">
      <div
        className="color-field"
        style={{ backgroundColor: fromHsv({ h: at.h, s: 1, v: 1 }) }}
        aria-label="진하기와 밝기"
        aria-valuenow={Math.round(at.s * 100)}
        aria-valuetext={`진하기 ${Math.round(at.s * 100)}%, 밝기 ${Math.round(at.v * 100)}%`}
        {...slider(
          (x, y) => ({ s: x, v: 1 - y }),
          (x, y, by) => ({ s: unit(at.s + (x * by) / 100), v: unit(at.v + (y * by) / 100) }),
        )}
      >
        <i style={{ left: `${at.s * 100}%`, top: `${(1 - at.v) * 100}%`, background: colour }} />
      </div>
      <div
        className="color-hue"
        aria-label="색조"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(at.h)}
        {...slider(
          (x) => ({ h: x * 359.9 }),
          (x, y, by) => ({ h: (at.h + (x + y) * by + 360) % 360 }),
        )}
      >
        <i
          style={{ left: `${(at.h / 360) * 100}%`, background: fromHsv({ h: at.h, s: 1, v: 1 }) }}
        />
      </div>
      <div className="color-code">
        {look}
        {EyeDropper && (
          <button
            type="button"
            className="color-drop"
            aria-label="화면에서 색 고르기"
            title="화면에서 색 고르기"
            onClick={() =>
              // Turned away from, it says so by failing: the colour stays as it was.
              new EyeDropper()
                .open()
                .then(({ sRGBHex }) => take(colourCode(sRGBHex) || colour))
                .catch(() => {})
            }
          >
            <Pipette size={18} aria-hidden="true" />
          </button>
        )}
        <label>
          <span>색 코드</span>
          <input
            value={typed ?? colour}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(event) => {
              const code = colourCode(event.target.value);
              // Three digits may be the first half of six: they wait for the field to be left.
              if (code && event.target.value.replace('#', '').trim().length === 6) take(code);
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              // Enter takes the code in first; pressed again it saves the project.
              if (event.key !== 'Enter' || typed === null) return;
              event.preventDefault();
              event.currentTarget.blur();
              event.currentTarget.focus();
            }}
            onBlur={() => {
              const code = typed === null ? '' : colourCode(typed);
              if (code && code !== colour) take(code);
              setTyped(null);
            }}
          />
        </label>
      </div>
    </div>
  );
}
