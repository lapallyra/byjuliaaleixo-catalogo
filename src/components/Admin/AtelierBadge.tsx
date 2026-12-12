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
    bg: 'bg-amber-50',
    text: 'text-[#0F2C59]',
    border: 'border-[#D4AF37]/30',
    dot: 'bg-[#D4AF37]'
  },
  guennita: {
    name: 'Madrinha',
    bg: 'bg-amber-50',
    text: 'text-[#0F2C59]',
    border: 'border-[#D4AF37]/30',
    dot: 'bg-[#D4AF37]'
  },
  mimada: {
    name: 'Madrinha',
    bg: 'bg-amber-50',
    text: 'text-[#0F2C59]',
    border: 'border-[#D4AF37]/30',
    dot: 'bg-[#D4AF37]'
  },
  tuttymimo: {
    name: 'Madrinha',
    bg: 'bg-amber-50',
    text: 'text-[#0F2C59]',
    border: 'border-[#D4AF37]/30',
    dot: 'bg-[#D4AF37]'
  },
  madrinha: {
    name: 'Madrinha',
    bg: 'bg-amber-50',
    text: 'text-[#0F2C59]',
    border: 'border-[#D4AF37]/30',
    dot: 'bg-[#D4AF37]'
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
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider uppercase bg-slate-100 text-slate-600 border border-slate-200/80 ${className}`}>
        {showDot && <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />}
        Consolidado
      </span>
    );
  }

  const key = companyId.toLowerCase();
  const conf = ATELIER_CONFIG[key] || {
    name: companyId,
    bg: 'bg-slate-50',
    text: 'text-slate-600',
    border: 'border-slate-200',
    dot: 'bg-slate-400'
  };

  const sizeClasses = size === 'xs' 
    ? 'px-2 py-0.5 text-[10px]' 
    : size === 'sm' 
    ? 'px-2.5 py-1 text-xs' 
    : 'px-3 py-1 text-xs font-bold';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-bold tracking-wider uppercase border shrink-0 ${conf.bg} ${conf.text} ${conf.border} ${sizeClasses} ${className}`}
      title={`Origem: ${conf.name}`}
    >
      {showDot && <span className={`w-1.5 h-1.5 rounded-full ${conf.dot} shrink-0`} />}
      {conf.name}
    </span>
  );
};
