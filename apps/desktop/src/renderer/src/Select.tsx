import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronIcon } from './Icons';

export interface SelectOption {
  value: string;
  label: string;
}

interface Props {
  value: string;
  options: SelectOption[];
  onChange(value: string): void;
  disabled?: boolean;
  /** Id of the visible label, read out together with the current value. */
  labelledBy?: string;
  className?: string;
}

const GAP = 4;
const MARGIN = 12;

/**
 * A select in the app's own style (the native popup follows the OS, not the theme).
 * Keyboard as in a native select: arrows, Home/End, type-ahead, Enter/Space, Escape.
 * The list is rendered into <body> with fixed positioning so scrolling panels never clip it.
 */
export function Select({ value, options, onChange, disabled, labelledBy, className }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<CSSProperties>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });

  const selected = Math.max(0, options.findIndex((o) => o.value === value));
  const current = options[selected];

  const show = () => {
    if (disabled || options.length === 0) return;
    setActive(selected);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const choose = (i: number) => {
    const o = options[i];
    if (o && o.value !== value) onChange(o.value);
    close();
  };

  // Place the list under the trigger, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !trigger.current || !list.current) return;
    const r = trigger.current.getBoundingClientRect();
    const h = list.current.scrollHeight;
    const below = window.innerHeight - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    const up = below < Math.min(h, 240) && above > below;
    const room = up ? above : below;
    const width = Math.max(r.width, 180);
    const left = Math.min(r.left, window.innerWidth - width - MARGIN);
    setPos({
      left,
      minWidth: width,
      maxWidth: window.innerWidth - left - MARGIN,
      maxHeight: Math.max(120, room),
      ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
    });
  }, [open]);

  // Close on a click elsewhere, or when the page scrolls or the window resizes under it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!trigger.current?.contains(t) && !list.current?.contains(t)) close(false);
    };
    const onMove = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) close(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const typeAhead = (key: string) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 700 ? key : t.text + key;
    t.at = now;
    const q = t.text.toLowerCase();
    const from = open ? active : selected;
    const order = options.map((_, i) => (from + (t.text.length === 1 ? 1 : 0) + i) % options.length);
    const hit = order.find((i) => options[i]?.label.toLowerCase().startsWith(q));
    const o = hit === undefined ? undefined : options[hit];
    if (hit === undefined || !o) return;
    if (open) setActive(hit);
    else if (o.value !== value) onChange(o.value);
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        typeAhead(e.key);
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((a) => Math.min(last, a + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
        break;
      case 'Home':
      case 'PageUp':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
      case 'PageDown':
        e.preventDefault();
        setActive(last);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        // Close only the list, not the dialog around it.
        e.preventDefault();
        e.stopPropagation();
        close();
        break;
      case 'Tab':
        close(false);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typeAhead(e.key);
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`select${className ? ` ${className}` : ''}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-labelledby={labelledBy ? `${labelledBy} ${id}-value` : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKey}
      >
        <span id={`${id}-value`} className="select-value">{current?.label ?? ''}</span>
        <ChevronIcon />
      </button>
      {open &&
        createPortal(
          <div ref={list} id={`${id}-list`} role="listbox" className="select-list" style={pos} aria-labelledby={labelledBy}>
            {options.map((o, i) => (
              <div
                key={o.value}
                id={`${id}-${i}`}
                data-i={i}
                role="option"
                aria-selected={i === selected}
                className={`select-opt${i === active ? ' active' : ''}`}
                title={o.label}
                onMouseMove={() => active !== i && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(i)}
              >
                <span className="check">{i === selected && <CheckIcon />}</span>
                <span className="label">{o.label}</span>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
