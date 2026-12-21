import React, { useMemo, useState } from 'react';
import { ArrowDown, Flame, TrendingUp, Sparkles, Filter, ShoppingCart, User } from 'lucide-react';
import { CompanyId } from '../../types';

interface FunnelLogsTabProps {
  events: any[];
  selectedCompanyId?: CompanyId;
}

export const FunnelLogsTab: React.FC<FunnelLogsTabProps> = ({ events = [] }) => {
  const [filterStep, setFilterStep] = useState<string>('all');
  const filteredCompanyEvents = events;

  // Calculations for funnel
  const funnelStats = useMemo(() => {
    const inicioCount = filteredCompanyEvents.filter(e => e.stepName === 'Início').length;
    const persCount = filteredCompanyEvents.filter(e => e.stepName === 'Seleção de Personalização').length;
    const pagCount = filteredCompanyEvents.filter(e => e.stepName === 'Pagamento MP').length;

    const persRate = inicioCount > 0 ? ((persCount / inicioCount) * 100).toFixed(1) : '0';
    const pagRate = persCount > 0 ? ((pagCount / persCount) * 100).toFixed(1) : '0';
    const overallRate = inicioCount > 0 ? ((pagCount / inicioCount) * 100).toFixed(1) : '0';

    // Potential revenue vs actual payment conversion attempts
    const totalPotential = filteredCompanyEvents
      .filter(e => e.stepName === 'Início')
      .reduce((sum, e) => sum + (e.total || 0), 0);

    const totalConverted = filteredCompanyEvents
      .filter(e => e.stepName === 'Pagamento MP')
      .reduce((sum, e) => sum + (e.total || 0), 0);

    return {
      inicioCount,
      persCount,
      pagCount,
      persRate,
      pagRate,
      overallRate,
      totalPotential,
      totalConverted
    };
  }, [filteredCompanyEvents]);

  // Master logs list matching the selected filters
  const logsToDisplay = useMemo(() => {
    return filteredCompanyEvents.filter(e => {
      if (filterStep === 'all') return true;
      return e.stepName === filterStep;
    });
  }, [filteredCompanyEvents, filterStep]);

  const getStepBadgeStyle = (stepName: string) => {
    switch (stepName) {
      case 'Início':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'Seleção de Personalização':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'Pagamento MP':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      default:
        return 'bg-slate-50 text-slate-700 border-slate-200';
    }
  };

  const getFormattedDate = (createdAt?: any) => {
    if (!createdAt) return "Agora mesmo";
    try {
      if (createdAt.toDate) {
        return createdAt.toDate().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        }) + " - " + createdAt.toDate().toLocaleDateString('pt-BR');
      }
      if (createdAt.seconds) {
        const d = new Date(createdAt.seconds * 1000);
        return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + " - " + d.toLocaleDateString('pt-BR');
      }
      const d = new Date(createdAt);
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + " - " + d.toLocaleDateString('pt-BR');
    } catch {
      return "Acabou de ocorrer";
    }
  };

  return (
    <div className="space-y-4">
      {/* Title Header */}
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
          <TrendingUp size={16} />
        </div>
        <div className="min-w-0">
          <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
            Métricas de Conversão do Funil
          </h2>
          <p className="text-[12px] text-[#64748B]">
            Histórico e análises em tempo real da jornada de compra dos clientes
          </p>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="admin-grid-kpi">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
            <ShoppingCart size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-[12px] font-medium text-[#64748B] block">Iniciaram Compra</span>
            <span className="text-[20px] font-semibold text-[#0F2C59]">{funnelStats.inicioCount}</span>
            <span className="text-[12px] text-[#64748B] block">
              Potencial: R$ {funnelStats.totalPotential.toFixed(2).replace('.', ',')}
            </span>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-amber-50 flex items-center justify-center text-amber-600 shrink-0">
            <Sparkles size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-[12px] font-medium text-[#64748B] block">Customizaram Mimos</span>
            <span className="text-[20px] font-semibold text-[#0F2C59]">{funnelStats.persCount}</span>
            <span className="text-[12px] font-semibold text-amber-600 block">
              {funnelStats.persRate}% de avanço
            </span>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
            <Flame size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-[12px] font-medium text-[#64748B] block">Finalizaram Mercado Pago</span>
            <span className="text-[20px] font-semibold text-[#0F2C59]">{funnelStats.pagCount}</span>
            <span className="text-[12px] font-semibold text-emerald-600 block">
              {funnelStats.overallRate}% conversão final
            </span>
          </div>
        </div>
      </div>

      {/* Visual Funnel Representation */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Etapas Visuais do Checkout
        </h3>

        <div className="space-y-2">
          {/* STEP 1 */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="sm:w-28 shrink-0">
              <span className="text-[12px] font-medium text-[#64748B]">Etapa 1 · Início</span>
            </div>
            <div className="flex-1 bg-slate-100 h-9 rounded-[10px] relative overflow-hidden flex items-center px-3">
              <div
                className="absolute top-0 left-0 bg-[#0F2C59] h-full rounded-[10px] transition-all duration-700"
                style={{ width: '100%' }}
              />
              <span className="relative z-10 text-[12px] font-semibold text-white">
                Checkout Iniciado ({funnelStats.inicioCount} usuários) · 100%
              </span>
            </div>
          </div>

          <div className="flex justify-center text-slate-300">
            <ArrowDown size={14} />
          </div>

          {/* STEP 2 */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="sm:w-28 shrink-0">
              <span className="text-[12px] font-medium text-[#64748B]">Etapa 2 · Customização</span>
            </div>
            <div className="flex-1 bg-slate-100 h-9 rounded-[10px] relative overflow-hidden flex items-center px-3">
              <div
                className="absolute top-0 left-0 bg-[#D4AF37] h-full rounded-[10px] transition-all duration-700"
                style={{ width: `${funnelStats.inicioCount > 0 ? (funnelStats.persCount / funnelStats.inicioCount) * 100 : 0}%` }}
              />
              <span className="relative z-10 text-[12px] font-semibold text-[#1B2537]">
                Opções configuradas ({funnelStats.persCount} usuários) · {funnelStats.persRate}%
              </span>
            </div>
          </div>

          <div className="flex justify-center text-slate-300">
            <ArrowDown size={14} />
          </div>

          {/* STEP 3 */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="sm:w-28 shrink-0">
              <span className="text-[12px] font-medium text-[#64748B]">Etapa 3 · Pagamento</span>
            </div>
            <div className="flex-1 bg-slate-100 h-9 rounded-[10px] relative overflow-hidden flex items-center px-3">
              <div
                className="absolute top-0 left-0 bg-emerald-600 h-full rounded-[10px] transition-all duration-700"
                style={{ width: `${funnelStats.inicioCount > 0 ? (funnelStats.pagCount / funnelStats.inicioCount) * 100 : 0}%` }}
              />
              <span className="relative z-10 text-[12px] font-semibold text-[#1B2537]">
                Redirect Pagamento ({funnelStats.pagCount} usuários) · {funnelStats.overallRate}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Live Events Console */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2.5">
          <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
            Eventos Recentes do Funil
          </h3>

          <div className="flex items-center gap-2">
            <Filter size={14} className="text-[#64748B]" />
            <select
              value={filterStep}
              onChange={(e) => setFilterStep(e.target.value)}
              className="admin-form-select sm:w-64"
            >
              <option value="all">Todas as jornadas</option>
              <option value="Início">Início da sessão</option>
              <option value="Seleção de Personalização">Opções de personalização</option>
              <option value="Pagamento MP">Redirecionamento Mercado Pago</option>
            </select>
          </div>
        </div>

        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {logsToDisplay.length === 0 ? (
            <div className="text-center py-8 text-[#64748B] text-[13px]">
              Nenhuma atividade detectada para este filtro no momento.
            </div>
          ) : (
            logsToDisplay.map((log, index) => (
              <div
                key={log.id || index}
                className="p-3 rounded-[10px] bg-slate-50/70 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12px] text-[#64748B] font-mono">
                      {getFormattedDate(log.createdAt)}
                    </span>
                    <span className={`text-[12px] font-medium px-2 py-0.5 rounded-[8px] border ${getStepBadgeStyle(log.stepName)}`}>
                      {log.stepName}
                    </span>
                  </div>

                  <p className="text-[13px] font-medium text-[#1B2537]">
                    {log.description || "Insumo customizado"}
                  </p>

                  <div className="flex items-center gap-3 text-[12px] text-[#64748B]">
                    {log.clientName && (
                      <span className="flex items-center gap-1">
                        <User size={12} /> {log.clientName}
                      </span>
                    )}
                    {log.total > 0 && (
                      <span className="font-semibold text-[#0F2C59]">
                        Potencial: R$ {log.total.toFixed(2).replace('.', ',')}
                      </span>
                    )}
                  </div>
                </div>

                <span className="text-[12px] text-[#64748B] bg-white border border-slate-200 py-1 px-2.5 rounded-[8px] font-medium self-start sm:self-center shrink-0">
                  Loja Madrinha
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

