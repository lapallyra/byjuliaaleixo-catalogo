import React from 'react';

interface AtelierBadgeProps {
  companyId?: string | null;
  className?: string;
  size?: 'xs' | 'sm' | 'md';
  showDot?: boolean;
}

const ATELIER_CONFIG: Record<string, { name: string; bg: string; text: string; border: string; dot: string }> = {
  pallyra: {
    name: 'Madrinha',
    bg: 'bg-white/90',
    text: 'text-[#1E293B]',
    border: 'border-pink-200/70',
    dot: 'bg-pink-400'
  },
  guennita: {
    name: 'Madrinha',
    bg: 'bg-white/90',
    text: 'text-[#1E293B]',
    border: 'border-purple-200/70',
    dot: 'bg-purple-400'
  },
  mimada: {
    name: 'Madrinha',
    bg: 'bg-white/90',
    text: 'text-[#1E293B]',
    border: 'border-sky-200/70',
    dot: 'bg-sky-400'
  },
  tuttymimo: {
    name: 'Madrinha',
    bg: 'bg-white/90',
    text: 'text-[#1E293B]',
    border: 'border-pink-200/70',
    dot: 'bg-pink-400'
  },
  madrinha: {
    name: 'Madrinha',
    bg: 'bg-white/90',
    text: 'text-[#1E293B]',
    border: 'border-pink-200/70',
    dot: 'bg-pink-400'
  }
};

export const AtelierBadge: React.FC<AtelierBadgeProps> = ({
  companyId,
  className = '',
  size = 'xs',
  showDot = true
}) => {
  if (!companyId || companyId === 'all') {
    return (
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[8px] text-[12px] font-medium bg-slate-50/90 text-[#64748B] border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}>
        {showDot && <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />}
        Consolidado
      </span>
    );
  }

  const key = companyId.toLowerCase();
  const conf = ATELIER_CONFIG[key] || {
    name: companyId,
    bg: 'bg-slate-50/90',
    text: 'text-[#64748B]',
    border: 'border-slate-200/80',
    dot: 'bg-slate-400'
  };

  const sizeClasses = size === 'xs'
    ? 'px-2 py-0.5 text-[11px]'
    : size === 'sm'
    ? 'px-2.5 py-1 text-[12px]'
    : 'px-3 py-1 text-[12px] font-semibold';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[8px] font-medium border shrink-0 shadow-[0_1px_3px_rgba(15,23,42,0.03)] ${conf.bg} ${conf.text} ${conf.border} ${sizeClasses} ${className}`}
      title={`Origem: ${conf.name}`}
    >
      {showDot && <span className={`w-1.5 h-1.5 rounded-full ${conf.dot} shrink-0`} />}
      {conf.name}
    </span>
  );
};
