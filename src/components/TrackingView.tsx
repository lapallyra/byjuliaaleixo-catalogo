import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Package, Search, CheckCircle, Clock, Check } from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';

export const TrackingView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [order, setOrder] = useState<any>(null);
  const [error, setError] = useState('');

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get('code');
    if (codeParam) {
      setCode(codeParam.trim().toUpperCase());
      doSearch(codeParam.trim().toUpperCase());
    }
  }, []);

  const doSearch = async (searchCode: string) => {
    if (!searchCode) return;
    setLoading(true);
    setError('');
    setOrder(null);

    try {
      const q = query(
        collection(db, 'orders'),
        where('code', '==', searchCode)
      );
      const snapshot = await getDocs(q);

      if (snapshot.empty) {
        setError('Pedido não encontrado. Verifique o código e tente novamente.');
      } else {
        setOrder(snapshot.docs[0].data());
      }
    } catch (err) {
      console.error(err);
      setError('Erro ao buscar o pedido.');
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    doSearch(code.trim().toUpperCase());
  };

  const getTimelineStage = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'delivered' || s === 'fully_paid') return 7;
    if (s === 'delivery' || s === 'enviado' || s === 'à caminho' || s === 'a caminho') return 6;
    if (s === 'waiting_delivery_release' || s === 'aguardando liberação de entrega') return 5;
    if (s === 'ready' || s === 'finalização') return 4;
    if (s === 'assembly' || s === 'personalização') return 3;
    if (s === 'production') return 2;
    if (s === 'waiting_production' || s === 'approval' || s === 'pagamento aprovado' || s === 'waiting_deposit' || s === 'sinal') return 1;
    return 0; // pending, quote, recebido
  };

  const stages = [
    "Pedido recebido",
    "Pagamento aprovado",
    "Em produção",
    "Personalização",
    "Pronto",
    "Aguardando Liberação de Entrega",
    "A caminho",
    "Entregue"
  ];

  return (
    <div className="min-h-screen bg-[#FDFCFA] flex flex-col items-center justify-center p-3 sm:p-6 md:p-8 overflow-x-clip">
       <div className="w-full max-w-xl bg-white p-5 sm:p-10 rounded-3xl border border-[#E8DFC8]/60 shadow-xs text-center">
         <div className="w-16 h-16 bg-[#FAF9F6] text-[#D48C8C] rounded-2xl flex items-center justify-center mx-auto mb-6">
           <Package size={28} />
         </div>
         <h1 className="whitespace-nowrap text-[clamp(1.15rem,4.5vw,1.25rem)] font-bold text-[#4A4444] mb-2">Acompanhe seu Pedido</h1>
         <p className="text-[10px] text-[#A09898] font-medium uppercase tracking-widest mb-6 sm:mb-8">Digite o código recebido no momento da compra</p>

         <form onSubmit={handleSearch} className="mb-8 sm:mb-10">
            <div className="relative">
              <input
                 type="text"
                 value={code}
                 onChange={e => setCode(e.target.value)}
                 placeholder="CÓDIGO DO PEDIDO"
                 className="w-full bg-[#FAF9F6] border border-[#F0E6D2] rounded-xl py-3.5 sm:py-4 pl-4 sm:pl-6 pr-12 text-xs sm:text-sm font-bold uppercase tracking-widest outline-none focus:border-[#D48C8C] transition-colors placeholder:text-[#D1CACA]"
              />
              <button disabled={loading} type="submit" className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-[#D48C8C] text-white rounded-lg hover:bg-[#C07B7B] transition-colors disabled:opacity-50">
                <Search size={16} />
              </button>
            </div>
         </form>

         {error && (
            <p className="text-[10px] font-bold uppercase tracking-widest text-red-500 mb-6">{error}</p>
         )}

         {order && (
            <div className="text-left bg-[#FAF9F6] rounded-2xl p-4 sm:p-6 border border-[#F0E6D2]">
               <h3 className="text-sm font-bold text-[#4A4444] mb-1">Pedido {order.code}</h3>
               <p className="text-[10px] font-bold text-[#A09898] uppercase tracking-widest mb-6 sm:mb-8">Olá, {(order.customerName || 'Cliente').split(' ')[0]}!</p>

               {order.status === 'waiting_delivery_release' && order.remainingPaymentUrl && (
                 <div className="mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                   <p className="text-xs font-bold text-amber-900">
                     Seu pedido está pronto! Quite o valor restante para liberar a entrega.
                   </p>
                   <a
                     href={order.remainingPaymentUrl}
                     className="inline-block px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-bold uppercase tracking-wider"
                   >
                     Pagar Valor Restante
                   </a>
                 </div>
               )}

               <div className="space-y-6 relative overflow-hidden pb-4">
                 {stages.map((stage, idx) => {
                   const currStage = getTimelineStage(order.status);
                   const isCompleted = idx < currStage;
                   const isCurrent = idx === currStage;

                   return (
                     <div key={idx} className="flex items-start gap-4 relative">
                        {idx !== stages.length - 1 && (
                          <div className={`absolute left-[11px] top-6 bottom-[-30px] w-[2px] ${isCompleted ? 'bg-[#D48C8C]' : 'bg-[#E5DFD3]'}`} />
                        )}
                        <div className={`w-6 h-6 rounded-full flex items-center justify-center z-10 relative flex-shrink-0 ${isCompleted ? 'bg-[#D48C8C] text-white' : isCurrent ? 'bg-white border-2 border-[#D48C8C] text-[#D48C8C]' : 'bg-white border-2 border-[#E5DFD3] text-[#E5DFD3]'}`}>
                          {isCompleted ? <Check size={12} strokeWidth={4} /> : isCurrent ? <Clock size={12} strokeWidth={3} /> : null}
                        </div>
                        <span className={`text-[11px] font-bold uppercase tracking-widest leading-none pt-1 ${isCompleted || isCurrent ? 'text-[#4A4444]' : 'text-[#A09898]'}`}>
                          {stage}
                        </span>
                     </div>
                   );
                 })}
               </div>
            </div>
         )}
       </div>
    </div>
  );
};
