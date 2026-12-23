import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, ShoppingCart, Trash2, Plus, Minus, Tag, ChevronLeft, ChevronRight, Package, Clock } from 'lucide-react';
import { CartItem, CompanyId } from '../types';
import { formatCurrency } from '../lib/currencyUtils';
import { ImageWithFallback } from './ImageWithFallback';
import { themes, getTheme } from '../lib/theme';
import { getCoupons } from '../services/firebaseService';
import { appToast } from './AppDialogProvider';
import { OFFICIAL_COMPANY_ID } from '../config/company';
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  getAddonChargeModeLabel,
} from '../utils/addons';
import { resolveProductUnitPriceForQty } from '../utils/wholesalePricing';
import { calculateOrderProductionLeadTime } from '../utils/productionLeadTime';
import {
  getServiceGroupQuantity,
  isServiceProduct,
  summarizeServiceGroupQuantities,
} from '../utils/serviceOrders';
import { NumericInput } from "./ui/NumericInput";

interface CartSidebarProps {
  cart: CartItem[];
  onClose: () => void;
  onRemove: (id: string) => void;
  onUpdateQty: (id: string, delta: number) => void;
  onSetQty: (id: string, quantity: number) => void;
  isCheckoutLoading?: boolean;
  companyId: CompanyId;
}

