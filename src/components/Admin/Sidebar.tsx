import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronRight, ChevronDown, LogOut } from 'lucide-react';

interface SidebarProps {
  isCollapsed: boolean;
  toggleCollapse: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  menuGroups: string[];
  groupedMenu: Record<string, { id: string; label: string; icon: any }[]>;
  logout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isCollapsed,
  toggleCollapse,
  activeTab,
  setActiveTab,
  menuGroups,
  groupedMenu,
  logout,
}) => {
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

  const toggleGroup = (groupName: string) => {
    setExpandedGroup((prev) => (prev === groupName ? null : groupName));
  };

  return (
    <aside
      aria-label="Navegação administrativa"
      className={`admin-sidebar-glass hidden lg:flex flex-col flex-shrink-0 relative z-[60] transition-[width] duration-300 ease-out ${
        isCollapsed ? 'w-[78px]' : 'w-[264px]'
      }`}
    >
      {/* Collapse / Expand toggle */}
      <button
        type="button"
        onClick={toggleCollapse}
        aria-label={isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
        title={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
        className="admin-btn-compact absolute -right-3.5 top-5 w-7 h-7 flex items-center justify-center rounded-full z-50 bg-white/95 border border-slate-200/90 text-[#64748B] hover:text-[#DB2777] hover:border-pink-200 shadow-sm transition-all cursor-pointer"
      >
        <ChevronRight
          size={14}
          strokeWidth={1.8}
          className={`transition-transform duration-300 ${!isCollapsed ? 'rotate-180' : ''}`}
        />
      </button>

      <div
        className={`flex flex-col flex-1 min-h-0 overflow-hidden pt-5 pb-4 ${
          isCollapsed ? 'px-2.5' : 'px-3.5'
        }`}
      >
        <nav className="flex-1 overflow-y-auto scrollbar-hide flex flex-col gap-1.5 pr-0.5">
          {menuGroups.map((groupName) => {
            const items = groupedMenu[groupName] || [];
            if (items.length === 0) return null;
            const isExpanded = expandedGroup === groupName;

            if (groupName === 'Dashboard') {
              return items.map((item) => {
                const Icon = item.icon;
                const isActive = effectiveActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    title={isCollapsed ? item.label : undefined}
                    className={`w-full flex items-center ${
                      isCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
                    } py-2.5 rounded-[12px] transition-all cursor-pointer mb-1 ${
                      isActive ? 'admin-nav-active' : 'admin-nav-item'
                    }`}
                  >
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      <Icon
                        size={18}
                        strokeWidth={1.6}
                        className={isActive ? 'text-[#DB2777]' : 'text-[#64748B]'}
                      />
                    </span>
                    {!isCollapsed && (
                      <span className="text-[14px] truncate">{item.label}</span>
                    )}
                  </button>
                );
              });
            }

            return (
              <div key={groupName} className="flex flex-col">
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(groupName)}
                    aria-expanded={isExpanded}
                    className="admin-nav-group admin-btn-compact w-full flex items-center justify-between px-3 py-1.5 mt-1.5 mb-0.5 text-left cursor-pointer"
                  >
                    <span className="text-[12px] font-semibold text-[#64748B] truncate">
                      {groupName}
                    </span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.6}
                      className={`text-[#94A3B8] transition-transform duration-200 shrink-0 ${
                        isExpanded ? 'rotate-180 text-[#64748B]' : ''
                      }`}
                    />
                  </button>
                ) : (
                  <div className="my-1.5 mx-2 h-px bg-slate-200/70" />
                )}

                <AnimatePresence initial={false}>
                  {(isCollapsed || isExpanded) && (
                    <motion.div
                      key={`accordion-${groupName}`}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: 'easeInOut' }}
                      className="overflow-hidden"
                    >
                      <div
                        className={`flex flex-col gap-1 ${
                          !isCollapsed
                            ? 'pl-2.5 ml-2.5 border-l border-slate-200/70 py-0.5'
                            : 'py-0.5'
                        }`}
                      >
                        {items.map((item) => {
                          const Icon = item.icon;
                          const isActive = effectiveActiveTab === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setActiveTab(item.id)}
                              title={isCollapsed ? `${groupName} · ${item.label}` : undefined}
                              className={`w-full flex items-center ${
                                isCollapsed ? 'justify-center px-0' : 'gap-3 px-3'
                              } py-2 rounded-[12px] transition-all cursor-pointer ${
                                isActive ? 'admin-nav-active' : 'admin-nav-item'
                              }`}
                            >
                              <span className="w-5 h-5 flex items-center justify-center shrink-0">
                                <Icon
                                  size={17}
                                  strokeWidth={1.6}
                                  className={isActive ? 'text-[#DB2777]' : 'text-[#64748B]'}
                                />
                              </span>
                              {!isCollapsed && (
                                <span className="text-[14px] truncate">{item.label}</span>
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

        {/* Bottom fixed Logout action */}
        <div className="pt-3 mt-3 border-t border-slate-200/75 shrink-0">
          <button
            type="button"
            onClick={logout}
            title={isCollapsed ? 'Sair' : undefined}
            className={`admin-nav-logout w-full flex items-center ${
              isCollapsed ? 'justify-center px-0' : 'justify-center gap-2.5 px-3.5'
            } py-2.5 cursor-pointer`}
          >
            <LogOut size={17} strokeWidth={1.6} className="shrink-0" />
            {!isCollapsed && <span className="text-[14px]">Sair</span>}
          </button>
        </div>
      </div>
    </aside>
  );
};
