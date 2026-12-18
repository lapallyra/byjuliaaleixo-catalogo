import React, { useState, useMemo, useEffect } from 'react';
import { Search, X, Box, ShoppingBag, User, Package } from 'lucide-react';
import { Order, Product, Insumo, Customer } from '../../types';
import { AtelierBadge } from './AtelierBadge';

interface GlobalSearchProps {
  orders: Order[];
  products: Product[];
  customers: Customer[];
  insumos: Insumo[];
  onResultClick: (type: string, id: string) => void;
}

export const GlobalSearch: React.FC<GlobalSearchProps> = ({
  orders,
  products,
  customers,
  insumos,
  onResultClick,
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleGlobalSearch = () => setIsOpen(true);
    const handleFocus = () => {
      setIsOpen(true);
      setTimeout(() => searchInputRef.current?.focus(), 100);
    };
    const handleClose = () => setIsOpen(false);
    window.addEventListener('trigger-global-search', handleGlobalSearch);
    window.addEventListener('trigger-focus-search', handleFocus);
    window.addEventListener('trigger-close-modals', handleClose);
    return () => {
      window.removeEventListener('trigger-global-search', handleGlobalSearch);
      window.removeEventListener('trigger-focus-search', handleFocus);
      window.removeEventListener('trigger-close-modals', handleClose);
    };
  }, []);

  const results = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase().trim();

    const filteredOrders = orders.filter(
      (o) => o.code?.toLowerCase().includes(q) || o.customerName?.toLowerCase().includes(q)
    );
    const filteredCustomers = customers.filter(
      (c) => c.name?.toLowerCase().includes(q) || c.contact?.toLowerCase().includes(q)
    );
    const filteredProducts = products.filter(
      (p) => p.product_name?.toLowerCase().includes(q) || p.code?.toLowerCase().includes(q)
    );
    const filteredInsumos = insumos.filter((i) => i.name?.toLowerCase().includes(q));

    const orderResults = filteredOrders.map((o) => ({
      type: 'Pedido',
      id: o.id!,
      title: `Pedido ${o.code}`,
      info: o.customerName || 'Sem cliente',
      origin: o.companyId,
      icon: ShoppingBag,
    }));
    const customerResults = filteredCustomers.map((c) => ({
      type: 'Cliente',
      id: c.id!,
      title: c.name || 'Sem nome',
      info: c.contact || 'Sem telefone',
      origin: (c as any).companyId,
      icon: User,
    }));
    const productResults = filteredProducts.map((p) => ({
      type: 'Produto',
      id: p.id!,
      title: p.product_name || 'Sem nome',
      info: p.code || 'Sem código',
      origin: p.companyId || (p as any).company,
      icon: Box,
    }));
    const insumoResults = filteredInsumos.map((i) => ({
      type: 'Componente',
      id: i.id!,
      title: i.name || 'Sem nome',
      info: 'Insumo compartilhado',
      origin: i.companyId,
      icon: Package,
    }));

    return [...orderResults, ...customerResults, ...productResults, ...insumoResults].slice(0, 6);
  }, [query, orders, customers, products, insumos]);

  return (
    <div className="relative">
      <div className="admin-glass-search flex items-center gap-2 h-[40px] px-3 w-40 sm:w-56 md:w-64 lg:w-72">
        <Search size={16} strokeWidth={1.6} className="text-[#64748B] shrink-0" />
        <input
          ref={searchInputRef}
          type="text"
          placeholder="Pesquisar..."
          aria-label="Pesquisa global do painel"
          className="admin-search-input w-full bg-transparent text-[14px] text-[#1E293B] placeholder:text-[#94A3B8] outline-none"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setIsOpen(false);
            }}
            aria-label="Limpar busca"
            className="admin-btn-compact admin-btn-ghost w-6 h-6 rounded-md flex items-center justify-center text-[#64748B] hover:text-[#1E293B] shrink-0 cursor-pointer"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {isOpen && query.trim() && (
        <div className="admin-glass-surface admin-glass-elevated absolute top-full mt-2 right-0 w-[min(22rem,calc(100vw-2rem))] rounded-[16px] z-50 p-2">
          {results.length === 0 ? (
            <div className="text-[13px] text-[#64748B] p-4 text-center">
              Nenhum resultado encontrado.
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {results.map((r, i) => (
                <button
                  key={`${r.type}-${r.id}-${i}`}
                  type="button"
                  className="admin-btn-compact admin-btn-ghost w-full flex items-center justify-between p-2.5 hover:bg-pink-50/40 rounded-[12px] cursor-pointer transition-colors text-left"
                  onClick={() => {
                    onResultClick(r.type, r.id);
                    setIsOpen(false);
                    setQuery('');
                  }}
                >
                  <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
                    <div className="admin-icon-orb w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0">
                      <r.icon size={15} strokeWidth={1.6} className="text-[#1E293B]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[#1E293B] truncate">
                        {r.title}
                      </div>
                      <div className="text-[12px] text-[#64748B] truncate">
                        {r.type} · {r.info}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    {r.origin && <AtelierBadge companyId={r.origin} size="xs" />}
                    <span className="text-[12px] font-medium text-[#DB2777]">Abrir</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {isOpen && query.trim() && (
        <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
      )}
    </div>
  );
};
