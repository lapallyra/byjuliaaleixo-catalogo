import React from 'react';
import { Keyboard } from 'lucide-react';

export const ShortcutsView: React.FC = () => {
  const shortcuts = [
    { key: "Ctrl + K", desc: "Abrir Pesquisa Global" },
    { key: "Ctrl + N", desc: "Abrir Novo Pedido" },
    { key: "Ctrl + P", desc: "Imprimir Cupom Não Fiscal (Pedido Aberto)" },
    { key: "Ctrl + E", desc: "Imprimir Etiqueta (Pedido Aberto)" },
    { key: "Ctrl + F", desc: "Focar Campo de Busca (Página Atual)" },
    { key: "Esc", desc: "Fechar modais/menus" },
  ];

  return (
    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-2.5">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
          <Keyboard size={16} />
        </div>
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Atalhos de Teclado
        </h3>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
        {shortcuts.map((s, i) => (
          <div key={i} className="flex items-center justify-between gap-3 p-3 bg-slate-50/80 border border-slate-200/80 rounded-[10px]">
            <span className="font-mono text-[12px] font-semibold bg-white text-[#0F2C59] px-2.5 py-1 rounded-[8px] border border-slate-200 shrink-0">
              {s.key}
            </span>
            <span className="text-[12px] font-medium text-[#1B2537] text-right">{s.desc}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

