import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getGiftList, updateGiftListItemStatusByCode } from '../services/firebaseService';
import { ChevronLeft, Gift, ShoppingBag, Loader2, CheckCircle, Lock, Calendar, Sparkles, X, ChevronRight, Plus, Clock, ShoppingCart } from 'lucide-react';
import { Product, AppConfig, CartItem } from '@lapallyra/contracts';
import { motion, AnimatePresence } from 'motion/react';
import { useMemo } from 'react';
import { ImageWithFallback } from './ImageWithFallback';
import { appToast } from './AppDialogProvider';
import { formatCurrency } from '@lapallyra/domain-rules';

interface GiftListViewProps {
  setCarts: any;
  config: AppConfig;
}

export const GiftListView: React.FC<GiftListViewProps> = ({ setCarts, config }) => {
  const { code } = useParams();
  const navigate = useNavigate();
  const [giftList, setGiftList] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  // Detail Modal state
  const [selectedItemForDetails, setSelectedItemForDetails] = useState<any | null>(null);
  const [activeDetailImageIndex, setActiveDetailImageIndex] = useState(0);

  // Reservation Modal state
  const [selectedItemForReserve, setSelectedItemForReserve] = useState<any | null>(null);
  const [isReserveModalOpen, setIsReserveModalOpen] = useState(false);
  const [reserveName, setReserveName] = useState('');
  const [isSubmittingReserve, setIsSubmittingReserve] = useState(false);
  const handleCopyLink = () => {
    const url = window.location.href;
    navigator.clipboard.writeText(url).then(() => {
      appToast('Link copiado!', 'success');
    });
  };

  const isListCompleted = useMemo(() => {
    if (!giftList || !giftList.items) return false;
    return giftList.items.length > 0 && giftList.items.every((item: any) => item.status === 'presenteado');
  }, [giftList]);

  const fetchList = async () => {
    if (!code) return;
    setLoading(true);
    const fetchedList = await getGiftList(code.toUpperCase());
    if (fetchedList) {
      setGiftList(fetchedList);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchList();
  }, [code]);

  const handleBuyProduct = (product: Product, quantityRequested: number) => {
    if (!giftList) return;
    
    // Protection against duplicate purchasing
    if ((product as any).status && (product as any).status !== 'disponivel') {
      appToast("Este item já foi reservado ou presenteado.", "warning");
      return;
    }

    const qty = quantityRequested > 0 ? quantityRequested : 1;
    
    // Attach giftListCode to the CartItem so the order records it
    const itemToAdd: CartItem = {
      ...product,
      quantity: qty,
      giftListCode: giftList.code,
    } as any;

    setCarts((prev: CartItem[]) => {
      return [...prev.filter(item => item.id !== product.id), itemToAdd];
    });

    appToast(`${product.product_name} foi adicionado à sua sacola de presentes!`, 'success');
    setTimeout(() => {
      navigate(`/checkout/${giftList.code}`);
    }, 2000);
  };

  const handleOpenReserveModal = (item: any) => {
    setSelectedItemForReserve(item);
    setReserveName('');
    setIsReserveModalOpen(true);
  };

  const handleConfirmReserve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || !selectedItemForReserve || !reserveName.trim()) return;

    setIsSubmittingReserve(true);
    const success = await updateGiftListItemStatusByCode(
      code.toUpperCase(),
      selectedItemForReserve.id,
      'reservado',
      reserveName.trim()
    );

    setIsSubmittingReserve(false);
    setIsReserveModalOpen(false);

    if (success) {
      appToast(`O item "${selectedItemForReserve.product_name}" foi reservado por ${reserveName.trim()}!`, 'success');
      fetchList(); // reload values
    } else {
      appToast("Erro ao reservar o item. Tente novamente.", 'error');
    }
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
    } catch {}
    return dateStr;
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF8F5] font-sans">
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex flex-col items-center"
        >
          <div className="relative mb-6">
            <motion.div 
              animate={{ rotate: 360 }}
              transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
              className="text-[#3D2E24]/10"
            >
              <Loader2 size={40} strokeWidth={1} />
            </motion.div>
          </div>
          <span className="text-[#3D2E24]/40 font-sans text-[9px] uppercase tracking-[0.4em] font-medium">
            Buscando Mimos
          </span>
        </motion.div>
      </div>
    );
  }

  if (!giftList) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF8F5] p-6">
        <Gift className="w-16 h-16 text-[#0F2C59]/15 mb-6" />
        <h2 className="text-2xl font-serif text-[#0F2C59] mb-2">Lista não encontrada</h2>
        <p className="text-[#3D2E24]/40 font-medium text-[10px] uppercase tracking-widest mb-8 text-center max-w-sm leading-relaxed">
          O código da lista pode estar incorreto ou a lista foi removida.
        </p>
        <button 
          onClick={() => navigate('/listadepresentes')}
          className="bg-white border border-[#E8DCC8] text-[#3D2E24] hover:text-[#cca062] px-8 py-4.5 rounded-full text-[10px] font-bold uppercase tracking-widest hover:bg-white transition-all cursor-pointer shadow-sm"
        >
          Ir para Lista de Presentes
        </button>
      </div>
    );
  }

  // Progress calculations
  const totalItemsCount = giftList.items?.length || 0;
  const giftedItemsCount = giftList.items?.filter((item: any) => item.status === 'presenteado').length || 0;
  const listProgressPercent = totalItemsCount > 0 ? Math.round((giftedItemsCount / totalItemsCount) * 100) : 0;

  return (
      <div className="min-h-screen bg-[#FAF8F5] flex flex-col relative font-sans selection:bg-[#D4AF37]/25 selection:text-[#0F2C59]">

      <button 
        onClick={() => navigate('/')} 
        className="fixed top-6 left-6 p-3 rounded-full bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#0F2C59] hover:text-[#A88334] transition-all z-[200] border border-[#D4AF37]/30 shadow-lg cursor-pointer group"
      >
        <ChevronLeft size={18} className="group-hover:-translate-x-0.5 transition-transform" />
      </button>

      {/* HEADER SECTION (ELEGANT DESIGN SYSTEM IN LINE WITH THE COZY BRANDING) */}
      <header className="bg-[#FFFFFF]/90 backdrop-blur-md border-b border-[#D4AF37]/25 sticky top-0 z-[100] shadow-xs">
        <div className="w-full px-2 sm:px-3 h-20 sm:h-24 flex items-center justify-between">
          <div className="flex items-center gap-4 sm:gap-6">
            <div className="w-12 h-12 sm:w-14 sm:h-14 bg-[#0F2C59] rounded-2xl flex items-center justify-center text-[#D4AF37] shadow-md shadow-[#0F2C59]/15 border border-[#D4AF37]/30">
               <Gift size={24} />
            </div>
            <div>
              <h1 className="whitespace-nowrap overflow-visible text-xl sm:text-2xl font-mea-culpa text-[#0F2C59] leading-[1.42] py-0.5 px-1">{giftList.listName || "Lista de Presentes"}</h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                <span className="text-[9px] font-bold text-[#0F2C59]/55 uppercase tracking-widest">{giftList.hostName}</span>
                <span className="w-1 h-1 rounded-full bg-[#D4AF37] hidden sm:inline" />
                <span className="text-[9px] font-bold text-[#A88334] uppercase tracking-widest bg-[#FAF8F5] px-2 py-0.5 rounded border border-[#D4AF37]/35">#{giftList.code}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button 
              onClick={handleCopyLink}
              className="px-4 py-2.5 sm:px-6 sm:py-3 bg-[#FFFFFF] border border-[#D4AF37]/35 hover:border-[#D4AF37] rounded-full text-[9px] font-bold uppercase tracking-[0.15em] text-[#0F2C59] hover:text-[#A88334] transition-all shadow-xs flex items-center gap-2 cursor-pointer active:scale-95"
            >
              <Sparkles size={12} className="text-[#D4AF37] animate-pulse" />
              <span className="hidden sm:inline">Compartilhar</span> Link
            </button>
          </div>
        </div>
      </header>

      {/* MAIN CONSULTATION */}
      <main className="w-full px-2 sm:px-3 py-8 sm:py-12 space-y-12 flex-grow">
        
        {/* EVENT DETAILS & INFOS */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          
          {/* HOST DETAILS AND MESSAGE */}
          <div className="lg:col-span-8 bg-[#FFFFFF] border border-[#D4AF37]/25 rounded-[2.5rem] p-8 md:p-10 shadow-xs flex flex-col justify-between space-y-6 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-[#D4AF37]/8 rounded-bl-full pointer-events-none" />
            
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#A88334] bg-[#FAF8F5] px-2.5 py-1 rounded-full border border-[#D4AF37]/30">
                  {giftList.eventType || "Celebração"}
                </span>
                {giftList.eventDate && (
                  <span className="flex items-center gap-1.5 text-[10px] font-bold text-[#0F2C59]/60">
                    <Calendar size={12} className="text-[#D4AF37]" />
                    {formatDate(giftList.eventDate)}
                  </span>
                )}
              </div>
              
              <div className="space-y-1.5">
                <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#A88334] block">Homenageado(a)</span>
                <h2 className="whitespace-nowrap overflow-visible text-3xl sm:text-4xl font-mea-culpa text-[#0F2C59] leading-[1.42] py-1 px-1.5">{giftList.hostName}</h2>
              </div>
            </div>

            {giftList.message && (
              <div className="pt-6 border-t border-[#D4AF37]/20 space-y-2">
                <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#A88334] block">Mensagem do Anfitrião</span>
                <p className="text-sm sm:text-base text-[#0F2C59]/80 leading-relaxed font-normal italic">
                  "{giftList.message}"
                </p>
              </div>
            )}
          </div>

          {/* LIST PROGRESS & SUMMARY */}
          <div className="lg:col-span-4 bg-[#FFFFFF] border border-[#D4AF37]/25 rounded-[2.5rem] p-8 md:p-10 shadow-xs flex flex-col justify-between space-y-6">
            <div className="space-y-2">
              <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#A88334]">Status da Lista</span>
              <h3 className="font-serif text-xl text-[#0F2C59]">Progresso dos Mimos</h3>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="bg-[#FAF8F5] border border-[#D4AF37]/25 p-4 rounded-2xl">
                <span className="text-[8.5px] font-bold text-[#0F2C59]/55 uppercase tracking-widest block mb-1">Total de Mimos</span>
                <span className="text-2xl font-bold text-[#0F2C59]">{totalItemsCount}</span>
              </div>
              <div className="bg-[#FAF8F5] border border-[#D4AF37]/25 p-4 rounded-2xl">
                <span className="text-[8.5px] font-bold text-[#0F2C59]/55 uppercase tracking-widest block mb-1">Presenteados</span>
                <span className="text-2xl font-bold text-[#A88334]">{giftedItemsCount}</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-[#0F2C59]/55 uppercase tracking-widest text-[9px]">Progresso</span>
                <span className="font-bold text-[#0F2C59]">{listProgressPercent}%</span>
              </div>
              <div className="w-full h-2 bg-[#FAF8F5] rounded-full overflow-hidden border border-[#D4AF37]/25">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: `${listProgressPercent}%` }}
                  className="h-full bg-gradient-to-r from-[#0F2C59] to-[#D4AF37]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* COMPLETED STATE HERO */}
        {isListCompleted && (
          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-gradient-to-br from-[#FAF8F5] to-[#FFFFFF] border border-[#D4AF37]/40 rounded-[2.5rem] p-10 text-center shadow-xs relative overflow-hidden"
          >
            <span className="text-4xl mb-4 block">🎉</span>
            <h3 className="text-2xl font-serif text-[#0F2C59] mb-2">Lista Concluída!</h3>
            <p className="text-[#0F2C59]/70 text-xs sm:text-sm font-medium max-w-md mx-auto leading-relaxed">
              Todos os mimos selecionados já foram garantidos pelos convidados. Agradecemos imensamente o seu carinho e presença neste momento feliz.
            </p>
          </motion.div>
        )}

        {/* PRODUCTS GRID TITLE */}
        <div className="space-y-2 border-b border-[#D4AF37]/25 pb-4">
          <h3 className="text-2xl font-serif text-[#0F2C59]">Selecione o Presente</h3>
          <p className="text-xs text-[#0F2C59]/60 font-medium">Toque em qualquer mimo para visualizar detalhes e presentear.</p>
        </div>

        {/* PRODUCTS GRID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {(giftList.items || []).map((item: any, idx: number) => {
            const isGifted = item.status === 'presenteado';
            const isReserved = item.status === 'reservado';
            const isAvailable = !isGifted && !isReserved;

            return (
              <motion.div 
                key={item.id || idx}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04 }}
                onClick={() => {
                  if (!isGifted && !isReserved) {
                    setActiveDetailImageIndex(0);
                    setSelectedItemForDetails(item);
                  }
                }}
                className={`group bg-[#FFFFFF] rounded-[2rem] overflow-hidden border border-[#D4AF37]/25 transition-all duration-300 shadow-xs flex flex-col ${
                  (isGifted || isReserved) ? 'grayscale-[0.5] opacity-70 cursor-default' : 'cursor-pointer hover:shadow-md hover:shadow-[#0F2C59]/10 hover:border-[#D4AF37]/50 hover:-translate-y-1'
                }`}
              >
                <div className="aspect-square relative overflow-hidden bg-[#FAF8F5]">
                  <ImageWithFallback 
                    src={item.image} 
                    alt={item.product_name} 
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" 
                  />
                  
                  {/* BADGES */}
                  <div className="absolute top-4 left-4 flex flex-col gap-2">
                    {isGifted && (
                      <span className="bg-[#FFFFFF]/95 backdrop-blur-md text-[#0F2C59] px-3 py-1.5 rounded-xl text-[8px] font-black uppercase tracking-widest border border-[#0F2C59]/20 flex items-center gap-1.5 shadow-xs">
                        <CheckCircle size={10} className="text-[#D4AF37]" />
                        Presenteado
                      </span>
                    )}
                    {isReserved && (
                      <span className="bg-[#FFFFFF]/95 backdrop-blur-md text-[#A88334] px-3 py-1.5 rounded-xl text-[8px] font-black uppercase tracking-widest border border-[#D4AF37]/40 flex items-center gap-1.5 shadow-xs">
                        <Clock size={10} />
                        Reservado
                      </span>
                    )}
                    {isAvailable && (
                      <span className="bg-[#0F2C59] text-[#FFFFFF] px-3 py-1.5 rounded-xl text-[8px] font-black uppercase tracking-widest flex items-center gap-1.5 shadow-xs border border-[#D4AF37]/30">
                        <Sparkles size={10} className="text-[#D4AF37]" />
                        Disponível
                      </span>
                    )}
                  </div>

                  {/* PRICE TAG */}
                  <div className="absolute bottom-4 right-4">
                    <div className="bg-[#FFFFFF]/95 backdrop-blur-md px-3 py-1.5 rounded-xl border border-[#D4AF37]/35 shadow-sm">
                      <span className="text-xs sm:text-sm font-bold text-[#0F2C59]">{formatCurrency(item.retail_price)}</span>
                    </div>
                  </div>
                </div>

                <div className="p-6 flex flex-col flex-1">
                  <div className="mb-4 space-y-1">
                    <span className="text-[9px] font-bold uppercase tracking-[0.15em] text-[#A88334] block">
                      {item.isKit ? 'Kit Especial' : 'Mimo Singular'}
                    </span>
                    <h4 className="text-lg font-serif text-[#0F2C59] group-hover:text-[#A88334] transition-colors line-clamp-1">{item.product_name}</h4>
                  </div>

                  {isGifted && (
                    <div className="mt-auto pt-4 border-t border-[#D4AF37]/20 flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-[#FAF8F5] flex items-center justify-center text-[#0F2C59] border border-[#D4AF37]/30">
                        <Gift size={12} />
                      </div>
                      <p className="text-[9px] font-bold uppercase text-[#0F2C59]/55">
                        Comprado por: <span className="text-[#0F2C59]">{item.giftedBy || "Convidado"}</span>
                      </p>
                    </div>
                  )}

                  {isReserved && (
                    <div className="mt-auto pt-4 border-t border-[#D4AF37]/20 flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-[#FAF8F5] flex items-center justify-center text-[#A88334] border border-[#D4AF37]/35">
                        <Clock size={12} />
                      </div>
                      <p className="text-[9px] font-bold uppercase text-[#0F2C59]/55">
                        Reservado por: <span className="text-[#0F2C59]">{item.reservedBy || "Convidado"}</span>
                      </p>
                    </div>
                  )}

                  {isAvailable && (
                    <div className="mt-auto pt-4 flex items-center justify-between border-t border-[#D4AF37]/20">
                      <button className="text-[9px] font-bold uppercase tracking-widest text-[#0F2C59]/60 group-hover:text-[#0F2C59] transition-colors flex items-center gap-1 cursor-pointer">
                        Ver Detalhes <ChevronRight size={12} className="text-[#D4AF37]" />
                      </button>
                      <div className="w-8 h-8 rounded-full bg-[#FAF8F5] flex items-center justify-center text-[#A88334] group-hover:bg-[#0F2C59] group-hover:text-[#D4AF37] transition-all duration-300 border border-[#D4AF37]/35">
                        <Plus size={16} />
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>

        {(!giftList.items || giftList.items.length === 0) && (
          <div className="text-center py-20 bg-[#FFFFFF] border border-dashed border-[#D4AF37]/40 rounded-[2.5rem]">
            <Gift className="w-12 h-12 text-[#D4AF37]/70 mx-auto mb-4 animate-bounce" />
            <h3 className="text-lg font-serif text-[#0F2C59] mb-1">Nenhum mimo adicionado</h3>
            <p className="text-[#0F2C59]/55 text-xs font-medium">Esta lista está sendo preparada pelo anfitrião.</p>
          </div>
        )}
      </main>

      {/* DETAILS DIALOG MODAL */}
      <AnimatePresence>
        {selectedItemForDetails && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[2000] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-[#FFFFFF] rounded-[2.5rem] p-8 md:p-10 max-w-sm w-full shadow-2xl relative border border-[#D4AF37]/30"
            >
              <button 
                onClick={() => setSelectedItemForDetails(null)}
                className="absolute top-6 right-6 p-2 rounded-full hover:bg-[#FAF8F5] transition-all text-[#0F2C59]/50 hover:text-[#0F2C59] outline-none cursor-pointer"
              >
                <X size={20} />
              </button>
              
              {(() => {
                const modalImages = [
                  selectedItemForDetails.image,
                  selectedItemForDetails.main_image,
                  selectedItemForDetails.image_hover,
                  ...(selectedItemForDetails.images || [])
                ].filter((img, idx, arr) => Boolean(img) && arr.indexOf(img) === idx);
                const activeSrc = modalImages[activeDetailImageIndex] || selectedItemForDetails.image;
                return (
                  <div className="mb-6 flex flex-col items-center gap-2.5">
                    <div className="w-[15rem] h-[15rem] rounded-2xl bg-[#FAF8F5] overflow-hidden border border-[#D4AF37]/25 shrink-0">
                      <ImageWithFallback src={activeSrc} alt={selectedItemForDetails.product_name} className="w-full h-full object-cover" />
                    </div>
                    {modalImages.length > 1 && (
                      <div className="flex flex-wrap gap-2 justify-center">
                        {modalImages.map((img: string, idx: number) => (
                          <button
                            key={`gl-thumb-${idx}`}
                            type="button"
                            onClick={() => setActiveDetailImageIndex(idx)}
                            className={`w-12 h-12 rounded-xl overflow-hidden border-2 transition-all shrink-0 cursor-pointer ${
                              idx === activeDetailImageIndex ? 'border-[#0F2C59] scale-105 shadow-xs' : 'border-[#D4AF37]/30 opacity-60 hover:opacity-100'
                            }`}
                          >
                            <ImageWithFallback src={img} alt={`${selectedItemForDetails.product_name} ${idx + 1}`} className="w-full h-full object-cover" isThumbnail={true} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-1 mb-4">
                <span className="text-[9px] font-bold uppercase tracking-[0.15em] text-[#A88334]">
                  {selectedItemForDetails.isKit ? 'Kit Especial' : 'Mimo Exclusivo'}
                </span>
                <h3 className="text-xl font-serif text-[#0F2C59]">{selectedItemForDetails.product_name}</h3>
              </div>

              <p className="text-xs text-[#0F2C59]/65 mb-6 leading-relaxed italic">
                "{selectedItemForDetails.description || "Um mimo especial selecionado para celebrar este momento afetuoso."}"
              </p>
              
              <div className="flex items-center justify-between mb-6 pb-6 border-b border-[#D4AF37]/20">
                <span className="text-[9px] font-bold uppercase tracking-widest text-[#0F2C59]/55">Valor do Mimo</span>
                <span className="text-xl font-bold text-[#0F2C59]">{formatCurrency(selectedItemForDetails.retail_price)}</span>
              </div>
              
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => {
                    const item = selectedItemForDetails;
                    setSelectedItemForDetails(null);
                    handleBuyProduct(item, item.quantity || 1);
                  }}
                  className="w-full py-4 bg-[#0F2C59] text-[#FFFFFF] rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:bg-[#0F2C59]/90 transition-all shadow-md shadow-[#0F2C59]/20 cursor-pointer active:scale-95 flex items-center justify-center gap-2 border border-[#D4AF37]/30"
                >
                  <ShoppingBag size={14} className="text-[#D4AF37]" />
                  Adquirir Presente
                </button>
                
                <button
                  onClick={() => {
                    const item = selectedItemForDetails;
                    setSelectedItemForDetails(null);
                    handleOpenReserveModal(item);
                  }}
                  className="w-full py-4 bg-[#FAF8F5] border border-[#D4AF37]/35 text-[#0F2C59] rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:bg-[#FFFFFF] hover:border-[#D4AF37] cursor-pointer transition-all active:scale-95 flex items-center justify-center gap-2"
                >
                  <Gift size={14} className="text-[#A88334]" />
                  Apenas Reservar
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* RESERVATION DIALOG MODAL */}
      <AnimatePresence>
        {isReserveModalOpen && selectedItemForReserve && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[2000] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-[#FFFFFF] rounded-[2.5rem] p-8 md:p-10 max-w-sm w-full shadow-2xl relative border border-[#D4AF37]/30"
            >
              <button 
                onClick={() => setIsReserveModalOpen(false)}
                className="absolute top-6 right-6 p-2 rounded-full hover:bg-[#FAF8F5] transition-all text-[#0F2C59]/50 hover:text-[#0F2C59] outline-none cursor-pointer"
              >
                <X size={20} />
              </button>
              
              <div className="w-12 h-12 rounded-2xl bg-[#FAF8F5] text-[#A88334] flex items-center justify-center mb-6 border border-[#D4AF37]/35">
                <Gift size={24} />
              </div>
              
              <h3 className="font-serif text-xl text-[#0F2C59] mb-2">
                Quero Reservar
              </h3>
              <p className="text-xs text-[#0F2C59]/65 leading-relaxed mb-6">
                Insira seu nome abaixo para reservar <strong className="text-[#0F2C59] font-bold">{selectedItemForReserve.product_name}</strong>. Isso evita duplicidades e ajuda na organização do anfitrião.
              </p>
              
              <form onSubmit={handleConfirmReserve} className="space-y-6">
                <div className="space-y-2">
                  <label className="block text-[9px] font-bold uppercase tracking-widest text-[#A88334] pl-1">Seu Nome Completo</label>
                  <input 
                    type="text"
                    required
                    value={reserveName}
                    onChange={(e) => setReserveName(e.target.value)}
                    placeholder="Ex: Maria Souza"
                    className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 focus:border-[#0F2C59] focus:bg-[#FFFFFF] rounded-2xl px-5 py-4 text-sm font-medium text-[#0F2C59] outline-none transition-all placeholder:text-[#0F2C59]/35 shadow-inner"
                    autoFocus
                  />
                </div>
                
                <button
                  type="submit"
                  disabled={isSubmittingReserve || !reserveName.trim()}
                  className="w-full py-4 bg-[#0F2C59] text-[#FFFFFF] rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:bg-[#0F2C59]/90 disabled:bg-[#FAF8F5] disabled:text-[#0F2C59]/35 transition-all flex items-center justify-center gap-2 shadow-md shadow-[#0F2C59]/20 cursor-pointer active:scale-95 border border-[#D4AF37]/30"
                >
                  {isSubmittingReserve ? (
                    <Loader2 size={14} className="animate-spin text-[#D4AF37]" />
                  ) : (
                    <>
                      <CheckCircle size={14} className="text-[#D4AF37]" />
                      Confirmar Reserva
                    </>
                  )}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
