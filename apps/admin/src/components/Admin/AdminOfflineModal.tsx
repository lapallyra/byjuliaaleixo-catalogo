import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Wifi,
  WifiOff,
  RefreshCw,
  ShieldCheck,
  Lock,
  Unlock,
  Plus,
  CheckSquare,
  Square,
  Users,
  Box,
  ShoppingBag,
  Archive,
  AlertTriangle,
  Trash2,
  Send,
  Edit3,
  Clock,
  Download,
  Upload,
} from "lucide-react";
import { formatCurrency } from "@lapallyra/domain-rules";
import { safeFormat } from "@lapallyra/domain-rules";
import type {
  OfflineAuthGrant,
  OfflineClientSummary,
  OfflineDraftOrder,
  OfflineInsumoSummary,
  OfflineOrderItemSummary,
  OfflineOrderSummary,
  OfflineProductSummary,
  OfflineQueueItem,
} from "../../services/adminOfflineTypes";
import type { AdminOfflineVisualState } from "../../hooks/useAdminOffline";
import { appToast } from "../AppDialogProvider";

const formatDateBR = (value: any): string => safeFormat(value, "dd/MM/yyyy HH:mm");

type OfflineTab = "queue" | "orders" | "clients" | "products" | "inventory" | "security";

interface AdminOfflineModalProps {
  onClose: () => void;
  isOnline: boolean;
  visualState: AdminOfflineVisualState;
  isUnlocked: boolean;
  isSyncing: boolean;
  sessionExpired: boolean;
  lastSyncError: string | null;
  grant: OfflineAuthGrant | null;
  cachedClients: OfflineClientSummary[];
  cachedProducts: OfflineProductSummary[];
  cachedOrders: OfflineOrderSummary[];
  cachedInsumos: OfflineInsumoSummary[];
  drafts: OfflineDraftOrder[];
  queueItems: OfflineQueueItem[];
  onSyncNow: () => Promise<any>;
  onCreateDraft: (input: {
    customerId?: string;
    customerName: string;
    items: OfflineOrderItemSummary[];
    deliveryDate?: string;
    deliveryMethod?: string;
    observations?: string;
  }) => Promise<any>;
  onUpdateDraft: (input: {
    orderId: string;
    baseVersion?: string | null;
    observations?: string;
    deliveryDate?: string;
    items?: OfflineOrderItemSummary[];
    isLocalDraft?: boolean;
  }) => Promise<any>;
  onToggleChecklist: (input: {
    orderId: string;
    orderCode?: string;
    unitId: string;
    unitLabel?: string;
    completed: boolean;
    baseVersion?: string | null;
  }) => Promise<any>;
  onResolveDiscard: (queueId: string) => Promise<void>;
  onResolveRetryForce: (queueId: string) => Promise<void>;
  onSetupPin: (pin: string) => Promise<void>;
  onUnlockPin: (pin: string) => Promise<boolean>;
  onLockNow: () => void;
  onPurgeVault: () => Promise<void>;
  onExportVaultTransfer?: (passphrase: string) => Promise<unknown>;
  onImportVaultTransfer?: (
    rawPackageJson: string,
    passphrase: string
  ) => Promise<{
    importedDrafts: number;
    importedQueueItems: number;
    skippedDuplicates: number;
    sourceOrigin: string;
  }>;
}

const QUEUE_STATUS_LABELS: Record<OfflineQueueItem["status"], { label: string; cls: string }> = {
  pending: { label: "Aguardando envio", cls: "text-amber-700 bg-amber-50 border-amber-200" },
  syncing: { label: "Sincronizando", cls: "text-[#0F2C59] bg-[#0F2C59]/5 border-[#0F2C59]/20" },
  conflict: { label: "Conflito de edição", cls: "text-rose-700 bg-rose-50 border-rose-200" },
  error: { label: "Falha no envio", cls: "text-rose-700 bg-rose-50 border-rose-200" },
  session_expired: { label: "Sessão expirada", cls: "text-amber-800 bg-amber-100 border-amber-300" },
  synced: { label: "Sincronizado", cls: "text-emerald-700 bg-emerald-50 border-emerald-200" },
};

