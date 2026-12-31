import { useState, useEffect, useCallback, useRef } from "react";
import type { Customer, Insumo, Order, Product } from "@lapallyra/contracts";
import { generateRandomId } from "../services/adminOfflineCrypto";
import {
  authorizeOnlineOfflineGrant,
  clearUserOfflineVault,
  configureOfflinePin,
  deleteDraftOrder,
  deleteQueueItem,
  exportEncryptedVaultTransferPackage,
  getOfflineGrant,
  hasUnlockedOfflineKey,
  importEncryptedVaultTransferPackage,
  isOfflineGrantValid,
  listDraftOrders,
  listQueueItems,
  loadEncryptedSnapshot,
  lockOfflineKey,
  resolveUserScope,
  saveDraftOrder,
  saveEncryptedSnapshot,
  saveQueueItem,
  unlockOfflineGrantWithoutPin,
  unlockOfflineWithPin,
} from "../services/adminOfflineStore";
import { flushAdminOfflineQueue } from "../services/adminOfflineSync";
import {
  sanitizeClientsForOffline,
  sanitizeInsumosForOffline,
  sanitizeOrdersForOffline,
  sanitizeProductsForOffline,
  type OfflineAuthGrant,
  type OfflineClientSummary,
  type OfflineDraftOrder,
  type OfflineInsumoSummary,
  type OfflineOrderItemSummary,
  type OfflineOrderSummary,
  type OfflineProductSummary,
  type OfflineQueueItem,
} from "../services/adminOfflineTypes";

export type AdminOfflineVisualState =
  | "online"
  | "offline"
  | "syncing"
  | "pending";

export interface UseAdminOfflineParams {
  userId?: string | null;
  userEmail?: string | null;
  displayName?: string | null;
  role?: string | null;
  isAdmin: boolean;
  adminToken?: string | null;
  clients: Customer[];
  products: Product[];
  orders: Order[];
  insumos: Insumo[];
}

