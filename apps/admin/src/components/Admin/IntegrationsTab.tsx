import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'motion/react';
import {
  Zap,
  Database,
  LogIn,
  CreditCard,
  Truck,
  MessageSquare,
  FileCheck,
  ExternalLink,
  ChevronRight,
  ShieldCheck,
  AlertCircle,
  Send,
  RotateCw,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { appAlert } from '../AppDialogProvider';
import { useAuth } from '../AuthProvider';

interface IntegrationsTabProps {
  onNavigateTab?: (tab: string) => void;
}

type IntegrationStatusKey =
  | 'connected'
  | 'configured'
  | 'not_configured'
  | 'not_implemented'
  | 'active_link'
  | 'error';

interface IntegrationItem {
  id: string;
  name: string;
  description: string;
  status: IntegrationStatusKey;
  icon: React.ReactNode;
  badgeText?: string;
  hasTest?: boolean;
  onTest?: () => Promise<void>;
  onConfigure?: () => void;
  details?: React.ReactNode;
}

export const IntegrationsTab: React.FC<IntegrationsTabProps> = ({ onNavigateTab }) => {
  const { adminToken } = useAuth();
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [testingTelegram, setTestingTelegram] = useState(false);

  // Status states (booleans and variable names only — secret values stay exclusively on server)
  const [mpStatus, setMpStatus] = useState<{
    configured: boolean;
    tokenPresent: boolean;
    webhookSecretConfigured: boolean;
    collectorIdConfigured: boolean;
    environment: 'production' | 'development';
    webhookEnforcement: 'strict' | 'dev_warning';
    pixReady: boolean;
    requiredVars: Array<{
      name: string;
      label: string;
      configured: boolean;
      requiredInProduction: boolean;
      required: boolean;
    }>;
  }>({
    configured: false,
    tokenPresent: false,
    webhookSecretConfigured: false,
    collectorIdConfigured: false,
    environment: 'development',
    webhookEnforcement: 'dev_warning',
    pixReady: false,
    requiredVars: [],
  });
  const [telegramStatusData, setTelegramStatusData] = useState<{
    configured: boolean;
    connected: boolean;
    tokenPresent: boolean;
    chatIdPresent: boolean;
    lastTestError?: string | null;
  }>({
    configured: false,
    connected: false,
    tokenPresent: false,
    chatIdPresent: false,
    lastTestError: null,
  });

  const loadIntegrationStatuses = useCallback(async () => {
    setLoadingStatus(true);
    const headers = adminToken ? { Authorization: `Bearer ${adminToken}` } : {};

    try {
      const [mpRes, tgRes] = await Promise.all([
        fetch(buildApiUrl("/api/payment/status"), { headers }).catch(() => null),
        fetch(buildApiUrl("/api/telegram/status"), { headers }).catch(() => null),
      ]);

      if (mpRes && mpRes.ok) {
        const mpData = await mpRes.json();
        if (mpData?.success && mpData?.status) {
          setMpStatus({
            configured: Boolean(mpData.status.configured),
            tokenPresent: Boolean(mpData.status.tokenPresent),
            webhookSecretConfigured: Boolean(mpData.status.webhookSecretConfigured),
            collectorIdConfigured: Boolean(mpData.status.collectorIdConfigured),
            environment: mpData.status.environment === 'production' ? 'production' : 'development',
            webhookEnforcement: mpData.status.webhookEnforcement === 'strict' ? 'strict' : 'dev_warning',
            pixReady: Boolean(mpData.status.pixReady),
            requiredVars: Array.isArray(mpData.status.requiredVars) ? mpData.status.requiredVars : [],
          });
        }
      }

      if (tgRes && tgRes.ok) {
        const tgData = await tgRes.json();
        if (tgData?.success) {
          setTelegramStatusData({
            configured: Boolean(tgData.configured),
            connected: Boolean(tgData.connected),
            tokenPresent: Boolean(tgData.tokenPresent),
            chatIdPresent: Boolean(tgData.chatIdPresent),
            lastTestError: tgData.lastTestError || null,
          });
        }
      }
    } catch (e) {
      console.error("Erro ao carregar status de integrações:", e);
    } finally {
      setLoadingStatus(false);
    }
  }, [adminToken]);

  useEffect(() => {
    loadIntegrationStatuses();
  }, [loadIntegrationStatuses]);

  const handleTestTelegram = async () => {
    if (testingTelegram) return;
    setTestingTelegram(true);
    try {
      const res = await fetch(buildApiUrl("/api/telegram/test"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
        },
      });
      const data = await res.json();
      if (data?.success) {
        appAlert({
          title: "Telegram Conectado",
          message: `Teste bem-sucedido! Bot: @${data.botUsername || "Ativo"} · Destino: ${data.chatTitle || "Chat verificado"}. Mensagem de teste enviada.`,
        });
        await loadIntegrationStatuses();
      } else {
        appAlert({
          title: "Falha na conexão com Telegram",
          message: data?.error || data?.lastTestError || "Não foi possível validar as credenciais do Telegram.",
        });
        await loadIntegrationStatuses();
      }
    } catch (err: any) {
      appAlert({
        title: "Erro ao testar Telegram",
        message: err?.message || "Erro de rede ao comunicar com o servidor.",
      });
    } finally {
      setTestingTelegram(false);
    }
  };

  // Determine Telegram UI status
  const getTelegramIntegrationStatus = (): IntegrationStatusKey => {
    if (telegramStatusData.connected) return 'connected';
    if (telegramStatusData.configured) {
      if (telegramStatusData.lastTestError) return 'error';
      return 'configured'; // Credenciais presentes, mas sem teste validado
    }
    return 'not_configured';
  };

  // Determine Mercado Pago UI status truthfully from server-side credential flags
  const getMpIntegrationStatus = (): IntegrationStatusKey => {
    if (!mpStatus.tokenPresent) return 'not_configured';
    if (mpStatus.environment === 'production' && !mpStatus.webhookSecretConfigured) return 'error';
    if (!mpStatus.webhookSecretConfigured) return 'configured';
    return 'configured';
  };

  const statusStyles: Record<IntegrationStatusKey, { text: string; led: string; label: string }> = {
    connected: {
      text: 'text-emerald-700',
      led: 'bg-emerald-500',
      label: 'Conectado'
    },
    configured: {
      text: 'text-blue-700',
      led: 'bg-blue-500',
      label: 'Configurado'
    },
    not_configured: {
      text: 'text-amber-700',
      led: 'bg-amber-500',
      label: 'Não configurado'
    },
    not_implemented: {
      text: 'text-slate-600',
      led: 'bg-slate-400',
      label: 'Não implementado'
    },
    active_link: {
      text: 'text-sky-700',
      led: 'bg-sky-500',
      label: 'Link de atendimento ativo'
    },
    error: {
      text: 'text-rose-700',
      led: 'bg-rose-500',
      label: 'Falha na conexão'
    }
  };

  const integrations: IntegrationItem[] = [
    {
      id: 'firebase',
      name: 'Firebase',
      description: 'Banco de dados em tempo real, Autenticação e Storage oficial da plataforma.',
      status: 'connected',
      icon: <Database size={20} strokeWidth={1.75} />,
      onConfigure: () => appAlert({
        title: "Firebase",
        message: "O Firebase está totalmente configurado e integrado como infraestrutura principal de dados e autenticação."
      })
    },
    {
      id: 'google_login',
      name: 'Google Login',
      description: 'Permita que seus clientes acessem a loja utilizando a conta oficial do Google.',
      status: 'connected',
      icon: <LogIn size={20} strokeWidth={1.75} />,
      onConfigure: () => onNavigateTab ? onNavigateTab("settings") : appAlert({
        title: "Google Login",
        message: "Autenticação Google ativa via provedor oficial do Firebase Auth."
      })
    },
    {
      id: 'telegram',
      name: 'Telegram Bot',
      description: 'Notificações automatizadas de novos pedidos, estoque crítico e eventos operacionais.',
      status: getTelegramIntegrationStatus(),
      icon: <Send size={20} strokeWidth={1.75} />,
      hasTest: true,
      onTest: handleTestTelegram,
      onConfigure: () => onNavigateTab ? onNavigateTab("settings") : appAlert({
        title: "Telegram",
        message: "Acesse a aba Ajustes / Configurações para gerenciar o Token do Bot e Chat ID."
      })
    },
    {
      id: 'mercado_pago',
      name: 'Mercado Pago',
      description: 'Integração oficial para recebimentos via Cartão de Crédito, PIX individual e Boleto Bancário.',
      status: getMpIntegrationStatus(),
      badgeText:
        mpStatus.tokenPresent && mpStatus.webhookSecretConfigured
          ? 'Credenciais completas'
          : mpStatus.environment === 'production' && mpStatus.tokenPresent && !mpStatus.webhookSecretConfigured
            ? 'Segredo ausente'
            : mpStatus.tokenPresent && !mpStatus.webhookSecretConfigured
              ? 'Parcial'
              : undefined,
      icon: <CreditCard size={20} strokeWidth={1.75} />,
      details: (
        <div className="mt-2.5 pt-2.5 border-t border-[#0F2C59]/10 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#475569]">
            <span className="font-semibold text-[#0F2C59]">Ambiente do servidor</span>
            <span className="font-medium">
              {mpStatus.environment === 'production' ? 'Produção (webhook estrito)' : 'Desenvolvimento'}
            </span>
          </div>
          {(mpStatus.requiredVars.length > 0
            ? mpStatus.requiredVars
            : [
                {
                  name: 'MERCADOPAGO_ACCESS_TOKEN',
                  label: 'Token de acesso da API',
                  configured: mpStatus.tokenPresent,
                  requiredInProduction: true,
                  required: true,
                },
                {
                  name: 'MERCADOPAGO_WEBHOOK_SECRET',
                  label: 'Segredo de assinatura do webhook',
                  configured: mpStatus.webhookSecretConfigured,
                  requiredInProduction: true,
                  required: mpStatus.environment === 'production',
                },
                {
                  name: 'MERCADOPAGO_COLLECTOR_ID',
                  label: 'ID da conta recebedora',
                  configured: mpStatus.collectorIdConfigured,
                  requiredInProduction: false,
                  required: false,
                },
              ]
          ).map((envVar) => {
            const isMissingRequired = !envVar.configured && (envVar.required || (envVar.requiredInProduction && mpStatus.environment === 'production'));
            return (
              <div key={envVar.name} className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {envVar.configured ? (
                    <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                  ) : isMissingRequired ? (
                    <XCircle size={13} className="text-rose-600 shrink-0" />
                  ) : (
                    <AlertCircle size={13} className="text-amber-600 shrink-0" />
                  )}
                  <span className="font-mono text-[10px] text-[#1B2537] truncate" title={envVar.label}>
                    {envVar.name}
                  </span>
                </div>
                <span
                  className={`whitespace-nowrap font-medium ${
                    envVar.configured
                      ? 'text-emerald-700'
                      : isMissingRequired
                        ? 'text-rose-700'
                        : 'text-amber-700'
                  }`}
                >
                  {envVar.configured
                    ? 'Configurado'
                    : envVar.requiredInProduction
                      ? 'Ausente'
                      : 'Opcional'}
                </span>
              </div>
            );
          })}
        </div>
      ),
      onConfigure: () => onNavigateTab ? onNavigateTab("settings") : appAlert({
        title: "Mercado Pago",
        message: "Configure MERCADOPAGO_ACCESS_TOKEN, MERCADOPAGO_WEBHOOK_SECRET e (opcionalmente) MERCADOPAGO_COLLECTOR_ID exclusivamente nas variáveis de ambiente do servidor."
      })
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp Business',
      description: 'Atendimento direto via links do WhatsApp (wa.me) para suporte, vendas e conversas.',
      status: 'active_link',
      icon: <MessageSquare size={20} strokeWidth={1.75} />,
      onConfigure: () => onNavigateTab ? onNavigateTab("settings") : appAlert({
        title: "WhatsApp",
        message: "O WhatsApp está ativo como canal de atendimento direto. A API oficial de automação de mensagens não está habilitada."
      })
    },
    {
      id: 'infinitepay',
      name: 'InfinitePay',
      description: 'Taxas competitivas para recebimento de vendas online e link de pagamento.',
      status: 'not_implemented',
      icon: <Zap size={20} strokeWidth={1.75} />,
      onConfigure: () => appAlert({
        title: "InfinitePay",
        message: "Esta integração ainda não está implementada no sistema atual."
      })
    },
    {
      id: 'melhor_envio',
      name: 'Melhor Envio',
      description: 'Gestão completa de fretes com Correios, Jadlog e diversas transportadoras.',
      status: 'not_implemented',
      icon: <Truck size={20} strokeWidth={1.75} />,
      onConfigure: () => appAlert({
        title: "Melhor Envio",
        message: "Esta integração ainda não está implementada no sistema atual."
      })
    },
    {
      id: 'bling_tiny',
      name: 'NFS-e (Bling/Tiny)',
      description: 'Emissão automática de notas fiscais de serviço para cada pedido finalizado.',
      status: 'not_implemented',
      icon: <FileCheck size={20} strokeWidth={1.75} />,
      onConfigure: () => appAlert({
        title: "NFS-e (Bling/Tiny)",
        message: "Esta integração ainda não está implementada no sistema atual."
      })
    }
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Zap size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
              Central de Integrações
            </h2>
            <p className="text-[12px] text-[#64748B]">
              Conecte sua loja com os melhores serviços do mercado com segurança e validação em tempo real
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadIntegrationStatuses}
            disabled={loadingStatus}
            className="admin-btn-secondary h-9 px-3 rounded-[10px] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            title="Atualizar status das integrações"
          >
            <RotateCw size={16} strokeWidth={1.75} className={loadingStatus ? "animate-spin" : ""} />
            <span>Atualizar</span>
          </button>

          <div className="admin-glass-surface rounded-[10px] px-3 py-2 flex items-center gap-2 shrink-0">
            <ShieldCheck size={16} strokeWidth={1.75} className="text-emerald-600" />
            <span className="text-[12px] font-semibold text-[#0F2C59] whitespace-nowrap">
              Segurança Server-Side
            </span>
          </div>
        </div>
      </div>

      {/* Info Alert */}
      <div className="p-3 sm:p-4 bg-[#0F2C59]/5 border border-[#0F2C59]/15 rounded-[12px] flex items-start gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
          <AlertCircle size={20} strokeWidth={1.75} />
        </div>
        <div>
          <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-0.5">
            Diferenciação de Credenciais e Conexões
          </h3>
          <p className="text-[12px] text-[#1B2537] leading-relaxed">
            <strong>Configurado</strong> indica que as chaves/variáveis de ambiente estão presentes no servidor. 
            <strong>Conectado</strong> confirma que a conexão foi testada e validada com sucesso na API externa. 
            Segredos nunca são expostos no navegador.
          </p>
        </div>
      </div>

      {/* Integrations Grid */}
      <div className="admin-grid-cards">
        {integrations.map((item) => {
          const style = statusStyles[item.status];
          return (
            <motion.div
              key={item.id}
              whileHover={{ y: -2 }}
              className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between transition-all relative"
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                  {item.icon}
                </div>
                <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-[8px] bg-slate-50 border border-slate-200/80">
                  <div className={`w-2 h-2 rounded-full ${style.led}`} />
                  <span className={`text-[12px] font-medium whitespace-nowrap ${style.text}`}>
                    {item.badgeText || style.label}
                  </span>
                </div>
              </div>

              <div className="flex-grow mb-3">
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-1">
                  {item.name}
                </h3>
                <p className="text-[12px] text-[#64748B] leading-relaxed">
                  {item.description}
                </p>
                {item.details}
              </div>

              <div className="flex items-center gap-2 mt-2">
                {item.hasTest && (
                  <button
                    type="button"
                    onClick={item.onTest}
                    disabled={testingTelegram}
                    className="admin-btn-secondary flex-1 justify-center text-xs h-9"
                    title="Testar conexão com o Telegram"
                  >
                    <RotateCw size={16} strokeWidth={1.75} className={testingTelegram ? "animate-spin text-[#0F2C59]" : ""} />
                    <span>{testingTelegram ? "Testando..." : "Testar"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={item.onConfigure}
                  className="admin-btn-primary flex-1 justify-center text-xs h-9 bg-[#0F2C59] hover:bg-[#163B74] text-white"
                >
                  <span>Configurar</span>
                  <ChevronRight size={16} strokeWidth={1.75} />
                </button>
              </div>
            </motion.div>
          );
        })}

        {/* Future Placeholder Card */}
        <div className="border-2 border-dashed border-slate-200 rounded-[12px] p-4 flex flex-col items-center justify-center text-center min-h-[180px]">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] mb-2">
            <ExternalLink size={20} strokeWidth={1.75} />
          </div>
          <p className="text-[13px] font-semibold text-[#0F2C59]">Novas Integrações</p>
          <p className="text-[12px] text-[#64748B] mt-1">Em breve no painel</p>
        </div>
      </div>
    </div>
  );
};
