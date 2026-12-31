import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  RefreshCw,
  Clock,
  User,
  Box,
  FileText,
  ChevronRight,
  ShoppingBag,
  Zap,
  Settings,
  DollarSign,
  History as HistoryIcon,
  Eye,
  ArrowRight,
  Package,
  Truck,
  Users,
  ShieldCheck,
  AlertCircle,
  Search
} from 'lucide-react';
import { AuditLog, AuditModule, AuditActionType, CompanyId } from '@lapallyra/contracts';
import { subscribeToAuditLogs } from '../../services/auditService';
import { safeFormat } from '@lapallyra/domain-rules';
import { useAuth } from '../AuthProvider';
import { resolveActorDisplayName } from '@lapallyra/domain-rules';

export const AuditTimelineTab: React.FC<{ companyId?: CompanyId, auditLogs: AuditLog[] }> = React.memo(({ auditLogs }) => {
  const { adminUsers } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>(auditLogs);
  const resolveLogActor = (log: AuditLog) =>
    resolveActorDisplayName(log.user?.name, {
      actorType: log.user?.uid === 'system' ? 'system' : 'admin',
      uid: log.user?.uid,
      email: log.user?.email,
      adminDirectory: adminUsers,
      fallback: log.user?.uid === 'system' ? 'Sistema' : 'Administrador',
    });
  const [loading, setLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [moduleFilter, setModuleFilter] = useState<AuditModule | ''>('');
  const [actionFilter] = useState<AuditActionType | ''>('');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');

  useEffect(() => {
    setLoading(true);
    const unsubscribe = subscribeToAuditLogs((fetchedLogs) => {
      setLogs(fetchedLogs);
      setLoading(false);
    }, {
      module: moduleFilter,
      action: actionFilter,
      dateStart,
      dateEnd
    });

    return () => unsubscribe();
  }, [moduleFilter, actionFilter, dateStart, dateEnd]);

  const getSafeObservations = (obs: any): string => {
    if (!obs) return '';
    if (typeof obs === 'string') return obs;
    if (typeof obs === 'object') {
      try {
        return obs.observations || obs.text || obs.description || JSON.stringify(obs);
      } catch {
        return String(obs);
      }
    }
    return String(obs);
  };

  const filteredLogs = useMemo(() => {
    if (!searchTerm) return logs;
    const term = searchTerm.toLowerCase();
    return logs.filter(log => {
      const resName = String(log.resourceName || '').toLowerCase();
      const actorName = resolveLogActor(log).toLowerCase();
      const resId = String(log.resourceId || '').toLowerCase();
      const obsText = getSafeObservations(log.details?.observations).toLowerCase();
      return resName.includes(term) || actorName.includes(term) || resId.includes(term) || obsText.includes(term);
    });
  }, [logs, searchTerm, adminUsers]);

  const getModuleIcon = (module: AuditModule) => {
    switch (module) {
      case 'Produtos': return <Box size={14} />;
      case 'Pedidos': return <ShoppingBag size={14} />;
      case 'Clientes': return <Users size={14} />;
      case 'Estoque': return <Package size={14} />;
      case 'Financeiro': return <DollarSign size={14} />;
      case 'Configurações': return <Settings size={14} />;
      case 'Produção': return <Zap size={14} />;
      case 'Entregas': return <Truck size={14} />;
      case 'Compras': return <ShoppingBag size={14} />;
      case 'Usuários': return <ShieldCheck size={14} />;
      default: return <FileText size={14} />;
    }
  };

  const getActionColor = (action: AuditActionType) => {
    switch (action) {
      case 'Criação': return 'bg-emerald-500';
      case 'Alteração':
      case 'Mudança de Status':
      case 'Alteração de Preço':
      case 'Alteração de Ficha Técnica':
      case 'Alteração de Prazo': return 'bg-amber-500';
      case 'Aprovação': return 'bg-sky-500';
      case 'Exclusão Lógica':
      case 'Cancelamento': return 'bg-rose-500';
      case 'Entrada de Estoque': return 'bg-teal-500';
      case 'Saída de Estoque': return 'bg-orange-500';
      case 'Registro de Pagamento': return 'bg-[#0F2C59]';
      default: return 'bg-slate-500';
    }
  };

  const renderValue = (val: any) => {
    if (val === null || val === undefined) return <span className="text-slate-400 italic">vazio</span>;
    if (typeof val === 'object') return <pre className="text-[12px] bg-slate-50 p-1.5 rounded overflow-x-auto">{JSON.stringify(val, null, 2)}</pre>;
    if (typeof val === 'boolean') return val ? 'Sim' : 'Não';
    return String(val);
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
            <HistoryIcon size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
              Auditoria Global ERP
            </h2>
            <p className="text-[12px] text-[#64748B]">
              Rastreabilidade completa e histórico de alterações
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2.5 w-full xl:w-auto">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none" size={16} />
            <input
              type="text"
              placeholder="Buscar por código, nome, usuário..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-form-input pl-9"
            />
          </div>

          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value as any)}
            className="admin-form-select sm:w-48"
          >
            <option value="">Todos os Módulos</option>
            <option value="Clientes">Clientes</option>
            <option value="Produtos">Produtos</option>
            <option value="Pedidos">Pedidos</option>
            <option value="Produção">Produção</option>
            <option value="Estoque">Estoque</option>
            <option value="Compras">Compras</option>
            <option value="Financeiro">Financeiro</option>
            <option value="Entregas">Entregas</option>
            <option value="Configurações">Configurações</option>
            <option value="Usuários">Usuários</option>
          </select>

          <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-auto">
            <input
              type="date"
              value={dateStart}
              onChange={(e) => setDateStart(e.target.value)}
              className="admin-form-input flex-1 min-w-[130px]"
            />
            <span className="text-[12px] text-[#64748B]">até</span>
            <input
              type="date"
              value={dateEnd}
              onChange={(e) => setDateEnd(e.target.value)}
              className="admin-form-input flex-1 min-w-[130px]"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        {/* Timeline */}
        <div className="xl:col-span-2 admin-glass-surface rounded-[12px] p-3 sm:p-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-[#64748B]">
              <RefreshCw size={24} className="animate-spin text-[#0F2C59] mb-2" />
              <p className="text-[12px] font-medium">Carregando registros de auditoria...</p>
            </div>
          ) : filteredLogs.length > 0 ? (
            <div className="relative space-y-2.5">
              {filteredLogs.map((log, idx) => {
                const logDate = log.timestamp?.toDate ? log.timestamp.toDate() : new Date(log.timestamp);
                const isSelected = selectedLog?.id === log.id;

                return (
                  <motion.div
                    key={log.id}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: idx * 0.02 }}
                    onClick={() => setSelectedLog(isSelected ? null : log)}
                    className={`p-3 rounded-[10px] border cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-[#0F2C59]/5 border-[#0F2C59]/30'
                        : 'bg-white border-slate-200/80 hover:border-[#0F2C59]/25'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${getActionColor(log.action)}`} />
                          <span className="text-[12px] font-semibold px-2 py-0.5 rounded-[8px] bg-[#0F2C59] text-white">
                            {log.action}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-50 border border-slate-200 rounded-[8px] text-[12px] font-medium text-[#1B2537]">
                            {getModuleIcon(log.module)}
                            {log.module}
                          </span>
                          <span className="text-[12px] font-mono text-[#64748B] bg-slate-50 px-2 py-0.5 rounded-[8px] border border-slate-200/80">
                            #{String(log.resourceId || '').substring(0, 8)}
                          </span>
                        </div>

                        <h3 className="text-[14px] font-semibold text-[#0F2C59] truncate">
                          {log.resourceName}
                        </h3>

                        {log.details?.observations && (
                          <p className="text-[12px] text-amber-800 bg-amber-50 px-2.5 py-1.5 rounded-[8px] border border-amber-200/70">
                            {getSafeObservations(log.details.observations)}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col sm:items-end gap-1 shrink-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#1B2537]">
                          <User size={14} className="text-[#64748B]" />
                          <span className="truncate max-w-[160px]">{resolveLogActor(log)}</span>
                          <span className="text-[12px] bg-slate-100 text-[#0F2C59] px-1.5 py-0.5 rounded font-medium">
                            {(() => {
                              const roleStr = String(log.user.role || '').trim();
                              const lower = roleStr.toLowerCase();
                              if (lower === 'admin') return 'Administrador';
                              if (lower === 'system') return 'Sistema';
                              if (lower === 'customer') return 'Cliente';
                              return roleStr;
                            })()}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[12px] text-[#64748B]">
                          <Clock size={14} />
                          <span>{safeFormat(logDate, "dd/MM/yyyy 'às' HH:mm")}</span>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="w-12 h-12 rounded-[12px] bg-slate-100 flex items-center justify-center text-[#64748B] mb-3">
                <AlertCircle size={20} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-1">
                Sem registros de auditoria
              </h3>
              <p className="text-[12px] text-[#64748B] max-w-xs leading-relaxed">
                Nenhuma ação registrada nos módulos selecionados para este período.
              </p>
            </div>
          )}
        </div>

        {/* Inspector Side Panel */}
        <div className="space-y-4">
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] flex items-center gap-2">
                <Eye size={16} />
                Detalhes do Evento
              </h3>
              {selectedLog && (
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="admin-btn-secondary admin-btn-compact"
                >
                  Fechar
                </button>
              )}
            </div>

            {selectedLog ? (
              <div className="space-y-3">
                <div>
                  <span className="admin-form-label">Responsável</span>
                  <div className="flex items-center gap-2.5 p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                    <div className="w-8 h-8 rounded-[8px] bg-white border border-slate-200 flex items-center justify-center shrink-0">
                      <User size={16} className="text-[#0F2C59]" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[#1B2537] truncate">{resolveLogActor(selectedLog)}</p>
                      <p className="text-[12px] text-[#64748B] truncate">{selectedLog.user.role}</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                    <span className="text-[12px] text-[#64748B] block">Ação</span>
                    <p className="text-[13px] font-semibold text-[#1B2537]">{selectedLog.action}</p>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                    <span className="text-[12px] text-[#64748B] block">Módulo</span>
                    <p className="text-[13px] font-semibold text-[#1B2537]">{selectedLog.module}</p>
                  </div>
                </div>

                {selectedLog.oldData && (
                  <div className="space-y-1">
                    <span className="admin-form-label">Estado Anterior</span>
                    <div className="p-2.5 bg-rose-50/40 border border-rose-200 rounded-[10px] max-h-44 overflow-y-auto">
                      <pre className="text-[12px] font-mono text-rose-800 whitespace-pre-wrap leading-relaxed">
                        {JSON.stringify(selectedLog.oldData, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}

                {selectedLog.newData && (
                  <div className="space-y-1">
                    <span className="admin-form-label">Novo Estado</span>
                    <div className="p-2.5 bg-emerald-50/40 border border-emerald-200 rounded-[10px] max-h-44 overflow-y-auto">
                      <pre className="text-[12px] font-mono text-emerald-800 whitespace-pre-wrap leading-relaxed">
                        {JSON.stringify(selectedLog.newData, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}

                {selectedLog.details?.changes && selectedLog.details.changes.length > 0 && (
                  <div className="space-y-2">
                    <span className="admin-form-label">Diferenças Detectadas</span>
                    <div className="space-y-2">
                      {selectedLog.details.changes.map((change: any, cidx: number) => (
                        <div key={cidx} className="p-2.5 bg-white border border-slate-200 rounded-[10px] space-y-1">
                          <p className="text-[12px] font-semibold text-[#0F2C59] border-b border-slate-100 pb-1">{change.field}</p>
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className="text-rose-600 line-through">{renderValue(change.from)}</span>
                            <ArrowRight size={14} className="text-[#64748B]" />
                            <span className="text-emerald-700 font-semibold">{renderValue(change.to)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-[12px] text-[#64748B]">ID do Registro</span>
                  <span className="text-[12px] font-mono text-[#1B2537] bg-slate-50 px-2 py-0.5 rounded-[8px] border border-slate-200 truncate">
                    {selectedLog.resourceId}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="w-10 h-10 rounded-[10px] bg-slate-100 flex items-center justify-center mb-2">
                  <ChevronRight size={18} className="text-[#64748B]" />
                </div>
                <p className="text-[12px] text-[#64748B] max-w-[220px]">
                  Selecione um evento na linha do tempo para ver detalhes
                </p>
              </div>
            )}
          </div>

          {/* Quick Stats Panel */}
          <div className="bg-[#0F2C59] text-white rounded-[12px] p-3 sm:p-4 space-y-3">
            <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#D4AF37]">
              Status Operacional
            </h3>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-white/75">Auditoria</span>
                <span className="text-[12px] font-semibold bg-white/15 px-2 py-0.5 rounded-[8px]">ATIVO</span>
              </div>
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-white/75">Integridade</span>
                <span className="text-[12px] font-semibold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck size={14} /> 100% Seguro
                </span>
              </div>
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-white/75">Eventos Hoje</span>
                <span className="text-[18px] font-semibold">
                  {logs.filter(l => l.date === new Date().toISOString().split('T')[0]).length}
                </span>
              </div>
            </div>

            <p className="pt-2 border-t border-white/15 text-[12px] text-white/70">
              Protocolo de rastreabilidade permanente ativo.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
});

