import { useCallback, useRef, useState } from "react";
import { CepAddressResult, fetchAddressByCep, formatCep } from "@lapallyra/domain-rules";

export interface CepAutofillFeedback {
  type: "success" | "error";
  text: string;
}

interface UseCepAutofillOptions {
  onAddressFound: (result: CepAddressResult, formattedCep: string) => void;
  onCepChange?: (formattedCep: string) => void;
  numberInputRef?: React.RefObject<HTMLInputElement | null>;
}

/**
 * Padroniza o preenchimento automático de endereço via CEP (8 dígitos),
 * com fallback manual se não encontrado e foco automático no campo Número.
 */
export function useCepAutofill({
  onAddressFound,
  onCepChange,
  numberInputRef,
}: UseCepAutofillOptions) {
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<CepAutofillFeedback | null>(null);
  const lastFetchedCepRef = useRef<string>("");

  const focusNumberField = useCallback(() => {
    if (!numberInputRef) return;
    requestAnimationFrame(() => {
      const input = numberInputRef.current;
      if (input) {
        input.focus();
        try {
          input.select();
        } catch {
          // ignore select error on unsupported input types
        }
      }
    });
  }, [numberInputRef]);

  const lookupCep = useCallback(
    async (rawCep: string, showShortError = false) => {
      const cleanCep = String(rawCep || "").replace(/\D/g, "");
      if (cleanCep.length !== 8) {
        if (showShortError && cleanCep.length > 0) {
          setFeedback({
            type: "error",
            text: "Informe um CEP válido com 8 dígitos.",
          });
        }
        return null;
      }

      lastFetchedCepRef.current = cleanCep;
      setLoading(true);
      setFeedback(null);

      try {
        const result = await fetchAddressByCep(cleanCep);
        if (result) {
          const formatted = formatCep(cleanCep);
          onAddressFound(result, formatted);
          setFeedback({
            type: "success",
            text: result.address
              ? "Endereço preenchido automaticamente pelo CEP."
              : "CEP localizado! Complete o logradouro e o número.",
          });
          focusNumberField();
          return result;
        }

        setFeedback({
          type: "error",
          text: "CEP não encontrado. Você pode preencher o endereço manualmente.",
        });
        return null;
      } catch (err) {
        console.error("Erro ao buscar CEP:", err);
        setFeedback({
          type: "error",
          text: "Não foi possível consultar o CEP agora. Preencha manualmente.",
        });
        return null;
      } finally {
        setLoading(false);
      }
    },
    [focusNumberField, onAddressFound]
  );

  const handleCepInputChange = useCallback(
    (rawValue: string) => {
      const formatted = formatCep(rawValue);
      onCepChange?.(formatted);
      const clean = formatted.replace(/\D/g, "");
      if (clean.length === 8 && clean !== lastFetchedCepRef.current) {
        void lookupCep(clean, false);
      } else if (clean.length < 8) {
        setFeedback(null);
        lastFetchedCepRef.current = "";
      }
      return formatted;
    },
    [lookupCep, onCepChange]
  );

  const resetCepState = useCallback((initialCep = "") => {
    lastFetchedCepRef.current = String(initialCep || "").replace(/\D/g, "");
    setFeedback(null);
    setLoading(false);
  }, []);

  return {
    cepLoading: loading,
    cepFeedback: feedback,
    setCepFeedback: setFeedback,
    lookupCep,
    handleCepInputChange,
    resetCepState,
  };
}
