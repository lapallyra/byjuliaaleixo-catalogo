import React, { useState, useEffect } from 'react';
import { Search, AlertCircle } from 'lucide-react';
import { getGiftListWithStatus } from '../services/firebaseService';
import { useSearchParams, useNavigate } from 'react-router-dom';

interface DocumentSearchProps {
  onGoBack: () => void;
}

export const DocumentSearch: React.FC<DocumentSearchProps> = ({ onGoBack: _onGoBack }) => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [orderRedirectCode, setOrderRedirectCode] = useState<string | null>(null);

  const triggerDirectSearch = async (searchVal: string) => {
    const cleanVal = String(searchVal || '').trim().toUpperCase();
    if (!cleanVal) return;
    setLoading(true);
    setError('');
    setOrderRedirectCode(null);

    // Check Gift List first (authorized public feature)
    const { data: fetchedList, status } = await getGiftListWithStatus(cleanVal);
    if (status === 'found' && fetchedList) {
      setLoading(false);
      navigate(`/consulta/${fetchedList.code}`);
      return;
    } else if (status === 'expired') {
      setError('Esta lista de presentes expirou (mais de 60 dias).');
      setLoading(false);
      return;
    }

    // Orders are protected: route to safe ownership-verified tracking instead of unauthenticated lookup
    setLoading(false);
    setOrderRedirectCode(cleanVal);
    setError('Por segurança, a consulta de pedidos exige confirmação de titularidade na tela de acompanhamento.');
  };

  // Auto trigger search if code exists in URL search params
  useEffect(() => {
    const urlCode = searchParams.get('code');
    if (urlCode) {
      const sanitized = urlCode.trim().toUpperCase();
      setCode(sanitized);
      void triggerDirectSearch(sanitized);
    }
  }, [searchParams]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void triggerDirectSearch(code.trim().toUpperCase());
  };

  return (
    <div className="min-h-[100dvh] bg-[#F8F6F2] flex flex-col items-center justify-center p-3 sm:p-6 relative overflow-x-clip">
      {/* Decorative background Elements */}

      <div className="w-full max-w-md animate-in fade-in slide-in-from-bottom-4 duration-500 relative z-10">
        <div className="text-center mb-8 sm:mb-10 space-y-3 sm:space-y-4">
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white text-[#D4AF37] rounded-2xl sm:rounded-[1.5rem] flex items-center justify-center mx-auto mb-4 sm:mb-6 shadow-xl border border-[#D4AF37]/20 relative overflow-hidden">
             <div className="absolute inset-0 bg-[#D4AF37]/5 animate-pulse" />
             <Search size={28} className="relative z-10 sm:w-8 sm:h-8" />
          </div>
          <h1 className="whitespace-nowrap text-[clamp(1.4rem,5.5vw,1.875rem)] font-fancy text-[#D4AF37] drop-shadow-sm">Busca no Catálogo</h1>
          <p className="text-xs text-gray-500 font-bold uppercase tracking-widest leading-relaxed">
            Localize seu pedido ou lista de presentes
          </p>
        </div>

        <form onSubmit={handleSearch} className="space-y-5 sm:space-y-6 bg-white/80 backdrop-blur-3xl p-5 sm:p-8 rounded-3xl sm:rounded-[2.5rem] shadow-2xl border border-[#D4AF37]/10">
          <div className="space-y-2">
            <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 pl-2">Código (Pedido ou Lista)</label>
            <input 
              type="text" 
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Ex: X12345 ou L98765P" 
              className="w-full text-center bg-white border border-gray-100 rounded-2xl px-4 sm:px-6 py-4 sm:py-5 text-base sm:text-xl font-mono font-black outline-none focus:border-[#D4AF37] focus:ring-4 focus:ring-[#D4AF37]/10 transition-all uppercase placeholder:opacity-30"
              autoFocus
            />
          </div>

          {error && (
            <div className="flex flex-col items-center gap-2 p-4 rounded-xl bg-amber-50 text-[#0F2C59] text-xs font-bold text-center border border-[#D4AF37]/40">
              <AlertCircle size={20} className="text-[#A88334]" />
              <span>{error}</span>
              {orderRedirectCode && (
                <button
                  type="button"
                  onClick={() => navigate(`/rastreamento?code=${encodeURIComponent(orderRedirectCode)}`)}
                  className="mt-1 px-4 py-2 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors"
                >
                  Confirmar titularidade e acompanhar
                </button>
              )}
            </div>
          )}

          <button 
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full py-5 bg-[#D4AF37] text-white rounded-2xl font-black text-[10px] uppercase tracking-[0.2em] shadow-xl hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50 disabled:hover:scale-100 disabled:bg-gray-400"
          >
            {loading ? 'Buscando...' : 'Pesquisar Agora'}
          </button>
        </form>
      </div>
    </div>
  );
};
