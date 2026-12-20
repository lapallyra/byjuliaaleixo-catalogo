import { auth } from "../lib/firebase";
import type { CustomerMissingField } from "../utils/customerStatus";

export interface CreateCompletionLinkResponse {
  success: true;
  path: string;
  url: string;
  expiresAt: string;
  revokedPreviousCount: number;
  whatsappMessage: string;
  customerName: string;
  customerContact: string;
}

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

async function resolveAdminBearerToken(adminToken?: string | null): Promise<string | null> {
  if (adminToken && adminToken.trim()) {
    return adminToken.trim();
  }
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      return await currentUser.getIdToken();
    }
  } catch {
    // ignore
  }
  return null;
}

export function buildPublicCompletionUrlFromPath(path: string, fallbackUrl?: string): string {
  if (typeof window === "undefined") {
    return fallbackUrl || `https://byjuliaaleixo.online${path}`;
  }
  const { hostname, protocol, origin } = window.location;
  if (hostname === "admin.byjuliaaleixo.online") {
    return `https://byjuliaaleixo.online${path}`;
  }
  if (hostname.startsWith("admin.")) {
    return `${protocol}//${hostname.replace(/^admin\./, "")}${path}`;
  }
  return `${origin}${path}`;
}

export function buildWhatsappCompletionText(customerName: string, url: string): string {
  const cleanName = String(customerName || "").trim() || "cliente";
  return `Olá, ${cleanName}! Para mantermos seu cadastro atualizado na Madrinha dos Personalizados, precisamos que você complete algumas informações. Acesse: ${url}`;
}

export const customerCompletionService = {
  async createLink(
    customerId: string,
    adminToken?: string | null
  ): Promise<CreateCompletionLinkResponse> {
    const token = await resolveAdminBearerToken(adminToken);
    if (!token) {
      throw new CustomerCompletionApiError(
        "Sessão administrativa expirada. Faça login novamente para gerar o link.",
        401,
        "UNAUTHORIZED"
      );
    }

    const res = await fetch(
      `/api/admin/customers/${encodeURIComponent(customerId)}/completion-link`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new CustomerCompletionApiError(
        payload?.error || "Não foi possível gerar o link de cadastro.",
        res.status,
        payload?.code
      );
    }

    const resolvedUrl = buildPublicCompletionUrlFromPath(payload.path, payload.url);
    return {
      ...payload,
      url: resolvedUrl,
      whatsappMessage: buildWhatsappCompletionText(payload.customerName || "", resolvedUrl),
    };
  },

  async loadPublicForm(token: string): Promise<PublicCompletionLoadResponse> {
    const res = await fetch(
      `/api/public/customer-completion/${encodeURIComponent(token)}`,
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
      `/api/public/customer-completion/${encodeURIComponent(token)}`,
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
