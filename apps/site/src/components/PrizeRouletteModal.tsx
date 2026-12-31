import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Gift, X, Check } from 'lucide-react';
import { PrizeOption, getActiveSurpriseCardPrizes } from '@lapallyra/domain-rules';

export const PrizeRouletteModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onResult?: (prize: string) => Promise<string | void> | string | void;
  prizes: PrizeOption[];
  companyId?: string;
  cardBackImage?: string | null;
  theme: any;
  confirmLabel?: string;
}> = ({ isOpen, onClose, onResult, prizes, companyId, cardBackImage, theme, confirmLabel = "Confirmar Brinde e Concluir" }) => {
  const [selectedCard, setSelectedCard] = useState<number | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [backImgError, setBackImgError] = useState(false);

  const cardPrizes = useMemo(() => {
    if (!isOpen) return [];
    return getActiveSurpriseCardPrizes(prizes || [], companyId);
  }, [isOpen, prizes, companyId]);

  useEffect(() => {
    if (!isOpen) {
      setSelectedCard(null);
      setRevealing(false);
      setResult(null);
      setDrawError(null);
    }
    setBackImgError(false);
  }, [isOpen, cardBackImage]);

  if (!isOpen) return null;

  const accentColor = theme?.accentColor || '#D4AF37';
  const resolvedBackImage = typeof cardBackImage === 'string' && cardBackImage.trim() && !backImgError
    ? cardBackImage.trim()
    : null;

  const handlePickCard = async (index: number) => {
    if (selectedCard !== null || revealing || cardPrizes.length === 0) return;

    setDrawError(null);
    setSelectedCard(index);
    setRevealing(true);

    try {
      const waitAnim = new Promise((resolve) => setTimeout(resolve, 900));
      const outcome = onResult ? await onResult("") : undefined;
      await waitAnim;
      const prizeName =
        typeof outcome === "string" && outcome.trim()
          ? outcome.trim()
          : "";
      if (!prizeName) {
        throw new Error("Não foi possível confirmar seu brinde agora. Tente novamente.");
      }
      setResult(prizeName);
    } catch (err: any) {
      setSelectedCard(null);
      setResult(null);
      setDrawError(err?.message || "Erro ao sortear o Card Surpresa. Tente novamente.");
    } finally {
      setRevealing(false);
    }
  };

  const gridClass =
    cardPrizes.length === 1
      ? "grid grid-cols-1 max-w-[180px] mx-auto gap-4 w-full mb-8"
      : cardPrizes.length === 2
        ? "grid grid-cols-2 max-w-md mx-auto gap-4 sm:gap-5 w-full mb-8"
        : cardPrizes.length === 3
          ? "grid grid-cols-2 sm:grid-cols-3 max-w-xl mx-auto gap-4 sm:gap-5 w-full mb-8"
          : "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 sm:gap-5 w-full mb-8";

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[5000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      >
        <div
          className={`relative ${theme?.bg || "bg-[#FAF8F5]"} w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl shadow-2xl flex flex-col items-center p-6 sm:p-8 border-2`}
          style={{ borderColor: accentColor }}
        >
          <div className="absolute top-5 right-5">
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-black/5 transition-colors cursor-pointer"
              disabled={revealing && !result}
            >
              <X size={22} className="text-slate-400" />
            </button>
          </div>

          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center border border-[#D4AF37]/30"
                style={{ backgroundColor: `${accentColor}15` }}
              >
                <Gift size={32} style={{ color: accentColor }} />
              </div>
            </div>
            <h2
              className="whitespace-nowrap text-[clamp(1.35rem,3vw,1.9rem)] font-bold tracking-tight mb-2"
              style={{ color: theme?.primaryColor || '#0F2C59' }}
            >
              Cards Surpresa
            </h2>
            <p className="text-xs text-[#1B2537]/75 font-bold uppercase tracking-widest">
              {cardPrizes.length === 1
                ? "Clique no card abaixo para revelar seu brinde exclusivo!"
                : cardPrizes.length > 1
                  ? `Escolha 1 dos ${cardPrizes.length} cards abaixo para revelar seu brinde exclusivo!`
                  : "Nenhum brinde ativo disponível no momento."}
            </p>
          </div>

          {cardPrizes.length > 0 && (
            <div className={gridClass}>
              {cardPrizes.map((prize, i) => (
                <motion.div
                  key={prize.id || i}
                  whileHover={selectedCard === null ? { y: -8, scale: 1.04 } : {}}
                  whileTap={selectedCard === null ? { scale: 0.96 } : {}}
                  onClick={() => handlePickCard(i)}
                  className={`aspect-[3/4] rounded-2xl relative transition-all duration-700 ${
                    selectedCard === null ? "cursor-pointer" : selectedCard === i ? "cursor-default" : "cursor-default opacity-60"
                  }`}
                  style={{
                    transformStyle: 'preserve-3d',
                    transform: selectedCard === i ? 'rotateY(180deg)' : 'none',
                  }}
                >
                  {/* Closed face (card back) */}
                  {resolvedBackImage ? (
                    <div
                      className="absolute inset-0 rounded-2xl overflow-hidden shadow-lg border-2 bg-white"
                      style={{
                        borderColor: accentColor,
                        backfaceVisibility: 'hidden',
                      }}
                    >
                      <img
                        src={resolvedBackImage}
                        alt={`Verso do Card ${i + 1}`}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={() => setBackImgError(true)}
                      />
                    </div>
                  ) : (
                    <div
                      className="absolute inset-0 rounded-2xl flex flex-col items-center justify-center border-2 border-dashed shadow-lg bg-white"
                      style={{
                        borderColor: `${accentColor}66`,
                        backfaceVisibility: 'hidden',
                      }}
                    >
                      <Gift size={30} className="opacity-45 mb-2" style={{ color: accentColor }} />
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#0F2C59]/60">
                        Card {i + 1}
                      </span>
                    </div>
                  )}

                  {/* Back of card (revealed) */}
                  <div
                    className="absolute inset-0 rounded-2xl flex flex-col items-center justify-center shadow-xl border-2 bg-white"
                    style={{
                      borderColor: accentColor,
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)',
                    }}
                  >
                    {selectedCard === i && (
                      <div className="text-center p-3">
                        <Check size={24} className="mx-auto mb-2 text-emerald-500" />
                        <span className="text-[10px] font-black uppercase tracking-tight block text-slate-400 mb-1">
                          Você Ganhou:
                        </span>
                        <span
                          className="text-xs font-black uppercase tracking-normal block leading-tight"
                          style={{ color: theme?.primaryColor || '#0F2C59' }}
                        >
                          {result || '...'}
                        </span>
                      </div>
                    )}
                  </div>
                </motion.div>
              ))}
            </div>
          )}

          {drawError && (
            <div className="w-full mb-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold text-center">
              {drawError}
            </div>
          )}

          {result && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-center w-full bg-white p-5 rounded-2xl border border-[#D4AF37]/30 shadow-xs"
            >
              <p className="text-sm font-bold text-[#0F2C59] mb-4">
                “{result}” foi adicionado com carinho ao seu pedido!
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-4 text-white font-bold uppercase tracking-wider text-xs rounded-xl shadow-md transition-all active:scale-95 cursor-pointer bg-[#0F2C59] hover:bg-[#163B75]"
              >
                {confirmLabel}
              </button>
            </motion.div>
          )}

          <p className="mt-6 text-[10px] text-[#1B2537]/60 font-bold uppercase tracking-wider text-center max-w-sm">
            Válido para compras acima de R$ 500,00 com pagamento confirmado.
          </p>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
