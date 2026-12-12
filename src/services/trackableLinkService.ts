import {
  CreateTrackableLinkDTO,
  ListTrackableLinksQueryDTO,
  TrackableLink,
  TrackableLinkEvent,
  TrackableLinkListResponseDTO,
  UpdateTrackableLinkDTO,
} from "../types";

export class TrackableLinkApiError extends Error {
  status: number;
  isAuthExpired: boolean;
  isForbidden: boolean;
  isRateLimited: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TrackableLinkApiError";
    this.status = status;
    this.isAuthExpired = status === 401;
    this.isForbidden = status === 403;
    this.isRateLimited = status === 429;
  }
}

export interface LinkEventsResponse {
  link: TrackableLink;
  events: TrackableLinkEvent[];
}

function buildAuthHeaders(token: string | null, includeJson = false): HeadersInit {
  if (!token) {
    throw new TrackableLinkApiError(
      "Sessão administrativa ausente ou expirada. Faça login novamente com o código único.",
      401
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (includeJson) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);

  if (response.status === 401) {
    throw new TrackableLinkApiError(
      payload?.error || "Sua sessão administrativa expirou. Autentique-se novamente para continuar.",
      401
    );
  }

  if (response.status === 403) {
    throw new TrackableLinkApiError(
      payload?.error || "Você não possui permissão para executar esta operação.",
      403
    );
  }

  if (response.status === 429) {
    throw new TrackableLinkApiError(
      payload?.error || "Muitas requisições em sequência. Aguarde alguns instantes e tente novamente.",
      429
    );
  }

  if (!response.ok || payload?.success === false) {
    throw new TrackableLinkApiError(
      payload?.error || `Erro inesperado na comunicação com o servidor (HTTP ${response.status}).`,
      response.status
    );
  }

  return payload as T;
}

export function getPublicShortLinkBaseUrl(): string {
  if (typeof window === "undefined") {
    return "https://byjuliaaleixo.online";
  }
  const { hostname, protocol, origin } = window.location;
  if (hostname === "admin.byjuliaaleixo.online") {
    return "https://byjuliaaleixo.online";
  }
  if (hostname.startsWith("admin.")) {
    return `${protocol}//${hostname.replace(/^admin\./, "")}`;
  }
  return origin;
}

export function buildTrackableShortUrl(code: string): string {
  const cleanCode = String(code || "").trim().toUpperCase();
  return `${getPublicShortLinkBaseUrl()}/r/${cleanCode}`;
}

export const trackableLinkService = {
  async list(
    token: string | null,
    params: ListTrackableLinksQueryDTO = {}
  ): Promise<TrackableLinkListResponseDTO> {
    const searchParams = new URLSearchParams();
    if (params.campaign && params.campaign.trim()) {
      searchParams.set("campaign", params.campaign.trim());
    }
    if (typeof params.active === "boolean") {
      searchParams.set("active", String(params.active));
    }
    if (typeof params.limit === "number" && params.limit > 0) {
      searchParams.set("limit", String(params.limit));
    }
    if (params.cursor && params.cursor.trim()) {
      searchParams.set("cursor", params.cursor.trim());
    }

    const qs = searchParams.toString();
    const url = qs ? `/api/admin/links?${qs}` : "/api/admin/links";

    const response = await fetch(url, {
      method: "GET",
      headers: buildAuthHeaders(token),
    });

    const data = await parseApiResponse<{
      success: true;
      links: TrackableLink[];
      nextCursor: string | null;
    }>(response);

    return {
      links: data.links || [],
      nextCursor: data.nextCursor ?? null,
    };
  },

  async create(token: string | null, dto: CreateTrackableLinkDTO): Promise<TrackableLink> {
    const response = await fetch("/api/admin/links", {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify(dto),
    });

    const data = await parseApiResponse<{ success: true; link: TrackableLink }>(response);
    return data.link;
  },

  async update(
    token: string | null,
    code: string,
    dto: UpdateTrackableLinkDTO
  ): Promise<TrackableLink> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const response = await fetch(`/api/admin/links/${cleanCode}`, {
      method: "PATCH",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify(dto),
    });

    const data = await parseApiResponse<{ success: true; link: TrackableLink }>(response);
    return data.link;
  },

  async toggleActive(
    token: string | null,
    code: string,
    active: boolean
  ): Promise<TrackableLink> {
    return this.update(token, code, { active });
  },

  async getEvents(
    token: string | null,
    code: string,
    limit: number = 50
  ): Promise<LinkEventsResponse> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const response = await fetch(`/api/admin/links/${cleanCode}/events?limit=${limit}`, {
      method: "GET",
      headers: buildAuthHeaders(token),
    });

    const data = await parseApiResponse<{
      success: true;
      link: TrackableLink;
      events: TrackableLinkEvent[];
    }>(response);

    return {
      link: data.link,
      events: data.events || [],
    };
  },
};
