import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatPtBrNumber,
  parsePtBrNumber,
  resolveStepDecimalConfig,
  sanitizePtBrNumericInput,
  toCanonicalNumericString,
  toEditablePtBrString,
} from "../../utils/numberInput";

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "defaultValue" | "onChange"
  > {
  value?: number | string | null;
  defaultValue?: number | string | null;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /** Optional typed callback receiving numeric value (or null when empty) and PT-BR text */
  onValueChange?: (value: number | null, displayText: string) => void;
  /** Override decimal allowance inferred from `step` */
  allowDecimals?: boolean;
  /** Override negative allowance inferred from `min` */
  allowNegative?: boolean;
  /** Explicit max decimal places allowed while editing */
  maxDecimals?: number;
  /** Explicit min decimal places shown on blur (default: 0, never forces empty to 0) */
  minDecimals?: number;
  /** Disable PT-BR thousands separator on blur (auto-disabled for year-like ranges) */
  noGrouping?: boolean;
}

function isYearLikeRange(min?: string | number, max?: string | number, placeholder?: string): boolean {
  const minNum = min !== undefined ? Number(min) : NaN;
  const maxNum = max !== undefined ? Number(max) : NaN;
  if (Number.isFinite(minNum) && Number.isFinite(maxNum) && minNum >= 1900 && maxNum <= 2200) {
    return true;
  }
  if (placeholder && /\b(19|20)\d{2}\b/.test(placeholder)) {
    return true;
  }
  return false;
}

/**
 * Standardized PT-BR numeric input component.
 * - Starts empty when value is "", null, or undefined (never auto-inserts 0 / 0,00 / 0,0001).
 * - Lets users completely clear the field to type a new value without fighting forced fallbacks.
 * - Preserves intentional zeros typed by the user or saved in real data.
 * - Displays PT-BR formatting (comma decimals, optional thousands grouping on blur).
 * - Emits canonical JS numeric strings in synthetic onChange events so legacy Number()/parseFloat()
 *   handlers keep working without NaN or decimal loss.
 */