export const AdminOfflineModal: React.FC<AdminOfflineModalProps> = ({
  onClose,
  isOnline,
  visualState,
  isUnlocked,
  isSyncing,
  sessionExpired,
  lastSyncError,
  grant,
  cachedClients,
  cachedProducts,
  cachedOrders,
  cachedInsumos,
  drafts,
  queueItems,
  onSyncNow,
  onCreateDraft,
  onUpdateDraft,
  onToggleChecklist,
  onResolveDiscard,
  onResolveRetryForce,
  onSetupPin,
  onUnlockPin,
  onLockNow,
  onPurgeVault,
  onExportVaultTransfer,
  onImportVaultTransfer,
}) => {
  const [activeTab, setActiveTab] = useState<OfflineTab>("queue");
  const [search, setSearch] = useState("");
  const [unlockInput, setUnlockInput] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [transferPassphrase, setTransferPassphrase] = useState("");
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);

  // Quick offline draft form
  const [showDraftForm, setShowDraftForm] = useState(false);
  const [editingTarget, setEditingTarget] = useState<{
    id: string;
    isLocalDraft: boolean;
    baseVersion?: string | null;
    customerName: string;
  } | null>(null);
  const [draftCustomerName, setDraftCustomerName] = useState("");
  const [draftCustomerId, setDraftCustomerId] = useState("");
  const [draftDeliveryDate, setDraftDeliveryDate] = useState("");
  const [draftObservations, setDraftObservations] = useState("");
  const [draftItemName, setDraftItemName] = useState("");
  const [draftItemQty, setDraftItemQty] = useState(1);
  const [draftItemPrice, setDraftItemPrice] = useState(0);
  const [savingDraft, setSavingDraft] = useState(false);

  const pendingItems = useMemo(
    () => queueItems.filter((q) => q.status !== "synced"),
    [queueItems]
  );

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cachedClients;
    return cachedClients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
    );
  }, [cachedClients, search]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cachedProducts;
    return cachedProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [cachedProducts, search]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cachedOrders;
    return cachedOrders.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q)
    );
  }, [cachedOrders, search]);

  const filteredInsumos = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cachedInsumos;
    return cachedInsumos.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
    );
  }, [cachedInsumos, search]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const ok = await onUnlockPin(unlockInput);
    if (!ok) {
      setPinError("Senha ou frase de acesso incorreta, ou autorização offline expirada.");
      return;
    }
    setUnlockInput("");
    appToast("Cofre offline desbloqueado.", "success");
  };

  const handleSetupPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (newPin.trim() !== confirmPin.trim()) {
      setPinError(
        confirmPin
          ? "As senhas/frases digitadas não conferem."
          : "Confirme a nova senha ou frase de acesso antes de salvar."
      );
      return;
    }
    try {
      await onSetupPin(newPin);
      setNewPin("");
      setConfirmPin("");
      appToast("Senha forte offline configurada com PBKDF2-SHA256 (600.000 iterações).", "success");
    } catch (err: any) {
      setPinError(err?.message || "Não foi possível configurar a senha offline.");
    }
  };

  const handleExportVaultTransfer = async () => {
    if (!onExportVaultTransfer) return;
    setTransferError(null);
    setTransferBusy(true);
    try {
      const pkg = await onExportVaultTransfer(transferPassphrase);
      const blob = new Blob([JSON.stringify(pkg, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cofre-admin-lapallyra-${new Date().toISOString().slice(0, 10)}.vault.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setTransferPassphrase("");
      appToast("Pacote criptografado exportado para migração de domínio.", "success");
    } catch (err: any) {
      setTransferError(err?.message || "Não foi possível exportar o pacote criptografado.");
    } finally {
      setTransferBusy(false);
    }
  };

  const handleImportVaultTransferFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onImportVaultTransfer) return;
    setTransferError(null);
    setTransferBusy(true);
    try {
      const rawText = await file.text();
      const result = await onImportVaultTransfer(rawText, transferPassphrase);
      setTransferPassphrase("");
      appToast(
        `Migração concluída: ${result.importedDrafts} rascunho(s) e ${result.importedQueueItems} item(ns) na fila importados.`,
        "success"
      );
    } catch (err: any) {
      setTransferError(err?.message || "Não foi possível importar o pacote criptografado.");
    } finally {
      setTransferBusy(false);
    }
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDraft(true);
    try {
      if (editingTarget) {
        await onUpdateDraft({
          orderId: editingTarget.id,
          isLocalDraft: editingTarget.isLocalDraft,
          baseVersion: editingTarget.baseVersion,
          deliveryDate: draftDeliveryDate || undefined,
          observations: draftObservations,
        });
        appToast("Alteração salva na fila offline.", "success");
      } else {
        await onCreateDraft({
          customerId: draftCustomerId || undefined,
          customerName: draftCustomerName,
          deliveryDate: draftDeliveryDate || undefined,
          observations: draftObservations,
          items: [
            {
              name: draftItemName.trim() || "Item personalizado",
              quantity: Math.max(1, Number(draftItemQty) || 1),
              price: Math.max(0, Number(draftItemPrice) || 0),
            },
          ],
        });
        appToast("Rascunho de pedido salvo localmente para sincronização.", "success");
      }
      setShowDraftForm(false);
      setEditingTarget(null);
      setDraftCustomerName("");
      setDraftCustomerId("");
      setDraftDeliveryDate("");
      setDraftObservations("");
      setDraftItemName("");
      setDraftItemQty(1);
      setDraftItemPrice(0);
    } catch (err: any) {
      appToast(err?.message || "Erro ao salvar rascunho offline.", "error");
    } finally {
      setSavingDraft(false);
    }
  };

  const startEditLocalDraft = (d: OfflineDraftOrder) => {
    setEditingTarget({
      id: d.localId,
      isLocalDraft: true,
      customerName: d.customerName,
    });
    setDraftCustomerName(d.customerName);
    setDraftDeliveryDate(d.deliveryDate || "");
    setDraftObservations(d.observations || "");
    setShowDraftForm(true);
    setActiveTab("orders");
  };

  const startEditSyncedOrder = (o: OfflineOrderSummary) => {
    setEditingTarget({
      id: o.id,
      isLocalDraft: false,
      baseVersion: o.updatedAt || null,
      customerName: o.customerName,
    });
    setDraftCustomerName(o.customerName);
    setDraftDeliveryDate(o.deliveryDate || "");
    setDraftObservations(o.observations || "");
    setShowDraftForm(true);
    setActiveTab("orders");
  };

  const content = (
    <div
      className="fixed inset-0 z-[120] bg-[#0F2C59]/35 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[92dvh] rounded-t-[20px] sm:rounded-[16px] bg-[#FAF8F5] border border-[#D4AF37]/35 shadow-[0_24px_64px_-20px_rgba(15,44,89,0.45),inset_0_-2px_0_rgba(212,175,55,0.45)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-3 sm:px-4 py-3 bg-white/80 backdrop-blur-md border-b border-[#0F2C59]/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59]/5 border border-[#D4AF37]/40 flex items-center justify-center text-[#0F2C59] shrink-0">
              {isOnline ? <Wifi size={20} strokeWidth={1.75} /> : <WifiOff size={20} strokeWidth={1.75} className="text-amber-600" />}
            </div>
            <div className="min-w-0">
              <h2 className="whitespace-nowrap text-[clamp(1rem,2vw,1.15rem)] font-semibold text-[#0F2C59] leading-tight">
                Modo Offline Administrativo
              </h2>
              <p className="text-[11px] text-[#64748B] truncate">
                {visualState === "online"
                  ? "Conectado — cache criptografado atualizado automaticamente"
                  : visualState === "offline"
                    ? "Sem conexão — alterações ficam na fila protegida deste dispositivo"
                    : visualState === "syncing"
                      ? "Sincronizando alterações com o servidor..."
                      : `${pendingItems.length} alteração(ões) aguardando envio`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOnline && isUnlocked && (
              <button
                type="button"
                onClick={() => void onSyncNow()}
                disabled={isSyncing}
                className="h-9 px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={15} className={isSyncing ? "animate-spin" : ""} />
                <span className="hidden sm:inline">{isSyncing ? "Sincronizando..." : "Sincronizar"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar central offline"
              className="w-9 h-9 rounded-[10px] border border-slate-200 bg-white flex items-center justify-center text-[#475569] hover:text-[#0F2C59] cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Locked view */}
        {!isUnlocked ? (
          <div className="p-6 flex flex-col items-center text-center gap-4">
            <div className="w-12 h-12 rounded-[12px] bg-[#0F2C59]/10 border border-[#D4AF37]/50 flex items-center justify-center text-[#0F2C59]">
              <Lock size={22} />
            </div>
            <div>
              <h3 className="whitespace-nowrap text-[17px] font-semibold text-[#0F2C59]">
                Cofre Offline Bloqueado
              </h3>
              <p className="text-[12px] text-[#64748B] mt-1 max-w-md">
                {grant?.hasPin
                  ? "Digite sua senha ou frase de acesso offline (independente do PIN de 4 dígitos) para desbloquear consultas, rascunhos e checklist."
                  : "Conecte-se à internet com uma sessão administrativa válida para autorizar o acesso offline (validade de 12h)."}
              </p>
              {grant?.hasPin && (grant.pbkdf2Iterations || 0) < 600_000 && (
                <p className="text-[11px] text-[#A88334] mt-1.5 max-w-md">
                  Ao desbloquear, seu cofre será migrado automaticamente para PBKDF2-SHA256 com 600.000 iterações preservando todos os rascunhos.
                </p>
              )}
            </div>
            {grant?.hasPin && (
              <form onSubmit={handleUnlockSubmit} className="w-full max-w-xs flex flex-col gap-2">
                <input
                  type="password"
                  autoComplete="current-password"
                  value={unlockInput}
                  onChange={(e) => setUnlockInput(e.target.value)}
                  placeholder="Senha ou frase de acesso offline"
                  className="min-h-[42px] px-3 rounded-[10px] border border-[#0F2C59]/20 bg-white text-[14px] text-[#1B2537] focus:outline-none focus:border-[#D4AF37]"
                />
                {pinError && <p className="text-[12px] text-rose-600">{pinError}</p>}
                <button
                  type="submit"
                  className="min-h-[42px] rounded-[10px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[13px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Unlock size={16} />
                  <span>Desbloquear</span>
                </button>
              </form>
            )}
          </div>
        ) : (
          <>
            {/* Alerts */}
            {(sessionExpired || lastSyncError) && (
              <div className="mx-3 mt-3 px-3 py-2 rounded-[10px] bg-amber-50 border border-amber-300/80 text-amber-900 text-[12px] flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0 text-amber-700" />
                <span>
                  {sessionExpired
                    ? "Sessão expirada: faça login online novamente para enviar as alterações pendentes. Seus rascunhos estão preservados localmente."
                    : lastSyncError}
                </span>
              </div>
            )}

            {/* Tabs */}
            <div className="px-3 pt-3 pb-2 border-b border-[#0F2C59]/10 flex items-center gap-1.5 overflow-x-auto shrink-0">
              {[
                { id: "queue", label: `Fila (${pendingItems.length})`, icon: Send },
                { id: "orders", label: `Pedidos (${cachedOrders.length + drafts.length})`, icon: ShoppingBag },
                { id: "clients", label: `Clientes (${cachedClients.length})`, icon: Users },
                { id: "products", label: `Produtos (${cachedProducts.length})`, icon: Box },
                { id: "inventory", label: `Estoque (${cachedInsumos.length})`, icon: Archive },
                { id: "security", label: "Segurança", icon: ShieldCheck },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as OfflineTab)}
                    className={`h-9 px-3 rounded-[10px] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                      active
                        ? "bg-[#0F2C59] text-white shadow-[0_4px_10px_-4px_rgba(15,44,89,0.5)]"
                        : "bg-white/75 text-[#1B2537] border border-[#0F2C59]/10 hover:border-[#D4AF37]/60"
                    }`}
                  >
                    <Icon size={15} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="p-3 overflow-y-auto flex-1 space-y-3">
              {/* Online-only safety reminder */}
              <div className="px-3 py-2 rounded-[10px] bg-[#0F2C59]/[0.04] border border-[#0F2C59]/12 text-[11px] text-[#1B2537] flex items-center gap-2">
                <ShieldCheck size={15} className="text-[#A88334] shrink-0" />
                <span>
                  Pagamentos, movimentações financeiras e baixas de estoque são efetivados exclusivamente mediante validação online.
                </span>
              </div>

              {(activeTab === "clients" || activeTab === "products" || activeTab === "orders" || activeTab === "inventory") && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filtrar registros em cache..."
                    className="h-9 px-3 rounded-[10px] border border-[#0F2C59]/15 bg-white text-[12px] text-[#1B2537] flex-1 min-w-[180px] focus:outline-none focus:border-[#D4AF37]"
                  />
                  {activeTab === "orders" && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTarget(null);
                        setDraftCustomerName("");
                        setDraftDeliveryDate("");
                        setDraftObservations("");
                        setShowDraftForm((v) => !v);
                      }}
                      className="h-9 px-3 rounded-[10px] bg-[#0F2C59] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={15} />
                      <span>Novo rascunho</span>
                    </button>
                  )}
                </div>
              )}

              {/* QUEUE TAB */}
              {activeTab === "queue" && (
                <div className="space-y-2">
                  {pendingItems.length === 0 ? (
                    <div className="py-8 text-center text-[13px] text-[#64748B] bg-white/70 rounded-[12px] border border-[#0F2C59]/10">
                      Nenhuma alteração pendente na fila local.
                    </div>
                  ) : (
                    pendingItems.map((item) => {
                      const st = QUEUE_STATUS_LABELS[item.status] || QUEUE_STATUS_LABELS.pending;
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-[12px] bg-white/85 border border-[#0F2C59]/12 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-0.5">
                              <span className={`px-2 py-0.5 rounded-[6px] border text-[10px] font-semibold ${st.cls}`}>
                                {st.label}
                              </span>
                              <span className="text-[12px] font-semibold text-[#0F2C59] truncate">
                                {item.summary}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#64748B]">
                              Criado em {formatDateBR(item.createdAt)} · Tentativas: {item.attempts}
                              {item.lastError ? ` · ${item.lastError}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.status === "conflict" && (
                              <button
                                type="button"
                                onClick={() => void onResolveRetryForce(item.id)}
                                className="h-8 px-2.5 rounded-[8px] bg-[#0F2C59] text-white text-[11px] font-medium cursor-pointer"
                              >
                                Reenviar minha edição
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void onResolveDiscard(item.id)}
                              className="h-8 px-2.5 rounded-[8px] border border-rose-200 text-rose-700 bg-rose-50 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 size={13} />
                              <span>Descartar</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* ORDERS + DRAFTS + CHECKLIST TAB */}
              {activeTab === "orders" && (
                <div className="space-y-3">
                  {showDraftForm && (
                    <form
                      onSubmit={handleSaveDraft}
                      className="p-3 rounded-[12px] bg-white border border-[#D4AF37]/50 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="whitespace-nowrap text-[13px] font-semibold text-[#0F2C59]">
                          {editingTarget ? `Editar rascunho — ${editingTarget.customerName}` : "Novo rascunho de pedido offline"}
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            setShowDraftForm(false);
                            setEditingTarget(null);
                          }}
                          className="text-[11px] text-[#64748B] hover:text-[#0F2C59] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                      {!editingTarget && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            list="offline-clients-datalist"
                            value={draftCustomerName}
                            onChange={(e) => {
                              setDraftCustomerName(e.target.value);
                              const found = cachedClients.find((c) => c.name === e.target.value);
                              setDraftCustomerId(found?.id || "");
                            }}
                            placeholder="Nome do cliente *"
                            className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px]"
                          />
                          <datalist id="offline-clients-datalist">
                            {cachedClients.map((c) => (
                              <option key={c.id} value={c.name} />
                            ))}
                          </datalist>
                          <input
                            type="date"
                            value={draftDeliveryDate}
                            onChange={(e) => setDraftDeliveryDate(e.target.value)}
                            className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px]"
                          />
                          <input
                            type="text"
                            required
                            list="offline-products-datalist"
                            value={draftItemName}
                            onChange={(e) => {
                              setDraftItemName(e.target.value);
                              const found = cachedProducts.find((p) => p.name === e.target.value);
                              if (found) setDraftItemPrice(found.retailPrice);
                            }}
                            placeholder="Produto / item *"
                            className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px]"
                          />
                          <datalist id="offline-products-datalist">
                            {cachedProducts.map((p) => (
                              <option key={p.id} value={p.name} />
                            ))}
                          </datalist>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="number"
                              min={1}
                              value={draftItemQty}
                              onChange={(e) => setDraftItemQty(Number(e.target.value) || 1)}
                              placeholder="Qtd"
                              className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px]"
                            />
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={draftItemPrice}
                              onChange={(e) => setDraftItemPrice(Number(e.target.value) || 0)}
                              placeholder="Preço (R$)"
                              className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px]"
                            />
                          </div>
                        </div>
                      )}
                      {editingTarget && (
                        <input
                          type="date"
                          value={draftDeliveryDate}
                          onChange={(e) => setDraftDeliveryDate(e.target.value)}
                          className="h-9 px-3 rounded-[8px] border border-slate-200 text-[12px] w-full sm:w-auto"
                        />
                      )}
                      <textarea
                        value={draftObservations}
                        onChange={(e) => setDraftObservations(e.target.value)}
                        placeholder="Observações do pedido (rascunho)"
                        rows={2}
                        className="w-full px-3 py-2 rounded-[8px] border border-slate-200 text-[12px]"
                      />
                      <button
                        type="submit"
                        disabled={savingDraft}
                        className="h-9 px-4 rounded-[8px] bg-[#0F2C59] text-white text-[12px] font-medium cursor-pointer"
                      >
                        {savingDraft ? "Salvando..." : "Salvar na fila offline"}
                      </button>
                    </form>
                  )}

                  {drafts.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#A88334]">
                        Rascunhos locais ({drafts.length})
                      </p>
                      {drafts.map((d) => (
                        <div
                          key={d.localId}
                          className="p-3 rounded-[10px] bg-amber-50/70 border border-[#D4AF37]/50 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-[12px] font-semibold text-[#0F2C59] truncate">
                              {d.customerName} — {formatCurrency(d.total)}
                            </p>
                            <p className="text-[11px] text-[#64748B]">
                              Rascunho local aguardando sincronização · {d.items.length} item(ns)
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => startEditLocalDraft(d)}
                            className="h-8 px-2.5 rounded-[8px] bg-white border border-[#0F2C59]/15 text-[#0F2C59] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Edit3 size={13} />
                            <span>Editar</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {filteredOrders.length === 0 ? (
                      <div className="py-6 text-center text-[12px] text-[#64748B] bg-white/70 rounded-[12px] border border-[#0F2C59]/10">
                        Nenhum pedido sincronizado em cache ainda.
                      </div>
                    ) : (
                      filteredOrders.slice(0, 40).map((o) => (
                        <div
                          key={o.id}
                          className="p-3 rounded-[12px] bg-white/85 border border-[#0F2C59]/10 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[13px] font-semibold text-[#0F2C59] truncate">
                                #{o.code} — {o.customerName}
                              </p>
                              <p className="text-[11px] text-[#64748B]">
                                {formatCurrency(o.total)} · Checklist: {o.producedUnits}/{o.totalUnits}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => startEditSyncedOrder(o)}
                              className="h-8 px-2.5 rounded-[8px] border border-[#0F2C59]/15 text-[#0F2C59] bg-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Edit3 size={13} />
                              <span>Editar</span>
                            </button>
                          </div>

                          {o.productionUnitChecklist.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                              {o.productionUnitChecklist.map((u) => (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => {
                                    void onToggleChecklist({
                                      orderId: o.id,
                                      orderCode: o.code,
                                      unitId: u.id,
                                      unitLabel: u.label,
                                      completed: !u.completed,
                                      baseVersion: o.updatedAt || null,
                                    }).then(() =>
                                      appToast("Progresso do checklist registrado offline.", "success")
                                    );
                                  }}
                                  className={`px-2 py-1 rounded-[8px] border text-[11px] inline-flex items-center gap-1.5 cursor-pointer ${
                                    u.completed
                                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                      : "bg-slate-50 border-slate-200 text-[#1B2537]"
                                  }`}
                                >
                                  {u.completed ? <CheckSquare size={13} /> : <Square size={13} />}
                                  <span>{u.label}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* CLIENTS TAB */}
              {activeTab === "clients" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredClients.length === 0 ? (
                    <div className="col-span-full py-6 text-center text-[12px] text-[#64748B] bg-white/70 rounded-[12px] border border-[#0F2C59]/10">
                      Nenhum cliente em cache offline.
                    </div>
                  ) : (
                    filteredClients.slice(0, 60).map((c) => (
                      <div key={c.id} className="p-2.5 rounded-[10px] bg-white/85 border border-[#0F2C59]/10">
                        <p className="text-[12px] font-semibold text-[#0F2C59] truncate">{c.name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {c.personType} · {c.phoneMasked}
                          {c.city ? ` · ${c.city}${c.state ? `/${c.state}` : ""}` : ""}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* PRODUCTS TAB */}
              {activeTab === "products" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredProducts.length === 0 ? (
                    <div className="col-span-full py-6 text-center text-[12px] text-[#64748B] bg-white/70 rounded-[12px] border border-[#0F2C59]/10">
                      Nenhum produto em cache offline.
                    </div>
                  ) : (
                    filteredProducts.slice(0, 60).map((p) => (
                      <div key={p.id} className="p-2.5 rounded-[10px] bg-white/85 border border-[#0F2C59]/10 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-[#0F2C59] truncate">{p.name}</p>
                          <p className="text-[11px] text-[#64748B]">{p.category || "Geral"}</p>
                        </div>
                        <span className="text-[12px] font-semibold text-[#0F2C59] whitespace-nowrap">
                          {formatCurrency(p.retailPrice)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* INVENTORY TAB */}
              {activeTab === "inventory" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredInsumos.length === 0 ? (
                    <div className="col-span-full py-6 text-center text-[12px] text-[#64748B] bg-white/70 rounded-[12px] border border-[#0F2C59]/10">
                      Nenhum insumo em cache. Abra a aba Produção/Estoque online ao menos uma vez para sincronizar.
                    </div>
                  ) : (
                    filteredInsumos.slice(0, 80).map((ins) => (
                      <div key={ins.id} className="p-2.5 rounded-[10px] bg-white/85 border border-[#0F2C59]/10 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-[#0F2C59] truncate">{ins.name}</p>
                          <p className="text-[11px] text-[#64748B]">Mínimo: {ins.minStock} {ins.unit}</p>
                        </div>
                        <span
                          className={`text-[12px] font-semibold whitespace-nowrap ${
                            ins.status === "critical"
                              ? "text-rose-700"
                              : ins.status === "low"
                                ? "text-amber-700"
                                : "text-emerald-700"
                          }`}
                        >
                          {ins.currentStock} {ins.unit}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* SECURITY TAB */}
              {activeTab === "security" && (
                <div className="space-y-3">
                  <div className="p-3 rounded-[12px] bg-white border border-[#0F2C59]/12 space-y-1.5 text-[12px]">
                    <div className="flex items-center gap-2 text-[#0F2C59] font-semibold">
                      <Clock size={15} className="text-[#A88334]" />
                      <span>Autorização e isolamento deste dispositivo</span>
                    </div>
                    <p className="text-[#64748B]">
                      Usuário: <strong className="text-[#1B2537]">{grant?.userEmailMasked || grant?.displayName || "—"}</strong>
                    </p>
                    <p className="text-[#64748B]">
                      Acesso offline válido até: <strong className="text-[#1B2537]">{grant?.expiresAt ? formatDateBR(grant.expiresAt) : "—"}</strong>
                    </p>
                    <p className="text-[#64748B]">
                      Último cache salvo: <strong className="text-[#1B2537]">{grant?.lastSyncedAt ? formatDateBR(grant.lastSyncedAt) : "—"}</strong>
                    </p>
                    <p className="text-[#64748B]">
                      Proteção: <strong className="text-emerald-700">AES-256-GCM · isolado por usuário e dispositivo</strong>
                    </p>
                    <p className="text-[#64748B]">
                      Derivação de chave:{" "}
                      <strong className={((grant?.pbkdf2Iterations || 0) >= 600_000) ? "text-emerald-700" : "text-amber-700"}>
                        PBKDF2-SHA256 · {(grant?.pbkdf2Iterations || 100_000).toLocaleString("pt-BR")} iterações
                      </strong>
                      {grant?.migratedFromLegacyAt && (
                        <span className="text-[11px] text-[#64748B] ml-1.5">
                          (migrado em {formatDateBR(grant.migratedFromLegacyAt)})
                        </span>
                      )}
                    </p>
                    <p className="text-[#64748B]">
                      Modo de bloqueio:{" "}
                      <strong className="text-[#0F2C59]">
                        {grant?.hasPin
                          ? "Senha/frase forte independente do PIN administrativo"
                          : "Chave de sessão automática (defina uma senha forte abaixo)"}
                      </strong>
                    </p>
                  </div>

                  <form
                    onSubmit={handleSetupPinSubmit}
                    className="p-3 rounded-[12px] bg-white border border-[#0F2C59]/12 space-y-2.5"
                  >
                    <p className="text-[12px] font-semibold text-[#0F2C59]">
                      {grant?.hasPin
                        ? "Atualizar senha ou frase de acesso offline"
                        : "Definir senha ou frase de acesso offline (recomendado)"}
                    </p>
                    <p className="text-[11px] text-[#64748B] leading-relaxed">
                      Independente do PIN administrativo de 4 dígitos. Use uma senha forte (mín. 10 caracteres combinando letras, números ou símbolos) ou uma frase com 2+ palavras (14+ caracteres). Todos os rascunhos pendentes são re-criptografados com segurança via PBKDF2-SHA256 (600.000 iterações).
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        placeholder="Nova senha ou frase forte"
                        className="min-h-[42px] px-3 rounded-[8px] border border-slate-200 text-[13px] w-full focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={confirmPin}
                        onChange={(e) => setConfirmPin(e.target.value)}
                        placeholder="Confirmar senha ou frase"
                        className="min-h-[42px] px-3 rounded-[8px] border border-slate-200 text-[13px] w-full focus:outline-none focus:border-[#D4AF37]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="submit"
                        className="min-h-[40px] px-4 rounded-[8px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[12px] font-medium cursor-pointer"
                      >
                        Salvar senha forte
                      </button>
                      {pinError && <p className="text-[11px] text-rose-600">{pinError}</p>}
                    </div>
                  </form>

                  {(onExportVaultTransfer || onImportVaultTransfer) && (
                    <div className="p-3 rounded-[12px] bg-white border border-[#D4AF37]/40 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="whitespace-nowrap text-[12px] font-semibold text-[#0F2C59]">
                          Migração segura entre domínios (admin.byjuliaaleixo.online)
                        </p>
                      </div>
                      <p className="text-[11px] text-[#64748B] leading-relaxed">
                        Como o IndexedDB do navegador é isolado por origem, sincronize primeiro o que estiver pendente ou exporte um pacote criptografado (AES-256-GCM + SHA-256) na origem antiga e importe aqui usando a mesma frase forte.
                      </p>
                      <input
                        type="password"
                        autoComplete="off"
                        value={transferPassphrase}
                        onChange={(e) => setTransferPassphrase(e.target.value)}
                        placeholder="Frase forte de transferência (10+ caracteres)"
                        className="min-h-[40px] px-3 rounded-[8px] border border-slate-200 text-[12px] w-full focus:outline-none focus:border-[#D4AF37]"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        {onExportVaultTransfer && (
                          <button
                            type="button"
                            disabled={transferBusy}
                            onClick={() => void handleExportVaultTransfer()}
                            className="h-9 px-3 rounded-[8px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            <Download size={14} />
                            <span>Exportar cofre criptografado</span>
                          </button>
                        )}
                        {onImportVaultTransfer && (
                          <label className="h-9 px-3 rounded-[8px] border border-[#0F2C59]/25 bg-[#FAF8F5] text-[#0F2C59] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer">
                            <Upload size={14} />
                            <span>Importar pacote (.vault.json)</span>
                            <input
                              type="file"
                              accept=".json,application/json"
                              disabled={transferBusy}
                              onChange={handleImportVaultTransferFile}
                              className="hidden"
                            />
                          </label>
                        )}
                      </div>
                      {transferError && <p className="text-[11px] text-rose-600">{transferError}</p>}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onLockNow}
                      className="h-9 px-3 rounded-[8px] border border-[#0F2C59]/20 bg-white text-[#0F2C59] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Lock size={14} />
                      <span>Bloquear cofre agora</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onPurgeVault().then(() =>
                          appToast("Cache offline deste dispositivo foi limpo.", "info")
                        );
                      }}
                      className="h-9 px-3 rounded-[8px] border border-rose-200 bg-rose-50 text-rose-700 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={14} />
                      <span>Limpar cache local</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};
