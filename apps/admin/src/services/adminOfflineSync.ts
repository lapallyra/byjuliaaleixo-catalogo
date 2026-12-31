import { buildApiUrl } from "@lapallyra/api-client";
import { auth } from "../lib/firebase";
import { getAdminAuthHeaders } from "../utils/adminAuthHeader";
import {
  deleteDraftOrder,
  listDraftOrders,
  listQueueItems,
  saveDraftOrder,
  saveQueueItem,
} from "./adminOfflineStore";
import type { OfflineQueueItem } from "./adminOfflineTypes";

export interface SyncFlushSummary {
  processed: number;
  synced: number;
  conflicts: number;
  errors: number;
  sessionExpired: boolean;
  items: OfflineQueueItem[];
}

export async function refreshVerifiedAdminHeaders(
  explicitToken?: string | null
): Promise<{ headers: Record<string, string> | null; expired: boolean }> {
  try {
    if (auth.currentUser) {
      const freshToken = await auth.currentUser.getIdToken(true);
      if (freshToken) {
        return {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${freshToken}`,
          },
          expired: false,
        };
      }
    }
  } catch {
    // Fallback to existing header lookup below
  }

  if (explicitToken) {
    return {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${explicitToken}`,
      },
      expired: false,
    };
  }

  try {
    const rawHeaders = await getAdminAuthHeaders(true);
    const normalized = new Headers(rawHeaders);
    const authHeader = normalized.get("Authorization");
    if (authHeader) {
      const merged: Record<string, string> = {
        "Content-Type": "application/json",
      };
      normalized.forEach((value, key) => {
        merged[key] = value;
      });
      return {
        headers: merged,
        expired: false,
      };
    }
  } catch {
    return { headers: null, expired: true };
  }

  return { headers: null, expired: true };
}

export interface SyncTransport {
  send: (url: string, body: Record<string, any>, headers: Record<string, string>) => Promise<{
    ok: boolean;
    status: number;
    data: any;
  }>;
}

const defaultTransport: SyncTransport = {
  async send(url, body, headers) {
    const res = await fetch(buildApiUrl(url), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  },
};

function extractServerUpdatedAtIso(data: any): string | undefined {
  const raw = data?.order?.updatedAt ?? data?.updatedAt ?? data?.serverUpdatedAt;
  if (!raw) return undefined;
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  if (typeof raw?.seconds === "number") {
    return new Date(raw.seconds * 1000).toISOString();
  }
  if (typeof raw?.toDate === "function") {
    try {
      return raw.toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function mapQueueItemToRequest(
  item: OfflineQueueItem,
  overrideBaseVersion?: string | null
): {
  url: string;
  body: Record<string, any>;
} {
  const effectiveBaseVersion = overrideBaseVersion ?? item.baseVersion ?? undefined;

  if (item.type === "create_order_draft") {
    return {
      url: "/api/admin/orders",
      body: {
        orderData: {
          ...item.payload,
          idempotencyKey: item.id, // guarantees zero duplicate orders on retry
          isOfflineDraftOrigin: true,
        },
      },
    };
  }

  if (item.type === "update_order_draft") {
    return {
      url: `/api/orders/${encodeURIComponent(String(item.targetId || ""))}/update`,
      body: {
        expectedUpdatedAt: effectiveBaseVersion,
        updateData: {
          ...item.payload,
        },
      },
    };
  }

  // checklist_progress
  return {
    url: `/api/admin/orders/${encodeURIComponent(String(item.targetId || ""))}/production-checklist`,
    body: {
      ...item.payload,
      expectedUpdatedAt: effectiveBaseVersion,
    },
  };
}

export async function flushAdminOfflineQueue({
  userScope,
  explicitToken,
  transport = defaultTransport,
  skipAuthRefresh = false,
  onProgress,
}: {
  userScope: string;
  explicitToken?: string | null;
  transport?: SyncTransport;
  skipAuthRefresh?: boolean;
  onProgress?: (items: OfflineQueueItem[]) => void;
}): Promise<SyncFlushSummary> {
  const allItems = await listQueueItems(userScope);
  const queue = allItems.filter(
    (item) =>
      item.status === "pending" ||
      item.status === "error" ||
      item.status === "session_expired"
  );

  if (queue.length === 0) {
    return {
      processed: 0,
      synced: 0,
      conflicts: allItems.filter((i) => i.status === "conflict").length,
      errors: 0,
      sessionExpired: false,
      items: allItems,
    };
  }

  let headers: Record<string, string> | null = null;
  if (skipAuthRefresh && explicitToken) {
    headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${explicitToken}`,
    };
  } else {
    const authRes = await refreshVerifiedAdminHeaders(explicitToken);
    if (authRes.expired || !authRes.headers) {
      const updatedAt = new Date().toISOString();
      for (const item of queue) {
        await saveQueueItem(userScope, {
          ...item,
          status: "session_expired",
          lastError: "Sessão expirada. Faça login online novamente para sincronizar.",
          updatedAt,
        });
      }
      const nextItems = await listQueueItems(userScope);
      onProgress?.(nextItems);
      return {
        processed: 0,
        synced: 0,
        conflicts: nextItems.filter((i) => i.status === "conflict").length,
        errors: 0,
        sessionExpired: true,
        items: nextItems,
      };
    }
    headers = authRes.headers;
  }

  let processed = 0;
  let synced = 0;
  let conflicts = 0;
  let errors = 0;
  let sessionExpired = false;

  const drafts = await listDraftOrders(userScope);
  const draftMap = new Map(drafts.map((d) => [d.localId, d]));
  // Track updated server versions per target within the same sync batch to prevent false self-conflicts
  const latestVersionByTarget = new Map<string, string>();

  for (const item of queue) {
    processed++;
    const nowIso = new Date().toISOString();
    const syncingItem: OfflineQueueItem = {
      ...item,
      status: "syncing",
      attempts: item.attempts + 1,
      updatedAt: nowIso,
    };
    await saveQueueItem(userScope, syncingItem);

    try {
      const targetKey = item.targetId ? String(item.targetId) : "";
      const overrideBaseVersion = targetKey ? latestVersionByTarget.get(targetKey) : undefined;
      const reqDef = mapQueueItemToRequest(item, overrideBaseVersion);
      const response = await transport.send(reqDef.url, reqDef.body, headers);

      if (response.status === 401 || response.status === 403) {
        sessionExpired = true;
        await saveQueueItem(userScope, {
          ...syncingItem,
          status: "session_expired",
          lastError:
            response.data?.error ||
            "Autenticação expirada ou sem permissão. Entre online novamente para sincronizar.",
          updatedAt: new Date().toISOString(),
        });
        break;
      }

      if (response.status === 409) {
        conflicts++;
        await saveQueueItem(userScope, {
          ...syncingItem,
          status: "conflict",
          serverUpdatedAt: response.data?.serverUpdatedAt,
          lastError:
            response.data?.error ||
            "Conflito de edição: este registro foi alterado em outro dispositivo.",
          updatedAt: new Date().toISOString(),
        });
        const localDraft = item.targetId ? draftMap.get(item.targetId) : undefined;
        if (localDraft) {
          await saveDraftOrder(userScope, {
            ...localDraft,
            status: "conflict",
            updatedAt: new Date().toISOString(),
          });
        }
        continue;
      }

      if (!response.ok || response.data?.success === false) {
        errors++;
        await saveQueueItem(userScope, {
          ...syncingItem,
          status: "error",
          lastError:
            response.data?.error || `Falha HTTP ${response.status} ao sincronizar alteração.`,
          updatedAt: new Date().toISOString(),
        });
        continue;
      }

      const nextServerVersion = extractServerUpdatedAtIso(response.data);
      if (targetKey && nextServerVersion) {
        latestVersionByTarget.set(targetKey, nextServerVersion);
      }

      synced++;
      await saveQueueItem(userScope, {
        ...syncingItem,
        status: "synced",
        serverUpdatedAt: nextServerVersion || syncingItem.serverUpdatedAt,
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });

      // Remove local draft once backend confirmed creation (prevents duplicate resubmission)
      if (item.type === "create_order_draft" && item.payload?.localDraftId) {
        await deleteDraftOrder(userScope, String(item.payload.localDraftId));
      } else if (item.type === "update_order_draft" && item.targetId && draftMap.has(item.targetId)) {
        await deleteDraftOrder(userScope, item.targetId);
      }
    } catch (networkErr: any) {
      errors++;
      await saveQueueItem(userScope, {
        ...syncingItem,
        status: "pending",
        lastError: networkErr?.message || "Conexão interrompida durante o envio.",
        updatedAt: new Date().toISOString(),
      });
      // Stop draining remaining items if connection dropped again
      break;
    }
  }

  const nextItems = await listQueueItems(userScope);
  onProgress?.(nextItems);

  return {
    processed,
    synced,
    conflicts: nextItems.filter((i) => i.status === "conflict").length,
    errors,
    sessionExpired,
    items: nextItems,
  };
}