export const NumericInput = React.forwardRef<HTMLInputElement, NumericInputProps>(
  (
    {
      value,
      defaultValue,
      onChange,
      onValueChange,
      step,
      min,
      max,
      placeholder,
      allowDecimals: allowDecimalsProp,
      allowNegative: allowNegativeProp,
      maxDecimals: maxDecimalsProp,
      minDecimals = 0,
      noGrouping = false,
      onFocus,
      onBlur,
      inputMode,
      ...rest
    },
    ref
  ) => {
    const stepConfig = useMemo(() => resolveStepDecimalConfig(step), [step]);
    const allowDecimals = allowDecimalsProp ?? stepConfig.allowDecimals;
    const maxDecimals = maxDecimalsProp ?? stepConfig.maxDecimals;
    const allowNegative = useMemo(() => {
      if (allowNegativeProp !== undefined) return allowNegativeProp;
      if (min === undefined || min === null || min === "") return true;
      const minNum = Number(min);
      return Number.isFinite(minNum) ? minNum < 0 : true;
    }, [allowNegativeProp, min]);

    const useGrouping = useMemo(
      () => !noGrouping && !isYearLikeRange(min, max, placeholder),
      [noGrouping, min, max, placeholder]
    );

    const isControlled = value !== undefined;
    const formatForBlur = useCallback(
      (val: number | string | null | undefined): string => {
        if (val === null || val === undefined || val === "") return "";
        return formatPtBrNumber(val, {
          minDecimals,
          maxDecimals,
          useGrouping,
        });
      },
      [minDecimals, maxDecimals, useGrouping]
    );

    const [isFocused, setIsFocused] = useState(false);
    const [displayText, setDisplayText] = useState<string>(() =>
      formatForBlur(isControlled ? value : defaultValue)
    );
    const lastEmittedCanonicalRef = useRef<string | null>(null);
    const clearedWhileFocusedRef = useRef(false);

    // Sync external value changes when not actively typing (or when parent changes externally)
    useEffect(() => {
      if (!isControlled) return;
      const externalCanonical =
        value === null || value === undefined || value === ""
          ? ""
          : toCanonicalNumericString(
              typeof value === "number" ? String(value) : String(value)
            );

      if (isFocused) {
        // Keep the user's blank or intermediate text while focused even if a legacy parent coerced "" -> 0
        if (clearedWhileFocusedRef.current && externalCanonical === "0") {
          return;
        }
        if (lastEmittedCanonicalRef.current === externalCanonical) {
          return;
        }
        // If parent programmatically changed value while focused, reflect it cleanly
        setDisplayText(
          toEditablePtBrString(value, { allowDecimals, maxDecimals })
        );
        return;
      }

      setDisplayText(formatForBlur(value));
    }, [value, isControlled, isFocused, formatForBlur, allowDecimals, maxDecimals]);

    const emitChange = useCallback(
      (nextPtBrText: string, event: React.ChangeEvent<HTMLInputElement>) => {
        const canonical = toCanonicalNumericString(nextPtBrText);
        lastEmittedCanonicalRef.current = canonical;
        clearedWhileFocusedRef.current = nextPtBrText.trim() === "";

        const numericVal = nextPtBrText.trim() === "" ? null : parsePtBrNumber(nextPtBrText);
        onValueChange?.(numericVal, nextPtBrText);

        if (onChange) {
          // Provide a compatible synthetic change event whose target.value is canonical JS numeric string
          // so Number(e.target.value) and parseFloat(e.target.value) never return NaN or truncate decimals.
          const originalTarget = event.target;
          const syntheticTarget = Object.create(originalTarget, {
            value: {
              configurable: true,
              enumerable: true,
              get: () => canonical,
            },
            valueAsNumber: {
              configurable: true,
              enumerable: true,
              get: () => (numericVal === null ? Number.NaN : numericVal),
            },
          });
          const syntheticEvent = Object.create(event, {
            target: {
              configurable: true,
              enumerable: true,
              get: () => syntheticTarget,
            },
            currentTarget: {
              configurable: true,
              enumerable: true,
              get: () => syntheticTarget,
            },
          }) as React.ChangeEvent<HTMLInputElement>;
          onChange(syntheticEvent);
        }
      },
      [onChange, onValueChange]
    );

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const sanitized = sanitizePtBrNumericInput(e.target.value, {
        allowDecimals,
        allowNegative,
        maxDecimals,
      });
      setDisplayText(sanitized);
      emitChange(sanitized, e);
    };

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(true);
      lastEmittedCanonicalRef.current = null;
      clearedWhileFocusedRef.current = displayText.trim() === "";
      // Show ungrouped PT-BR text while editing for smooth cursor placement
      if (displayText.trim() !== "") {
        const editable = toEditablePtBrString(displayText, { allowDecimals, maxDecimals });
        setDisplayText(editable);
      }
      onFocus?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(false);
      lastEmittedCanonicalRef.current = null;
      const trimmed = displayText.trim();
      const canonicalOnBlur = trimmed === "" || trimmed === "-" ? "" : toCanonicalNumericString(trimmed);
      if (trimmed === "" || trimmed === "-") {
        setDisplayText("");
        clearedWhileFocusedRef.current = false;
      } else {
        const formatted = formatForBlur(displayText);
        setDisplayText(formatted);
        clearedWhileFocusedRef.current = false;
      }
      if (onBlur) {
        const numericVal = canonicalOnBlur === "" ? null : parsePtBrNumber(canonicalOnBlur);
        const originalTarget = e.target;
        const syntheticTarget = Object.create(originalTarget, {
          value: {
            configurable: true,
            enumerable: true,
            get: () => canonicalOnBlur,
          },
          valueAsNumber: {
            configurable: true,
            enumerable: true,
            get: () => (numericVal === null ? Number.NaN : numericVal),
          },
        });
        const syntheticEvent = Object.create(e, {
          target: {
            configurable: true,
            enumerable: true,
            get: () => syntheticTarget,
          },
          currentTarget: {
            configurable: true,
            enumerable: true,
            get: () => syntheticTarget,
          },
        }) as React.FocusEvent<HTMLInputElement>;
        onBlur(syntheticEvent);
      }
    };

    return (
      <input
        {...rest}
        ref={ref}
        type="text"
        inputMode={inputMode ?? (allowDecimals ? "decimal" : "numeric")}
        placeholder={placeholder}
        value={displayText}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        aria-valuemin={min !== undefined && min !== "" && Number.isFinite(Number(min)) ? Number(min) : undefined}
        aria-valuemax={max !== undefined && max !== "" && Number.isFinite(Number(max)) ? Number(max) : undefined}
        data-numeric-ptbr="true"
      />
    );
  }
);

NumericInput.displayName = "NumericInput";
