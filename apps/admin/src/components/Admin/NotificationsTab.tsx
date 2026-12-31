import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bell,
  CheckCircle2,
  ShoppingCart,
  Box,
  DollarSign,
  Settings,
  AlertCircle,
  Search,
  Check
} from 'lucide-react';
import { format } from 'date-fns';

export interface AppNotification {
  id: string;
  type: 'pedido' | 'producao' | 'financeiro' | 'sistema';
  title: string;
  description: string;
  timestamp: Date;
  read: boolean;
}

export const NotificationsTab: React.FC = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeFilter, setActiveFilter] = useState<'todas' | 'nao-lidas' | 'pedido' | 'producao' | 'financeiro' | 'sistema'>('todas');

  // Dummy data for now
  const [notifications, setNotifications] = useState<AppNotification[]>([
    {
      id: 'n1',
      type: 'pedido',
      title: 'Novo pedido recebido',
      description: 'O cliente João Silva acabou de realizar o pedido #MS-8910 no valor de R$ 150,00.',
      timestamp: new Date(Date.now() - 1000 * 60 * 5),
      read: false
    },
    {
      id: 'n2',
      type: 'financeiro',
      title: 'Pagamento aprovado',
      description: 'O pagamento via PIX do pedido #MS-8905 foi confirmado.',
      timestamp: new Date(Date.now() - 1000 * 60 * 30),
      read: false
    },
    {
      id: 'n3',
      type: 'producao',
      title: 'Estoque baixo',
      description: 'O insumo "Papel Fotográfico 180g" atingiu o limite mínimo de estoque (10 unidades restantes).',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 2),
      read: true
    },
    {
      id: 'n4',
      type: 'sistema',
      title: 'Atualização do Sistema',
      description: 'Nova versão da plataforma instalada com sucesso. Confira as novidades no painel.',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 24),
      read: true
    },
    {
      id: 'n5',
      type: 'pedido',
      title: 'Pedido cancelado',
      description: 'O pedido #MS-8890 foi cancelado por falta de pagamento (boleto vencido).',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 48),
      read: true
    }
  ]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter(notif => {
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        if (!notif.title.toLowerCase().includes(term) && !notif.description.toLowerCase().includes(term)) {
          return false;
        }
      }

      if (activeFilter === 'nao-lidas') return !notif.read;
      if (activeFilter === 'pedido') return notif.type === 'pedido';
      if (activeFilter === 'producao') return notif.type === 'producao';
      if (activeFilter === 'financeiro') return notif.type === 'financeiro';
      if (activeFilter === 'sistema') return notif.type === 'sistema';

      return true;
    }).sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }, [notifications, searchTerm, activeFilter]);

  const markAsRead = (id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case 'pedido': return <ShoppingCart size={16} />;
      case 'producao': return <Box size={16} />;
      case 'financeiro': return <DollarSign size={16} />;
      case 'sistema': return <Settings size={16} />;
      default: return <AlertCircle size={16} />;
    }
  };

  const getNotificationColor = (type: string, read: boolean) => {
    if (read) return 'text-[#64748B] bg-slate-50 border-slate-200';
    switch (type) {
      case 'pedido': return 'text-[#0F2C59] bg-[#0F2C59]/8 border-[#0F2C59]/20';
      case 'producao': return 'text-amber-700 bg-amber-50 border-amber-200';
      case 'financeiro': return 'text-emerald-700 bg-emerald-50 border-emerald-200';
      case 'sistema': return 'text-sky-700 bg-sky-50 border-sky-200';
      default: return 'text-[#1B2537] bg-white border-slate-200';
    }
  };

  const unreadCount = notifications.filter(n => !n.read).length;

  return (
    <div className="space-y-4">
      {/* Header & Search */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0 relative">
            <Bell size={16} />
            {unreadCount > 0 && (
              <div className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
              Central de Notificações
            </h2>
            <p className="text-[12px] text-[#64748B]">
              Avisos importantes e atualizações da loja
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none" size={16} />
            <input
              type="text"
              placeholder="Buscar notificações..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-form-input pl-9"
            />
          </div>
          <button
            type="button"
            onClick={markAllAsRead}
            disabled={unreadCount === 0}
            className="admin-btn-primary shrink-0 disabled:opacity-50"
          >
            <CheckCircle2 size={16} />
            <span>Marcar tudo como lido</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="admin-tabs-rail">
        {[
          { id: 'todas', label: 'Todas' },
          { id: 'nao-lidas', label: 'Não Lidas' },
          { id: 'pedido', label: 'Pedidos' },
          { id: 'producao', label: 'Produção' },
          { id: 'financeiro', label: 'Financeiro' },
          { id: 'sistema', label: 'Sistema' },
        ].map((filter) => (
          <button
            key={filter.id}
            type="button"
            aria-pressed={activeFilter === filter.id}
            onClick={() => setActiveFilter(filter.id as any)}
            className={`admin-filter-chip cursor-pointer ${
              activeFilter === filter.id ? 'admin-filter-chip-active' : ''
            }`}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {/* Notifications List */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
        {filteredNotifications.length > 0 ? (
          <div className="space-y-2.5">
            <AnimatePresence mode="popLayout">
              {filteredNotifications.map((notif, idx) => (
                <motion.div
                  layout
                  key={notif.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ delay: idx * 0.03 }}
                  className={`group relative flex flex-col sm:flex-row items-start sm:items-center gap-3 p-3 sm:p-3.5 rounded-[10px] border transition-all ${
                    notif.read
                      ? 'bg-slate-50/70 border-slate-200/70'
                      : 'bg-white border-[#0F2C59]/15 shadow-xs'
                  }`}
                >
                  {!notif.read && (
                    <div className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full bg-[#D4AF37]" />
                  )}

                  <div className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 border ${getNotificationColor(notif.type, notif.read)}`}>
                    {getNotificationIcon(notif.type)}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`text-[12px] font-medium px-2 py-0.5 rounded-[8px] border ${
                          notif.read
                            ? 'bg-white border-slate-200 text-[#64748B]'
                            : 'bg-[#0F2C59] border-[#0F2C59] text-white'
                        }`}>
                          {notif.type === 'producao'
                            ? 'Produção'
                            : notif.type === 'financeiro'
                              ? 'Financeiro'
                              : notif.type === 'sistema'
                                ? 'Sistema'
                                : 'Pedido'}
                        </span>
                        {!notif.read && (
                          <span className="text-[12px] font-semibold text-[#A88334] bg-[#D4AF37]/15 px-2 py-0.5 rounded-[8px] border border-[#D4AF37]/30">
                            Nova
                          </span>
                        )}
                      </div>
                      <span className="text-[12px] text-[#64748B]">
                        {format(notif.timestamp, "dd/MM/yyyy 'às' HH:mm")}
                      </span>
                    </div>

                    <h3 className={`text-[14px] font-semibold leading-snug ${
                      notif.read ? 'text-[#64748B]' : 'text-[#0F2C59]'
                    }`}>
                      {notif.title}
                    </h3>

                    <p className={`text-[12px] leading-relaxed ${
                      notif.read ? 'text-[#64748B]' : 'text-[#1B2537]'
                    }`}>
                      {notif.description}
                    </p>
                  </div>

                  {!notif.read && (
                    <div className="flex items-center justify-end w-full sm:w-auto sm:pl-3 sm:border-l border-slate-100 shrink-0">
                      <button
                        type="button"
                        onClick={() => markAsRead(notif.id)}
                        className="admin-btn-secondary admin-btn-compact"
                        title="Marcar como lida"
                      >
                        <Check size={16} />
                        <span className="sm:hidden">Marcar como lida</span>
                      </button>
                    </div>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="w-12 h-12 rounded-[12px] bg-slate-100 flex items-center justify-center text-[#64748B] mb-3">
              <Bell size={20} />
            </div>
            <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-1">
              Tudo limpo por aqui
            </h3>
            <p className="text-[12px] text-[#64748B] max-w-xs leading-relaxed">
              Você não possui notificações no momento. Quando algo importante acontecer, aparecerá aqui.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

