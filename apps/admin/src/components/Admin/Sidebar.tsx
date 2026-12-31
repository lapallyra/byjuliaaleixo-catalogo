import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronRight, ChevronDown, LogOut, Sun, Moon } from 'lucide-react';
import { useAdminTheme } from './ui/AdminThemeContext';

export interface SidebarMenuItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
}

interface SidebarProps {
  isCollapsed: boolean;
  toggleCollapse: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  menuGroups: string[];
  groupedMenu: Record<string, SidebarMenuItem[]>;
  logout: () => void;
  /** Contagens reais de pendências urgentes por módulo (ex.: { orders: 2, notifications: 1 }). */
  urgentCounts?: Record<string, number>;
}

interface FloatingPopoverState {
  key: string;
  label: string;
  items: SidebarMenuItem[];
  top: number;
  left: number;
  urgentTotal: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isCollapsed,
  toggleCollapse,
  activeTab,
  setActiveTab,
  menuGroups,
  groupedMenu,
  logout,
  urgentCounts = {},
}) => {
  const { theme, setTheme } = useAdminTheme();

  const effectiveActiveTab = React.useMemo(() => {
    if (activeTab === 'novo-pedido') return 'orders';
    if (activeTab === 'novo-cliente') return 'clients';
    if (activeTab === 'novo-insumo') return 'componentes';
    if (activeTab === 'nova-compra') return 'purchases';
    return activeTab;
  }, [activeTab]);

  const [expandedGroup, setExpandedGroup] = React.useState<string | null>(() => {
    const groupWithActive = menuGroups.find((groupName) => {
      if (groupName === 'Dashboard') return false;
      const items = groupedMenu[groupName] || [];
      return items.some((item) => item.id === effectiveActiveTab);
    });
    return groupWithActive || 'Operação';
  });

  const [floatingPopover, setFloatingPopover] = React.useState<FloatingPopoverState | null>(null);
  const closeTimerRef = React.useRef<number | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const asideRef = React.useRef<HTMLElement | null>(null);

  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClosePopover = React.useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setFloatingPopover(null);
    }, 130);
  }, [clearCloseTimer]);

  React.useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  React.useEffect(() => {
    const groupWithActive = menuGroups.find((groupName) => {
      if (groupName === 'Dashboard') return false;
      const items = groupedMenu[groupName] || [];
      return items.some((item) => item.id === effectiveActiveTab);
    });
    if (groupWithActive) {
      setExpandedGroup(groupWithActive);
    }
  }, [effectiveActiveTab, menuGroups, groupedMenu]);

  // Fecha o submenu flutuante ao expandir a sidebar ou clicar fora / pressionar Escape
  React.useEffect(() => {
    if (!isCollapsed) {
      setFloatingPopover(null);
    }
  }, [isCollapsed]);

  React.useEffect(() => {
    if (!floatingPopover) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (asideRef.current?.contains(target)) return;
      setFloatingPopover(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFloatingPopover(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [floatingPopover]);

  const toggleGroup = (groupName: string) => {
    setExpandedGroup((prev) => (prev === groupName ? null : groupName));
  };

  const getGroupUrgentTotal = React.useCallback(
    (groupName: string) => {
      const items = groupedMenu[groupName] || [];
      return items.reduce((sum, item) => sum + (Number(urgentCounts[item.id]) || 0), 0);
    },
    [groupedMenu, urgentCounts]
  );

  const openPopoverForAnchor = React.useCallback(
    (
      anchorEl: HTMLElement,
      key: string,
      label: string,
      items: SidebarMenuItem[],
      urgentTotal: number
    ) => {
      if (!isCollapsed) return;
      clearCloseTimer();
      const rect = anchorEl.getBoundingClientRect();
      const estimatedHeight = items.length > 1 ? 56 + items.length * 38 : 44;
      const maxTop = Math.max(12, window.innerHeight - estimatedHeight - 16);
      setFloatingPopover({
        key,
        label,
        items,
        top: Math.min(Math.max(12, rect.top - 4), maxTop),
        left: rect.right + 10,
        urgentTotal,
      });
    },
    [isCollapsed, clearCloseTimer]
  );

  const handleSelectItem = (itemId: string) => {
    setActiveTab(itemId);
    setFloatingPopover(null);
  };

  const isTouchPointer = (event: React.MouseEvent | React.PointerEvent) => {
    if ('pointerType' in event) {
      return event.pointerType === 'touch' || event.pointerType === 'pen';
    }
    return typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches;
  };

  return (
    <aside
      ref={asideRef}
      aria-label="Navegação administrativa"
      className={`admin-sidebar-glass hidden lg:flex flex-col flex-shrink-0 relative z-[60] transition-[width] duration-250 ease-out ${
        isCollapsed ? 'w-[68px]' : 'w-[228px]'
      }`}
    >
      {/* Toggle recolher / expandir */}
      <button
        type="button"
        onClick={toggleCollapse}
        aria-label={isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
        title={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
        className="admin-btn-compact admin-btn-secondary absolute -right-3 top-3.5 w-6 h-6 p-0 flex items-center justify-center rounded-full z-50 cursor-pointer"
      >
        <ChevronRight
          size={14}
          strokeWidth={1.85}
          className={`transition-transform duration-200 ${!isCollapsed ? 'rotate-180' : ''}`}
        />
      </button>

      <div
        className={`flex flex-col flex-1 min-h-0 overflow-hidden pt-3 pb-2.5 ${
          isCollapsed ? 'px-1.5' : 'px-2.5'
        }`}
      >
        <nav
          onScroll={() => {
            if (floatingPopover) setFloatingPopover(null);
          }}
          className="flex-1 overflow-y-auto scrollbar-hide flex flex-col gap-0.5"
        >
          {menuGroups.map((groupName) => {
            const items = groupedMenu[groupName] || [];
            if (items.length === 0) return null;
            const isExpanded = expandedGroup === groupName;
            const groupUrgent = getGroupUrgentTotal(groupName);
            const hasActiveInGroup = items.some((item) => item.id === effectiveActiveTab);

            // Dashboard — item único no topo
            if (groupName === 'Dashboard') {
              return items.map((item) => {
                const Icon = item.icon;
                const isActive = effectiveActiveTab === item.id;
                const itemUrgent = Number(urgentCounts[item.id]) || 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectItem(item.id)}
                    onMouseEnter={(e) =>
                      openPopoverForAnchor(e.currentTarget, item.id, item.label, [item], itemUrgent)
                    }
                    onMouseLeave={scheduleClosePopover}
                    aria-label={item.label}
                    className={`relative w-full flex items-center ${
                      isCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-2.5'
                    } h-[38px] rounded-[10px] transition-all cursor-pointer mb-0.5 ${
                      isActive ? 'admin-nav-active' : 'admin-nav-item'
                    }`}
                  >
                    <span className={`flex items-center min-w-0 ${isCollapsed ? '' : 'gap-2.5'}`}>
                      <span className="w-4 h-4 flex items-center justify-center shrink-0">
                        <Icon size={17} strokeWidth={1.8} />
                      </span>
                      {!isCollapsed && (
                        <span className="text-[13px] font-medium truncate">{item.label}</span>
                      )}
                    </span>

                    {itemUrgent > 0 &&
                      (isCollapsed ? (
                        <span
                          aria-label={`${itemUrgent} pendência(s) urgente(s)`}
                          className="admin-neon-urgent-dot absolute top-1.5 right-2 w-2.5 h-2.5 rounded-full"
                        />
                      ) : (
                        <span className="admin-neon-urgent-badge min-w-[20px] h-[19px] px-1.5 rounded-full text-[11px] font-semibold inline-flex items-center justify-center tabular-nums shrink-0">
                          {itemUrgent > 99 ? '99+' : itemUrgent}
                        </span>
                      ))}
                  </button>
                );
              });
            }

            // Sidebar recolhida: mostra o ícone principal do módulo com hover/tap abrindo nome + submenu flutuante
            if (isCollapsed) {
              const primaryItem = items[0];
              const PrimaryIcon = primaryItem.icon;
              return (
                <div key={groupName} className="flex flex-col items-center my-0.5">
                  <button
                    type="button"
                    aria-label={groupName}
                    aria-expanded={floatingPopover?.key === groupName}
                    onMouseEnter={(e) =>
                      openPopoverForAnchor(e.currentTarget, groupName, groupName, items, groupUrgent)
                    }
                    onMouseLeave={scheduleClosePopover}
                    onClick={(e) => {
                      if (isTouchPointer(e)) {
                        if (floatingPopover?.key === groupName) {
                          setFloatingPopover(null);
                        } else {
                          openPopoverForAnchor(
                            e.currentTarget,
                            groupName,
                            groupName,
                            items,
                            groupUrgent
                          );
                        }
                      } else if (items.length === 1) {
                        handleSelectItem(primaryItem.id);
                      } else {
                        openPopoverForAnchor(
                          e.currentTarget,
                          groupName,
                          groupName,
                          items,
                          groupUrgent
                        );
                      }
                    }}
                    className={`relative w-full h-[38px] rounded-[10px] flex items-center justify-center transition-all cursor-pointer ${
                      hasActiveInGroup ? 'admin-nav-active' : 'admin-nav-item'
                    }`}
                  >
                    <PrimaryIcon size={17} strokeWidth={1.8} />
                    {groupUrgent > 0 && (
                      <span
                        aria-label={`${groupUrgent} pendência(s) urgente(s) em ${groupName}`}
                        className="admin-neon-urgent-dot absolute top-1.5 right-2 w-2.5 h-2.5 rounded-full"
                      />
                    )}
                  </button>
                </div>
              );
            }

            // Sidebar expandida: acordeão completo com ícones, nomes e indicadores neon de urgência
            return (
              <div key={groupName} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => toggleGroup(groupName)}
                  aria-expanded={isExpanded}
                  className="admin-nav-group admin-btn-compact w-full flex items-center justify-between px-2.5 py-1.5 mt-1 mb-0.5 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-[12px] font-semibold truncate admin-text-muted">
                      {groupName}
                    </span>
                    {!isExpanded && groupUrgent > 0 && (
                      <span className="admin-neon-urgent-dot w-2 h-2 rounded-full shrink-0" />
                    )}
                  </span>
                  <ChevronDown
                    size={14}
                    strokeWidth={1.8}
                    className={`admin-text-muted transition-transform duration-200 shrink-0 ${
                      isExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      key={`accordion-${groupName}`}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: 'easeInOut' }}
                      className="overflow-hidden"
                    >
                      <div className="flex flex-col gap-0.5 pl-2 ml-2 border-l border-[var(--admin-glass-border)] py-0.5">
                        {items.map((item) => {
                          const Icon = item.icon;
                          const isActive = effectiveActiveTab === item.id;
                          const itemUrgent = Number(urgentCounts[item.id]) || 0;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleSelectItem(item.id)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 h-[35px] rounded-[10px] transition-all cursor-pointer ${
                                isActive ? 'admin-nav-active' : 'admin-nav-item'
                              }`}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                                  <Icon size={16} strokeWidth={1.75} />
                                </span>
                                <span className="text-[13px] truncate">{item.label}</span>
                              </span>
                              {itemUrgent > 0 && (
                                <span
                                  aria-label={`${itemUrgent} pendência(s) urgente(s)`}
                                  className="admin-neon-urgent-badge min-w-[20px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold inline-flex items-center justify-center tabular-nums shrink-0"
                                >
                                  {itemUrgent > 99 ? '99+' : itemUrgent}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </nav>

        {/* Rodapé fixo: SOMENTE ícones Sol e Lua + Sair */}
        <div className="pt-2.5 mt-2 border-t border-[var(--admin-glass-border)] shrink-0 flex flex-col gap-2">
          <div
            role="group"
            aria-label="Tema do painel administrativo"
            className={`admin-theme-switch flex items-center justify-center gap-1 p-1 rounded-[10px] ${
              isCollapsed ? 'flex-col' : 'flex-row'
            }`}
          >
            <button
              type="button"
              onClick={() => setTheme('clean')}
              aria-label="Tema claro"
              aria-pressed={theme === 'clean'}
              title="Tema claro"
              className={`admin-btn-compact admin-theme-btn flex items-center justify-center rounded-[8px] cursor-pointer ${
                isCollapsed ? 'w-full h-[30px]' : 'flex-1 h-[32px]'
              } ${theme === 'clean' ? 'admin-theme-btn-active' : ''}`}
            >
              <Sun size={15} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              aria-label="Tema escuro"
              aria-pressed={theme === 'dark'}
              title="Tema escuro"
              className={`admin-btn-compact admin-theme-btn flex items-center justify-center rounded-[8px] cursor-pointer ${
                isCollapsed ? 'w-full h-[30px]' : 'flex-1 h-[32px]'
              } ${theme === 'dark' ? 'admin-theme-btn-active' : ''}`}
            >
              <Moon size={15} strokeWidth={1.85} />
            </button>
          </div>

          <button
            type="button"
            onClick={logout}
            title={isCollapsed ? 'Sair' : undefined}
            aria-label="Sair"
            className={`admin-nav-logout w-full flex items-center ${
              isCollapsed ? 'justify-center px-0' : 'justify-center gap-2 px-3'
            } h-[36px] rounded-[10px] cursor-pointer`}
          >
            <LogOut size={16} strokeWidth={1.75} className="shrink-0" />
            {!isCollapsed && <span className="text-[13px]">Sair</span>}
          </button>
        </div>
      </div>

      {/* Popover flutuante Liquid Glass (hover desktop / toque em touchscreen quando recolhida) */}
      <AnimatePresence>
        {isCollapsed && floatingPopover && (
          <motion.div
            ref={popoverRef}
            key={floatingPopover.key}
            initial={{ opacity: 0, x: -6, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            onMouseEnter={clearCloseTimer}
            onMouseLeave={scheduleClosePopover}
            style={{ top: floatingPopover.top, left: floatingPopover.left }}
            className="admin-sidebar-popover fixed z-[140] min-w-[210px] max-w-[250px] rounded-[14px] p-2"
          >
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 border-b border-[var(--admin-glass-border)]">
              <span className="text-[12px] font-semibold admin-heading-color whitespace-nowrap truncate">
                {floatingPopover.label}
              </span>
              {floatingPopover.urgentTotal > 0 && (
                <span className="admin-neon-urgent-badge min-w-[20px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold inline-flex items-center justify-center tabular-nums shrink-0">
                  {floatingPopover.urgentTotal > 99 ? '99+' : floatingPopover.urgentTotal}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-0.5">
              {floatingPopover.items.map((item) => {
                const Icon = item.icon;
                const isActive = effectiveActiveTab === item.id;
                const itemUrgent = Number(urgentCounts[item.id]) || 0;
                return (
                  <button
                    key={`float-${item.id}`}
                    type="button"
                    onClick={() => handleSelectItem(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 h-[34px] rounded-[9px] text-left transition-all cursor-pointer ${
                      isActive ? 'admin-nav-active' : 'admin-nav-item'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon size={15} strokeWidth={1.75} className="shrink-0" />
                      <span className="text-[13px] truncate">{item.label}</span>
                    </span>
                    {itemUrgent > 0 && (
                      <span className="admin-neon-urgent-badge min-w-[18px] h-[17px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center tabular-nums shrink-0">
                        {itemUrgent > 99 ? '99+' : itemUrgent}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </aside>
  );
};
