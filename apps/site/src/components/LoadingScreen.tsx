import React from 'react';
import { Loader2 } from 'lucide-react';

export const LoadingScreen: React.FC<{ fullScreen?: boolean }> = ({ fullScreen = true }) => {
  return (
    <div
      className={`${fullScreen ? 'min-h-screen' : 'py-10'} bg-[#FAF8F5] flex items-center justify-center`}
      role="status"
      aria-label="Carregando"
    >
      <div className="relative flex items-center justify-center">
        <Loader2 size={28} strokeWidth={1.75} className="text-[#0F2C59] animate-spin" />
        <div className="w-1.5 h-1.5 bg-[#D4AF37] rounded-full absolute" />
      </div>
    </div>
  );
};

