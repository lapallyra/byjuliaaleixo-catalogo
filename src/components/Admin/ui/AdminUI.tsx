import React, { useEffect } from 'react';
import { X, Check, ChevronDown } from 'lucide-react';
import {
  ADMIN_REFLECTION_CLASS,
  ADMIN_TOKENS,
  type AdminReflectionTint,
} from './adminDesignTokens';

/* ============================================================================
 * 1. BUTTONS (38px desktop / 44px mobile touch, 13px Poppins, 16px icons, 10px radius)
 * ========================================================================== */

export type AdminButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type AdminButtonSize = 'sm' | 'md' | 'icon';

export interface AdminButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: AdminButtonVariant;
  size?: AdminButtonSize;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  loading?: boolean;
}

const BUTTON_VARIANT_CLASS: Record<AdminButtonVariant, string> = {
  primary: 'admin-btn-primary',
  secondary: 'admin-btn-secondary',
  ghost: 'admin-btn-ghost',
  danger: 'admin-btn-danger',
};

const BUTTON_SIZE_CLASS: Record<AdminButtonSize, string> = {
  sm: 'min-h-[40px] md:min-h-[38px] md:h-[38px] px-3.5 text-[13px] gap-2',
  md: 'min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 text-[13px] gap-2',
  icon: 'min-h-[40px] w-[40px] md:min-h-[38px] md:h-[38px] md:w-[38px] p-0 justify-center',
};

export const AdminButton = React.forwardRef<HTMLButtonElement, AdminButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      leftIcon,
      rightIcon,
      loading = false,
      disabled,
      className = '',
      children,
      type = 'button',
      ...rest
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={`admin-btn-base inline-flex items-center justify-center whitespace-nowrap shrink-0 rounded-[10px] font-medium transition-all duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none ${BUTTON_VARIANT_CLASS[variant]} ${BUTTON_SIZE_CLASS[size]} ${className}`}
        {...rest}
      >
        {leftIcon && <span className="shrink-0 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4 [&>svg]:stroke-[1.75]">{leftIcon}</span>}
        {children}
        {rightIcon && <span className="shrink-0 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4 [&>svg]:stroke-[1.75]">{rightIcon}</span>}
      </button>
    );
  }
);
AdminButton.displayName = 'AdminButton';

/* ============================================================================
 * 2. INPUTS, TEXTAREAS, SELECTS (42px desktop / 44px+16px mobile, 13px label, 10px radius)
 * ========================================================================== */

export interface AdminInputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  containerClassName?: string;
}

