import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useEffect } from "react";
import {
  Building2,
  Smartphone,
  CreditCard,
  FileText,
  Save,
  Facebook,
  CheckCircle,
  Store,
  Phone,
  Trash2,
  Scissors,
  RotateCw,
  X as CloseIcon,
  Calculator,
  User,
  Truck,
  X,
  Bell,
  Users,
  Package,
  CheckCircle2,
  Settings,
  Keyboard,
  Printer,
} from "lucide-react";
import { OrderReceiptModal } from "./OrderReceiptModal";
import {
  ThermalPrintConfig,
  getThermalPrintConfig,
  saveThermalPrintConfig,
  createSampleThermalOrder,
} from "../../utils/thermalPrint";
import { ClientSettings } from "./Settings/ClientSettings";
import { ProductSettings } from "./Settings/ProductSettings";
import { PaymentSettings } from "./Settings/PaymentSettings";
import { ThermalPixQrSettings } from "./Settings/ThermalPixQrSettings";
import { ApprovalSettings } from "./Settings/ApprovalSettings";
import { NotificationSettings } from "./Settings/NotificationSettings";
import { SystemSettings } from "./Settings/SystemSettings";
import { ShortcutsView } from "./ShortcutsView";
import { ImageUpload } from "./ImageUpload";
import { DynamicPricingList } from "./DynamicPricingList";
import { CompanyId, SiteSettings } from "@lapallyra/contracts";
import { resolveGlobalLaborRatePerMinute } from "@lapallyra/domain-rules";
import { roundDecimalPrecision } from "@lapallyra/domain-rules";
import { formatCurrency, formatCurrencyPerUnit } from "@lapallyra/domain-rules";
import {
  getAdminSiteSettings,
  saveSiteSettings,
  getAdminGlobalSettings,
  saveGlobalSettings,
  saveAppConfig,
  performSystemReset
} from "../../services/firebaseService";
import { ImageWithFallback } from "../ImageWithFallback";
import {
  TELEGRAM_EVENT_LABELS,
  TelegramLogItem,
  TelegramPreferences,
  TelegramPublicStatus,
  fetchTelegramLogs,
  formatTelegramLogDate,
  getTelegramStatus,
  resendTelegramNotification,
  testTelegramConnection,
  updateTelegramPreferences,
} from "../../services/telegramService";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appAlert, appConfirm, appToast } from "../AppDialogProvider";
import { OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { NumericInput } from "../ui/NumericInput";

interface SettingsTabProps {
  companyId?: CompanyId;
  onNavigateTab?: (tab: string) => void;
}

interface BrandSettings {
  id: CompanyId;
  name: string;
  logo: string;
  slogan: string;
}

export const SettingsTab: React.FC<SettingsTabProps> = React.memo(({ onNavigateTab }) => {
  const orchestrator = useAdminOrchestrator();
  const selectedAtelier: CompanyId = "madrinha";
  const [activeSubTab, setActiveSubTab] = useState<
    | "brand"
    | "about"
    | "pix"
    | "pricing"
    | "receipt"
    | "notifications"
    | "reset"
    | "clients"
    | "products"
    | "payments"
    | "approval"
    | "system"
    | "shortcuts"
  >("brand");
  const [settings, setSettings] = useState<Partial<SiteSettings>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [telegramConfig, setTelegramConfig] = useState<TelegramPreferences>({
    telegram_enabled: false,
    notify_new_order: true,
    notify_payment_confirmed: true,
    notify_order_canceled: true,
    notify_order_completed: true,
    notify_low_stock: true,
    notify_new_client: true,
  });
  const [telegramServerStatus, setTelegramServerStatus] = useState<TelegramPublicStatus | null>(null);
  const [telegramStatus, setTelegramStatus] = useState<'idle' | 'success' | 'error' | 'loading'>('idle');
  const [telegramErrorMsg, setTelegramErrorMsg] = useState<string | null>(null);
  const [telegramLogs, setTelegramLogs] = useState<TelegramLogItem[]>([]);
  const [telegramLogsLoading, setTelegramLogsLoading] = useState(false);
  const [resendingLogId, setResendingLogId] = useState<string | null>(null);
  const [mpServerStatus, setMpServerStatus] = useState<{
    configured: boolean;
    tokenPresent: boolean;
    envVarName: string;
    missingEnvVar: string | null;
  } | null>(null);

  const [showEditor, setShowEditor] = useState(false);
  const [tempLogo, setTempLogo] = useState<string | null>(null);

  const [confirmInput, setConfirmInput] = useState("");
  const [resetProgress, setResetProgress] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [resetIncludeMarketing, setResetIncludeMarketing] = useState(true);
  const [resetDisableTestMode, setResetDisableTestMode] = useState(true);
  const [thermalConfig, setThermalConfig] = useState<ThermalPrintConfig>(() => getThermalPrintConfig());
  const [isTestingThermalPrint, setIsTestingThermalPrint] = useState(false);

  const updateThermalConfig = (patch: Partial<ThermalPrintConfig>) => {
    const next = saveThermalPrintConfig(patch);
    setThermalConfig(next);
    appToast("Preferência da impressora térmica 58mm salva neste computador.", "success");
  };

  const handleResetAction = async () => {
    if (confirmInput.trim().toUpperCase() !== "RESETAR SISTEMA") return;

    if (!(await appConfirm({
      title: "Redefinir sistema para uso real",
      message: "ATENÇÃO: Você confirma que deseja APAGAR os dados de teste e operacionais atuais? Clientes, Produtos, Insumos, Pedidos, Financeiro, Listas e Registros serão apagados em definitivo, mantendo os dados da empresa, usuários administradores e configurações.",
      danger: true,
      confirmText: "Sim, Resetar Tudo"
    }))) {
      return;
    }

    setResetProgress("loading");
    try {
      const result = await performSystemReset({
        includeMarketing: resetIncludeMarketing,
        disableTestMode: resetDisableTestMode,
        confirmReset: true,
        confirmationText: confirmInput.trim().toUpperCase(),
      });
      setResetProgress("success");
      setConfirmInput("");
      if (resetDisableTestMode) {
        setSettings((prev) => ({ ...prev, test_mode: false }));
      }
      await appAlert({
        title: "Sistema pronto para uso real",
        variant: "success",
        message: `Reset concluído com sucesso!\n\n• ${result.totalDeleted} registro(s) removido(s) em ${result.clearedCollections.length} coleção(ões).${resetDisableTestMode ? "\n• Modo teste do checkout desativado (modo real ativo)." : ""}${result.failedCollections.length > 0 ? `\n\nAvisos: ${result.failedCollections.map((f) => f.collection).join(", ")}` : ""}`
      });
      appToast("Reset concluído. Sistema pronto para uso real!", "success");
      setActiveSubTab("brand");
    } catch (e: any) {
      console.error(e);
      setResetProgress("error");
      await appAlert({
        title: "Erro ao resetar o sistema",
        variant: "error",
        message: e?.message || "Erro ao redefinir o sistema. Verifique se está logado como Administrador."
      });
    } finally {
      setResetProgress("idle");
    }
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [madrinhaData, legacyPallyraData, globalData] = await Promise.all([
        getAdminSiteSettings("madrinha"),
        getAdminSiteSettings("pallyra"),
        getAdminGlobalSettings(),
      ]);
      if (cancelled) return;

      setSettings({
        ...(legacyPallyraData || {}),
        ...(globalData || {}),
        ...(madrinhaData || {}),
      });
      setLoading(false);
    };
    load();

    return () => {
      cancelled = true;
    };
  }, []);

  const loadTelegramPanel = async () => {
    setTelegramLogsLoading(true);
    try {
      const [statusRes, logsRes] = await Promise.all([
        getTelegramStatus(),
        fetchTelegramLogs(25),
      ]);

      if (statusRes.ok && statusRes.status) {
        const s = statusRes.status;
        setTelegramServerStatus(s);
        setTelegramConfig(s.preferences);
        if (s.connected) {
          setTelegramStatus("success");
          setTelegramErrorMsg(null);
        } else if (s.lastTestError) {
          setTelegramStatus("error");
          setTelegramErrorMsg(s.lastTestError);
        } else {
          setTelegramStatus("idle");
          setTelegramErrorMsg(null);
        }
      } else if (statusRes.error) {
        setTelegramStatus("error");
        setTelegramErrorMsg(statusRes.error);
      }

      if (logsRes.ok) {
        setTelegramLogs(logsRes.logs);
      }
    } finally {
      setTelegramLogsLoading(false);
    }
  };

  useEffect(() => {
    if (activeSubTab !== "notifications") return;
    void loadTelegramPanel();
  }, [activeSubTab]);

  useEffect(() => {
    if (activeSubTab !== "pix" && activeSubTab !== "payments") return;
    let active = true;
    (async () => {
      try {
        const headers = await getAdminAuthHeaders();
        const res = await fetch(buildApiUrl("/api/payment/status"), { headers });
        const json = await res.json().catch(() => null);
        if (active && res.ok && json?.success && json?.status) {
          setMpServerStatus(json.status);
        }
      } catch {
        // Keep unknown status if server unreachable
      }
    })();
    return () => {
      active = false;
    };
  }, [activeSubTab]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (activeSubTab === "brand") {
        const configUpdate: any = {};
        if (settings.store_logo !== undefined) {
          configUpdate.company_1_logo = settings.store_logo;
          configUpdate.company_5_logo = settings.store_logo;
        }
        if (settings.store_qrcode) configUpdate.store_qrcode = settings.store_qrcode;
        if (settings.store_cnpj) configUpdate.store_cnpj = settings.store_cnpj;
        if (settings.store_contact) {
          configUpdate.whatsapp_number = settings.store_contact;
        }
        if (Object.keys(configUpdate).length > 0) {
          await saveAppConfig(configUpdate);
        }
        await saveGlobalSettings(settings);
        await saveSiteSettings("madrinha", settings);
      } else if (activeSubTab === "pricing") {
        // Save pricing and shipping globally
        await saveGlobalSettings(settings);
      } else if (['pix', 'receipt', 'notifications'].includes(activeSubTab)) {
        await saveGlobalSettings(settings);
      } else {
        await saveSiteSettings("madrinha", settings);

        // Sync relevant global config fields
        const configUpdate: any = {};
        if (settings.store_logo) {
          configUpdate.company_1_logo = settings.store_logo;
          configUpdate.company_5_logo = settings.store_logo;
        }
        if (settings.store_qrcode)
          configUpdate.store_qrcode = settings.store_qrcode;
        if (settings.store_cnpj) configUpdate.store_cnpj = settings.store_cnpj;
        if (settings.store_contact)
          configUpdate.whatsapp_number = settings.store_contact;

        if (Object.keys(configUpdate).length > 0) {
          await saveAppConfig(configUpdate);
        }
      }
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Configurações salvas com sucesso!",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar configurações.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setSaving(false);
    }
  };

  const updateField = (field: keyof SiteSettings, value: any) => {
    setSettings((prev) => ({ ...prev, [field]: value }));
  };

  const handleTelegramChange = async (key: keyof TelegramPreferences, value: boolean) => {
    const previous = telegramConfig;
    const updated = { ...telegramConfig, [key]: value };
    setTelegramConfig(updated);

    const res = await updateTelegramPreferences({ [key]: value });
    if (res.ok && res.status) {
      setTelegramServerStatus(res.status);
      setTelegramConfig(res.status.preferences);
      appToast("Preferência do Telegram atualizada.", "success");
    } else {
      setTelegramConfig(previous);
      appToast(
        res.error || "Não foi possível salvar a preferência do Telegram.",
        "error"
      );
    }
  };

  const testTelegram = async () => {
    setTelegramStatus('loading');
    setTelegramErrorMsg(null);
    try {
      const result = await testTelegramConnection();
      if (result.publicStatus) {
        setTelegramServerStatus(result.publicStatus);
        setTelegramConfig(result.publicStatus.preferences);
      }
      if (result.ok && result.connected) {
        setTelegramStatus('success');
        setTelegramErrorMsg(null);
        appToast(
          `Telegram conectado! Mensagem de teste enviada${
            result.botUsername ? ` via ${result.botUsername}` : ""
          }.`,
          "success"
        );
      } else {
        const msg =
          result.error || "Não foi possível confirmar a conexão com o Telegram.";
        setTelegramStatus('error');
        setTelegramErrorMsg(msg);
        appToast(msg, "error");
      }
      const logsRes = await fetchTelegramLogs(25);
      if (logsRes.ok) {
        setTelegramLogs(logsRes.logs);
      }
    } catch (err: any) {
      const msg = err?.message || "Erro ao testar conexão com o Telegram.";
      setTelegramStatus('error');
      setTelegramErrorMsg(msg);
      appToast(msg, "error");
    }
  };

  const handleResendTelegram = async (log: TelegramLogItem) => {
    if (resendingLogId) return;
    setResendingLogId(log.id);
    try {
      const result = await resendTelegramNotification(log.id);
      if (result.ok) {
        appToast("Notificação reenviada com sucesso pelo Telegram.", "success");
      } else {
        appToast(
          result.error || "Falha ao reenviar a notificação pelo Telegram.",
          "error"
        );
      }
      const logsRes = await fetchTelegramLogs(25);
      if (logsRes.ok) {
        setTelegramLogs(logsRes.logs);
      }
    } finally {
      setResendingLogId(null);
    }
  };

  if (loading)
    return (
      <div className="admin-glass-surface rounded-[12px] p-8 text-center animate-pulse text-[#64748B] text-[13px] font-medium">
        Carregando Configurações...
      </div>
    );

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* Horizontal Nav */}
      <div className="admin-tabs-rail w-full p-1.5 rounded-[12px] flex flex-wrap gap-2 items-center justify-start">
        {[
          { id: "brand", label: "Empresa", icon: Building2 },
          { id: "about", label: "Sobre Nós", icon: User },
          { id: "clients", label: "Clientes", icon: Users },
          { id: "products", label: "Produtos", icon: Package },
          { id: "approval", label: "Aprovação", icon: CheckCircle2 },
          { id: "pricing", label: "Formação de Preço", icon: Calculator },
          { id: "payments", label: "Pagamentos / PIX", icon: CreditCard },
          { id: "receipt", label: "Comprovantes", icon: FileText },
          { id: "notifications", label: "Notificações", icon: Bell },
          { id: "system", label: "Sistema", icon: Settings },
          { id: "shortcuts", label: "Atalhos", icon: Keyboard },
          { id: "reset", label: "Redefinição de Dados", icon: RotateCw },
        ].map((item) => {
          const isActive = activeSubTab === item.id;
          return (
            <button
              key={item.id}
              id={`subtab-${item.id}`}
              type="button"
              onClick={() => setActiveSubTab(item.id as any)}
              className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                isActive
                  ? "admin-tab-item-active text-[#0F2C59]"
                  : "admin-tab-item-idle text-[#64748B] hover:text-[#1B2537]"
              }`}
            >
              <item.icon size={16} strokeWidth={1.75} className={isActive ? "text-[#0F2C59]" : "text-[#64748B]"} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Content Area */}
      <div className="admin-glass-surface w-full p-3 sm:p-4 rounded-[12px] min-h-0">
        {activeSubTab === "clients" && <ClientSettings companyId={selectedAtelier} />}
        {activeSubTab === "products" && <ProductSettings />}
        {activeSubTab === "payments" && <PaymentSettings />}
        {activeSubTab === "approval" && <ApprovalSettings />}
        {activeSubTab === "system" && <SystemSettings onNavigateTab={onNavigateTab} />}
        {activeSubTab === "shortcuts" && <ShortcutsView />}

        {activeSubTab === "brand" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <Store size={20} strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                  Dados da Empresa
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  Identidade visual, informações institucionais e canais de atendimento da empresa.
                </p>
              </div>
            </div>

            <div className="bg-white/90 border border-slate-200/80 rounded-[12px] p-3 sm:p-4">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* COLUNA ESQUERDA: Logos & Visual Assets */}
                <div className="space-y-3">
                  <div className="p-3 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200 space-y-2">
                    <ImageUpload
                      label="Logotipo Principal (PNG transparente)"
                      path={`catalogos/${selectedAtelier}`}
                      currentUrl={settings.store_logo}
                      onUploadComplete={(url) => updateField("store_logo", url)}
                      onRemove={() => updateField("store_logo", "")}
                    />
                    {settings.store_logo && (
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60">
                        <div>
                          <label className="text-[11px] font-medium text-[#64748B] block mb-1">Altura Desktop (px)</label>
                          <NumericInput
                            min="24"
                            max="120"
                            value={settings.store_logo_desktop_height || 48}
                            onChange={(e) => updateField("store_logo_desktop_height", Number(e.target.value))}
                            className="admin-form-input text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-medium text-[#64748B] block mb-1">Altura Mobile (px)</label>
                          <NumericInput
                            min="20"
                            max="80"
                            value={settings.store_logo_mobile_height || 36}
                            onChange={(e) => updateField("store_logo_mobile_height", Number(e.target.value))}
                            className="admin-form-input text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="p-3 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200 space-y-1">
                    <ImageUpload
                      label="Isotipo / Favicon (Recomendado 512×512px PNG)"
                      path={`catalogos/${selectedAtelier}/isotipo`}
                      currentUrl={settings.store_isotipo}
                      onUploadComplete={(url) => updateField("store_isotipo", url)}
                      onRemove={() => updateField("store_isotipo", "")}
                    />
                    <p className="text-[11px] text-[#64748B]">
                      Ícone das abas do navegador e PWA em todo o sistema.
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200">
                    <ImageUpload
                      label="Banner Topo Checkout"
                      path={`catalogos/${selectedAtelier}/banner`}
                      currentUrl={settings.checkout_banner}
                      onUploadComplete={(url) => updateField("checkout_banner", url)}
                      onRemove={() => updateField("checkout_banner", "")}
                    />
                  </div>
                </div>

                {/* COLUNA DIREITA: Identidade & Configurações */}
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                    <div>
                      <label className="admin-form-label">Nome da Empresa</label>
                      <input
                        type="text"
                        value={settings.store_name || ""}
                        onChange={(e) => updateField("store_name", e.target.value)}
                        className="admin-form-input"
                        placeholder="Nome oficial da empresa..."
                      />
                    </div>
                    <div>
                      <label className="admin-form-label">Razão Social (Legal)</label>
                      <input
                        type="text"
                        value={settings.store_legal_name || ""}
                        onChange={(e) => updateField("store_legal_name", e.target.value)}
                        className="admin-form-input"
                        placeholder="63.348.579 JULIA GABRIELA..."
                      />
                    </div>
                    <div>
                      <label className="admin-form-label">Slogan Curto</label>
                      <input
                        type="text"
                        value={settings.store_slogan || ""}
                        onChange={(e) => updateField("store_slogan", e.target.value)}
                        className="admin-form-input"
                        placeholder="Slogan da empresa..."
                      />
                    </div>
                    <div>
                      <label className="admin-form-label">Instagram (@perfil)</label>
                      <input
                        type="text"
                        value={settings.instagram || ""}
                        onChange={(e) => updateField("instagram", e.target.value)}
                        className="admin-form-input"
                        placeholder="@seuinstagram"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="admin-form-label">Descrição da Empresa / Narrativa</label>
                    <textarea
                      value={settings.about_me_bio || ""}
                      onChange={(e) => updateField("about_me_bio", e.target.value)}
                      className="admin-form-textarea resize-none"
                      placeholder="Conte a história da empresa..."
                    />
                  </div>

                  <div className="pt-2 space-y-2.5">
                    <h5 className="text-[13px] font-semibold text-[#0F2C59] border-b border-slate-100 pb-2">
                      Identidade Visual (Cores)
                    </h5>
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="text-[12px] font-medium text-[#64748B] block mb-1">
                          Primária
                        </label>
                        <div className="flex items-center gap-2 bg-slate-50/80 p-2 rounded-[10px] border border-slate-200/80">
                          <input
                            type="color"
                            value={settings.theme_primary_color || "#ffffff"}
                            onChange={(e) => updateField("theme_primary_color", e.target.value)}
                            className="w-7 h-7 rounded-[6px] cursor-pointer border-none bg-transparent shrink-0"
                          />
                          <span className="text-[12px] font-mono text-[#475569] truncate">
                            {settings.theme_primary_color || "#FFF"}
                          </span>
                        </div>
                      </div>
                      <div>
                        <label className="text-[12px] font-medium text-[#64748B] block mb-1">
                          Destaque
                        </label>
                        <div className="flex items-center gap-2 bg-slate-50/80 p-2 rounded-[10px] border border-slate-200/80">
                          <input
                            type="color"
                            value={settings.theme_accent_color || "#D4AF37"}
                            onChange={(e) => updateField("theme_accent_color", e.target.value)}
                            className="w-7 h-7 rounded-[6px] cursor-pointer border-none bg-transparent shrink-0"
                          />
                          <span className="text-[12px] font-mono text-[#475569] truncate">
                            {settings.theme_accent_color || "#D4AF37"}
                          </span>
                        </div>
                      </div>
                      <div>
                        <label className="text-[12px] font-medium text-[#64748B] block mb-1">
                          Texto
                        </label>
                        <div className="flex items-center gap-2 bg-slate-50/80 p-2 rounded-[10px] border border-slate-200/80">
                          <input
                            type="color"
                            value={settings.theme_text_color || "#1B2537"}
                            onChange={(e) => updateField("theme_text_color", e.target.value)}
                            className="w-7 h-7 rounded-[6px] cursor-pointer border-none bg-transparent shrink-0"
                          />
                          <span className="text-[12px] font-mono text-[#475569] truncate">
                            {settings.theme_text_color || "#1B2537"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* WhatsApp & Pixel Configuration */}
            <div className="bg-white/90 border border-slate-200/80 rounded-[12px] p-3 sm:p-4 space-y-4">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                  <Phone size={20} strokeWidth={1.75} />
                </div>
                <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                  Integrações de Contato e Tráfego (WhatsApp e Pixel)
                </h4>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* WhatsApp Section */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Phone size={16} className="text-emerald-600" />
                    <span className="text-[13px] font-semibold text-[#0F2C59]">
                      Configurações do WhatsApp
                    </span>
                  </div>

                  <div>
                    <label className="admin-form-label">Número Master (WhatsApp + DDD)</label>
                    <input
                      type="text"
                      value={settings.store_contact || ""}
                      onChange={(e) => updateField("store_contact", e.target.value)}
                      placeholder={OFFICIAL_WHATSAPP_CONTACT}
                      className="admin-form-input font-mono"
                    />
                  </div>

                  <div>
                    <label className="admin-form-label">Mensagem Automática (Geral)</label>
                    <textarea
                      value={settings.whatsapp_main_message || ""}
                      onChange={(e) => updateField("whatsapp_main_message", e.target.value)}
                      className="admin-form-textarea resize-none"
                      placeholder="Olá! Gostaria de conversar sobre um pedido..."
                    />
                  </div>

                  <div>
                    <label className="admin-form-label">Lead de Produto (Automático)</label>
                    <textarea
                      value={settings.whatsapp_product_message || ""}
                      onChange={(e) => updateField("whatsapp_product_message", e.target.value)}
                      className="admin-form-textarea resize-none"
                      placeholder="Olá! Tenho interesse no item {product}..."
                    />
                  </div>
                </div>

                {/* Facebook Pixel Section */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Facebook size={16} className="text-blue-600" />
                    <span className="text-[13px] font-semibold text-[#0F2C59]">
                      Pixel do Facebook
                    </span>
                  </div>

                  <p className="text-[12px] text-[#64748B]">
                    Insira o ID do seu Pixel do Facebook para rastreamento de campanhas.
                  </p>

                  <div>
                    <label className="admin-form-label">Pixel ID</label>
                    <input
                      type="text"
                      value={settings.facebook_pixel || ""}
                      onChange={(e) => updateField("facebook_pixel", e.target.value)}
                      placeholder="Ex: 1234567890"
                      className="admin-form-input font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
                {activeSubTab === "about" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <User size={20} strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                  Editar Página Sobre Nós
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  Personalize a apresentação de Julia Aleixo, enviando uma foto profissional e editando os textos de biografia e propósito.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Photo Upload Card */}
              <div className="space-y-3">
                <div className="p-3 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200">
                  <ImageUpload
                    label="Minha Foto (Perfil / Madrinha)"
                    path="sobrenos"
                    currentUrl={settings.about_me_photo}
                    onUploadComplete={(url) => updateField("about_me_photo", url)}
                    onRemove={() => updateField("about_me_photo", "")}
                  />
                </div>

                <div>
                  <label className="admin-form-label">Link Manual da Imagem (Opcional)</label>
                  <input
                    type="text"
                    placeholder="Link da sua foto..."
                    className="admin-form-input"
                    value={settings.about_me_photo || ""}
                    onChange={(e) => updateField("about_me_photo", e.target.value)}
                  />
                </div>
              </div>

              {/* Text Fields Editorial */}
              <div className="space-y-3">
                <div>
                  <label className="admin-form-label">Título do Perfil / Saudação</label>
                  <input
                    type="text"
                    value={settings.about_me_title || ""}
                    onChange={(e) => updateField("about_me_title", e.target.value)}
                    placeholder="Ex: Olá, sou a Julia Aleixo!"
                    className="admin-form-input"
                  />
                </div>

                <div>
                  <label className="admin-form-label">Texto Biográfico / Sua História</label>
                  <textarea
                    value={settings.about_me_bio || ""}
                    onChange={(e) => updateField("about_me_bio", e.target.value)}
                    className="admin-form-textarea resize-none"
                    placeholder="Conte sobre sua paixão pelo artesanato..."
                  />
                </div>

                <div>
                  <label className="admin-form-label">Nosso Propósito / Compromisso</label>
                  <textarea
                    value={settings.about_me_purpose || ""}
                    onChange={(e) => updateField("about_me_purpose", e.target.value)}
                    className="admin-form-textarea resize-none"
                    placeholder="Explique o diferencial de qualidade..."
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === "pix" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <CreditCard size={20} strokeWidth={1.75} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Configurações de Venda
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div className="p-3 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200">
                  <ImageUpload
                    label="QR Code PIX Principal"
                    path="pix"
                    currentUrl={settings.store_qrcode}
                    onUploadComplete={(url) => updateField("store_qrcode", url)}
                    onRemove={() => updateField("store_qrcode", "")}
                  />
                </div>

                <div className="p-3 rounded-[10px] bg-slate-50/70 border border-slate-200/80 space-y-1.5">
                  <label className="admin-form-label">Meta de Vendas Mensal (R$)</label>
                  <NumericInput
                    value={settings.monthly_goal || ""}
                    onChange={(e) => updateField("monthly_goal", Number(e.target.value))}
                    className="admin-form-input"
                    placeholder="Ex: 10000"
                  />
                  <p className="text-[12px] text-[#64748B]">
                    Esta meta será usada no termômetro do dashboard.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="admin-form-label">Chave PIX</label>
                  <input
                    type="text"
                    value={settings.store_pix_key || ""}
                    onChange={(e) => updateField("store_pix_key", e.target.value)}
                    className="admin-form-input font-mono"
                    placeholder="Ex: 00.000.000/0001-00"
                  />
                </div>
                <div>
                  <label className="admin-form-label">Nome do Beneficiário</label>
                  <input
                    type="text"
                    value={settings.store_pix_name || ""}
                    onChange={(e) => updateField("store_pix_name", e.target.value)}
                    className="admin-form-input"
                    placeholder="Ex: Nome Completo ou Madrinha"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200/70 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                      <CreditCard size={20} strokeWidth={1.75} />
                    </div>
                    <h4 className="text-[14px] font-semibold text-[#0F2C59]">
                      Pix Automático (Mercado Pago)
                    </h4>
                  </div>

                  <div className="p-2.5 rounded-[10px] bg-white border border-slate-200/80 space-y-1.5">
                    <p className="admin-form-label mb-1">Access Token (servidor)</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-[#1B2537]">MERCADOPAGO_ACCESS_TOKEN</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] whitespace-nowrap ${
                          mpServerStatus?.configured
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {mpServerStatus
                          ? mpServerStatus.configured
                            ? "Configurado"
                            : "Pendente"
                          : "Verificando..."}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                      Por segurança, o Access Token do Mercado Pago é lido exclusivamente da variável de ambiente protegida do servidor e nunca é armazenado ou exposto no Firestore.
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 bg-emerald-50/50 p-3 rounded-[10px] border border-emerald-200/70">
                    <div>
                      <p className="text-[13px] font-medium text-emerald-900">Ativar Geração Dinâmica</p>
                      <p className="text-[12px] text-emerald-700">QR Code gerado automaticamente</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateField("pix_automatico_active", !settings.pix_automatico_active)}
                      className={`w-11 h-6 rounded-full relative transition-all shrink-0 cursor-pointer ${settings.pix_automatico_active ? "bg-emerald-600" : "bg-slate-300"}`}
                    >
                      <div className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${settings.pix_automatico_active ? "right-0.5" : "left-0.5"}`} />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 bg-amber-50/60 p-3 rounded-[10px] border border-amber-200/70">
                    <div>
                      <p className="text-[13px] font-medium text-amber-900">Modo teste de Checkout</p>
                      <p className="text-[12px] text-amber-700">
                        Simula pagamentos aprovados sem Mercado Pago
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateField("test_mode", !settings.test_mode)}
                      className={`w-11 h-6 rounded-full relative transition-all shrink-0 cursor-pointer ${settings.test_mode ? "bg-amber-500" : "bg-slate-300"}`}
                    >
                      <div className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${settings.test_mode ? "right-0.5" : "left-0.5"}`} />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <ThermalPixQrSettings
              onSettingsUpdated={(patch) =>
                setSettings((prev) => ({ ...prev, ...patch }))
              }
            />
          </div>
        )}

        {activeSubTab === "pricing" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <Calculator size={20} strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                  Base de Formação de Preço
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  Valores globais usados para sugerir o preço de venda considerando tempo gasto e custo dos insumos.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <DynamicPricingList
                title="Custos Fixos (Mensal)"
                subtitle="Água, luz, assinaturas, aluguel..."
                items={settings.fixed_costs_list || []}
                onChange={(items) => {
                  const total = items.reduce((acc, curr) => acc + (Number(curr.value) || 0), 0);
                  setSettings((prev) => ({
                    ...prev,
                    fixed_costs_list: items,
                    global_fixed_costs: total,
                  }));
                }}
              />

              {(() => {
                const laborMinuteItems = settings.labor_minute_list || [];
                const hasBreakdownItems = laborMinuteItems.length > 0;
                const activeRatePerMinute = resolveGlobalLaborRatePerMinute(settings);
                const legacyHourly = Number(settings.global_labor_cost_per_hour || 0);
                const hasUnmigratedLegacyHourly =
                  !hasBreakdownItems &&
                  settings.global_labor_cost_per_minute === undefined &&
                  legacyHourly > 0;

                return (
                  <div className="space-y-3">
                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
                        <div className="min-w-0">
                          <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                            Mão de Obra por Minuto
                          </h4>
                          <p className="text-[12px] text-[#64748B] mt-0.5">
                            Valor cobrado por minuto trabalhado em produtos e serviços, sem necessidade de jornada fixa ou horas mensais.
                          </p>
                        </div>
                        <div className="sm:text-right shrink-0">
                          <p className="text-[12px] font-medium text-[#64748B]">Taxa ativa por minuto</p>
                          <p className="text-[18px] font-semibold text-[#0F2C59] tabular-nums">
                            {formatCurrencyPerUnit(activeRatePerMinute, "min")}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                        <div className="md:col-span-5">
                          <label htmlFor="settings-labor-per-minute" className="admin-form-label">
                            Valor padrão por minuto (R$/min)
                          </label>
                          <NumericInput
                            id="settings-labor-per-minute"
                            step="0.0001"
                            min="0"
                            disabled={hasBreakdownItems}
                            value={
                              hasBreakdownItems
                                ? activeRatePerMinute
                                : settings.global_labor_cost_per_minute ?? activeRatePerMinute
                            }
                            onChange={(e) => {
                              const val = Math.max(0, roundDecimalPrecision(Number(e.target.value) || 0, 6));
                              setSettings((prev) => ({
                                ...prev,
                                global_labor_cost_per_minute: val,
                              }));
                            }}
                            placeholder="Ex: 0.50"
                            className={`admin-form-input tabular-nums ${
                              hasBreakdownItems ? "bg-slate-50 text-slate-600 cursor-not-allowed" : ""
                            }`}
                          />
                          {hasBreakdownItems && (
                            <p className="text-[11.5px] text-[#64748B] mt-1">
                              Calculado automaticamente pela soma dos itens detalhados abaixo.
                            </p>
                          )}
                        </div>

                        <div className="md:col-span-7 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 min-h-[42px]">
                          <div className="text-[12px] text-[#475569] tabular-nums">
                            Referência equivalente:{" "}
                            <strong className="text-[#0F2C59]">
                              {formatCurrencyPerUnit(activeRatePerMinute * 60, "h")}
                            </strong>
                            <span className="text-[#64748B] ml-1.5">
                              (calculado sob demanda conforme os minutos de cada item)
                            </span>
                          </div>
                          {hasUnmigratedLegacyHourly && (
                            <button
                              type="button"
                              onClick={() => {
                                const converted = roundDecimalPrecision(legacyHourly / 60, 4);
                                setSettings((prev) => ({
                                  ...prev,
                                  global_labor_cost_per_minute: converted,
                                }));
                              }}
                              className="admin-btn-secondary h-[32px] px-2.5 rounded-[8px] text-[11.5px] font-medium whitespace-nowrap cursor-pointer"
                            >
                              Fixar conversão anterior ({formatCurrencyPerUnit(legacyHourly, "h")} ÷ 60)
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <DynamicPricingList
                      title="Composição de Mão de Obra por Minuto (opcional)"
                      subtitle="Detalhe em R$/min por etapa ou função — deixe vazio para usar apenas o valor padrão acima"
                      items={laborMinuteItems}
                      onChange={(items) => {
                        const total = roundDecimalPrecision(
                          items.reduce((acc, curr) => acc + (Number(curr.value) || 0), 0),
                          6
                        );
                        setSettings((prev) => ({
                          ...prev,
                          labor_minute_list: items,
                          global_labor_cost_per_minute:
                            items.length > 0 ? total : prev.global_labor_cost_per_minute ?? 0,
                        }));
                      }}
                    />
                  </div>
                );
              })()}

              <DynamicPricingList
                title="Taxas e Impostos"
                subtitle="Taxas de cartão, emissão de NF, etc."
                isPercentage
                items={settings.taxes_list || []}
                onChange={(items) => {
                  const total = items.reduce((acc, curr) => acc + (Number(curr.value) || 0), 0);
                  setSettings((prev) => ({
                    ...prev,
                    taxes_list: items,
                    global_tax_rate: total,
                  }));
                }}
              />

              {/* Seção Atendimento de Urgência */}
              <div className="bg-white/90 p-3 sm:p-4 rounded-[12px] border border-slate-200/80 space-y-3">
                <div>
                  <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                    Serviço de Atendimento de Urgência
                  </h4>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Configure a descrição e o valor cobrado do cliente quando selecionar a opção de Urgência no checkout.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="md:col-span-2">
                    <label className="admin-form-label">Descrição do Serviço</label>
                    <input
                      type="text"
                      value={settings.urgency_description !== undefined ? settings.urgency_description : "Seu pedido será tratado com prioridade máxima de produção e envio rápido."}
                      onChange={(e) => updateField("urgency_description", e.target.value)}
                      className="admin-form-input"
                      placeholder="Ex: Seu pedido será tratado com prioridade máxima..."
                    />
                  </div>
                  <div>
                    <label className="admin-form-label">Valor do Serviço (R$)</label>
                    <NumericInput
                      value={settings.urgency_price !== undefined ? settings.urgency_price : 25}
                      onChange={(e) => updateField("urgency_price", Number(e.target.value))}
                      className="admin-form-input"
                      placeholder="Ex: 25"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Configuração de Entrega Local e Agenda de Retirada */}
            <div className="border-t border-slate-200/70 pt-4 space-y-4">
              <div className="bg-white/90 rounded-[12px] p-3 sm:p-4 border border-slate-200/80 space-y-3">
                <div>
                  <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                    Cidade de Entrega Local (R$ 2,50) e Agenda de Retirada
                  </h4>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Define a cidade atendida pela entrega fixa de R$ 2,50 e os dias/horários disponíveis para retirada agendada.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="md:col-span-2">
                    <label className="admin-form-label">Cidade Permitida para Entrega Local</label>
                    <input
                      value={settings.store_city ?? "Querência do Norte"}
                      onChange={(e) => updateField("store_city", e.target.value)}
                      className="admin-form-input"
                      placeholder="Ex: Querência do Norte"
                    />
                  </div>
                  <div>
                    <label className="admin-form-label">UF</label>
                    <input
                      maxLength={2}
                      value={settings.store_state ?? "PR"}
                      onChange={(e) => updateField("store_state", e.target.value.toUpperCase())}
                      className="admin-form-input uppercase"
                      placeholder="PR"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="admin-form-label">Dias Disponíveis para Retirada</label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { day: 0, label: "Dom" },
                      { day: 1, label: "Seg" },
                      { day: 2, label: "Ter" },
                      { day: 3, label: "Qua" },
                      { day: 4, label: "Qui" },
                      { day: 5, label: "Sex" },
                      { day: 6, label: "Sáb" },
                    ].map(({ day, label }) => {
                      const activeDays = Array.isArray(settings.pickup_available_days) ? settings.pickup_available_days : [0, 1, 2, 4, 5];
                      const isSelected = activeDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => {
                            const nextDays = isSelected
                              ? activeDays.filter((d) => d !== day)
                              : [...activeDays, day].sort((a, b) => a - b);
                            updateField("pickup_available_days", nextDays);
                          }}
                          className={`admin-filter-chip ${isSelected ? "admin-filter-chip-active" : ""}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="admin-form-label">Horários de Retirada (separados por vírgula)</label>
                  <input
                    value={(Array.isArray(settings.pickup_available_hours) && settings.pickup_available_hours.length > 0
                      ? settings.pickup_available_hours
                      : ["14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00"]).join(", ")}
                    onChange={(e) => {
                      const parsed = e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      updateField("pickup_available_hours", parsed);
                    }}
                    className="admin-form-input font-mono"
                    placeholder="14:00, 15:00, 16:00, 17:00, 18:00, 19:00, 20:00"
                  />
                </div>
              </div>
            </div>

            {/* Configuração de Frete integrada */}
            <div className="border-t border-slate-200/70 pt-4 space-y-4">
              <div className="flex items-center gap-3">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                  <Truck size={20} strokeWidth={1.75} />
                </div>
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                  Cálculo de Frete (Regiões de Entrega)
                </h3>
              </div>

              <div className="bg-white/90 rounded-[12px] p-3 sm:p-4 border border-slate-200/80 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2.5">
                  <div>
                    <h4 className="text-[14px] font-semibold text-[#0F2C59]">Faixas de Preço por CEP</h4>
                    <p className="text-[12px] text-[#64748B]">Defina valores de entrega baseados em intervalos de CEP.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const newRules = [...(settings.shipping_rules || [])];
                      newRules.push({
                        id: (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9)),
                        region: "Nova Região",
                        cep_start: "",
                        cep_end: "",
                        price: 0,
                        active: true
                      });
                      updateField("shipping_rules", newRules);
                    }}
                    className="admin-btn-primary rounded-[10px] px-3.5 text-[13px]"
                  >
                    + Adicionar Região
                  </button>
                </div>

                <div className="space-y-2.5">
                  {(settings.shipping_rules || []).map((rule, idx) => (
                    <div key={rule.id} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 p-3 bg-slate-50/70 rounded-[10px] border border-slate-200/70 items-end">
                      <div className="md:col-span-2">
                        <label className="admin-form-label">Nome da Região / Cidade</label>
                        <input
                          value={rule.region}
                          onChange={(e) => {
                            const newRules = [...(settings.shipping_rules || [])];
                            newRules[idx].region = e.target.value;
                            updateField("shipping_rules", newRules);
                          }}
                          className="admin-form-input"
                        />
                      </div>
                      <div>
                        <label className="admin-form-label">CEP Inicial</label>
                        <input
                          value={rule.cep_start}
                          onChange={(e) => {
                            const newRules = [...(settings.shipping_rules || [])];
                            newRules[idx].cep_start = e.target.value.replace(/\D/g, "");
                            updateField("shipping_rules", newRules);
                          }}
                          className="admin-form-input font-mono"
                          placeholder="00000000"
                        />
                      </div>
                      <div>
                        <label className="admin-form-label">CEP Final</label>
                        <input
                          value={rule.cep_end}
                          onChange={(e) => {
                            const newRules = [...(settings.shipping_rules || [])];
                            newRules[idx].cep_end = e.target.value.replace(/\D/g, "");
                            updateField("shipping_rules", newRules);
                          }}
                          className="admin-form-input font-mono"
                          placeholder="99999999"
                        />
                      </div>
                      <div>
                        <label className="admin-form-label">Valor (R$)</label>
                        <NumericInput
                          value={rule.price}
                          onChange={(e) => {
                            const newRules = [...(settings.shipping_rules || [])];
                            newRules[idx].price = Number(e.target.value);
                            updateField("shipping_rules", newRules);
                          }}
                          className="admin-form-input"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const newRules = [...(settings.shipping_rules || [])];
                            newRules[idx].active = !newRules[idx].active;
                            updateField("shipping_rules", newRules);
                          }}
                          className={`admin-btn-compact h-[38px] px-3 rounded-[10px] inline-flex items-center gap-2 text-[12px] font-medium border cursor-pointer ${
                            rule.active
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                          title={rule.active ? "Desativar" : "Ativar"}
                        >
                          {rule.active ? <CheckCircle size={16} /> : <X size={16} />}
                          {rule.active ? "Ativa" : "Inativa"}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (await appConfirm({
                              title: "Excluir regra de frete",
                              message: "Deseja remover esta regra de frete?",
                              danger: true,
                              confirmText: "Excluir"
                            })) {
                              const newRules = (settings.shipping_rules || []).filter(r => r.id !== rule.id);
                              updateField("shipping_rules", newRules);
                              appToast("Regra de frete removida. Clique em Salvar para persistir.", "info");
                            }
                          }}
                          className="admin-btn-danger admin-btn-compact h-[38px] px-3 rounded-[10px] inline-flex items-center gap-2 text-[12px] cursor-pointer"
                          title="Remover"
                        >
                          <Trash2 size={16} /> Excluir
                        </button>
                      </div>
                    </div>
                  ))}

                  {(settings.shipping_rules || []).length === 0 && (
                    <div className="p-6 text-center border border-dashed border-slate-200 rounded-[10px] space-y-2">
                      <Truck size={24} className="mx-auto text-[#64748B]" />
                      <p className="text-[12px] text-[#64748B]">Nenhuma regra de frete cadastrada.</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-sky-50/60 rounded-[12px] p-3 sm:p-4 border border-sky-200/70">
                <h4 className="text-[13px] font-semibold text-[#0F2C59] mb-1.5">Instruções de Uso</h4>
                <ul className="text-[12px] text-[#475569] space-y-1 leading-relaxed">
                  <li>• O sistema buscará o CEP do cliente no checkout e aplicará o valor da primeira regra que coincidir com o intervalo.</li>
                  <li>• Insira apenas números nos campos de CEP.</li>
                  <li>• Regras desativadas serão ignoradas.</li>
                  <li>• Se nenhum CEP coincidir, o sistema poderá exibir &quot;Sob Consulta&quot;.</li>
                </ul>
              </div>
            </div>
          </div>
        )}




        {activeSubTab === "receipt" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <FileText size={20} strokeWidth={1.75} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Modelo de Comprovantes
              </h3>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div>
                  <label className="admin-form-label">Aviso Legal (Cupom)</label>
                  <textarea
                    value={settings.receipt_footer || ""}
                    onChange={(e) => updateField("receipt_footer", e.target.value)}
                    className="admin-form-textarea resize-none"
                  />
                </div>
                <div>
                  <label className="admin-form-label">Cláusulas (Orçamento)</label>
                  <textarea
                    value={settings.quote_footer || ""}
                    onChange={(e) => updateField("quote_footer", e.target.value)}
                    className="admin-form-textarea resize-none"
                  />
                </div>
                <div>
                  <label className="admin-form-label">Agradecimento Geral</label>
                  <textarea
                    value={settings.receipt_message || ""}
                    onChange={(e) => updateField("receipt_message", e.target.value)}
                    className="admin-form-textarea resize-none"
                    placeholder="Ex: Obrigado pela sua compra..."
                  />
                </div>
              </div>

              <div>
                <div className="p-3 sm:p-4 rounded-[12px] bg-slate-50/70 border border-slate-200/80 space-y-3">
                  <p className="text-[13px] font-semibold text-[#0F2C59]">
                    Tags Inteligentes
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    {["{madrinha}", "{cliente}", "{pedido}", "{total}", "{data}"].map((tag) => (
                      <div key={tag} className="p-2.5 bg-white rounded-[10px] border border-slate-200/80 flex items-center justify-between">
                        <span className="text-[12px] font-mono font-medium text-[#0F2C59]">{tag}</span>
                        <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]" />
                      </div>
                    ))}
                  </div>
                  <p className="text-[12px] text-[#64748B] leading-relaxed">
                    As tags de madrinha e cliente são detectadas e preenchidas automaticamente em cada geração.
                  </p>
                </div>
              </div>
            </div>

            {/* Impressora Térmica 58mm - Impressão Automática */}
            <div className="border-t border-[#D4AF37]/25 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59] border border-[#D4AF37]/35 text-white inline-flex items-center justify-center shrink-0">
                    <Printer size={20} strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                      Impressora Térmica 58mm Automática
                    </h4>
                    <p className="text-[12px] text-[#64748B]">
                      Configuração salva para este computador ao gerar pedidos no Admin ou receber pedidos do site.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsTestingThermalPrint(true)}
                  className="admin-btn-primary rounded-[10px] inline-flex items-center gap-2 px-3.5 text-[13px]"
                >
                  <Printer size={16} />
                  Imprimir Teste 58mm
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/25 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Impressão automática ativa</p>
                    <p className="text-[12px] text-[#64748B]">Imprime cupom 58mm assim que o pedido é gerado.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={thermalConfig.autoPrintEnabled}
                    onChange={(e) => updateThermalConfig({ autoPrintEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#0F2C59]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/25 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Pedidos cadastrados no Admin</p>
                    <p className="text-[12px] text-[#64748B]">Dispara ao concluir um novo pedido no painel.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={thermalConfig.autoPrintAdminOrders}
                    disabled={!thermalConfig.autoPrintEnabled}
                    onChange={(e) => updateThermalConfig({ autoPrintAdminOrders: e.target.checked })}
                    className="w-4 h-4 accent-[#0F2C59] disabled:opacity-40"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/25 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Pedidos enviados pelo cliente no Site</p>
                    <p className="text-[12px] text-[#64748B]">Imprime em tempo real quando o painel está aberto.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={thermalConfig.autoPrintSiteOrders}
                    disabled={!thermalConfig.autoPrintEnabled}
                    onChange={(e) => updateThermalConfig({ autoPrintSiteOrders: e.target.checked })}
                    className="w-4 h-4 accent-[#0F2C59] disabled:opacity-40"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/25 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Fechar janela após imprimir</p>
                    <p className="text-[12px] text-[#64748B]">Fecha o cupom automaticamente e avança a fila.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={thermalConfig.autoCloseAfterPrint}
                    onChange={(e) => updateThermalConfig({ autoCloseAfterPrint: e.target.checked })}
                    className="w-4 h-4 accent-[#0F2C59]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[10px] bg-[#F3ECDF]/60 border border-[#D4AF37]/25">
                <div>
                  <p className="text-[13px] font-medium text-[#1B2537]">Quantidade de vias por pedido</p>
                  <p className="text-[12px] text-[#64748B]">Escolha entre 1 via (produção) ou 2 vias (produção + cliente).</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateThermalConfig({ copies: 1 })}
                    className={`admin-filter-chip ${thermalConfig.copies === 1 ? "admin-filter-chip-active" : ""}`}
                  >
                    1 Via
                  </button>
                  <button
                    type="button"
                    onClick={() => updateThermalConfig({ copies: 2 })}
                    className={`admin-filter-chip ${thermalConfig.copies === 2 ? "admin-filter-chip-active" : ""}`}
                  >
                    2 Vias
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/20 text-[12px] text-[#475569] leading-relaxed space-y-1">
                <p className="font-semibold text-[#0F2C59]">Dica para impressão 100% direta sem janela de confirmação:</p>
                <p>
                  Defina sua impressora térmica 58mm como padrão no Windows/macOS com papel <strong>58 mm (bobina contínua / altura automática, retrato)</strong>, margens externas: <strong>Nenhuma (0 mm)</strong>, escala: <strong>100%</strong>, corte ao final do trabalho e, no atalho do Chrome/Edge usado no caixa, adicione o parâmetro{" "}
                  <code className="px-1.5 py-0.5 bg-white border border-slate-200 rounded font-mono text-[12px]">--kiosk-printing</code>.
                </p>
              </div>
            </div>

            {isTestingThermalPrint && (
              <OrderReceiptModal
                order={createSampleThermalOrder(selectedAtelier)}
                autoPrint={true}
                initialView="coupon"
                onClose={() => setIsTestingThermalPrint(false)}
              />
            )}
          </div>
        )}

        {activeSubTab === "notifications" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                <Bell size={20} strokeWidth={1.75} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Gerenciador de Notificações
              </h3>
            </div>

            <NotificationSettings />

            <div className="bg-white/90 rounded-[12px] p-3 sm:p-4 border border-slate-200/80 space-y-3">
              <div>
                <h4 className="text-[14px] font-semibold text-[#0F2C59]">Alertas e Efeitos Sonoros</h4>
                <p className="text-[12px] text-[#64748B]">Configure o comportamento das notificações do sistema.</p>
              </div>

              <div className="p-3 bg-slate-50/70 rounded-[10px] border border-slate-200/70 flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[13px] font-medium text-[#1B2537]">Alerta Sonoro de Sucesso</p>
                  <p className="text-[12px] text-[#64748B] max-w-xl leading-relaxed">
                    Reproduzir automaticamente um som de confirmação quando novos pedidos forem criados ou marcados como pagos e concluídos.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const currentVal = settings.sound_notifications_active !== false;
                    updateField("sound_notifications_active", !currentVal);
                  }}
                  className={`w-11 h-6 rounded-full transition-all relative flex items-center px-0.5 shrink-0 cursor-pointer ${
                    settings.sound_notifications_active !== false ? "bg-[#0F2C59]" : "bg-slate-300"
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                      settings.sound_notifications_active !== false ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={async () => {
                    const { playSuccessSound } = await import("../../utils/audio");
                    playSuccessSound();
                  }}
                  className="admin-btn-secondary rounded-[10px] px-3.5 text-[13px]"
                >
                  Testar Som de Sucesso
                </button>
              </div>
            </div>

            <div className="bg-slate-50/70 rounded-[12px] p-3 border border-slate-200/70">
              <h4 className="text-[13px] font-semibold text-[#0F2C59] mb-1">Compatibilidade de Áudio</h4>
              <p className="text-[12px] text-[#64748B] leading-relaxed">
                • Efeitos sonoros são gerados pelo navegador via Web Audio API, exigindo uma primeira interação na página para liberação do áudio.
              </p>
            </div>

            {/* Configuração Telegram */}
            <div className="bg-white/90 rounded-[12px] p-3 sm:p-4 border border-slate-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h4 className="flex items-center gap-2 text-[14px] font-semibold text-[#0F2C59]">
                    <Smartphone size={16} />
                    Telegram
                  </h4>
                  <p className="text-[12px] text-[#64748B]">
                    Receba notificações de pedidos diretamente pelo backend (variáveis seguras da Vercel).
                  </p>
                </div>
                {telegramStatus === "loading" && (
                  <div className="flex items-center gap-2 px-2.5 py-1 bg-[#F3ECDF] rounded-[8px] border border-[#D4AF37]/40 text-[12px] font-medium text-[#0F2C59]">
                    <RotateCw size={12} className="animate-spin" />
                    Testando Conexão...
                  </div>
                )}
                {telegramStatus === "success" && telegramServerStatus?.connected && (
                  <div className="flex items-center gap-2 px-2.5 py-1 bg-emerald-50 rounded-[8px] border border-emerald-200 text-[12px] font-medium text-emerald-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Telegram Conectado
                  </div>
                )}
                {telegramStatus !== "loading" && !telegramServerStatus?.configured && (
                  <div className="flex items-center gap-2 px-2.5 py-1 bg-amber-50 rounded-[8px] border border-amber-200 text-[12px] font-medium text-amber-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Pendente na Vercel
                  </div>
                )}
                {telegramStatus === "error" && telegramServerStatus?.configured && (
                  <div className="flex items-center gap-2 px-2.5 py-1 bg-rose-50 rounded-[8px] border border-rose-200 text-[12px] font-medium text-rose-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                    Falha ao Conectar
                  </div>
                )}
                {telegramStatus === "idle" &&
                  telegramServerStatus?.configured &&
                  !telegramServerStatus?.connected && (
                    <div className="flex items-center gap-2 px-2.5 py-1 bg-slate-100 rounded-[8px] border border-slate-200 text-[12px] font-medium text-[#475569]">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                      Telegram Não Verificado
                    </div>
                  )}
              </div>

              <div className="p-3 bg-slate-50/70 rounded-[10px] border border-slate-200/70 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Ativar Notificações Telegram</p>
                    <p className="text-[12px] text-[#64748B]">Liga ou desliga o envio automático de alertas.</p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={telegramConfig.telegram_enabled}
                    onClick={() => handleTelegramChange("telegram_enabled", !telegramConfig.telegram_enabled)}
                    className={`w-11 h-6 rounded-full transition-all relative flex items-center px-0.5 shrink-0 cursor-pointer ${
                      telegramConfig.telegram_enabled ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                        telegramConfig.telegram_enabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Read-only server environment credential status (never exposes secrets to browser) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3 pt-3 border-t border-slate-200/70">
                  <div className="p-2.5 rounded-[10px] bg-white border border-slate-200/80">
                    <p className="admin-form-label mb-1">Bot Token (servidor)</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-[#1B2537]">TELEGRAM_BOT_TOKEN</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] whitespace-nowrap ${
                          telegramServerStatus?.tokenConfigured
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {telegramServerStatus?.tokenConfigured
                          ? "Configurado"
                          : telegramServerStatus?.tokenPresent
                            ? "Formato inválido"
                            : "Pendente"}
                      </span>
                    </div>
                    {telegramServerStatus?.botUsername && (
                      <p className="text-[11px] text-[#64748B] mt-1">
                        Bot validado: <strong className="text-[#0F2C59]">{telegramServerStatus.botUsername}</strong>
                      </p>
                    )}
                  </div>

                  <div className="p-2.5 rounded-[10px] bg-white border border-slate-200/80">
                    <p className="admin-form-label mb-1">Chat ID (servidor)</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-[#1B2537]">TELEGRAM_CHAT_ID</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] whitespace-nowrap ${
                          telegramServerStatus?.chatIdConfigured
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {telegramServerStatus?.chatIdConfigured
                          ? "Configurado"
                          : telegramServerStatus?.chatIdPresent
                            ? "Formato inválido"
                            : "Pendente"}
                      </span>
                    </div>
                    {telegramServerStatus?.chatTitle && (
                      <p className="text-[11px] text-[#64748B] mt-1">
                        Destino validado: <strong className="text-[#0F2C59]">{telegramServerStatus.chatTitle}</strong>
                      </p>
                    )}
                  </div>
                </div>

                <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                  Por segurança, as credenciais ficam protegidas exclusivamente nas variáveis de ambiente da Vercel (
                  <code className="font-mono text-[#0F2C59]">TELEGRAM_BOT_TOKEN</code> e{" "}
                  <code className="font-mono text-[#0F2C59]">TELEGRAM_CHAT_ID</code>) e nunca são expostas no navegador ou no Firestore.
                </p>

                {telegramErrorMsg && telegramStatus === "error" && (
                  <div className="p-2.5 rounded-[10px] bg-rose-50/80 border border-rose-200 text-[12px] text-rose-700 leading-relaxed">
                    <strong className="font-semibold">Causa da falha: </strong>
                    {telegramErrorMsg}
                  </div>
                )}

                {telegramServerStatus?.lastTestAt && telegramStatus === "success" && (
                  <div className="p-2.5 rounded-[10px] bg-emerald-50/70 border border-emerald-200 text-[12px] text-emerald-800">
                    Último teste confirmado com envio real em{" "}
                    <strong>{formatTelegramLogDate({ createdAtIso: telegramServerStatus.lastTestAt })}</strong>.
                  </div>
                )}

                {telegramConfig.telegram_enabled && (
                  <div className="pt-3 border-t border-slate-200/70 space-y-2.5">
                    <h5 className="text-[13px] font-semibold text-[#0F2C59]">
                      Eventos para Notificar
                    </h5>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {(
                        [
                          { key: "notify_new_order", label: "Novo Pedido" },
                          { key: "notify_payment_confirmed", label: "Pagamento Confirmado" },
                          { key: "notify_order_canceled", label: "Pedido Cancelado" },
                          { key: "notify_order_completed", label: "Pedido Finalizado" },
                          { key: "notify_low_stock", label: "Estoque Baixo" },
                          { key: "notify_new_client", label: "Novo Cliente" },
                        ] as Array<{ key: keyof TelegramPreferences; label: string }>
                      ).map((evt) => (
                        <label
                          key={evt.key}
                          className="flex items-center gap-2.5 p-2.5 bg-white border border-slate-200 rounded-[10px] cursor-pointer hover:border-[#D4AF37] transition-colors"
                        >
                          <input
                            type="checkbox"
                            checked={!!telegramConfig[evt.key]}
                            onChange={(e) => handleTelegramChange(evt.key, e.target.checked)}
                            className="w-4 h-4 accent-[#0F2C59]"
                          />
                          <span className="text-[13px] font-medium text-[#1B2537]">
                            {evt.label}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={telegramLogsLoading}
                    onClick={() => void loadTelegramPanel()}
                    className="admin-btn-secondary admin-btn-compact rounded-[10px] px-3 inline-flex items-center gap-1.5 text-[12px]"
                  >
                    <RotateCw size={13} className={telegramLogsLoading ? "animate-spin" : ""} />
                    Atualizar
                  </button>
                  <button
                    type="button"
                    disabled={telegramStatus === "loading"}
                    onClick={testTelegram}
                    className="admin-btn-primary rounded-[10px] px-3.5 text-[13px]"
                  >
                    {telegramStatus === "loading" ? "Testando..." : "Testar Conexão"}
                  </button>
                </div>

                {/* Logs de Notificações */}
                <div className="pt-3 border-t border-slate-200/70 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-[13px] font-semibold text-[#0F2C59]">
                      Últimas Notificações (Registros)
                    </h5>
                    <span className="text-[11px] text-[#64748B]">
                      {telegramLogs.length} {telegramLogs.length === 1 ? "registro" : "registros"}
                    </span>
                  </div>
                  {telegramLogs.length === 0 ? (
                    <p className="text-[12px] text-[#64748B] bg-white border border-slate-200/70 rounded-[10px] p-3">
                      {telegramLogsLoading
                        ? "Carregando histórico de notificações..."
                        : "Nenhuma notificação registrada ainda."}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {telegramLogs.map((log) => {
                        const isError = log.status === "error";
                        const isSkipped = log.status === "skipped";
                        const eventLabel = TELEGRAM_EVENT_LABELS[log.type] || log.type || "Notificação";
                        const isResending = resendingLogId === log.id;
                        return (
                          <div
                            key={log.id}
                            className={`p-3 rounded-[10px] border ${
                              isError
                                ? "bg-rose-50/60 border-rose-200"
                                : isSkipped
                                  ? "bg-slate-50 border-slate-200"
                                  : "bg-white border-slate-200/80"
                            }`}
                          >
                            <div className="flex flex-wrap justify-between items-start gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-medium">
                                  <span
                                    className={
                                      isError
                                        ? "text-rose-700"
                                        : isSkipped
                                          ? "text-slate-600"
                                          : "text-emerald-700"
                                    }
                                  >
                                    {isError ? "Falha" : isSkipped ? "Ignorado" : "Enviado"}
                                  </span>
                                  <span className="text-[#0F2C59] font-semibold">• {eventLabel}</span>
                                  <span className="text-[#64748B] font-normal">
                                    • {formatTelegramLogDate(log)}
                                  </span>
                                  {typeof log.httpStatus === "number" && (
                                    <span className="font-mono text-[11px] text-[#64748B]">
                                      HTTP {log.httpStatus}
                                    </span>
                                  )}
                                  {(log.attemptCount || 0) > 1 && (
                                    <span className="text-[11px] text-[#A88334] font-medium">
                                      ({log.attemptCount} tentativas)
                                    </span>
                                  )}
                                </div>
                                <p className="text-[12px] text-[#475569] mt-1 whitespace-pre-wrap break-words">
                                  {log.message}
                                </p>
                                {isError && log.errorDetails && (
                                  <p className="text-[12px] text-rose-700 mt-1.5 bg-white/80 border border-rose-200/80 rounded-[8px] px-2.5 py-1.5 break-words">
                                    <strong>Motivo: </strong>
                                    {log.errorDetails}
                                  </p>
                                )}
                                {log.resentAtIso && (
                                  <p className="text-[11px] text-[#64748B] mt-1">
                                    Último reenvio em {formatTelegramLogDate({ createdAtIso: log.resentAtIso })} (
                                    {log.lastResendStatus === "success" ? "enviado" : "falhou"})
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={isResending || Boolean(resendingLogId)}
                                onClick={() => void handleResendTelegram(log)}
                                className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] inline-flex items-center gap-1.5 text-[12px] cursor-pointer disabled:opacity-60"
                              >
                                <RotateCw size={13} className={isResending ? "animate-spin" : ""} />
                                {isResending ? "Reenviando..." : "Reenviar"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === "reset" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-rose-50 border border-rose-200 text-rose-700 inline-flex items-center justify-center shrink-0">
                <RotateCw size={20} strokeWidth={1.75} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Redefinição Geral de Dados
              </h3>
            </div>

            <div className="bg-white/95 rounded-[12px] p-3 sm:p-4 border border-rose-200 space-y-4">
              <div>
                <h4 className="text-[14px] font-semibold text-rose-800">
                  Zona de Perigo Extremo
                </h4>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Esta ação executará uma redefinição completa dos dados cadastrados para que o sistema volte ao estado inicial de uso.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-[10px] bg-rose-50/60 border border-rose-200/70 space-y-2">
                  <h5 className="text-[13px] font-semibold text-rose-800">
                    Será apagado completamente
                  </h5>
                  <ul className="text-[12px] space-y-1.5 text-[#475569] leading-relaxed">
                    <li>• <strong>Clientes & Memórias</strong>: todos os cadastros, histórico e relacionamentos vinculados.</li>
                    <li>• <strong>Produtos & Kits</strong>: catálogo completo, variações, links de imagens e estoques.</li>
                    <li>• <strong>Insumos, Componentes & Compras</strong>: materiais, fornecedores, pedidos de compra e lotes.</li>
                    <li>• <strong>Pedidos, Listas & Funil</strong>: todas as vendas, produção, listas de presentes e registros.</li>
                    <li>• <strong>Financeiro & Avaliações</strong>: fluxo de caixa, lucros, avaliações, sugestões e auditoria.</li>
                  </ul>
                </div>

                <div className="p-3 rounded-[10px] bg-emerald-50/60 border border-emerald-200/70 space-y-2">
                  <h5 className="text-[13px] font-semibold text-emerald-800">
                    Será mantido intacto
                  </h5>
                  <ul className="text-[12px] space-y-1.5 text-[#475569] leading-relaxed">
                    <li>• <strong>Empresa & Acessos</strong>: dados da empresa, WhatsApp, pixel e usuários admin.</li>
                    <li>• <strong>Estrutura de Frete</strong>: faixas de frete estabelecidas e taxas gerais.</li>
                    <li>• <strong>Formação de Preço</strong>: fórmulas, tarifas de transações, custos de mão de obra.</li>
                    <li>• <strong>Aparência & Layout</strong>: cores de background, slogans e layouts de páginas.</li>
                    <li>• <strong>Integrações</strong>: configurações gerais de bots, notificações e webhooks.</li>
                    <li>• <strong>Metas Financeiras</strong>: metas mensais cadastradas no painel.</li>
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-slate-50 border border-slate-200 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-[#1B2537]">Limpar Cupons, Campanhas e Coleções</p>
                    <p className="text-[12px] text-[#64748B]">Remove itens promocionais criados durante testes.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={resetIncludeMarketing}
                    onChange={(e) => setResetIncludeMarketing(e.target.checked)}
                    className="w-4 h-4 accent-[#0F2C59]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-amber-50/60 border border-amber-200 cursor-pointer">
                  <div>
                    <p className="text-[13px] font-medium text-amber-900">Desativar Modo Teste no Checkout</p>
                    <p className="text-[12px] text-amber-700">Alterna o checkout da empresa para operação real.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={resetDisableTestMode}
                    onChange={(e) => setResetDisableTestMode(e.target.checked)}
                    className="w-4 h-4 accent-[#0F2C59]"
                  />
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200/70 space-y-3">
                <div className="bg-slate-50/70 p-3 rounded-[10px] border border-slate-200/80 space-y-2">
                  <p className="text-[12px] text-[#475569] leading-relaxed">
                    Para confirmar o reset operacional, digite <span className="text-rose-700 font-semibold select-all">RESETAR SISTEMA</span> no campo abaixo e clique no botão de redefinição.
                  </p>
                  <input
                    type="text"
                    placeholder="Digite RESETAR SISTEMA aqui..."
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    className="admin-form-input uppercase"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleResetAction}
                    disabled={confirmInput.trim().toUpperCase() !== "RESETAR SISTEMA" || resetProgress === "loading"}
                    className="admin-btn-danger rounded-[10px] px-4 text-[13px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {resetProgress === "loading" ? "Redefinindo o Banco de Dados..." : "Executar Reset Geral do Sistema"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Global Save Button */}
        {activeSubTab !== "reset" && activeSubTab !== "shortcuts" && (
          <div className="mt-4 pt-4 border-t border-slate-200/70 flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="admin-btn-primary rounded-[10px] inline-flex items-center gap-2 px-4 text-[13px]"
            >
              {saving ? (
                "Gravando..."
              ) : (
                <>
                  <Save size={16} /> Salvar Alterações
                </>
              )}
            </button>
          </div>
        )}

        {/* Quick Lite Editor Modal */}
        {showEditor && tempLogo && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/25 backdrop-blur-sm">
            <div className="admin-glass-surface admin-glass-elevated rounded-[12px] w-full max-w-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200/70 flex justify-between items-center bg-white/70">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59] border border-[#D4AF37]/35 text-white inline-flex items-center justify-center shrink-0">
                    <Scissors size={20} strokeWidth={1.75} />
                  </div>
                  <div>
                    <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                      Ajustar Logo
                    </h4>
                    <p className="text-[12px] text-[#64748B]">
                      Refine a posição e escala da sua marca
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="admin-btn-ghost admin-btn-compact w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B]"
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              {(() => {
                const currentObj = settings;
                const updateFn = (field: keyof SiteSettings, val: any) => {
                  updateField(field, val);
                };

                return (
                  <>
                    <div className="p-4 flex flex-col items-center gap-4">
                      <div className="relative w-60 h-60 rounded-[12px] admin-checkerboard-bg border border-slate-200 flex items-center justify-center overflow-hidden">
                        <ImageWithFallback
                          src={tempLogo}
                          className="max-w-[none] max-h-[none] w-52 h-52 object-contain transition-transform"
                          style={{
                            transform: `translate(${currentObj.store_logo_x || 0}px, ${currentObj.store_logo_y || 0}px) scale(${currentObj.store_logo_scale || 1}) rotate(${currentObj.store_logo_rotate || 0}deg)`,
                          }}
                          alt="Preview"
                        />
                      </div>

                      <div className="w-full space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[12px] font-medium text-[#64748B]">Posição X</span>
                              <span className="text-[12px] font-mono text-[#0F2C59]">
                                {currentObj.store_logo_x || 0}px
                              </span>
                            </div>
                            <input
                              type="range"
                              min="-100"
                              max="100"
                              step="1"
                              value={currentObj.store_logo_x || 0}
                              onChange={(e) => updateFn("store_logo_x", parseInt(e.target.value))}
                              className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-[#0F2C59]"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[12px] font-medium text-[#64748B]">Posição Y</span>
                              <span className="text-[12px] font-mono text-[#0F2C59]">
                                {currentObj.store_logo_y || 0}px
                              </span>
                            </div>
                            <input
                              type="range"
                              min="-100"
                              max="100"
                              step="1"
                              value={currentObj.store_logo_y || 0}
                              onChange={(e) => updateFn("store_logo_y", parseInt(e.target.value))}
                              className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-[#0F2C59]"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex justify-between items-center">
                            <span className="text-[12px] font-medium text-[#64748B]">Escala</span>
                            <span className="text-[12px] font-mono text-[#0F2C59]">
                              {((currentObj.store_logo_scale || 1) * 100).toFixed(0)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="3"
                            step="0.05"
                            value={currentObj.store_logo_scale || 1}
                            onChange={(e) => updateFn("store_logo_scale", parseFloat(e.target.value))}
                            className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-[#0F2C59]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex justify-between items-center">
                            <span className="text-[12px] font-medium text-[#64748B]">Rotação</span>
                            <span className="text-[12px] font-mono text-[#0F2C59]">
                              {currentObj.store_logo_rotate || 0}°
                            </span>
                          </div>
                          <div className="flex justify-between items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => updateFn("store_logo_rotate", (currentObj.store_logo_rotate || 0) - 90)}
                              className="admin-btn-secondary admin-btn-compact w-9 h-9 p-0 rounded-[10px] flex items-center justify-center shrink-0"
                            >
                              <RotateCw size={14} className="scale-x-[-1]" />
                            </button>
                            <input
                              type="range"
                              min="-180"
                              max="180"
                              step="1"
                              value={currentObj.store_logo_rotate || 0}
                              onChange={(e) => updateFn("store_logo_rotate", parseInt(e.target.value))}
                              className="flex-1 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-[#0F2C59]"
                            />
                            <button
                              type="button"
                              onClick={() => updateFn("store_logo_rotate", (currentObj.store_logo_rotate || 0) + 90)}
                              className="admin-btn-secondary admin-btn-compact w-9 h-9 p-0 rounded-[10px] flex items-center justify-center shrink-0"
                            >
                              <RotateCw size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="px-4 py-3 border-t border-slate-200/70 bg-white/70 flex gap-2.5 justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          updateFn("store_logo_scale", 1);
                          updateFn("store_logo_rotate", 0);
                          updateFn("store_logo_x", 0);
                          updateFn("store_logo_y", 0);
                        }}
                        className="admin-btn-secondary rounded-[10px] px-4 text-[13px]"
                      >
                        Resetar
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEditor(false)}
                        className="admin-btn-primary rounded-[10px] px-4 text-[13px]"
                      >
                        Aplicar Ajustes
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
