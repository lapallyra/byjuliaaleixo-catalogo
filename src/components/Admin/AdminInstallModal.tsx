import React, { useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  Smartphone,
  Share,
  PlusSquare,
  MoreVertical,
  X,
  CheckCircle2,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";
import type { AdminPwaPlatform } from "../../hooks/useAdminPwa";

interface AdminInstallButtonProps {
  visible: boolean;
  onClick: () => void;
  compact?: boolean;
  className?: string;
}

export const AdminInstallButton: React.FC<AdminInstallButtonProps> = ({
  visible,
  onClick,
  compact = false,
  className = "",
}) => {
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      title="Instalar Madrinha Admin no celular ou computador"
      aria-label="Instalar aplicativo Madrinha Admin"
      className={`h-[38px] ${compact ? "px-2.5" : "px-3"} rounded-[10px] bg-white/80 backdrop-blur-md border border-[#D4AF37]/50 text-[#0F2C59] hover:border-[#A88334] inline-flex items-center justify-center gap-1.5 text-[12px] font-medium shrink-0 cursor-pointer transition-all shadow-[0_4px_14px_-6px_rgba(15,44,89,0.22),inset_0_-1px_0_rgba(212,175,55,0.45)] ${className}`}
    >
      <Download size={15} strokeWidth={1.8} className="text-[#A88334] shrink-0" />
      <span className={compact ? "whitespace-nowrap" : "hidden sm:inline whitespace-nowrap"}>
        Instalar aplicativo
      </span>
    </button>
  );
};

interface AdminInstallModalProps {
  platform: AdminPwaPlatform;
  canPromptNativeInstall: boolean;
  isStandalone: boolean;
  logoUrl?: string;
  onTriggerNativeInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
  onClose: () => void;
}

