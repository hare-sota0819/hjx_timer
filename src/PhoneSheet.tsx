import { useEffect, useRef, useState, type ReactNode } from 'react';
import { overlayOpen } from './overlay';
import { usePullDown } from './phone';

/**
 * A panel that comes up from the bottom of a phone, over what was being looked at. It goes away
 * by its handle pulled down, by a tap outside it, or by Escape.
 */
export default function PhoneSheet({
  label,
  onClose,
  className = '',
  children,
}: {
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null),
    handle = useRef<HTMLButtonElement>(null);
  // Leaving takes a moment: the sheet slides out before it is taken away.
  const [leaving, setLeaving] = useState(false),
    done = useRef(onClose);
  done.current = onClose;
  const close = () => setLeaving(true);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => done.current(), 200);
    return () => clearTimeout(timer);
  }, [leaving]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !overlayOpen() && !document.querySelector('.modal-backdrop'))
        close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  usePullDown(handle, panel, close);
  return (
    <div
      className={`sheet-backdrop${leaving ? ' leaving' : ''}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={panel}
        className={`sheet ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <button ref={handle} className="sheet-grab" aria-label="닫기" onClick={close}>
          <i />
        </button>
        {children}
      </div>
    </div>
  );
}