export const AdminInput = React.forwardRef<HTMLInputElement, AdminInputProps>(
  (
    {
      label,
      helperText,
      error,
      leftIcon,
      rightSlot,
      containerClassName = '',
      className = '',
      id,
      ...rest
    },
    ref
  ) => {
    const generatedId = React.useId();
    const fieldId = id || generatedId;
    return (
      <div className={`flex flex-col gap-1.5 w-full min-w-0 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={fieldId}
            className="text-[13px] font-medium text-[#334155] leading-snug"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center w-full min-w-0">
          {leftIcon && (
            <span className="pointer-events-none absolute left-3 text-[#64748B] flex items-center [&>svg]:w-4 [&>svg]:h-4">
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            id={fieldId}
            className={`admin-field-control w-full min-h-[44px] md:min-h-[42px] md:h-[42px] rounded-[10px] text-[16px] md:text-[14px] text-[#1E293B] placeholder:text-[#94A3B8] transition-all duration-200 ${
              leftIcon ? 'pl-9' : 'px-3'
            } ${rightSlot ? 'pr-9' : 'pr-3'} ${
              error ? 'border-rose-400 focus:border-rose-500' : ''
            } ${className}`}
            {...rest}
          />
          {rightSlot && (
            <div className="absolute right-2.5 flex items-center">{rightSlot}</div>
          )}
        </div>
        {error ? (
          <p className="text-[12px] text-rose-600">{error}</p>
        ) : helperText ? (
          <p className="text-[12px] text-[#64748B]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);
AdminInput.displayName = 'AdminInput';

export interface AdminTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
  containerClassName?: string;
}

export const AdminTextarea = React.forwardRef<
  HTMLTextAreaElement,
  AdminTextareaProps
>(
  (
    {
      label,
      helperText,
      error,
      containerClassName = '',
      className = '',
      id,
      rows = 3,
      ...rest
    },
    ref
  ) => {
    const generatedId = React.useId();
    const fieldId = id || generatedId;
    return (
      <div className={`flex flex-col gap-1.5 w-full min-w-0 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={fieldId}
            className="text-[13px] font-medium text-[#334155] leading-snug"
          >
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={fieldId}
          rows={rows}
          className={`admin-field-control w-full min-h-[82px] rounded-[10px] px-3 py-2.5 text-[16px] md:text-[14px] text-[#1E293B] placeholder:text-[#94A3B8] transition-all duration-200 ${
            error ? 'border-rose-400 focus:border-rose-500' : ''
          } ${className}`}
          {...rest}
        />
        {error ? (
          <p className="text-[12px] text-rose-600">{error}</p>
        ) : helperText ? (
          <p className="text-[12px] text-[#64748B]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);
AdminTextarea.displayName = 'AdminTextarea';

export interface AdminSelectOption {
  value: string;
  label: string;
}

export interface AdminSelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  helperText?: string;
  error?: string;
  options?: AdminSelectOption[];
  containerClassName?: string;
}

export const AdminSelect = React.forwardRef<HTMLSelectElement, AdminSelectProps>(
  (
    {
      label,
      helperText,
      error,
      options,
      children,
      containerClassName = '',
      className = '',
      id,
      ...rest
    },
    ref
  ) => {
    const generatedId = React.useId();
    const fieldId = id || generatedId;
    return (
      <div className={`flex flex-col gap-1.5 w-full min-w-0 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={fieldId}
            className="text-[13px] font-medium text-[#334155] leading-snug"
          >
            {label}
          </label>
        )}
        <div className="relative w-full min-w-0">
          <select
            ref={ref}
            id={fieldId}
            className={`admin-field-control w-full min-h-[44px] md:min-h-[42px] md:h-[42px] appearance-none rounded-[10px] pl-3 pr-9 text-[16px] md:text-[14px] text-[#1E293B] transition-all duration-200 cursor-pointer ${
              error ? 'border-rose-400 focus:border-rose-500' : ''
            } ${className}`}
            {...rest}
          >
            {options
              ? options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))
              : children}
          </select>
          <ChevronDown
            size={16}
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B]"
          />
        </div>
        {error ? (
          <p className="text-[12px] text-rose-600">{error}</p>
        ) : helperText ? (
          <p className="text-[12px] text-[#64748B]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);
AdminSelect.displayName = 'AdminSelect';

/* ============================================================================
 * 3. CHECKBOX & SWITCH
 * ========================================================================== */

export interface AdminCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  className?: string;
}

export const AdminCheckbox: React.FC<AdminCheckboxProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className = '',
}) => {
  return (
    <label
      className={`inline-flex items-start gap-2.5 select-none ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <span
        role="checkbox"
        aria-checked={checked}
        tabIndex={disabled ? -1 : 0}
        onClick={(e) => {
          e.preventDefault();
          if (!disabled) onChange(!checked);
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === ' ' || e.key === 'Enter')) {
            e.preventDefault();
            onChange(!checked);
          }
        }}
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border transition-all duration-200 ${
          checked
            ? 'admin-check-active text-white'
            : 'bg-white/90 border-slate-300/90 hover:border-pink-300'
        }`}
      >
        {checked && <Check size={13} strokeWidth={2.4} />}
      </span>
      {(label || description) && (
        <span className="flex flex-col">
          {label && <span className="text-[13px] font-medium text-[#1E293B]">{label}</span>}
          {description && <span className="text-[12px] text-[#64748B]">{description}</span>}
        </span>
      )}
    </label>
  );
};

export interface AdminSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  className?: string;
}

export const AdminSwitch: React.FC<AdminSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className = '',
}) => {
  return (
    <div
      className={`inline-flex items-center gap-2.5 ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) onChange(!checked);
        }}
        className={`admin-switch-track relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-all duration-200 p-0.5 ${
          checked ? 'admin-switch-checked' : 'admin-switch-unchecked'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
      {(label || description) && (
        <div className="flex flex-col">
          {label && <span className="text-[13px] font-medium text-[#1E293B]">{label}</span>}
          {description && <span className="text-[12px] text-[#64748B]">{description}</span>}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 4. CARDS & STAT INDICATORS (12px radius, 12-16px padding, translucent glass)
 * ========================================================================== */

export interface AdminCardProps extends React.HTMLAttributes<HTMLDivElement> {
  tint?: AdminReflectionTint;
  padded?: boolean;
  elevated?: boolean;
}

export const AdminCard: React.FC<AdminCardProps> = ({
  tint = 'neutral',
  padded = true,
  elevated = false,
  className = '',
  children,
  ...rest
}) => {
  return (
    <div
      className={`${ADMIN_REFLECTION_CLASS[tint]} rounded-[12px] ${
        padded ? 'p-3 sm:p-4' : ''
      } ${elevated ? 'admin-glass-elevated' : ''} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

export interface AdminStatCardProps {
  label: string;
  value: React.ReactNode;
  helper?: string;
  icon?: React.ReactNode;
  tint?: AdminReflectionTint;
  onClick?: () => void;
  className?: string;
}

export const AdminStatCard: React.FC<AdminStatCardProps> = ({
  label,
  value,
  helper,
  icon,
  tint = 'neutral',
  onClick,
  className = '',
}) => {
  return (
    <AdminCard
      tint={tint}
      onClick={onClick}
      className={`flex items-start justify-between gap-3 ${
        onClick ? 'cursor-pointer hover:-translate-y-0.5 transition-transform duration-200' : ''
      } ${className}`}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-[12px] font-medium text-[#64748B] truncate">{label}</p>
        <div className="text-[20px] font-semibold text-[#1E293B] tabular-nums tracking-[-0.02em] truncate">
          {value}
        </div>
        {helper && <p className="text-[12px] text-[#64748B] truncate">{helper}</p>}
      </div>
      {icon && (
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59] [&>svg]:w-5 [&>svg]:h-5 [&>svg]:stroke-[1.75]">
          {icon}
        </div>
      )}
    </AdminCard>
  );
};

/* ============================================================================
 * 5. TABLES
 * ========================================================================== */

export const AdminTableContainer: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div
    className={`admin-glass-surface rounded-[12px] overflow-hidden w-full ${className}`}
  >
    <div className="w-full overflow-x-auto">{children}</div>
  </div>
);

export const AdminTable: React.FC<
  React.TableHTMLAttributes<HTMLTableElement>
> = ({ className = '', children, ...rest }) => (
  <table
    className={`admin-ds-table w-full text-left border-collapse ${className}`}
    {...rest}
  >
    {children}
  </table>
);

/* ============================================================================
 * 6. TABS & FILTER BARS
 * ========================================================================== */

export interface AdminTabOption {
  id: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export interface AdminTabsProps {
  tabs: AdminTabOption[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
}

export const AdminTabs: React.FC<AdminTabsProps> = ({
  tabs,
  activeId,
  onChange,
  className = '',
}) => {
  return (
    <div
      role="tablist"
      className={`admin-tabs-rail inline-flex flex-wrap items-center gap-2 p-1.5 rounded-[12px] max-w-full ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-admin-selected={isActive ? 'true' : undefined}
            onClick={() => onChange(tab.id)}
            className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-all duration-200 cursor-pointer ${
              isActive
                ? 'admin-tab-item-active text-[#1E293B]'
                : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
            }`}
          >
            {tab.icon && <span className="shrink-0 flex items-center [&>svg]:w-4 [&>svg]:h-4">{tab.icon}</span>}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span className="text-[12px] text-[#64748B] tabular-nums ml-0.5">
                ({tab.count})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export const AdminFilterBar: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div
    className={`admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-wrap items-center gap-2.5 sm:gap-3 w-full ${className}`}
  >
    {children}
  </div>
);

/* ============================================================================
 * 7. MODALS
 * ========================================================================== */

export interface AdminModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const AdminModal: React.FC<AdminModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClassName = 'max-w-xl',
  footer,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center p-3 sm:p-4 bg-slate-900/20 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className={`admin-glass-surface admin-glass-elevated w-full ${maxWidthClassName} rounded-[12px] flex flex-col max-h-[90dvh] overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200/70">
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[12px] text-[#64748B] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="admin-btn-ghost admin-btn-compact w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#1E293B] shrink-0 cursor-pointer"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div className="p-3 sm:p-4 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-4 py-3 border-t border-slate-200/70 flex flex-wrap items-center justify-end gap-2.5 bg-white/60">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. HEADERS (Page Header 20px semibold, Section Header 16px semibold)
 * ========================================================================== */

export interface AdminPageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({
  title,
  subtitle,
  breadcrumb,
  actions,
  className = '',
}) => (
  <div
    className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 pb-3 ${className}`}
  >
    <div className="min-w-0 space-y-0.5">
      {breadcrumb && (
        <p className="text-[12px] font-medium text-[#64748B] truncate">{breadcrumb}</p>
      )}
      <h1 className={ADMIN_TOKENS.typography.pageTitle}>{title}</h1>
      {subtitle && (
        <p className="text-[12px] text-[#64748B] truncate">{subtitle}</p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
    )}
  </div>
);

export interface AdminSectionHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const AdminSectionHeader: React.FC<AdminSectionHeaderProps> = ({
  title,
  subtitle,
  actions,
  className = '',
}) => (
  <div className={`flex items-center justify-between gap-3 mb-3 ${className}`}>
    <div className="min-w-0">
      <h2 className={ADMIN_TOKENS.typography.sectionTitle}>{title}</h2>
      {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5">{subtitle}</p>}
    </div>
    {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

/* ============================================================================
 * 9. EMPTY STATES & QUIET STATUS BADGE
 * ========================================================================== */

export interface AdminEmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export const AdminEmptyState: React.FC<AdminEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => (
  <div
    className={`admin-glass-surface rounded-[12px] px-4 py-8 flex flex-col items-center justify-center text-center gap-2.5 ${className}`}
  >
    {icon && (
      <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59] [&>svg]:w-5 [&>svg]:h-5 [&>svg]:stroke-[1.75]">
        {icon}
      </div>
    )}
    <div className="space-y-1 max-w-sm">
      <h3 className="text-[16px] font-semibold text-[#1E293B]">{title}</h3>
      {description && (
        <p className="text-[12px] text-[#64748B] leading-relaxed">{description}</p>
      )}
    </div>
    {action && <div className="mt-1">{action}</div>}
  </div>
);

export type AdminBadgeTone = 'neutral' | 'rose' | 'lilac' | 'sky' | 'success' | 'warning' | 'danger';

const BADGE_TONE_CLASS: Record<AdminBadgeTone, string> = {
  neutral: 'bg-slate-100/80 text-[#475569] border-slate-200/80',
  rose: 'bg-pink-50/85 text-pink-700 border-pink-200/70',
  lilac: 'bg-purple-50/85 text-purple-700 border-purple-200/70',
  sky: 'bg-sky-50/85 text-sky-700 border-sky-200/70',
  success: 'bg-emerald-50/85 text-emerald-700 border-emerald-200/70',
  warning: 'bg-amber-50/85 text-amber-700 border-amber-200/70',
  danger: 'bg-rose-50/85 text-rose-700 border-rose-200/70',
};

export const AdminBadge: React.FC<{
  children: React.ReactNode;
  tone?: AdminBadgeTone;
  className?: string;
}> = ({ children, tone = 'neutral', className = '' }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] border text-[12px] font-medium whitespace-nowrap ${BADGE_TONE_CLASS[tone]} ${className}`}
  >
    {children}
  </span>
);