export function useAdminOffline({
  userId,
  userEmail,
  displayName,
  role,
  isAdmin,
  adminToken,
  clients,
  products,
  orders,
  insumos,
}: UseAdminOfflineParams) {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [userScope, setUserScope] = useState<string | null>(null);
  const [grant, setGrant] = useState<OfflineAuthGrant | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const [cachedClients, setCachedClients] = useState<OfflineClientSummary[]>([]);
  const [cachedProducts, setCachedProducts] = useState<OfflineProductSummary[]>([]);
  const [cachedOrders, setCachedOrders] = useState<OfflineOrderSummary[]>([]);
  const [cachedInsumos, setCachedInsumos] = useState<OfflineInsumoSummary[]>([]);
  const [drafts, setDrafts] = useState<OfflineDraftOrder[]>([]);
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([]);

  const flushingRef = useRef(false);
  const snapshotTimerRef = useRef<number | null>(null);

  const reloadVaultData = useCallback(async (scope: string) => {
    const [c, p, o, i, d, q, g] = await Promise.all([
      loadEncryptedSnapshot<OfflineClientSummary[]>(scope, "clients"),
      loadEncryptedSnapshot<OfflineProductSummary[]>(scope, "products"),
      loadEncryptedSnapshot<OfflineOrderSummary[]>(scope, "orders"),
      loadEncryptedSnapshot<OfflineInsumoSummary[]>(scope, "insumos"),
      listDraftOrders(scope),
      listQueueItems(scope),
      getOfflineGrant(scope),
    ]);
    if (c) setCachedClients(c);
    if (p) setCachedProducts(p);
    if (o) setCachedOrders(o);
    if (i) setCachedInsumos(i);
    setDrafts(d);
    setQueueItems(q);
    if (g) setGrant(g);
    setSessionExpired(q.some((item) => item.status === "session_expired"));
  }, []);

  // Track connectivity
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Initialize user-isolated offline vault once authenticated as admin
  useEffect(() => {
    const effectiveUserKey = userId || userEmail || "";
    if (!isAdmin || !effectiveUserKey) {
      setUserScope(null);
      setIsUnlocked(false);
      return;
    }

    let active = true;
    (async () => {
      try {
        const scope = await resolveUserScope(effectiveUserKey);
        if (!active) return;
        setUserScope(scope);

        if (isOnline) {
          const { grant: updatedGrant } = await authorizeOnlineOfflineGrant({
            userId: effectiveUserKey,
            email: userEmail,
            displayName,
            role,
          });
          if (!active) return;
          setGrant(updatedGrant);
          const unlocked = hasUnlockedOfflineKey(scope);
          setIsUnlocked(unlocked);
          if (unlocked) {
            await reloadVaultData(scope);
          }
        } else {
          const existingGrant = await getOfflineGrant(scope);
          if (!active) return;
          setGrant(existingGrant);
          if (existingGrant && isOfflineGrantValid(existingGrant)) {
            if (!existingGrant.hasPin) {
              const ok = await unlockOfflineGrantWithoutPin(scope);
              if (!active) return;
              setIsUnlocked(ok);
              if (ok) await reloadVaultData(scope);
            } else {
              const unlocked = hasUnlockedOfflineKey(scope);
              setIsUnlocked(unlocked);
              if (unlocked) await reloadVaultData(scope);
            }
          } else {
            lockOfflineKey(scope);
            setIsUnlocked(false);
          }
        }
      } catch (err) {
        console.warn("[AdminOffline] Falha ao inicializar cofre offline:", err);
      }
    })();

    return () => {
      active = false;
    };
  }, [isAdmin, userId, userEmail, displayName, role, isOnline, reloadVaultData]);

  // Debounced encrypted snapshot persistence while online & unlocked (quota-friendly)
  useEffect(() => {
    if (!isOnline || !isAdmin || !userScope || !isUnlocked) return;
    if (
      clients.length === 0 &&
      products.length === 0 &&
      orders.length === 0 &&
      insumos.length === 0
    ) {
      return;
    }

    if (snapshotTimerRef.current) {
      window.clearTimeout(snapshotTimerRef.current);
    }

    snapshotTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          const sClients = sanitizeClientsForOffline(clients);
          const sProducts = sanitizeProductsForOffline(products);
          const sOrders = sanitizeOrdersForOffline(orders);
          const sInsumos = sanitizeInsumosForOffline(insumos);

          await Promise.all([
            sClients.length > 0 ? saveEncryptedSnapshot(userScope, "clients", sClients) : Promise.resolve(),
            sProducts.length > 0 ? saveEncryptedSnapshot(userScope, "products", sProducts) : Promise.resolve(),
            sOrders.length > 0 ? saveEncryptedSnapshot(userScope, "orders", sOrders) : Promise.resolve(),
            sInsumos.length > 0 ? saveEncryptedSnapshot(userScope, "insumos", sInsumos) : Promise.resolve(),
          ]);

          setCachedClients(sClients.length > 0 ? sClients : cachedClients);
          setCachedProducts(sProducts.length > 0 ? sProducts : cachedProducts);
          setCachedOrders(sOrders.length > 0 ? sOrders : cachedOrders);
          setCachedInsumos(sInsumos.length > 0 ? sInsumos : cachedInsumos);
          const updatedGrant = await getOfflineGrant(userScope);
          if (updatedGrant) setGrant(updatedGrant);
        } catch (err) {
          console.warn("[AdminOffline] Falha ao atualizar cache criptografado:", err);
        }
      })();
    }, 1500);

    return () => {
      if (snapshotTimerRef.current) {
        window.clearTimeout(snapshotTimerRef.current);
      }
    };
  }, [isOnline, isAdmin, userScope, isUnlocked, clients, products, orders, insumos]);

  const syncNow = useCallback(async () => {
    if (!userScope || !isUnlocked || !isOnline || flushingRef.current) return null;
    flushingRef.current = true;
    setIsSyncing(true);
    setLastSyncError(null);
    try {
      const summary = await flushAdminOfflineQueue({
        userScope,
        explicitToken: adminToken,
        onProgress: (items) => setQueueItems(items),
      });
      setSessionExpired(summary.sessionExpired);
      if (summary.conflicts > 0) {
        setLastSyncError(
          `${summary.conflicts} alteração(ões) com conflito de versão aguardando decisão.`
        );
      } else if (summary.sessionExpired) {
        setLastSyncError("Sessão expirada. Entre online novamente para concluir o envio.");
      } else if (summary.errors > 0) {
        setLastSyncError(`${summary.errors} alteração(ões) falharam ao sincronizar.`);
      }
      await reloadVaultData(userScope);
      return summary;
    } catch (err: any) {
      setLastSyncError(err?.message || "Erro ao sincronizar fila offline.");
      return null;
    } finally {
      flushingRef.current = false;
      setIsSyncing(false);
    }
  }, [userScope, isUnlocked, isOnline, adminToken, reloadVaultData]);

  const hasPendingQueueItems = queueItems.some((i) => i.status === "pending");

  // Automatic queue drain when connection returns and vault is unlocked
  useEffect(() => {
    if (!isOnline || !isUnlocked || !userScope) return;
    if (hasPendingQueueItems && !flushingRef.current) {
      void syncNow();
    }
  }, [isOnline, isUnlocked, userScope, hasPendingQueueItems, syncNow]);

  const createOfflineOrderDraft = useCallback(
    async ({
      customerId,
      customerName,
      items,
      deliveryDate,
      deliveryMethod,
      observations,
    }: {
      customerId?: string;
      customerName: string;
      items: OfflineOrderItemSummary[];
      deliveryDate?: string;
      deliveryMethod?: string;
      observations?: string;
    }) => {
      if (!userScope || !isUnlocked || !grant) {
        throw new Error("Desbloqueie o modo offline antes de criar rascunhos.");
      }
      const cleanName = customerName.trim();
      if (!cleanName) throw new Error("Informe o nome do cliente.");
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error("Adicione pelo menos um item ao rascunho.");
      }

      const nowIso = new Date().toISOString();
      const localId = generateRandomId("draft");
      const total = Number(
        items.reduce((sum, it) => sum + Number(it.quantity || 1) * Number(it.price || 0), 0).toFixed(2)
      );

      const draft: OfflineDraftOrder = {
        localId,
        userScope,
        deviceId: grant.deviceId,
        customerId: customerId || undefined,
        customerName: cleanName,
        deliveryDate: deliveryDate || "",
        deliveryMethod: deliveryMethod || "pickup",
        observations: String(observations || "").slice(0, 400),
        items,
        total,
        status: "pending_sync",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await saveDraftOrder(userScope, draft);

      const queueItem: OfflineQueueItem = {
        id: `offline_draft_${localId}`,
        userScope,
        deviceId: grant.deviceId,
        type: "create_order_draft",
        targetId: localId,
        payload: {
          localDraftId: localId,
          customerId: draft.customerId,
          customerName: draft.customerName,
          deliveryDate: draft.deliveryDate,
          deliveryMethod: draft.deliveryMethod,
          observations: draft.observations,
          items: draft.items,
          total: draft.total,
          status: "waiting_payment",
          paymentStatus: "pending",
        },
        summary: `Novo pedido (rascunho): ${draft.customerName} — ${items.length} item(ns)`,
        status: "pending",
        attempts: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await saveQueueItem(userScope, queueItem);
      await reloadVaultData(userScope);
      return draft;
    },
    [userScope, isUnlocked, grant, reloadVaultData]
  );

  const updateOfflineOrderDraft = useCallback(
    async ({
      orderId,
      baseVersion,
      observations,
      deliveryDate,
      items,
      isLocalDraft,
    }: {
      orderId: string;
      baseVersion?: string | null;
      observations?: string;
      deliveryDate?: string;
      items?: OfflineOrderItemSummary[];
      isLocalDraft?: boolean;
    }) => {
      if (!userScope || !isUnlocked || !grant) {
        throw new Error("Desbloqueie o modo offline antes de editar.");
      }
      const nowIso = new Date().toISOString();

      if (isLocalDraft) {
        const existingDraft = drafts.find((d) => d.localId === orderId);
        if (!existingDraft) throw new Error("Rascunho local não encontrado.");
        const nextItems = items ?? existingDraft.items;
        const nextTotal = Number(
          nextItems
            .reduce((sum, it) => sum + Number(it.quantity || 1) * Number(it.price || 0), 0)
            .toFixed(2)
        );
        const updatedDraft: OfflineDraftOrder = {
          ...existingDraft,
          observations: observations ?? existingDraft.observations,
          deliveryDate: deliveryDate ?? existingDraft.deliveryDate,
          items: nextItems,
          total: nextTotal,
          updatedAt: nowIso,
        };
        await saveDraftOrder(userScope, updatedDraft);

        const queueId = `offline_draft_${orderId}`;
        const existingQueue = queueItems.find((q) => q.id === queueId);
        if (existingQueue) {
          await saveQueueItem(userScope, {
            ...existingQueue,
            payload: {
              ...existingQueue.payload,
              observations: updatedDraft.observations,
              deliveryDate: updatedDraft.deliveryDate,
              items: updatedDraft.items,
              total: updatedDraft.total,
            },
            summary: `Novo pedido (rascunho editado): ${updatedDraft.customerName}`,
            status: "pending",
            updatedAt: nowIso,
          });
        }
        await reloadVaultData(userScope);
        return;
      }

      const queueItem: OfflineQueueItem = {
        id: generateRandomId("edit"),
        userScope,
        deviceId: grant.deviceId,
        type: "update_order_draft",
        targetId: orderId,
        baseVersion: baseVersion || null,
        payload: {
          ...(observations !== undefined ? { observations } : {}),
          ...(deliveryDate !== undefined ? { deliveryDate } : {}),
          ...(items !== undefined ? { items } : {}),
        },
        summary: `Edição de rascunho no pedido #${orderId.slice(0, 8)}`,
        status: "pending",
        attempts: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await saveQueueItem(userScope, queueItem);
      await reloadVaultData(userScope);
    },
    [userScope, isUnlocked, grant, drafts, queueItems, reloadVaultData]
  );

  const enqueueChecklistProgress = useCallback(
    async ({
      orderId,
      orderCode,
      unitId,
      unitLabel,
      completed,
      baseVersion,
    }: {
      orderId: string;
      orderCode?: string;
      unitId: string;
      unitLabel?: string;
      completed: boolean;
      baseVersion?: string | null;
    }) => {
      if (!userScope || !isUnlocked || !grant) {
        throw new Error("Desbloqueie o modo offline antes de registrar o checklist.");
      }
      const nowIso = new Date().toISOString();

      // Update local cached order snapshot optimistically for immediate feedback
      const nextOrders = cachedOrders.map((o) => {
        if (o.id !== orderId) return o;
        const nextChecklist = o.productionUnitChecklist.map((u) =>
          u.id === unitId ? { ...u, completed, locked: completed } : u
        );
        return {
          ...o,
          productionUnitChecklist: nextChecklist,
          producedUnits: nextChecklist.filter((u) => u.completed).length,
          totalUnits: nextChecklist.length,
        };
      });
      setCachedOrders(nextOrders);
      await saveEncryptedSnapshot(userScope, "orders", nextOrders);

      const queueItem: OfflineQueueItem = {
        id: generateRandomId("chk"),
        userScope,
        deviceId: grant.deviceId,
        type: "checklist_progress",
        targetId: orderId,
        baseVersion: baseVersion || null,
        payload: {
          unitId,
          action: completed ? "complete" : "reopen",
          completed,
        },
        summary: `Checklist #${orderCode || orderId.slice(0, 8)}: ${unitLabel || unitId} → ${completed ? "Concluído" : "Reaberto"}`,
        status: "pending",
        attempts: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await saveQueueItem(userScope, queueItem);
      await reloadVaultData(userScope);
    },
    [userScope, isUnlocked, grant, cachedOrders, reloadVaultData]
  );

  const resolveConflictDiscard = useCallback(
    async (queueId: string) => {
      if (!userScope) return;
      const item = queueItems.find((q) => q.id === queueId);
      await deleteQueueItem(userScope, queueId);
      if (item?.type === "create_order_draft" && item.payload?.localDraftId) {
        await deleteDraftOrder(userScope, String(item.payload.localDraftId));
      } else if (item?.type === "update_order_draft" && item.targetId) {
        await deleteDraftOrder(userScope, item.targetId);
      }
      await reloadVaultData(userScope);
    },
    [userScope, queueItems, reloadVaultData]
  );

  const resolveConflictRetryForce = useCallback(
    async (queueId: string) => {
      if (!userScope) return;
      const item = queueItems.find((q) => q.id === queueId);
      if (!item) return;
      await saveQueueItem(userScope, {
        ...item,
        baseVersion: item.serverUpdatedAt || null,
        status: "pending",
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
      await reloadVaultData(userScope);
      if (isOnline) {
        await syncNow();
      }
    },
    [userScope, queueItems, isOnline, reloadVaultData, syncNow]
  );

  const setupPin = useCallback(
    async (pin: string) => {
      if (!userScope) throw new Error("Usuário não identificado.");
      await configureOfflinePin(userScope, pin);
      const updated = await getOfflineGrant(userScope);
      if (updated) setGrant(updated);
      setIsUnlocked(true);
    },
    [userScope]
  );

  const unlockWithPin = useCallback(
    async (pin: string) => {
      if (!userScope) return false;
      const ok = await unlockOfflineWithPin(userScope, pin);
      if (ok) {
        setIsUnlocked(true);
        await reloadVaultData(userScope);
      }
      return ok;
    },
    [userScope, reloadVaultData]
  );

  const lockNow = useCallback(() => {
    if (userScope) lockOfflineKey(userScope);
    setIsUnlocked(false);
  }, [userScope]);

  const purgeVault = useCallback(async () => {
    if (!userScope) return;
    await clearUserOfflineVault(userScope);
    setCachedClients([]);
    setCachedProducts([]);
    setCachedOrders([]);
    setCachedInsumos([]);
    setDrafts([]);
    setQueueItems([]);
    setGrant(null);
    setIsUnlocked(false);
  }, [userScope]);

  const exportVaultTransfer = useCallback(
    async (transferPassphrase: string) => {
      if (!userScope || !isUnlocked) {
        throw new Error("Desbloqueie o cofre offline antes de exportar o pacote de transferência.");
      }
      return exportEncryptedVaultTransferPackage(userScope, transferPassphrase);
    },
    [userScope, isUnlocked]
  );

  const importVaultTransfer = useCallback(
    async (rawPackageJson: string, transferPassphrase: string) => {
      if (!userScope || !isUnlocked) {
        throw new Error("Desbloqueie o cofre offline antes de importar o pacote de transferência.");
      }
      const result = await importEncryptedVaultTransferPackage(
        userScope,
        rawPackageJson,
        transferPassphrase
      );
      await reloadVaultData(userScope);
      return result;
    },
    [userScope, isUnlocked, reloadVaultData]
  );

  const pendingQueueItems = queueItems.filter(
    (q) =>
      q.status === "pending" ||
      q.status === "syncing" ||
      q.status === "conflict" ||
      q.status === "error" ||
      q.status === "session_expired"
  );
  const pendingCount = pendingQueueItems.length;
  const conflictCount = queueItems.filter((q) => q.status === "conflict").length;

  const visualState: AdminOfflineVisualState = !isOnline
    ? "offline"
    : isSyncing
      ? "syncing"
      : pendingCount > 0
        ? "pending"
        : "online";

  return {
    isOnline,
    visualState,
    pendingCount,
    conflictCount,
    sessionExpired,
    lastSyncError,
    isSyncing,
    isUnlocked,
    grant,
    cachedClients,
    cachedProducts,
    cachedOrders,
    cachedInsumos,
    drafts,
    queueItems,
    pendingQueueItems,
    syncNow,
    createOfflineOrderDraft,
    updateOfflineOrderDraft,
    enqueueChecklistProgress,
    resolveConflictDiscard,
    resolveConflictRetryForce,
    setupPin,
    unlockWithPin,
    lockNow,
    purgeVault,
    exportVaultTransfer,
    importVaultTransfer,
  };
}
