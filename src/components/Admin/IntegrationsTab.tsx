import React from 'react';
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
  AlertCircle
} from 'lucide-react';
import { appAlert } from '../AppDialogProvider';

interface IntegrationCardProps {
  name: string;
  description: string;
  status: 'connected' | 'not_configured' | 'maintenance';
  icon: React.ReactNode;
}

const IntegrationCard: React.FC<IntegrationCardProps> = ({ name, description, status, icon }) => {
  const statusStyles = {
    connected: {
      text: 'text-emerald-700',
      led: 'bg-emerald-500',
      label: 'Conectado'
    },
    not_configured: {
      text: 'text-amber-700',
      led: 'bg-amber-500',
      label: 'Não Configurado'
    },
    maintenance: {
      text: 'text-rose-700',
      led: 'bg-rose-500',
      label: 'Manutenção'
    }
  };

  const style = statusStyles[status];

  return (
    <motion.div
      whileHover={{ y: -2 }}
      className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between transition-all relative"
    >
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="w-10 h-10 rounded-[10px] bg-slate-50 border border-slate-200 flex items-center justify-center text-[#0F2C59] shrink-0">
          {icon}
        </div>
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-[8px] bg-slate-50 border border-slate-200/80">
          <div className={`w-2 h-2 rounded-full ${style.led}`} />
          <span className={`text-[12px] font-medium whitespace-nowrap ${style.text}`}>
            {style.label}
          </span>
        </div>
      </div>

      <div className="flex-grow mb-3">
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-1">
          {name}
        </h3>
        <p className="text-[12px] text-[#64748B] leading-relaxed">
          {description}
        </p>
      </div>

      <button
        type="button"
        onClick={() => appAlert({
          title: `Integração ${name}`,
          message: `A integração "${name}" está com status "${style.label}". As credenciais e chaves são gerenciadas com segurança pelo ambiente do sistema.`
        })}
        className="admin-btn-secondary w-full justify-center"
      >
        <span>Abrir Configurações</span>
        <ChevronRight size={16} />
      </button>
    </motion.div>
  );
};

export const IntegrationsTab: React.FC = () => {
  const integrations: IntegrationCardProps[] = [
    {
      name: 'Firebase',
      description: 'Banco de dados em tempo real, Autenticação e Storage oficial da plataforma.',
      status: 'connected',
      icon: <Database size={16} />
    },
    {
      name: 'Google Login',
      description: 'Permita que seus clientes acessem a loja utilizando a conta oficial do Google.',
      status: 'connected',
      icon: <LogIn size={16} />
    },
    {
      name: 'Mercado Pago',
      description: 'Integração oficial para recebimentos via Cartão de Crédito, PIX e Boleto Bancário.',
      status: 'not_configured',
      icon: <CreditCard size={16} />
    },
    {
      name: 'InfinitePay',
      description: 'Taxas competitivas para recebimento de vendas online e link de pagamento.',
      status: 'not_configured',
      icon: <Zap size={16} />
    },
    {
      name: 'Melhor Envio',
      description: 'Gestão completa de fretes com Correios, Jadlog e diversas transportadoras.',
      status: 'not_configured',
      icon: <Truck size={16} />
    },
    {
      name: 'WhatsApp Business',
      description: 'Notificações automáticas de pedido e atendimento direto via API oficial.',
      status: 'maintenance',
      icon: <MessageSquare size={16} />
    },
    {
      name: 'NFS-e (Bling/Tiny)',
      description: 'Emissão automática de notas fiscais de serviço para cada pedido finalizado.',
      status: 'not_configured',
      icon: <FileCheck size={16} />
    }
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
            <Zap size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
              Central de Integrações
            </h2>
            <p className="text-[12px] text-[#64748B]">
              Conecte sua loja com os melhores serviços do mercado
            </p>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[10px] px-3 py-2 flex items-center gap-2 shrink-0">
          <ShieldCheck size={16} className="text-emerald-600" />
          <span className="text-[12px] font-semibold text-[#0F2C59] whitespace-nowrap">
            Conexão Segura Ativa
          </span>
        </div>
      </div>

      {/* Info Alert */}
      <div className="p-3 sm:p-4 bg-[#0F2C59]/5 border border-[#0F2C59]/15 rounded-[12px] flex items-start gap-3">
        <div className="w-9 h-9 bg-white rounded-[10px] border border-slate-200 flex items-center justify-center text-[#0F2C59] shrink-0">
          <AlertCircle size={16} />
        </div>
        <div>
          <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-0.5">
            Dica de Configuração
          </h3>
          <p className="text-[12px] text-[#1B2537] leading-relaxed">
            Para ativar novas integrações, você precisará das chaves de API fornecidas por cada serviço.
            Recomendamos realizar os testes em ambiente de Sandbox antes de ativar a produção.
          </p>
        </div>
      </div>

      {/* Integrations Grid */}
      <div className="admin-grid-cards">
        {integrations.map((item, idx) => (
          <IntegrationCard key={idx} {...item} />
        ))}

        {/* Future Placeholder Card */}
        <div className="border-2 border-dashed border-slate-200 rounded-[12px] p-4 flex flex-col items-center justify-center text-center min-h-[180px]">
          <div className="w-10 h-10 rounded-[10px] bg-slate-100 flex items-center justify-center text-[#64748B] mb-2">
            <ExternalLink size={16} />
          </div>
          <p className="text-[13px] font-semibold text-[#0F2C59]">Novas Integrações</p>
          <p className="text-[12px] text-[#64748B] mt-1">Em breve no painel</p>
        </div>
      </div>
    </div>
  );
};

