import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pause,
  Play,
} from 'lucide-react';

function cx(...items: (string | false | null | undefined)[]): string {
  return items.filter(Boolean).join(' ');
}

interface FloatingOptions {
  estimateHeight?: number;
  minWidth?: number;
}

/**
 * Shared positioning for custom controls. Menus are rendered in a portal so
 * they are not clipped by cards, modals or scroll containers, and are placed
 * above the trigger when there is not enough room below.
 */
function useFloatingMenu<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  options: FloatingOptions = {},
) {
  const triggerRef = useRef<T | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [style, setStyle] = useState<CSSProperties>({});
  const estimate = options.estimateHeight ?? 300;
  const minWidth = options.minWidth ?? 168;

  const position = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(Math.max(rect.width, minWidth), viewportWidth - 16);
    const left = Math.min(Math.max(8, rect.left), viewportWidth - width - 8);
    const below = viewportHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const wanted = Math.min(estimate, viewportHeight - 16);
    const openUp = below < Math.min(wanted, 180) && above > below;
    if (openUp) {
      setStyle({
        position: 'fixed', zIndex: 240, left, width,
        bottom: viewportHeight - rect.top + 6,
        maxHeight: Math.max(96, Math.min(wanted, above - 6)),
      });
    } else {
      setStyle({
        position: 'fixed', zIndex: 240, left, width,
        top: rect.bottom + 6,
        maxHeight: Math.max(96, Math.min(wanted, below - 6)),
      });
    }
  }, [estimate, minWidth]);

  useLayoutEffect(() => {
    if (open) position();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeRef.current();
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      closeRef.current();
    };
    const onResize = () => closeRef.current();
    window.addEventListener('mousedown', onPointer, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onPointer, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  return { triggerRef, menuRef, style };
}

export interface SelectOption {
  value: string;
  label: string;
}

export function SelectMenu({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '请选择',
  disabled = false,
  className,
  variant = 'field',
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  variant?: 'field' | 'inline';
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const listId = useId();
  const { triggerRef, menuRef, style } = useFloatingMenu<HTMLButtonElement>(open, () => setOpen(false), {
    estimateHeight: Math.min(300, options.length * 34 + 14),
    minWidth: variant === 'inline' ? 150 : 168,
  });

  useEffect(() => {
    if (!open) return;
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    const node = menuRef.current?.querySelector<HTMLElement>(`[data-option-index="${active}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [open, active, menuRef]);

  function close() {
    setOpen(false);
  }

  function choose(next: string) {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => Math.min(options.length - 1, Math.max(0, (current < 0 ? selectedIndex : current) + delta)));
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (open) {
        event.preventDefault();
        if (options[active]) choose(options[active].value);
      } else {
        event.preventDefault();
        setOpen(true);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab' && open) {
      close();
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setActive(options.length - 1);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cx('ui-select-trigger', variant === 'inline' && 'ui-select-inline', open && 'is-open', className)}
        onClick={() => { if (!disabled) setOpen((current) => !current); }}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
      >
        <span className={cx('ui-select-value', !selected && 'placeholder')}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={14} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={listId}
          className="ui-select-menu"
          role="listbox"
          aria-label={ariaLabel}
          style={style}
        >
          {options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              tabIndex={-1}
              data-option-index={index}
              className={cx('ui-select-option', index === active && 'is-active', option.value === value && 'is-selected')}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option.value)}
            >
              <span>{option.label}</span>
              {option.value === value && <Check size={14} />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Editable input with rounded suggestions (replaces the native datalist popup). */
export function ComboInput({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  disabled = false,
}: {
  value: string;
  options: string[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const { triggerRef, menuRef, style } = useFloatingMenu<HTMLInputElement>(open, () => setOpen(false), {
    estimateHeight: Math.min(240, options.length * 36 + 14),
    minWidth: 180,
  });
  const filtered = useMemo(() => {
    const query = value.trim().toLowerCase();
    if (!query) return options;
    // A valid current value should still show every choice; filter only while
    // the user is partway through typing a model name.
    if (options.some((option) => option.toLowerCase() === query)) return options;
    return options.filter((option) => option.toLowerCase().includes(query));
  }, [options, value]);
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;

  useEffect(() => {
    if (open) setActive(0);
  }, [open]);

  function choose(next: string) {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => Math.min(filteredRef.current.length - 1, Math.max(0, current + delta)));
    } else if (event.key === 'Enter' && open) {
      if (filteredRef.current[active]) {
        event.preventDefault();
        choose(filteredRef.current[active]);
      } else {
        setOpen(false);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  return (
    <>
      <div className={cx('ui-combo', open && 'is-open')}>
        <input
          ref={triggerRef}
          value={value}
          onChange={(event) => { onChange(event.target.value); setOpen(true); }}
          onFocus={() => { if (!disabled) setOpen(true); }}
          onClick={() => { if (!disabled) setOpen(true); }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          spellCheck={false}
          disabled={disabled}
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          autoComplete="off"
        />
        <button
          type="button"
          className="ui-combo-toggle"
          aria-label="显示模型选项"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { triggerRef.current?.focus(); setOpen((current) => !current); }}
        >
          <ChevronDown size={14} />
        </button>
      </div>
      {open && createPortal(
        <div ref={menuRef} id={listId} className="ui-select-menu ui-combo-menu" role="listbox" aria-label={ariaLabel} style={style}>
          {filtered.map((option, index) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={option === value}
              tabIndex={-1}
              data-option-index={index}
              className={cx('ui-select-option', index === active && 'is-active', option === value && 'is-selected')}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option)}
            >
              <span>{option}</span>
              {option === value && <Check size={14} />}
            </button>
          ))}
          {filtered.length === 0 && <div className="ui-select-note">按你填写的模型名使用</div>}
        </div>,
        document.body,
      )}
    </>
  );
}

function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function DateField({
  value,
  onChange,
  min,
  max,
  ariaLabel,
  className,
  placeholder = '选择日期',
}: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  ariaLabel?: string;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  const todayKey = dateKey(today.getFullYear(), today.getMonth(), today.getDate());
  const [view, setView] = useState(() => {
    const initial = parseDateKey(value) || today;
    return { year: initial.getFullYear(), month: initial.getMonth() };
  });
  const panelId = useId();
  const { triggerRef, menuRef, style } = useFloatingMenu<HTMLButtonElement>(open, () => setOpen(false), {
    estimateHeight: 350,
    minWidth: 292,
  });

  function toggle() {
    if (!open) {
      const initial = parseDateKey(value) || new Date();
      setView({ year: initial.getFullYear(), month: initial.getMonth() });
    }
    setOpen((current) => !current);
  }

  function shiftMonth(delta: number) {
    setView((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  function shiftYear(delta: number) {
    setView((current) => ({ ...current, year: current.year + delta }));
  }

  function select(next: string) {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  }

  const cells = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const offset = (first.getDay() + 6) % 7;
    const totalDays = new Date(view.year, view.month + 1, 0).getDate();
    const out: (string | null)[] = [];
    for (let i = 0; i < offset; i += 1) out.push(null);
    for (let day = 1; day <= totalDays; day += 1) out.push(dateKey(view.year, view.month, day));
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [view]);

  const todayDisabled = (!!min && todayKey < min) || (!!max && todayKey > max);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cx('ui-date-trigger', open && 'is-open', className)}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <span className={cx(!value && 'placeholder')}>{value ? value.replace(/-/g, '/') : placeholder}</span>
        <CalendarDays size={14} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={panelId}
          className="ui-calendar"
          style={style}
          role="dialog"
          aria-label={ariaLabel || '选择日期'}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              triggerRef.current?.focus();
            }
          }}
        >
          <div className="ui-calendar-head">
            <div className="ui-calendar-nav">
              <button type="button" aria-label="上一年" onClick={() => shiftYear(-1)}><ChevronsLeft size={15} /></button>
              <button type="button" aria-label="上个月" onClick={() => shiftMonth(-1)}><ChevronLeft size={15} /></button>
            </div>
            <strong>{view.year} 年 {view.month + 1} 月</strong>
            <div className="ui-calendar-nav">
              <button type="button" aria-label="下个月" onClick={() => shiftMonth(1)}><ChevronRight size={15} /></button>
              <button type="button" aria-label="下一年" onClick={() => shiftYear(1)}><ChevronsRight size={15} /></button>
            </div>
          </div>
          <div className="ui-calendar-weekdays">
            {['一', '二', '三', '四', '五', '六', '日'].map((weekday) => <span key={weekday}>{weekday}</span>)}
          </div>
          <div className="ui-calendar-grid">
            {cells.map((cell, index) => {
              if (!cell) return <span key={`empty-${index}`} />;
              const disabled = (!!min && cell < min) || (!!max && cell > max);
              return (
                <button
                  key={cell}
                  type="button"
                  className={cx('ui-calendar-day', cell === value && 'is-selected', cell === todayKey && 'is-today')}
                  disabled={disabled}
                  onClick={() => select(cell)}
                  aria-label={cell}
                  aria-pressed={cell === value}
                >
                  {Number(cell.slice(8))}
                </button>
              );
            })}
          </div>
          <div className="ui-calendar-foot">
            <span>{value ? '点击日期切换' : '请选择日期'}</span>
            <button type="button" className="ui-calendar-today" disabled={todayDisabled} onClick={() => select(todayKey)}>今天</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

export function VoicePlayer({ src, durationSec = 0 }: { src: string; durationSec?: number }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(durationSec || 0);
  const [error, setError] = useState('');

  async function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      if (audio.paused) {
        await audio.play();
        setPlaying(true);
        setError('');
      } else {
        audio.pause();
        setPlaying(false);
      }
    } catch {
      setError('无法播放这段语音');
    }
  }

  function seek(event: ReactMouseEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(audio.currentTime);
  }

  const total = duration || durationSec || 0;
  const ratio = total > 0 ? Math.min(1, current / total) : 0;

  return (
    <div className={cx('voice-player', playing && 'is-playing')}>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(event) => { const d = event.currentTarget.duration; if (Number.isFinite(d) && d > 0) setDuration(d); }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
        onError={() => setError('无法播放这段语音')}
      />
      <button type="button" className="voice-play-btn" onClick={toggle} aria-label={playing ? '暂停语音' : '播放语音'}>
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <div
        className="voice-progress"
        role="slider"
        tabIndex={0}
        aria-label="语音进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(current)}
        onClick={seek}
        onKeyDown={(event) => {
          const audio = audioRef.current;
          if (!audio || !total) return;
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            const delta = event.key === 'ArrowRight' ? 5 : -5;
            audio.currentTime = Math.max(0, Math.min(total, audio.currentTime + delta));
            setCurrent(audio.currentTime);
          }
        }}
      >
        <span className="voice-progress-track"><i style={{ width: `${ratio * 100}%` }} /></span>
        <span className="voice-progress-thumb" style={{ left: `${ratio * 100}%` }} />
      </div>
      <span className="voice-time">{formatSeconds(current || (durationSec ? total : 0))}{durationSec ? ` / ${formatSeconds(durationSec)}` : ''}</span>
      {error && <span className="voice-error" role="status">{error}</span>}
    </div>
  );
}

function formatSeconds(value: number): string {
  const seconds = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
