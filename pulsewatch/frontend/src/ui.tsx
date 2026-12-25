import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, X, type LucideIcon } from "lucide-react";

export function Select({
  label,
  icon: Icon,
  options,
  value,
  change,
  compact = false,
}: {
  label: string;
  icon?: LucideIcon;
  options: Record<string, string>;
  value: string;
  change: (value: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="select"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        aria-label={label + ", " + options[value]}
        aria-expanded={open}
        className={compact ? "btn compact" : "btn"}
        onClick={() => setOpen(!open)}
      >
        {Icon && <Icon size={16} />}
        {options[value]}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="options" role="group" aria-label={label}>
          {Object.entries(options).map(([id, text]) => (
            <button
              key={id}
              aria-pressed={value === id}
              onClick={() => {
                change(id);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              {text}
              {value === id && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    setVisible(true);
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-content">
        <header className="between">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {visible && children}
      </div>
    </dialog>
  );
}

export function Badge({ value }: { value: string }) {
  const tone = ["UP", "RESOLVED"].includes(value)
    ? "positive"
    : ["UNKNOWN", "PAUSED"].includes(value)
      ? "quiet"
      : ["DEGRADED", "STALE"].includes(value) ? "caution" : "negative";
  return (
    <span className={"badge " + tone}>
      <i className="dot" />
      {value[0] + value.slice(1).toLowerCase()}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Pager({
  length,
  page,
  change,
  size,
}: {
  length: number;
  page: number;
  change: (n: number) => void;
  size: number;
}) {
  if (length <= size) return null;
  return (
    <div className="pager between">
      <span>
        {page * size + 1}–{Math.min((page + 1) * size, length)} of {length}
      </span>
      <div className="flex gap-2">
        <button
          className="icon-btn"
          aria-label="Previous page"
          disabled={!page}
          onClick={() => change(page - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="icon-btn"
          aria-label="Next page"
          disabled={(page + 1) * size >= length}
          onClick={() => change(page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}
