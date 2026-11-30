import React from "react";
import { createPortal } from "react-dom";

type Position = { top: number; left: number };

export function ActionMenu({ label, children, variant }: { label: string; children: React.ReactNode; variant?: "tournament" }) {
  const [open, setOpen] = React.useState(false);
  const [position, setPosition] = React.useState<Position>({ top: 0, left: 0 });
  const id = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const updatePosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuHeight = menuRef.current?.getBoundingClientRect().height ?? 220;
    const menuWidth = Math.min(300, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = rect.bottom + menuHeight + 8 > window.innerHeight
      ? Math.max(8, rect.top - menuHeight - 8)
      : rect.bottom + 6;
    setPosition({ top, left });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); triggerRef.current?.focus(); }
    };
    const onLayout = () => updatePosition();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onLayout);
    window.addEventListener("scroll", onLayout, true);
    const frame = window.requestAnimationFrame(updatePosition);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onLayout);
      window.removeEventListener("scroll", onLayout, true);
      window.cancelAnimationFrame(frame);
    };
  }, [open, updatePosition]);

  return <span className="action-menu-anchor">
    <button ref={triggerRef} type="button" className="action-menu-trigger" aria-label={label} aria-haspopup="true" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <span aria-hidden="true">⋯</span>
    </button>
    {open && createPortal(<div ref={menuRef} id={id} className={variant === "tournament" ? "action-menu-popover tournament-action-popover" : "action-menu-popover"} role="group" aria-label={label} style={{ top: position.top, left: position.left }} onClick={event => { const button = (event.target as HTMLElement).closest("button"); if (button && !button.hasAttribute("data-menu-keep-open")) setOpen(false); }}>
      {children}
    </div>, document.body)}
  </span>;
}