export const AdminInstallModal: React.FC<AdminInstallModalProps> = ({
  platform,
  canPromptNativeInstall,
  isStandalone,
  logoUrl,
  onTriggerNativeInstall,
  onClose,
}) => {
  const [selectedGuide, setSelectedGuide] = useState<"android" | "ios">(
    platform === "ios-safari" || platform === "ios-other" ? "ios" : "android"
  );
  const [installing, setInstalling] = useState(false);

  const isIosBrowserOther = platform === "ios-other";
  const isAndroidOther = platform === "android-other";

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      await onTriggerNativeInstall();
    } finally {
      setInstalling(false);
    }
  };

  const content = (
    <div
      className="fixed inset-0 z-[130] bg-[#0F2C59]/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Instalar aplicativo Madrinha Admin"
        className="w-full sm:max-w-lg max-h-[92dvh] rounded-t-[20px] sm:rounded-[18px] bg-[#FAF8F5] border border-[#D4AF37]/45 shadow-[0_28px_70px_-18px_rgba(15,44,89,0.52),inset_0_-2px_0_rgba(212,175,55,0.6)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Royal Blue Hero Header */}
        <div className="px-4 py-4 bg-gradient-to-br from-[#0F2C59] to-[#163B74] text-white border-b-2 border-[#D4AF37] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-[12px] overflow-hidden border border-[#D4AF37]/70 bg-[#0F2C59] shadow-md shrink-0 flex items-center justify-center">
              <img
                src={logoUrl || "/admin-icons/icon-192.png"}
                alt="Logomarca Madrinha Admin"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <h2 className="whitespace-nowrap text-[clamp(1rem,2.4vw,1.15rem)] font-semibold text-white leading-tight">
                Madrinha Admin
              </h2>
              <p className="text-[11px] text-[#F3D98B] truncate">
                Aplicativo exclusivo do painel administrativo
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar instruções de instalação"
            className="w-9 h-9 rounded-[10px] bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {isStandalone ? (
            <div className="p-4 rounded-[14px] bg-emerald-50 border border-emerald-200 flex items-start gap-3 text-[13px] text-emerald-900">
              <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Aplicativo já instalado</p>
                <p className="text-[12px] text-emerald-800 mt-0.5">
                  Você já está acessando o Madrinha Admin em modo tela própria (standalone).
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Direct Native Install Button (Android Chromium / Desktop Chromium) */}
              {canPromptNativeInstall && (
                <button
                  type="button"
                  onClick={() => void handleNativeInstall()}
                  disabled={installing}
                  className="w-full min-h-[46px] px-4 rounded-[12px] bg-[#0F2C59] hover:bg-[#163B74] text-white font-semibold text-[14px] flex items-center justify-center gap-2 border border-[#D4AF37]/60 shadow-[0_10px_24px_-10px_rgba(15,44,89,0.55),inset_0_-2px_0_rgba(212,175,55,0.5)] cursor-pointer transition-all disabled:opacity-60"
                >
                  <Download size={18} className="text-[#D4AF37]" />
                  <span>{installing ? "Abrindo instalação..." : "Instalar agora no dispositivo"}</span>
                </button>
              )}

              {/* OS Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-[12px] bg-white border border-[#0F2C59]/12">
                <button
                  type="button"
                  onClick={() => setSelectedGuide("android")}
                  className={`min-h-[40px] rounded-[9px] text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    selectedGuide === "android"
                      ? "bg-[#0F2C59] text-white shadow-sm"
                      : "text-[#475569] hover:text-[#0F2C59]"
                  }`}
                >
                  <Smartphone size={15} />
                  <span>Android</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGuide("ios")}
                  className={`min-h-[40px] rounded-[9px] text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    selectedGuide === "ios"
                      ? "bg-[#0F2C59] text-white shadow-sm"
                      : "text-[#475569] hover:text-[#0F2C59]"
                  }`}
                >
                  <Smartphone size={15} />
                  <span>iPhone (iOS)</span>
                </button>
              </div>

              {/* Tailored Guide */}
              {selectedGuide === "android" ? (
                <div className="p-3.5 rounded-[14px] bg-white border border-[#0F2C59]/12 space-y-3 shadow-[0_6px_20px_-14px_rgba(15,44,89,0.25)]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="whitespace-nowrap text-[14px] font-semibold text-[#0F2C59]">
                      Como instalar no Android
                    </h3>
                    <span className="text-[11px] font-medium text-[#A88334]">
                      {platform === "android-chromium" ? "Chrome / Edge detectado" : "Passo a passo"}
                    </span>
                  </div>

                  {isAndroidOther && (
                    <div className="p-2.5 rounded-[10px] bg-amber-50 border border-amber-200 text-[12px] text-amber-900 flex items-start gap-2">
                      <ExternalLink size={15} className="shrink-0 mt-0.5 text-amber-700" />
                      <span>
                        Para a melhor experiência de instalação no Android, abra{" "}
                        <strong>/admin</strong> no <strong>Google Chrome</strong>,{" "}
                        <strong>Edge</strong> ou <strong>Samsung Internet</strong>.
                      </span>
                    </div>
                  )}

                  <ol className="space-y-2.5 text-[13px] text-[#1B2537]">
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        1
                      </span>
                      <span>
                        Confirme que você está na página <strong>/admin</strong> do painel.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        2
                      </span>
                      <span className="inline-flex flex-wrap items-center gap-1">
                        Toque no botão <strong>Instalar agora</strong> acima ou abra o menu{" "}
                        <MoreVertical size={14} className="inline text-[#0F2C59]" /> do navegador.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        3
                      </span>
                      <span>
                        Selecione <strong>&ldquo;Instalar aplicativo&rdquo;</strong> ou{" "}
                        <strong>&ldquo;Adicionar à tela inicial&rdquo;</strong> e confirme.
                      </span>
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="p-3.5 rounded-[14px] bg-white border border-[#0F2C59]/12 space-y-3 shadow-[0_6px_20px_-14px_rgba(15,44,89,0.25)]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="whitespace-nowrap text-[14px] font-semibold text-[#0F2C59]">
                      Como instalar no iPhone
                    </h3>
                    <span className="text-[11px] font-medium text-[#A88334]">
                      {platform === "ios-safari" ? "Safari detectado" : "Via Safari"}
                    </span>
                  </div>

                  {isIosBrowserOther && (
                    <div className="p-2.5 rounded-[10px] bg-amber-50 border border-amber-200 text-[12px] text-amber-900 flex items-start gap-2">
                      <ExternalLink size={15} className="shrink-0 mt-0.5 text-amber-700" />
                      <span>
                        No iPhone, a instalação em tela própria exige abrir <strong>/admin</strong> no{" "}
                        <strong>Safari</strong> (navegador padrão da Apple).
                      </span>
                    </div>
                  )}

                  <ol className="space-y-2.5 text-[13px] text-[#1B2537]">
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        1
                      </span>
                      <span className="inline-flex flex-wrap items-center gap-1">
                        Com o painel aberto no <strong>Safari</strong>, toque no ícone{" "}
                        <Share size={14} className="inline text-[#0F2C59]" />{" "}
                        <strong>Compartilhar</strong> na barra inferior.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        2
                      </span>
                      <span className="inline-flex flex-wrap items-center gap-1">
                        Role a lista e toque em{" "}
                        <PlusSquare size={14} className="inline text-[#0F2C59]" />{" "}
                        <strong>&ldquo;Adicionar à Tela de Início&rdquo;</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-[7px] bg-[#0F2C59] text-[#F3D98B] text-[12px] font-semibold flex items-center justify-center shrink-0">
                        3
                      </span>
                      <span>
                        Confirme o nome <strong>Madrinha Admin</strong> e toque em{" "}
                        <strong>Adicionar</strong> no canto superior direito.
                      </span>
                    </li>
                  </ol>
                </div>
              )}

              {/* Security & Scope Notice */}
              <div className="p-3 rounded-[12px] bg-[#F3ECDF]/70 border border-[#D4AF37]/35 flex items-start gap-2.5 text-[12px] text-[#1B2537]">
                <ShieldCheck size={17} className="text-[#0F2C59] shrink-0 mt-0.5" />
                <p>
                  A instalação inclui <strong>exclusivamente o painel administrativo (/admin)</strong>.
                  O site público e o checkout permanecem online. Os dados offline são protegidos com
                  criptografia <strong>AES-256-GCM</strong> e <strong>PBKDF2-SHA256 (600.000 iterações)</strong>.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};

interface AdminStandaloneSplashProps {
  logoUrl?: string;
}

export const AdminStandaloneSplash: React.FC<AdminStandaloneSplashProps> = ({ logoUrl }) => {
  return (
    <div className="fixed inset-0 z-[200] bg-[#0F2C59] flex flex-col items-center justify-center gap-4 px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="w-20 h-20 rounded-[18px] overflow-hidden border-2 border-[#D4AF37]/80 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.55),0_0_28px_rgba(212,175,55,0.28)] bg-[#0F2C59] flex items-center justify-center">
        <img
          src={logoUrl || "/admin-icons/icon-192.png"}
          alt="Madrinha Admin"
          className="w-full h-full object-cover"
        />
      </div>
      <div className="text-center">
        <p className="text-[18px] font-semibold text-white tracking-tight whitespace-nowrap">
          Madrinha Admin
        </p>
        <p className="text-[12px] text-[#F3D98B] mt-0.5">
          Preparando painel administrativo...
        </p>
      </div>
      <div className="w-28 h-1 rounded-full bg-white/15 overflow-hidden mt-1">
        <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#D4AF37] via-[#F3D98B] to-[#D4AF37] animate-pulse" />
      </div>
    </div>
  );
};