const QtyInput: React.FC<{ value: number; onChange: (val: number) => void; theme: any }> = ({ value, onChange, theme }) => {
  const [localValue, setLocalValue] = useState(value.toString());

  // Update local value when prop changes (external updates)
  React.useEffect(() => {
    setLocalValue(value.toString());
  }, [value]);

  return (
    <NumericInput 
      min="1"
      value={localValue}
      onChange={(e) => {
        setLocalValue(e.target.value);
        const val = parseInt(e.target.value);
        if (!isNaN(val)) {
          onChange(val);
        }
      }}
      onBlur={() => {
        // If empty or invalid on blur, reset to current quantity
        if (localValue === '' || isNaN(parseInt(localValue))) {
          setLocalValue(value.toString());
        }
      }}
      className={`text-xs font-number font-medium w-8 text-center bg-transparent border-none outline-none ${theme.textPrimary} [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
    />
  );
};

export const CartSidebar: React.FC<CartSidebarProps> = ({
  cart,
  onClose,
  onRemove,
  onUpdateQty,
  onSetQty,
  isCheckoutLoading,
  companyId
}) => {
  const navigate = useNavigate();
  const effectiveCompanyId = OFFICIAL_COMPANY_ID;
  const theme = getTheme(effectiveCompanyId);

  const [coupon, setCoupon] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any | null>(null);
  const [couponsList, setCouponsList] = useState<any[]>([]);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  useEffect(() => {
    const loadCoupons = async () => {
      try {
        const data = await getCoupons(companyId);
        setCouponsList(data);
      } catch (err) {
        console.error("Erro ao carregar cupons:", err);
      }
    };
    loadCoupons();
  }, [companyId]);

  const subtotal = computeOrderSubtotalFromItems(cart);

  const discountAmount = useMemo(() => {
    if (!appliedCoupon) return 0;
    const nonExcludedSubtotal = cart.reduce((sum, item) => {
      const isExcluded = appliedCoupon.excludedProducts?.includes(item.id);
      return sum + (isExcluded ? 0 : computeOrderItemTotals(item).totalItem);
    }, 0);

    if (appliedCoupon.discountType === 'percentage') {
      return nonExcludedSubtotal * (appliedCoupon.discountValue / 100);
    } else {
      return Math.min(appliedCoupon.discountValue, nonExcludedSubtotal);
    }
  }, [appliedCoupon, subtotal, cart]);

  const total = Math.max(0, subtotal - discountAmount);
  const cartLeadTime = useMemo(() => calculateOrderProductionLeadTime(cart), [cart]);


  const applyCoupon = () => {
    setCouponError(null);
    const code = coupon.trim().toUpperCase();
    if (!code) {
      setAppliedCoupon(null);
      return;
    }

    // Check database coupons
    const realCoupon = couponsList.find(c => c.code?.toUpperCase() === code);
    if (!realCoupon) {
      setAppliedCoupon(null);
      setCouponError('Cupom inválido');
      return;
    }

    // Validate status
    if (realCoupon.status !== "active") {
      setAppliedCoupon(null);
      setCouponError('Este cupom não está ativo.');
      return;
    }

    // Validate dates
    const today = new Date().toISOString().split('T')[0];
    if (realCoupon.startDate && realCoupon.startDate > today) {
      setAppliedCoupon(null);
      setCouponError('Este cupom ainda não é válido.');
      return;
    }
    if (realCoupon.endDate && realCoupon.endDate < today) {
      setAppliedCoupon(null);
      setCouponError('Este cupom já expirou.');
      return;
    }

    // Validate uses count
    if (realCoupon.maxUses && realCoupon.usesCount >= realCoupon.maxUses) {
      setAppliedCoupon(null);
      setCouponError('Este cupom já atingiu o limite de usos.');
      return;
    }

    // Validate minOrderValue
    if (realCoupon.minOrderValue && subtotal < realCoupon.minOrderValue) {
      setAppliedCoupon(null);
      setCouponError(`Valor mínimo de compra para este cupom é ${formatCurrency(realCoupon.minOrderValue)}.`);
      return;
    }

    // Validate product restrictions
    if (realCoupon.scope === "products" && realCoupon.appliedProducts?.length > 0) {
      const hasMatchingProduct = cart.some(item => realCoupon.appliedProducts.includes(item.id));
      if (!hasMatchingProduct) {
        setAppliedCoupon(null);
        setCouponError('Este cupom não se aplica aos itens selecionados.');
        return;
      }
    }

    // Validate category restrictions
    if (realCoupon.scope === "categories" && realCoupon.appliedCategories?.length > 0) {
      const hasMatchingCategory = cart.some(item => realCoupon.appliedCategories?.includes(item.category || ""));
      if (!hasMatchingCategory) {
        setAppliedCoupon(null);
        setCouponError('Este cupom não se aplica a nenhum item desta categoria.');
        return;
      }
    }

    // All validation passed
    setAppliedCoupon(realCoupon);
  };

  const handleProceedToCheckout = () => {
    if (!cart || cart.length === 0) return;

    try {
      const preservedItems = cart.map(item => ({
        ...item,
        companyId: OFFICIAL_COMPANY_ID,
        company: OFFICIAL_COMPANY_ID,
        atelier: OFFICIAL_COMPANY_ID
      }));

      const couponCode = appliedCoupon?.code || (coupon.trim() ? coupon.trim().toUpperCase() : undefined);

      // 2. Montar o payload completo para o sessionStorage
      const payload = {
        items: preservedItems,
        companyId: OFFICIAL_COMPANY_ID,
        company: OFFICIAL_COMPANY_ID,
        atelier: OFFICIAL_COMPANY_ID,
        coupon: couponCode,
        couponCode: couponCode,
        cupom: couponCode,
        discount: discountAmount,
        appliedCoupon: appliedCoupon || null
      };

      // 3. Salvar no sessionStorage
      sessionStorage.setItem('pending_checkout_cart', JSON.stringify(payload));

      // 4. Fechar o painel lateral do carrinho
      onClose();

      // 5. Navegação interna via React Router para /checkout?mode=new
      navigate('/checkout?mode=new');
    } catch (err) {
      console.error('Falha ao preparar novo checkout via sessionStorage:', err);
      appToast('Não foi possível carregar o checkout no momento. Tente novamente.', 'error');
    }
  };

  return (
    <>
      <motion.div
        key="cart-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[1900]"
      />
      <motion.aside
        key="cart-drawer"
        initial={{ x: '100%' }}
        animate={{ 
          x: 0,
          width: isCollapsed ? '70px' : (window.innerWidth < 640 ? '100%' : '380px')
        }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className={`fixed right-0 top-0 h-[100dvh] ${theme.bg} ${theme.textPrimary} backdrop-blur-2xl border-l ${theme.borderLine} z-[2000] shadow-[0_0_80px_rgba(0,0,0,0.1)] flex flex-col overflow-hidden`}
      >
        <div className={`p-6 border-b ${theme.borderLine} flex items-center ${theme.cardBg} ${isCollapsed ? 'flex-col justify-center gap-6 px-2' : 'justify-between'}`}>
          {!isCollapsed ? (
            <>
              <h2 className="whitespace-nowrap font-mea-culpa text-[clamp(1.5rem,3vw,2rem)] text-[#0F2C59] leading-none">
                Meu Carrinho
              </h2>
              <div className="flex items-center gap-2">
                <button 
                  onClick={() => setIsCollapsed(true)} 
                  className={`p-2 rounded-full transition-all ${theme.btnSecondary}`}
                  title="Recuar"
                >
                  <ChevronRight size={20} />
                </button>
                <button onClick={onClose} className={`p-2 rounded-full transition-all ${theme.btnSecondary}`}>
                  <X size={20} />
                </button>
              </div>
            </>
          ) : (
            <>
              <button onClick={onClose} className={`p-2 rounded-full transition-all ${theme.btnSecondary}`}>
                <X size={20} />
              </button>
              <button 
                onClick={() => setIsCollapsed(false)} 
                className={`p-2 rounded-full transition-all ${theme.btnSecondary}`}
                title="Expandir"
              >
                <ChevronLeft size={20} />
              </button>
              <div className="relative">
                <ShoppingCart size={24} className={theme.textPrimary} />
                {cart.length > 0 && (
                  <span className={`absolute -top-2 -right-2 bg-rose-500 text-white text-[9px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 ${theme.bg === 'bg-[#FFFFFF]' ? 'border-white' : 'border-slate-900'}`}>
                    {cart.reduce((sum, i) => sum + i.quantity, 0)}
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        <div className={`flex-1 overflow-y-auto overscroll-none p-4 md:p-6 space-y-4 scrollbar-hide ${isCollapsed ? 'items-center' : ''}`}>
          {cart.length > 0 ? (
            cart.map((item, index) => (
              <motion.div 
                key={`${item.id}-${index}`}
                layout
                className={`flex items-start gap-4 p-4 ${theme.cardBg} border ${theme.borderLine} rounded-xl hover:shadow-sm transition-all`}
              >
                  <div className={`w-20 h-20 ${theme.searchBg} rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center relative`}>
                        <ImageWithFallback src={item.image || ''} alt={item.product_name} className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 flex flex-col gap-2">
                       <div className="flex justify-between items-start">
                         <h3 className={`font-tahoma ${theme.textPrimary} text-sm uppercase tracking-tight line-clamp-1`}>{item.product_name}</h3>
                         <button onClick={() => onRemove(item.id)} className={`${theme.textMuted} hover:text-rose-500 transition-colors`}>
                           <Trash2 size={16} />
                         </button>
                       </div>
                       
                       {/* Render Selections */}
                       {(isServiceProduct(item) || item.selectedVariation || (item.selectedVariationDetails && item.selectedVariationDetails.length > 0) || item.appliedWholesaleTierLabel || (item.personalizationList && item.personalizationList.length > 0) || (item.selectedAddons && item.selectedAddons.length > 0) || item.personalizationValues) && (
                         <div className={`text-[10px] ${theme.textSecondary} space-y-1 opacity-90 leading-normal border-t ${theme.borderLine} pt-1.5 mt-1.5`}>
                           {isServiceProduct(item) && (
                             <div className="space-y-1 rounded-lg bg-[#FCF9F3] border border-[#D4AF37]/40 p-2 text-[#0F2C59]">
                               <p className="font-bold text-[9.5px] uppercase tracking-wider text-[#0F2C59]">
                                 Serviço · Produto fornecido pelo cliente
                               </p>
                               {(item.customerSuppliedProductName || item.customerSuppliedProductDescription) && (
                                 <p className="text-[10px] text-[#1B2537]">
                                   <span className="font-semibold">Item do cliente:</span>{' '}
                                   {item.customerSuppliedProductName || 'Não informado'}
                                   {item.customerSuppliedProductDescription ? ` — ${item.customerSuppliedProductDescription}` : ''}
                                 </p>
                               )}
                               {item.servicePersonalizationGroups && item.servicePersonalizationGroups.length > 0 && (() => {
                                 const div = summarizeServiceGroupQuantities(item.servicePersonalizationGroups, item.quantity);
                                 return (
                                   <div className="space-y-0.5 pt-0.5">
                                     {item.servicePersonalizationGroups.map((g, gIdx) => (
                                       <p key={g.id || gIdx} className="text-[10px] text-[#1B2537]">
                                         <span className="font-semibold text-[#0F2C59]">
                                           {g.title || `Grupo ${gIdx + 1}`}
                                         </span>{' '}
                                         ({getServiceGroupQuantity(g)} un.)
                                         {g.collectiveText ? ` · "${g.collectiveText}"` : ''}
                                       </p>
                                     ))}
                                     {div.hasDivergence && (
                                       <p className="text-[9.5px] font-semibold text-amber-700">
                                         {div.message}
                                       </p>
                                     )}
                                   </div>
                                 );
                               })()}
                             </div>
                           )}
                           {item.appliedWholesaleTierLabel && (
                             <p className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[9px] uppercase tracking-wider">
                               Faixa: {item.appliedWholesaleTierLabel}
                             </p>
                           )}
                           {item.personalizationList && item.personalizationList.length > 0 && (
                             <p className="font-semibold text-[#0F2C59]">
                               Personalizações: <span className="font-normal">{item.personalizationList.length} / {item.quantity} preenchidas</span>
                             </p>
                           )}
                           {item.selectedVariationDetails && item.selectedVariationDetails.length > 0 ? (
                             <div className="space-y-0.5">
                               {item.selectedVariationDetails.map((d, dIdx) => (
                                 <p key={d.variationId || dIdx} className="font-semibold text-slate-800">
                                   {d.variationName}{d.unit ? ` (${d.unit})` : ''}:{' '}
                                   <span className="font-normal">
                                     {d.optionName}
                                     {d.description ? ` · ${d.description}` : ''}
                                   </span>
                                 </p>
                               ))}
                             </div>
                           ) : item.selectedVariation ? (
                             <p className="font-semibold text-slate-800">Variação: <span className="font-normal">{item.selectedVariation}</span></p>
                           ) : null}
                           
                           {item.selectedAddons && item.selectedAddons.length > 0 && (() => {
                             const itemTotals = computeOrderItemTotals(item);
                             if (itemTotals.selectedAddons.length === 0) {
                               return (
                                 <p className="font-semibold text-slate-800">
                                   Adicionais: <span className="font-normal">+{item.selectedAddons.length} selecionado(s)</span>
                                 </p>
                               );
                             }
                             return (
                               <div className="space-y-0.5">
                                 <p className="font-semibold text-slate-800">Adicionais:</p>
                                 {itemTotals.selectedAddons.map((addon) => (
                                   <p key={addon.addonId} className="text-[10px] text-slate-700 flex items-center justify-between gap-2">
                                     <span className="truncate">
                                       + {addon.quantity > 1 ? `${addon.quantity}x ` : ''}{addon.name} ({getAddonChargeModeLabel(addon.chargeMode, true)})
                                     </span>
                                     <span className="font-semibold shrink-0">{formatCurrency(addon.totalPrice)}</span>
                                   </p>
                                 ))}
                               </div>
                             );
                           })()}

                           {item.personalizationValues && Object.keys(item.personalizationValues).length > 0 && (
                             <div className="space-y-1">
                               <p className="font-bold text-rose-500 uppercase tracking-wider text-[8px]">Personalização:</p>
                               {item.personalizationSettings?.map((setting) => {
                                 const val = item.personalizationValues?.[setting.id];
                                 if (!val) return null;

                                 if (setting.type === 'image') {
                                   const imgUrls = val.split(',').filter(Boolean);
                                   if (imgUrls.length === 0) return null;
                                   return (
                                     <div key={setting.id} className="flex items-center gap-1.5 mt-0.5">
                                       <span className="font-semibold">{setting.label}:</span>
                                       <div className="flex gap-1">
                                         {imgUrls.map((url, uIdx) => (
                                           <a 
                                             key={uIdx} 
                                             href={url} 
                                             target="_blank" 
                                             referrerPolicy="no-referrer"
                                             rel="noreferrer" 
                                             className="w-5 h-5 rounded border border-black/10 overflow-hidden block hover:scale-105 transition-transform"
                                           >
                                             <img src={url} alt="Ref" className="w-full h-full object-cover" />
                                           </a>
                                         ))}
                                       </div>
                                     </div>
                                   );
                                 }

                                 return (
                                   <p key={setting.id} className="text-[10px] text-slate-700">
                                     <span className="font-semibold">{setting.label}:</span> {val}
                                   </p>
                                 );
                               })}

                               {/* Fallback in case settings are missing but values exist */}
                               {!item.personalizationSettings && Object.entries(item.personalizationValues).map(([k, v]) => (
                                 <p key={k} className="text-[10px] text-slate-700">
                                   <span className="font-semibold">{k}:</span> {v}
                                 </p>
                               ))}
                             </div>
                           )}
                         </div>
                       )}

                       <div className="flex justify-between items-center mt-auto gap-2 pt-1">
                         <div className={`flex items-center gap-2 ${theme.searchBg} p-1 rounded-lg border ${theme.borderLine} ${theme.textPrimary}`}>
                           <button onClick={() => onUpdateQty(item.id, -1)} className={`p-1 ${theme.textSecondary} cursor-pointer`} aria-label="Diminuir quantidade"><Minus size={12} /></button>
                           <QtyInput value={item.quantity} onChange={(val) => onSetQty(item.id, val)} theme={theme} />
                           <button onClick={() => onUpdateQty(item.id, 1)} className={`p-1 ${theme.textSecondary} cursor-pointer`} aria-label="Aumentar quantidade"><Plus size={12} /></button>
                         </div>
                         <div className="text-right">
                           <p className="text-[10px] text-[#1B2537]/55 tabular-nums leading-tight">
                             {formatCurrency(computeOrderItemTotals(item).baseUnitPrice)}/un.
                           </p>
                           <span className="text-sm text-[#0F2C59] font-poppins font-bold tabular-nums">
                             {formatCurrency(computeOrderItemTotals(item).totalItem)}
                           </span>
                         </div>
                       </div>
                  </div>
              </motion.div>
            ))
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center text-gray-500 gap-4">
              <ShoppingCart size={isCollapsed ? 30 : 60} className="opacity-10" />
              {!isCollapsed && <p className="text-sm">Seu carrinho está vazio</p>}
            </div>
          )}
        </div>

        {cart.length > 0 && (
          <div className={`p-6 border-t ${theme.borderLine} ${theme.cardBg} flex flex-col items-center ${isCollapsed ? 'gap-4' : 'space-y-6'}`}>
            {!isCollapsed ? (
              <>
                {cart.some(item => resolveProductUnitPriceForQty(item, item.quantity).isWholesaleTierApplied || Boolean(item.appliedWholesaleTierLabel)) && (
                   <div className="w-full bg-amber-50 border border-amber-200 rounded-xl p-3 text-[9px] text-amber-900 text-center uppercase tracking-widest leading-relaxed">
                     <span className="font-black text-amber-600">ATACADO ATIVADO:</span> Itens com faixa de atacado atingida estão com preço diferenciado.
                   </div>
                )}

                <div className="flex gap-2 w-full">
                  <div className="relative flex-1">
                    <Tag className={`absolute left-4 top-1/2 -translate-y-1/2 ${theme.textMuted}`} size={14} />
                    <input 
                      type="text" 
                      placeholder="CUPOM"
                      value={coupon}
                      onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                      className={`w-full pl-10 pr-4 py-3 bg-transparent border ${theme.borderLine} ${theme.textPrimary} rounded-xl text-xs ${theme.inputPlaceholder} outline-none transition-colors uppercase tracking-widest`}
                    />
                  </div>
                  <button 
                    onClick={applyCoupon}
                    className={`px-6 border rounded-xl text-[9px] uppercase font-bold tracking-widest transition-all ${theme.btnSecondary}`}
                  >
                    Aplicar
                  </button>
                </div>

                {couponError && (
                  <div className="w-full text-center py-2 px-3 text-[10px] uppercase tracking-wider font-bold text-red-500 animate-pulse">
                    {couponError}
                  </div>
                )}

                {appliedCoupon && (
                  <div className={`w-full ${theme.specialBg} ${theme.specialBorder} ${theme.specialText} border text-[9px] font-black py-3 rounded-xl text-center uppercase tracking-widest flex items-center justify-center gap-2`}>
                    <span className={`w-1.5 h-1.5 rounded-full bg-current animate-pulse`} /> {appliedCoupon.discountType === 'percentage' ? `${appliedCoupon.discountValue}% OFF APLICADO` : `${formatCurrency(appliedCoupon.discountValue)} OFF APLICADO`}
                  </div>
                )}

                <div className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FCF9F3] border border-[#E8DEC9] text-[11px] text-[#0F2C59]">
                  <Clock size={13} className="text-[#A88334] shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <p className="font-semibold">
                      {cartLeadTime.isPending
                        ? cartLeadTime.label
                        : `Prazo de produção: ${cartLeadTime.label}`}
                    </p>
                    <p className="text-[10px] text-[#1B2537]/60">
                      {cartLeadTime.isPending
                        ? 'Prazo final confirmado pela equipe antes da produção.'
                        : 'Contagem iniciada após confirmação do pagamento.'}
                    </p>
                  </div>
                </div>

                <div className="flex justify-between items-end w-full pt-1 text-[#0F2C59]">
                  <span className="text-xs font-poppins font-semibold mb-1">Subtotal estimado</span>
                  <span className="font-poppins font-bold text-2xl tabular-nums">
                    {formatCurrency(total)}
                  </span>
                </div>

                <button 
                  onClick={handleProceedToCheckout}
                  disabled={isCheckoutLoading}
                  className="w-full py-4 rounded-xl font-poppins font-semibold tracking-wide text-xs transition-colors bg-[#0F2C59] hover:bg-[#163B74] text-[#FAF8F5] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isCheckoutLoading ? 'Processando...' : 'Finalizar pedido'}
                </button>
              </>
            ) : (
              <div className="flex flex-col items-center gap-4">
                <div className={`text-[10px] font-bold ${theme.textPrimary} opacity-60 uppercase vertical-text`}>TOTAL</div>
                <div className={`${theme.textPrimary} font-mono font-bold text-xs`}>
                  {total >= 1000 ? `R$ ${(total / 1000).toFixed(1).replace('.', ',')} mil` : formatCurrency(total)}
                </div>
                <button 
                  onClick={handleProceedToCheckout}
                  disabled={isCheckoutLoading}
                  className={`w-12 h-12 ${theme.btnPrimary} rounded-full flex items-center justify-center shadow-lg hover:scale-110 active:scale-90 transition-all disabled:opacity-50`}
                  title="Finalizar"
                >
                  {isCheckoutLoading ? '...' : <ChevronRight size={20} />}
                </button>
              </div>
            )}
          </div>
        )}
      </motion.aside>
    </>
  );
};
