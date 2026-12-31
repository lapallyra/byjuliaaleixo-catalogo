import React, { createContext, useContext, useEffect, useRef } from "react";
import { ArrowLeft, X, Loader2 } from "lucide-react";

interface AdminFormFocusContextValue {
  enterFormFocus: () => void;
  leaveFormFocus: () => void;
  isFormFocusMode: boolean;
}

const AdminFormFocusContext = createContext<AdminFormFocusContextValue>({
  enterFormFocus: () => {},
  leaveFormFocus: () => {},
  isFormFocusMode: false,
});

export const AdminFormFocusProvider: React.FC<{
  value: AdminFormFocusContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <AdminFormFocusContext.Provider value={value}>
    {children}
  </AdminFormFocusContext.Provider>
);

export function useAdminFormFocus(): AdminFormFocusContextValue {
  return useContext(AdminFormFocusContext);
}

/**
 * Registers an active full-page create/edit form inside the Admin shell.
 * Automatically hides the sidebar while mounted and restores its exact prior state on unmount.
 */
export function useRegisterAdminFormFocus(active = true): void {
  const { enterFormFocus, leaveFormFocus } = useContext(AdminFormFocusContext);

  useEffect(() => {
    if (!active) return;
    enterFormFocus();
    return () => {
      leaveFormFocus();
    };
  }, [active, enterFormFocus, leaveFormFocus]);
}

/**
 * Scrolls smoothly to and focuses the first invalid field inside a form or container.
 * Returns true if an invalid element was found and focused.
 */
export function focusFirstFormError(
  container: HTMLElement | null | undefined,
  customSelector?: string
): boolean {
  const root: ParentNode = container || document;
  const selector =
    customSelector ||
    '[aria-invalid="true"], .admin-form-input-error, input:invalid, select:invalid, textarea:invalid, [data-field-error="true"]';

  const target = root.querySelector<HTMLElement>(selector);
  if (!target) return false;

  target.scrollIntoView({ behavior: "smooth", block: "center" });

  window.setTimeout(() => {
    const focusable = target.matches("input, select, textarea, button, [tabindex]")
      ? target
      : target.querySelector<HTMLElement>("input, select, textarea, button, [tabindex]");
    if (focusable) {
      focusable.focus({ preventScroll: true });
    }
  }, 180);

  return true;
}

interface AdminFormPageShellProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string;
  backLabel?: string;
  icon?: React.ReactNode;
  onBack: () => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const AdminFormPageShell: React.FC<AdminFormPageShellProps> = ({
  title,
  backLabel = "Voltar",
  icon,
  onBack,
  headerRight,
  children,
  className = "",
}) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useRegisterAdminFormFocus(true);

  useEffect(() => {
    const el = rootRef.current;
    if (el) {
      let parent = el.parentElement;
      while (parent) {
        const style = window.getComputedStyle(parent);
        if (
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          parent.classList.contains("overflow-y-auto")
        ) {
          parent.scrollTo({ top: 0, behavior: "auto" });
          break;
        }
        parent = parent.parentElement;
      }
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  return (
    <div
      ref={rootRef}
      className={`admin-form-page w-full bg-white pb-6 animate-in fade-in duration-200 ${className}`}
    >
      {/* Compact Header */}
      <div className="admin-form-header w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="admin-btn-secondary h-[38px] min-h-[38px] px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] font-medium shrink-0 cursor-pointer"
            title={backLabel}
          >
            <ArrowLeft size={16} strokeWidth={1.75} />
            <span className="hidden sm:inline">{backLabel}</span>
          </button>

          {icon && (
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-[#0F2C59] inline-flex items-center justify-center shrink-0 [&>svg]:w-5 [&>svg]:h-5 [&>svg]:stroke-[1.75]">
              {icon}
            </div>
          )}

          <h1 className="whitespace-nowrap text-[clamp(1.0625rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-[-0.015em] leading-tight truncate">
            {title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {headerRight}
          <button
            type="button"
            onClick={onBack}
            className="admin-btn-secondary w-[38px] h-[38px] min-h-[38px] p-0 rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] cursor-pointer"
            aria-label="Fechar formulário"
            title="Fechar"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Continuous single-page body */}
      <div className="w-full flex flex-col bg-white">{children}</div>
    </div>
  );
};

export type AdminFormBandTint = "neutral" | "rose" | "lilac" | "sky";

interface AdminFormSectionProps {
  title: string;
  icon?: React.ReactNode;
  tint?: AdminFormBandTint;
  headerVariant?: "default" | "royal";
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}

/**
 * Horizontal band separating form contexts, supporting official Royal Blue header bands.
 */
export const AdminFormSection: React.FC<AdminFormSectionProps> = ({
  title,
  icon,
  tint = "neutral",
  headerVariant = "default",
  rightSlot,
  children,
  className = "",
  id,
}) => {
  if (headerVariant === "royal") {
    return (
      <section
        id={id}
        className={`admin-form-band admin-form-band-neutral w-full overflow-hidden ${className}`}
      >
        <div className="admin-royal-band w-full px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {icon && (
              <span className="flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4">
                {icon}
              </span>
            )}
            <h2 className="admin-royal-title whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em] truncate">
              {title}
            </h2>
          </div>
          {rightSlot && <div className="shrink-0 text-[12px] admin-royal-meta-gold font-medium">{rightSlot}</div>}
        </div>
        <div className="w-full px-4 sm:px-5 py-4">{children}</div>
      </section>
    );
  }

  return (
    <section
      id={id}
      className={`admin-form-band admin-form-band-${tint} w-full px-4 sm:px-5 py-4 ${className}`}
    >
      <div className="flex items-center justify-between gap-2.5 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          {icon && (
            <span className="text-[#0F2C59] flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4">
              {icon}
            </span>
          )}
          <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] tracking-[-0.01em] truncate">
            {title}
          </h2>
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
      <div className="w-full">{children}</div>
    </section>
  );
};

interface AdminFormActionsProps {
  onCancel: () => void;
  cancelLabel?: string;
  submitLabel?: string;
  savingLabel?: string;
  isSaving?: boolean;
  disabled?: boolean;
  submitType?: "submit" | "button";
  onSubmitClick?: () => void;
  submitIcon?: React.ReactNode;
  leftSlot?: React.ReactNode;
  className?: string;
}

/**
 * Standardized bottom action bar (Cancelar + Salvar) at 38px height on desktop.
 */
export const AdminFormActions: React.FC<AdminFormActionsProps> = ({
  onCancel,
  cancelLabel = "Cancelar",
  submitLabel = "Salvar",
  savingLabel = "Salvando...",
  isSaving = false,
  disabled = false,
  submitType = "submit",
  onSubmitClick,
  submitIcon,
  leftSlot,
  className = "",
}) => {
  return (
    <div
      className={`admin-form-footer w-full px-4 sm:px-5 py-4 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 ${className}`}
    >
      <div className="flex items-center gap-2">{leftSlot}</div>
      <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 w-full sm:w-auto">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="admin-btn-secondary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium text-[#475569] flex items-center justify-center gap-2 cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type={submitType}
          onClick={submitType === "button" ? onSubmitClick : undefined}
          disabled={isSaving || disabled}
          className="admin-btn-primary min-h-[44px] md:min-h-[38px] md:h-[38px] px-5 rounded-[10px] text-[13px] font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55 [&>svg]:w-4 [&>svg]:h-4"
        >
          {isSaving ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              <span>{savingLabel}</span>
            </>
          ) : (
            <>
              {submitIcon}
              <span>{submitLabel}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
