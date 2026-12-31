import { buildApiUrl } from "@lapallyra/api-client";
import { buildPublicUrlFromPath, type CustomerMissingField } from "@lapallyra/domain-rules";

export interface PublicCompletionPrefill {
  name: string;
  contact: string;
  personType: "PF" | "PJ";
  hasValidDocumentOnFile: boolean;
  email: string;
  birthDate: string;
  zipCode: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface PublicCompletionLoadResponse {
  success: true;
  customerFirstName: string;
  prefill: PublicCompletionPrefill;
  missingFields: CustomerMissingField[];
  missingFieldKeys: string[];
  missingSummary: string;
  expiresAt: string;
}

export interface PublicCompletionSubmitPayload {
  name: string;
  contact: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  email: string;
  birthDate?: string;
  zipCode: string;
  address: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface PublicCompletionSubmitResponse {
  success: true;
  message: string;
  status: "Ativo" | "Inativo" | "Cadastro incompleto";
}

export class CustomerCompletionApiError extends Error {
  status: number;
  code?: string;
  fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string>
  ) {
    super(message);
    this.name = "CustomerCompletionApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function buildPublicCompletionUrlFromPath(path: string, fallbackUrl?: string): string {
  return buildPublicUrlFromPath(path, fallbackUrl);
}

export const customerCompletionService = {
  async loadPublicForm(token: string): Promise<PublicCompletionLoadResponse> {
    const res = await fetch(
      buildApiUrl(`/api/public/customer-completion/${encodeURIComponent(token)}`),
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    );

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new CustomerCompletionApiError(
        payload?.error || "Link de cadastro inválido ou expirado.",
        res.status,
        payload?.code
      );
    }

    return payload as PublicCompletionLoadResponse;
  },

  async submitPublicForm(
    token: string,
    data: PublicCompletionSubmitPayload
  ): Promise<PublicCompletionSubmitResponse> {
    const res = await fetch(
      buildApiUrl(`/api/public/customer-completion/${encodeURIComponent(token)}`),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(data),
      }
    );

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new CustomerCompletionApiError(
        payload?.error || "Não foi possível concluir o cadastro.",
        res.status,
        payload?.code,
        payload?.errors
      );
    }

    return payload as PublicCompletionSubmitResponse;
  },
};
