import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import { doc, getDoc } from "../../../services/backendDataStore";
import { auth, db } from "../../../lib/firebase";
import { SiteSettings } from "@lapallyra/contracts";
import { AUTHORIZED_ADMIN_EMAILS } from "../../AuthProvider";
import {
  getAdminGlobalSettings,
  saveThermalPixQrConfig,
} from "../../../services/firebaseService";
import {
  deleteStorageByPath,
  uploadThermalPixQrPng,
} from "../../../services/firebaseStorageService";
import {
  ValidatedStaticPixPngSuccess,
  isSafeThermalPixImageUrl,
  validateStaticPixPngFile,
} from "../../../utils/pixQrValidation";
import { getCurrentAdminDisplayName } from "@lapallyra/domain-rules";
import { appConfirm, appToast } from "../../AppDialogProvider";

interface ThermalPixQrSettingsProps {
  onSettingsUpdated?: (patch: Partial<SiteSettings>) => void;
}

const formatTimestampBR = (iso?: string): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

/**
 * Liquid Glass 3D Luminoso control card for managing the static PIX PNG QR Code
 * printed exclusively on the 58 × 210 mm non-fiscal thermal receipt.
 */
export const ThermalPixQrSettings: React.FC<ThermalPixQrSettingsProps> = ({
  onSettingsUpdated,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);

  // Persisted state from Firestore settings/global
  const [savedUrl, setSavedUrl] = useState<string>("");
  const [savedStoragePath, setSavedStoragePath] = useState<string>("");
  const [enabled, setEnabled] = useState<boolean>(false);
  const [merchantName, setMerchantName] = useState<string>("");
  const [merchantCity, setMerchantCity] = useState<string>("");
  const [txid, setTxid] = useState<string>("");
  const [verifiedAt, setVerifiedAt] = useState<string>("");
  const [verifiedBy, setVerifiedBy] = useState<string>("");
  const [updatedAt, setUpdatedAt] = useState<string>("");
  const [updatedBy, setUpdatedBy] = useState<string>("");

  // Pending upload validation state
  const [validating, setValidating] = useState(false);
  const [pending, setPending] = useState<ValidatedStaticPixPngSuccess | null>(null);
  const [beneficiaryConfirmed, setBeneficiaryConfirmed] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [busyAction, setBusyAction] = useState<"idle" | "upload" | "toggle" | "remove">("idle");

  const hasSavedQr = Boolean(savedUrl && isSafeThermalPixImageUrl(savedUrl));

  useEffect(() => {
    let active = true;

    const loadAll = async () => {
      try {
        const user = auth.currentUser;
        let authorized = false;

        if (user?.email) {
          const emailLower = user.email.toLowerCase();
          if (
            user.emailVerified &&
            (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(emailLower)
          ) {
            authorized = true;
          } else {
            try {
              const adminDoc = await getDoc(doc(db, "admin_users", emailLower));
              if (adminDoc.exists()) {
                const profile = adminDoc.data();
                authorized =
                  profile?.active === true && profile?.role === "ADMINISTRADOR";
              }
            } catch {
              authorized = false;
            }
          }
        }

        const data = await getAdminGlobalSettings().catch(() => null);
        if (!active) return;

        setIsAuthorizedAdmin(authorized);
        if (data) {
          setSavedUrl(typeof data.pix_thermal_qr_url === "string" ? data.pix_thermal_qr_url : "");
          setSavedStoragePath(
            typeof data.pix_thermal_qr_storage_path === "string"
              ? data.pix_thermal_qr_storage_path
              : ""
          );
          setEnabled(data.pix_thermal_qr_enabled === true);
          setMerchantName(String(data.pix_thermal_qr_merchant_name || ""));
          setMerchantCity(String(data.pix_thermal_qr_merchant_city || ""));
          setTxid(String(data.pix_thermal_qr_txid || ""));
          setVerifiedAt(String(data.pix_thermal_qr_verified_at || ""));
          setVerifiedBy(String(data.pix_thermal_qr_verified_by || ""));
          setUpdatedAt(String(data.pix_thermal_qr_updated_at || ""));
          setUpdatedBy(String(data.pix_thermal_qr_updated_by || ""));
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadAll();
    return () => {
      active = false;
    };
  }, []);

  const resetPending = () => {
    setPending(null);
    setBeneficiaryConfirmed(false);
    setValidationError(null);
    setUploadProgress(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleOpenPicker = () => {
    if (!isAuthorizedAdmin) {
      appToast("Apenas administradores autorizados podem alterar o QR Code PIX.", "error");
      return;
    }
    setValidationError(null);
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setValidationError(null);
    setPending(null);
    setBeneficiaryConfirmed(false);
    setValidating(true);

    try {
      const result = await validateStaticPixPngFile(file);
      if ("error" in result) {
        setValidationError(result.error);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      setPending(result);
    } catch (err: any) {
      setValidationError(
        err?.message || "Erro inesperado ao validar a imagem PNG enviada."
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      setValidating(false);
    }
  };

  const handleConfirmUpload = async () => {
    if (!isAuthorizedAdmin) {
      appToast("Permissão insuficiente para enviar ou substituir o QR Code PIX.", "error");
      return;
    }
    if (!pending) {
      handleOpenPicker();
      return;
    }
    if (!beneficiaryConfirmed) {
      setValidationError(
        "Confirme que você conferiu o beneficiário no aplicativo bancário antes de ativar."
      );
      return;
    }

    setBusyAction("upload");
    setUploadProgress(0);
    setValidationError(null);
    const previousStoragePath = savedStoragePath;
    const isReplacing = hasSavedQr;
    let uploadedStoragePath = "";

    try {
      const { promise } = uploadThermalPixQrPng(pending.uploadFile, (progress) => {
        setUploadProgress(Math.round(progress));
      });
      const { url, storagePath } = await promise;
      uploadedStoragePath = storagePath;

      const actorName = getCurrentAdminDisplayName(auth.currentUser);
      const nowIso = new Date().toISOString();
      const nextEnabled = isReplacing ? enabled : true;

      const patch: Partial<SiteSettings> = {
        pix_thermal_qr_url: url,
        pix_thermal_qr_storage_path: storagePath,
        pix_thermal_qr_enabled: nextEnabled,
        pix_thermal_qr_merchant_name: pending.metadata.merchantName,
        pix_thermal_qr_merchant_city: pending.metadata.merchantCity,
        pix_thermal_qr_txid: pending.metadata.txid,
        pix_thermal_qr_payload_hash: pending.metadata.payloadHash,
        pix_thermal_qr_verified_at: nowIso,
        pix_thermal_qr_verified_by: actorName,
        pix_thermal_qr_updated_at: nowIso,
        pix_thermal_qr_updated_by: actorName,
      };

      await saveThermalPixQrConfig(
        patch,
        isReplacing ? "Alteração" : "Criação",
        isReplacing
          ? "Substituição da imagem PNG do QR Code PIX estático para impressão térmica"
          : "Cadastro inicial da imagem PNG do QR Code PIX estático para impressão térmica"
      );

      // Delete old PNG only after new metadata is safely persisted
      if (previousStoragePath && previousStoragePath !== storagePath) {
        await deleteStorageByPath(previousStoragePath);
      }

      setSavedUrl(url);
      setSavedStoragePath(storagePath);
      setEnabled(nextEnabled);
      setMerchantName(pending.metadata.merchantName);
      setMerchantCity(pending.metadata.merchantCity);
      setTxid(pending.metadata.txid);
      setVerifiedAt(nowIso);
      setVerifiedBy(actorName);
      setUpdatedAt(nowIso);
      setUpdatedBy(actorName);
      onSettingsUpdated?.(patch);
      resetPending();

      appToast(
        isReplacing
          ? "QR Code PIX substituído e salvo com sucesso."
          : "QR Code PIX validado, salvo e ativado no Cupom não fiscal.",
        "success"
      );
    } catch (err: any) {
      // Roll back newly uploaded object if Firestore persistence failed
      if (uploadedStoragePath) {
        await deleteStorageByPath(uploadedStoragePath).catch(() => undefined);
      }
      const msg =
        err?.code === "storage/unauthorized" || err?.code === "permission-denied"
          ? "Acesso negado. Apenas administradores autorizados podem salvar o QR Code PIX."
          : err?.message || "Erro ao salvar o QR Code PIX no Firebase.";
      setValidationError(msg);
      appToast(msg, "error");
    } finally {
      setBusyAction("idle");
      setUploadProgress(0);
    }
  };

  const handleToggleEnabled = async () => {
    if (!isAuthorizedAdmin) {
      appToast("Apenas administradores autorizados podem ativar ou desativar o QR Code.", "error");
      return;
    }
    if (!hasSavedQr) {
      appToast("Envie uma imagem PNG válida antes de ativar a exibição no cupom.", "info");
      return;
    }

    const next = !enabled;
    setBusyAction("toggle");
    setValidationError(null);
    try {
      const actorName = getCurrentAdminDisplayName(auth.currentUser);
      const nowIso = new Date().toISOString();
      const patch: Partial<SiteSettings> = {
        pix_thermal_qr_enabled: next,
        pix_thermal_qr_updated_at: nowIso,
        pix_thermal_qr_updated_by: actorName,
      };
      await saveThermalPixQrConfig(
        patch,
        "Alteração",
        next
          ? "Ativação da exibição do QR Code PIX no Cupom não fiscal"
          : "Desativação da exibição do QR Code PIX no Cupom não fiscal"
      );
      setEnabled(next);
      setUpdatedAt(nowIso);
      setUpdatedBy(actorName);
      onSettingsUpdated?.(patch);
      appToast(
        next
          ? "QR Code PIX ativado no Cupom não fiscal."
          : "QR Code PIX ocultado no Cupom não fiscal.",
        "success"
      );
    } catch (err: any) {
      const msg =
        err?.code === "permission-denied"
          ? "Acesso negado. Apenas administradores autorizados podem alterar esta opção."
          : err?.message || "Erro ao atualizar exibição do QR Code PIX.";
      appToast(msg, "error");
    } finally {
      setBusyAction("idle");
    }
  };

  const handleRemove = async () => {
    if (!isAuthorizedAdmin) {
      appToast("Apenas administradores autorizados podem remover o QR Code PIX.", "error");
      return;
    }
    if (!hasSavedQr) return;

    const confirmed = await appConfirm({
      title: "Remover QR Code PIX da impressão térmica?",
      message:
        "A imagem cadastrada será removida do Firebase Storage e a seção PIX deixará de aparecer no Cupom não fiscal de 58 × 210 mm até que um novo PNG seja enviado.",
      danger: true,
      confirmText: "Remover imagem",
    });
    if (!confirmed) return;

    setBusyAction("remove");
    setValidationError(null);
    const oldPath = savedStoragePath;

    try {
      const actorName = getCurrentAdminDisplayName(auth.currentUser);
      const nowIso = new Date().toISOString();
      const patch: Partial<SiteSettings> = {
        pix_thermal_qr_url: "",
        pix_thermal_qr_storage_path: "",
        pix_thermal_qr_enabled: false,
        pix_thermal_qr_merchant_name: "",
        pix_thermal_qr_merchant_city: "",
        pix_thermal_qr_txid: "",
        pix_thermal_qr_payload_hash: "",
        pix_thermal_qr_verified_at: "",
        pix_thermal_qr_verified_by: "",
        pix_thermal_qr_updated_at: nowIso,
        pix_thermal_qr_updated_by: actorName,
      };
      await saveThermalPixQrConfig(
        patch,
        "Exclusão",
        "Remoção da imagem PNG do QR Code PIX estático para impressão térmica"
      );
      if (oldPath) {
        await deleteStorageByPath(oldPath);
      }

      setSavedUrl("");
      setSavedStoragePath("");
      setEnabled(false);
      setMerchantName("");
      setMerchantCity("");
      setTxid("");
      setVerifiedAt("");
      setVerifiedBy("");
      setUpdatedAt(nowIso);
      setUpdatedBy(actorName);
      onSettingsUpdated?.(patch);
      resetPending();
      appToast("QR Code PIX removido com sucesso.", "success");
    } catch (err: any) {
      const msg =
        err?.code === "permission-denied"
          ? "Acesso negado. Apenas administradores autorizados podem remover o QR Code PIX."
          : err?.message || "Erro ao remover o QR Code PIX.";
      appToast(msg, "error");
    } finally {
      setBusyAction("idle");
    }
  };

  if (loading) {
    return (
      <div className="admin-glass-surface rounded-[12px] p-5 flex items-center gap-2 text-[13px] text-[#64748B]">
        <Loader2 size={16} className="animate-spin text-[#0F2C59]" />
        <span>Carregando configuração do QR Code PIX...</span>
      </div>
    );
  }

  const busy = busyAction !== "idle" || validating;

  return (
    <section className="admin-glass-surface admin-glass-tint-sky rounded-[14px] p-3 sm:p-4 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 border-b border-[#0F2C59]/10 pb-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
            <QrCode size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h3 className="whitespace-nowrap text-[clamp(0.95rem,1.4vw,1.05rem)] font-semibold text-[#0F2C59] tracking-tight">
              QR CODE PIX — IMPRESSÃO TÉRMICA
            </h3>
            <p className="text-[12px] text-[#64748B]">
              Imagem PNG estática (sem valor fixo) usada exclusivamente no Cupom não fiscal 58 mm (papel contínuo).
            </p>
          </div>
        </div>

        {/* Toggle Switch */}
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-[12px] font-medium text-[#1B2537]">
            {enabled && hasSavedQr ? "Exibir no cupom" : "Oculto no cupom"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled && hasSavedQr}
            aria-label="Exibir QR Code PIX no Cupom não fiscal"
            disabled={!isAuthorizedAdmin || !hasSavedQr || busy}
            onClick={handleToggleEnabled}
            className={`relative w-12 h-6 rounded-full transition-all duration-200 border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              enabled && hasSavedQr
                ? "bg-[#0F2C59] border-[#0F2C59] shadow-[0_4px_12px_-3px_rgba(15,44,89,0.45),inset_0_1px_0_rgba(255,255,255,0.28)]"
                : "bg-slate-200/90 border-slate-300/80 shadow-[inset_0_1px_3px_rgba(15,23,42,0.12)]"
            }`}
          >
            <span
              className={`absolute top-[2px] w-[18px] h-[18px] rounded-full bg-white shadow-[0_2px_6px_rgba(15,23,42,0.22)] transition-all duration-200 ${
                enabled && hasSavedQr ? "left-[25px]" : "left-[2px]"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Permission Guard Notice */}
      {!isAuthorizedAdmin && (
        <div className="rounded-[10px] border border-amber-300/80 bg-amber-50/80 px-3 py-2.5 flex items-start gap-2 text-[12px] text-amber-900">
          <ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-700" />
          <span>
            Somente administradores autorizados podem enviar, ativar, substituir ou remover o QR Code PIX de impressão térmica.
          </span>
        </div>
      )}

      {/* Hidden PNG file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png"
        disabled={!isAuthorizedAdmin || busy}
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload de imagem PNG do QR Code PIX estático"
      />

      {/* Body Grid: Preview left + Controls/Info right */}
      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-4 items-start">
        {/* Preview Box */}
        <div className="flex flex-col items-center gap-2">
          <div
            className="w-[164px] h-[164px] rounded-[12px] border border-[#DFD2BA] bg-white flex items-center justify-center p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_18px_-10px_rgba(15,44,89,0.2)]"
            style={{ backgroundColor: "#FFFFFF" }}
          >
            {pending ? (
              <img
                src={pending.previewDataUrl}
                alt="Pré-visualização do novo QR Code PIX"
                className="max-w-full max-h-full w-auto h-auto object-contain"
                style={{ imageRendering: "pixelated" }}
              />
            ) : hasSavedQr ? (
              <img
                src={savedUrl}
                alt="QR Code PIX cadastrado para impressão térmica"
                className="max-w-full max-h-full w-auto h-auto object-contain"
                style={{ imageRendering: "pixelated" }}
              />
            ) : (
              <div className="flex flex-col items-center text-center gap-1.5 text-[#64748B] px-2">
                <QrCode size={32} className="text-[#0F2C59]/30" strokeWidth={1.5} />
                <span className="text-[11px] leading-snug">
                  Nenhum QR Code PNG cadastrado
                </span>
              </div>
            )}
          </div>
          <span className="text-[11px] text-[#64748B] text-center">
            {pending
              ? "Novo PNG validado (aguardando envio)"
              : hasSavedQr
                ? "Imagem ativa no Storage"
                : "Somente PNG · máx. 2 MB"}
          </span>
        </div>

        {/* Right Controls & Validation Info */}
        <div className="space-y-3 min-w-0">
          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {!hasSavedQr ? (
              <button
                type="button"
                disabled={!isAuthorizedAdmin || busy || (Boolean(pending) && !beneficiaryConfirmed)}
                title={
                  pending && !beneficiaryConfirmed
                    ? "Confirme o beneficiário no aplicativo do banco antes de enviar."
                    : undefined
                }
                onClick={pending ? handleConfirmUpload : handleOpenPicker}
                className="admin-btn-compact inline-flex items-center gap-2 h-10 px-4 rounded-[12px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[13px] font-semibold shadow-[0_8px_18px_-8px_rgba(15,44,89,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
              >
                {busyAction === "upload" || validating ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Upload size={15} />
                )}
                <span>Enviar imagem</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!isAuthorizedAdmin || busy || (Boolean(pending) && !beneficiaryConfirmed)}
                  title={
                    pending && !beneficiaryConfirmed
                      ? "Confirme o beneficiário no aplicativo do banco antes de substituir."
                      : undefined
                  }
                  onClick={pending ? handleConfirmUpload : handleOpenPicker}
                  className="admin-btn-compact inline-flex items-center gap-2 h-10 px-4 rounded-[12px] bg-[#0F2C59] hover:bg-[#163B74] text-white text-[13px] font-semibold shadow-[0_8px_18px_-8px_rgba(15,44,89,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
                >
                  {busyAction === "upload" || validating ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  <span>Substituir imagem</span>
                </button>

                <button
                  type="button"
                  disabled={!isAuthorizedAdmin || busy}
                  onClick={handleRemove}
                  className="admin-btn-compact inline-flex items-center gap-2 h-10 px-3.5 rounded-[12px] bg-white/90 hover:bg-red-50 border border-red-200/90 text-red-700 text-[13px] font-semibold shadow-[0_4px_12px_-6px_rgba(185,28,28,0.2),inset_0_1px_0_rgba(255,255,255,0.95)] disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap"
                >
                  {busyAction === "remove" ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Trash2 size={15} />
                  )}
                  <span>Remover imagem</span>
                </button>
              </>
            )}

            {pending && (
              <button
                type="button"
                disabled={busy}
                onClick={resetPending}
                className="admin-btn-compact inline-flex items-center gap-1.5 h-10 px-3 rounded-[12px] bg-white/85 hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#1B2537] text-[12px] font-medium transition-all cursor-pointer whitespace-nowrap"
              >
                Cancelar seleção
              </button>
            )}
          </div>

          {/* Upload Progress Bar */}
          {busyAction === "upload" && uploadProgress > 0 && (
            <div className="space-y-1">
              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#0F2C59] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
              <p className="text-[11px] text-[#64748B]">
                Enviando imagem PNG segura: {uploadProgress}%
              </p>
            </div>
          )}

          {/* Validation Error */}
          {validationError && (
            <div className="rounded-[10px] border border-red-200 bg-red-50/90 px-3 py-2.5 flex items-start gap-2 text-[12px] text-red-800">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-red-600" />
              <span className="leading-snug">{validationError}</span>
            </div>
          )}

          {/* Pending Validated QR Beneficiary Confirmation */}
          {pending && (
            <div className="rounded-[12px] border border-emerald-300/80 bg-emerald-50/75 p-3 space-y-2.5">
              <div className="flex items-start gap-2 text-[12px] text-emerald-900">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold">
                    QR Code PIX estático válido (sem valor fixo)
                  </p>
                  <p>
                    <strong>Beneficiário:</strong>{" "}
                    {pending.metadata.merchantName || "Não informado no código"}
                  </p>
                  {pending.metadata.merchantCity && (
                    <p>
                      <strong>Cidade:</strong> {pending.metadata.merchantCity}
                    </p>
                  )}
                  {pending.metadata.maskedPixKey && (
                    <p>
                      <strong>Chave PIX:</strong>{" "}
                      <span className="font-mono">{pending.metadata.maskedPixKey}</span>
                    </p>
                  )}
                  <p className="text-[11px] text-emerald-800/85">
                    Imagem: {pending.metadata.width}×{pending.metadata.height} px ·{" "}
                    {Math.max(1, Math.round(pending.metadata.sizeBytes / 1024))} KB
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-2 cursor-pointer text-[12px] text-[#1B2537] bg-white/80 rounded-[8px] px-2.5 py-2 border border-emerald-200">
                <input
                  type="checkbox"
                  checked={beneficiaryConfirmed}
                  onChange={(e) => setBeneficiaryConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#0F2C59] shrink-0"
                />
                <span className="leading-snug">
                  Conferi o beneficiário acima através do aplicativo do meu banco e confirmo que pertence à empresa.
                </span>
              </label>

              <p className="text-[11px] text-[#0F2C59]/80">
                Clique em{" "}
                <strong>{hasSavedQr ? "Substituir imagem" : "Enviar imagem"}</strong>{" "}
                acima para salvar definitivamente no Firebase Storage.
              </p>
            </div>
          )}

          {/* Persisted Metadata Summary */}
          {!pending && hasSavedQr && (
            <div className="rounded-[10px] border border-[#DFD2BA]/80 bg-[#FCF9F3]/90 px-3 py-2.5 text-[12px] text-[#1B2537] space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F2C59]">
                  Beneficiário validado: {merchantName || "Confirmado pelo administrador"}
                </span>
                {merchantCity && (
                  <span className="text-[11px] text-[#64748B]">{merchantCity}</span>
                )}
              </div>
              {txid && (
                <p className="text-[11px] text-[#64748B]">
                  Identificador (TXID): <span className="font-mono">{txid}</span>
                </p>
              )}
              {(verifiedAt || updatedAt) && (
                <p className="text-[11px] text-[#64748B]">
                  Última alteração: {formatTimestampBR(updatedAt || verifiedAt)}
                  {(updatedBy || verifiedBy) ? ` · ${updatedBy || verifiedBy}` : ""}
                </p>
              )}
            </div>
          )}

          {/* Honest Financial Reconciliation Notice */}
          <div className="rounded-[10px] border border-[#D4AF37]/45 bg-[#FAF8F5] px-3 py-2 text-[11.5px] text-[#1B2537]/85 leading-relaxed">
            <strong className="text-[#0F2C59]">Importante:</strong> este QR Code estático
            destina-se exclusivamente à impressão do Cupom não fiscal e{" "}
            <strong>não possui conciliação bancária automática</strong>. O pedido nunca é
            marcado como pago apenas por imprimir ou escanear o código. O checkout e o link de
            pagamento integral pelo Mercado Pago continuam preservados.
          </div>
        </div>
      </div>
    </section>
  );
};
