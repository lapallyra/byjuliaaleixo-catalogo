import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical } from "lucide-react";

export interface OrderActionMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  action: () => void | Promise<void>;
}

interface OrderActionMenuProps {
  items: OrderActionMenuItem[];
  ariaLabel: string;
  title?: string;
  triggerClassName?: string;
  menuWidthPx?: number;
  onOpenChange?: (open: boolean) => void;
}

interface MenuCoords {
  top: number;
  left: number;
  maxHeight: number;
}

const VIEWPORT_PADDING = 8;
const MENU_GAP = 6;

export const OrderActionMenu: React.FC<OrderActionMenuProps> = ({
  items,
  ariaLabel,
  title = "Mais opções",
  triggerClassName = "admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center cursor-pointer",
  menuWidthPx = 224,
  onOpenChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const setOpenSafe = useCallback(
    (next: boolean) => {
      setIsOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );

  const computePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === "undefined") return;

    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuEl = menuRef.current;
    const measuredWidth = menuEl?.offsetWidth || menuWidthPx;
    const estimatedHeight = menuEl?.offsetHeight || Math.min(items.length * 38 + 16, 380);

    // Horizontal: right-align to trigger button and clamp inside viewport
    let left = rect.right - measuredWidth;
    if (left + measuredWidth > vw - VIEWPORT_PADDING) {
      left = vw - VIEWPORT_PADDING - measuredWidth;
    }
    if (left < VIEWPORT_PADDING) {
      left = VIEWPORT_PADDING;
    }

    // Vertical: open below when space allows; flip upward when near viewport bottom
    const spaceBelow = vh - rect.bottom - VIEWPORT_PADDING - MENU_GAP;
    const spaceAbove = rect.top - VIEWPORT_PADDING - MENU_GAP;

    let top: number;
    let maxHeight: number;
    if (spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove) {
      top = rect.bottom + MENU_GAP;
      maxHeight = Math.max(120, spaceBelow);
    } else {
      const usedHeight = Math.min(estimatedHeight, spaceAbove);
      top = Math.max(VIEWPORT_PADDING, rect.top - MENU_GAP - usedHeight);
      maxHeight = Math.max(120, spaceAbove);
    }

    setCoords({ top, left, maxHeight });
  }, [items.length, menuWidthPx]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }
    computePosition();
    const rafId = window.requestAnimationFrame(computePosition);
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen, computePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenSafe(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = () => {
      computePosition();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [isOpen, setOpenSafe, computePosition]);

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenSafe(!isOpen);
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenSafe(false);
  };

  const handleItemClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    item: OrderActionMenuItem
  ) => {
    e.preventDefault();
    e.stopPropagation();
    // Close menu first so it unmounts cleanly while executing the action in the same tick
    setOpenSafe(false);
    void item.action();
  };

  const menuPortal =
    isOpen && typeof document !== "undefined"
      ? createPortal(
          <div data-order-menu-portal="true">
            <div
              className="fixed inset-0 z-[1050] bg-transparent"
              aria-hidden="true"
              onClick={handleBackdropClick}
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label={ariaLabel}
              style={{
                position: "fixed",
                top: coords ? `${coords.top}px` : "-9999px",
                left: coords ? `${coords.left}px` : "-9999px",
                width: `${menuWidthPx}px`,
                maxHeight: coords ? `${coords.maxHeight}px` : "380px",
                backgroundColor: "#FFFFFF",
              }}
              className="admin-floating-menu z-[1060] overflow-y-auto border border-slate-200 rounded-[12px] shadow-xl p-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-order-menu-action={item.id}
                  onClick={(e) => handleItemClick(e, item)}
                  className={`admin-btn-compact admin-orders-menu-item w-full flex items-center gap-2.5 px-2.5 py-2 text-left cursor-pointer ${
                    item.dividerBefore ? "border-t border-slate-100 mt-1 pt-2.5" : ""
                  } ${item.danger ? "admin-orders-menu-item-danger" : ""}`}
                >
                  <span className="shrink-0 opacity-85">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative shrink-0" data-order-menu>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={title}
        onClick={handleToggle}
        className={triggerClassName}
      >
        <MoreVertical size={16} strokeWidth={1.7} />
      </button>
      {menuPortal}
    </div>
  );
};
