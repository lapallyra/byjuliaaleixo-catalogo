import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  Minus, 
  Plus, 
  Heart, 
  Gift, 
  ShoppingCart, 
  ChevronLeft, 
  ChevronRight,
  Check,
  Upload,
  Loader2,
  Sparkles
} from 'lucide-react';
import { Product, CompanyId, Variation } from '../types';
import { getTheme } from '../lib/theme';
import { ImageWithFallback } from './ImageWithFallback';
import { getAddons } from '../services/firebaseService';
import { cleanOptionName, extractPriceFromOption } from '../utils/priceUtils';
import { uploadImage, compressImage } from '../services/firebaseStorageService';
import { OrderItemAddonsSelector } from './OrderItemAddonsSelector';
import {
  computeOrderItemTotals,
  getLinkedAddonsForProduct,
  normalizeSelectedAddonsForItem,
} from '../utils/addons';
import type { CheckoutAddon, SelectedOrderAddon } from '../types';
import { hydrateProductGallery, isValidProductImageUrl } from '../utils/productPricing';
import { WholesaleTiersTable } from './WholesaleTiersTable';
import {
  getProductMinPurchaseQty,
  isWholesaleEnabledForProduct,
  isWholesaleOnlyProduct,
  resolveProductUnitPriceForQty,
} from '../utils/wholesalePricing';

interface ProductDetailPageProps {
  product: Product;
  onClose: () => void;
  onAddToCart: (product: Product, quantity: number) => void;
  onAddToGiftList?: (product: Product) => void;
  allProducts: Product[];
  companyId: CompanyId;
  isExclusive?: boolean;
  campaignYear?: number | string;
}

export const ProductDetailPage: React.FC<ProductDetailPageProps> = ({
  product,
  onClose,
  onAddToCart,
  onAddToGiftList,
  companyId,
  isExclusive = false,
  campaignYear
}) => {
  const theme = getTheme(companyId);

  const [quantity, setQuantity] = useState(1);
  const [selectedVariations, setSelectedVariations] = useState<Record<string, string>>({});
  const [imageIndex, setImageIndex] = useState(0);
  const [isWholesaleActive, setIsWholesaleActive] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);

  // Custom personalization states
  const [personalizationValues, setPersonalizationValues] = useState<Record<string, string>>({});
  const [uploadingFieldId, setUploadingFieldId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Addons states
  const [availableAddons, setAvailableAddons] = useState<CheckoutAddon[]>([]);
  const [selectedAddons, setSelectedAddons] = useState<SelectedOrderAddon[]>([]);

  useEffect(() => {
    let active = true;
    const fetchAddons = async () => {
      const addons = await getAddons(companyId);
      if (!active) return;
      setAvailableAddons(getLinkedAddonsForProduct(product, addons as CheckoutAddon[], { onlyActive: true }));
    };
    fetchAddons();
    return () => { active = false; };
  }, [companyId, product]);

  const variationImages = (product.variations || [])
    .flatMap(v => v.options || [])
    .map(opt => opt.image)
    .filter(isValidProductImageUrl) as string[];

  const hydratedGallery = hydrateProductGallery(product);
  const productImages = [
    hydratedGallery.mainImage,
    ...hydratedGallery.detailImages,
    ...variationImages,
  ].filter(Boolean) as string[];

  const images = productImages.filter((img, index, self) => self.indexOf(img) === index);

  const hasWholesale = isWholesaleEnabledForProduct(product);
  const wholesaleOnly = isWholesaleOnlyProduct(product);
  const minPurchaseQty = getProductMinPurchaseQty(product);

  useEffect(() => {
    // Reset states when product changes
    const nextMinQty = getProductMinPurchaseQty(product);
    setQuantity(nextMinQty);
    setSelectedVariations({});
    setImageIndex(0);
    setIsWholesaleActive(isWholesaleOnlyProduct(product));
    try {
      const savedFavs = JSON.parse(localStorage.getItem('unified_favorites_v2') || '[]');
      setIsFavorite(savedFavs.some((f: any) => f.id === product.id));
    } catch {
      setIsFavorite(false);
    }
    setPersonalizationValues({});
    setSelectedAddons([]);
    setUploadError(null);
    
    if (product.variations && product.variations.length > 0) {
      const initial: Record<string, string> = {};
      product.variations.forEach(v => {
        if (v.options && v.options.length > 0) {
          initial[v.name] = v.options[0].name;
        }
      });
      setSelectedVariations(initial);
    }
    
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [product]);

  const handleQuantityChange = (val: number) => {
    const safeVal = Number.isFinite(val) ? Math.floor(val) : minPurchaseQty;
    if (safeVal < minPurchaseQty) {
      setQuantity(minPurchaseQty);
      return;
    }
    setQuantity(safeVal);
  };

  const nextImage = () => setImageIndex((prev) => (prev + 1) % images.length);
  const prevImage = () => setImageIndex((prev) => (prev - 1 + images.length) % images.length);

  // Price calculations (progressive wholesale tiers or retail price)
  const resolvedPricing = resolveProductUnitPriceForQty(product, quantity);
  let currentPrice = resolvedPricing.unitPrice;
  const isTierWholesaleApplied = resolvedPricing.isWholesaleTierApplied;
  
  // Add variation price if selected
  Object.entries(selectedVariations).forEach(([varName, optName]) => {
    const variation = product.variations?.find(v => v.name === varName);
    const option = variation?.options.find(o => o.name === optName);
    if (option && option.price) {
      currentPrice += option.price;
    }
  });

  // Add personalization embedded prices if any
  Object.values(personalizationValues).forEach(val => {
    currentPrice += extractPriceFromOption(val);
  });

  const baseUnitPrice = currentPrice;
  const normalizedSelectedAddons = normalizeSelectedAddonsForItem(selectedAddons, quantity);
  const addonsTotal = normalizedSelectedAddons.reduce((sum, a) => sum + a.totalPrice, 0);
  const subtotalWithAddons = baseUnitPrice * quantity + addonsTotal;

  const originalPrice = product.original_price;

  return (
    <div className="w-full bg-[#FAF8F5] min-h-screen text-[#1B2537] pb-20 font-sans pt-5 sm:pt-6">
      <div className="w-full px-2 sm:px-3 flex flex-col lg:flex-row gap-6 lg:gap-10 items-start">
        
        {/* BLOCO 01 - LADO ESQUERDO: Imagem 15x15 + Miniaturas */}
        <div className="w-full lg:w-auto shrink-0 flex flex-col items-center space-y-3">
          <div className="w-full max-w-[15rem] aspect-square bg-white rounded-2xl overflow-hidden relative shadow-sm border border-[#E8E2D5] group shrink-0">
            <AnimatePresence mode="wait">
              <motion.div
                key={imageIndex}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3 }}
                className="w-full h-full"
              >
                <ImageWithFallback 
                  src={images[imageIndex]} 
                  alt={product.product_name}
                  className="w-full h-full object-cover"
                  isCritical={true}
                  fetchPriority="high"
                />
              </motion.div>
            </AnimatePresence>

            {images.length > 1 && (
              <>
                <button 
                  type="button"
                  onClick={prevImage}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 backdrop-blur-md rounded-full flex items-center justify-center text-[#0F2C59] opacity-0 group-hover:opacity-100 transition-all hover:bg-white shadow-md cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <button 
                  type="button"
                  onClick={nextImage}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 backdrop-blur-md rounded-full flex items-center justify-center text-[#0F2C59] opacity-0 group-hover:opacity-100 transition-all hover:bg-white shadow-md cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
          </div>

          {/* Miniaturas das outras fotos cadastradas do mesmo produto */}
          {images.length > 1 && (
            <div className="flex flex-wrap gap-2 justify-center max-w-[16rem]">
              {images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setImageIndex(i)}
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer bg-white ${
                    i === imageIndex ? 'border-[#0F2C59] scale-105 shadow-sm' : 'border-[#E8E2D5] opacity-60 hover:opacity-100'
                  }`}
                  aria-label={`Ver foto ${i + 1}`}
                >
                  <ImageWithFallback src={img} alt={`${product.product_name} ${i + 1}`} className="w-full h-full object-cover" isThumbnail={true} />
                </button>
              ))}
            </div>
          )}

          {/* Lista clicável de quantidades e preços de atacado */}
          {hasWholesale && (
            <div className="w-full max-w-[20rem] lg:w-[17.5rem] pt-1">
              <WholesaleTiersTable
                product={product}
                quantity={quantity}
                variant="storefront"
                effectiveUnitPrice={baseUnitPrice}
                addonsTotal={addonsTotal}
                onSelectQuantity={(qty) => handleQuantityChange(qty)}
              />
            </div>
          )}
        </div>

        {/* BLOCO 01 - LADO DIREITO: Detalhes, Ações e Especificações */}
        <div className="w-full flex-1 min-w-0 flex flex-col py-1">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-sans font-bold uppercase tracking-[0.22em] text-[#A88334]">
                {[product.category, product.subcategory, product.productType].filter(Boolean).join(" › ")}
              </span>
              {(isExclusive || product.isExclusive) && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-xs">
                  <Sparkles size={11} className="animate-pulse" />
                  Exclusivo
                </span>
              )}
              {(campaignYear || product.edition_year) && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest bg-[#0F2C59] text-white shadow-xs">
                  Edição {campaignYear || product.edition_year}
                </span>
              )}
            </div>
            
            {/* Badge Atacado / Varejo */}
            {hasWholesale && (
              <span
                className={`px-3 py-1 rounded-full text-[9px] font-sans font-bold uppercase tracking-widest border ${
                  wholesaleOnly
                    ? 'bg-[#0F2C59] border-[#0F2C59] text-[#D4AF37]'
                    : 'bg-[#FCF9F3] border-[#D4AF37]/40 text-[#A88334]'
                }`}
              >
                {wholesaleOnly ? 'Venda no Atacado' : 'Varejo & Atacado'}
              </span>
            )}
          </div>

          <h1 className="whitespace-nowrap overflow-hidden text-ellipsis text-[clamp(1.65rem,2.8vw,2.75rem)] font-serif text-[#0F2C59] mb-4 italic leading-tight">
            {product.product_name}
          </h1>

          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 mb-6">
            <span className="text-3xl font-sans font-bold text-[#0F2C59] tabular-nums">
              R$ {currentPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              <span className="text-sm font-medium text-[#64748B] ml-1">/un.</span>
            </span>
            {originalPrice > currentPrice && (
              <span className="text-lg font-sans text-neutral-300 line-through tabular-nums">
                R$ {originalPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </span>
            )}
            {isTierWholesaleApplied && (
              <div className="flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 rounded-full border border-emerald-100">
                <Check size={12} strokeWidth={3} />
                <span className="text-[10px] font-sans font-bold uppercase tracking-wider">
                  {resolvedPricing.tierLabel || 'Preço Atacado'}
                </span>
              </div>
            )}
          </div>

          <div className="prose prose-sm prose-neutral mb-10 max-w-none">
            <p className="text-neutral-500 leading-relaxed font-sans text-sm md:text-base">
              {product.description}
            </p>
          </div>

          {/* Variações */}
          {product.variations && product.variations.length > 0 && (
            <div className="space-y-6 mb-10 pt-6 border-t border-neutral-100">
              {product.variations.map((v: Variation, vIdx) => (
                <div key={`v-group-${vIdx}`} className="space-y-3">
                  <h4 className={`text-[10px] font-black uppercase tracking-[0.2em] ${theme.textMuted}`}>{v.name}:</h4>
                  <div className="flex flex-wrap gap-2.5">
                    {v.options.map((opt, oIdx) => (
                      <button
                        key={`var-${vIdx}-${oIdx}`}
                        onClick={() => {
                          setSelectedVariations({ ...selectedVariations, [v.name]: opt.name });
                          if (opt.image) {
                            const idx = images.indexOf(opt.image);
                            if (idx > -1) setImageIndex(idx);
                          }
                        }}
                        className={`px-5 py-3 text-xs font-bold rounded-2xl border-2 transition-all duration-150 uppercase tracking-widest ${
                          selectedVariations[v.name] === opt.name 
                            ? `scale-[1.03] shadow-md ${theme.btnPrimary} border-transparent` 
                            : `${theme.btnSecondary}`
                        }`}
                      >
                        {cleanOptionName(opt.name)} {opt.price > 0 ? `(+R$ ${opt.price.toFixed(2).replace('.', ',')})` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Advanced Personalizations */}
          {product.personalizationSettings && product.personalizationSettings.length > 0 && (
            <div className="border-t border-neutral-100 pt-6 space-y-6">
              <h4 className={`text-[10px] font-black uppercase tracking-[0.2em] ${theme.textMuted}`}>Personalização:</h4>
              <div className="space-y-4">
                {product.personalizationSettings.map((field) => (
                  <div key={field.id} className="space-y-2">
                    {field.type !== 'image' && (
                      <label className={`text-[11px] font-bold opacity-60 ${theme.textPrimary} flex items-center gap-1`}>
                        {field.label} {field.isRequired && <span className="text-rose-500">*</span>}
                      </label>
                    )}
                    {field.type === 'text' && (
                      <input 
                        type="text" 
                        placeholder={field.placeholder || ''}
                        maxLength={field.charLimit}
                        value={personalizationValues[field.id] || ''}
                        onChange={(e) => setPersonalizationValues({...personalizationValues, [field.id]: e.target.value})}
                        className={`w-full p-4 rounded-xl border border-black/10 text-sm focus:ring-2 outline-none bg-transparent ${theme.textPrimary}`}
                        style={{ outlineColor: theme.accentColor }}
                      />
                    )}
                    {field.type === 'select' && field.options && (
                      <div className="flex flex-wrap gap-2">
                        {field.options.map((opt, oIdx) => (
                          <button
                            key={oIdx}
                            onClick={() => setPersonalizationValues({...personalizationValues, [field.id]: opt})}
                            className={`px-4 py-2.5 text-[11px] font-bold rounded-xl border-2 transition-all duration-150 uppercase tracking-widest ${
                              personalizationValues[field.id] === opt 
                                ? `scale-[1.03] shadow-md ${theme.btnPrimary} border-transparent` 
                                : `${theme.btnSecondary}`
                            }`}
                          >
                            {cleanOptionName(opt)}
                          </button>
                        ))}
                      </div>
                    )}
                    {field.type === 'image' && (
                      <div className="space-y-3 bg-slate-50/50 p-4 rounded-2xl border border-slate-200 text-left">
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                            Imagens de Referência {field.isRequired && <span className="text-rose-500">*</span>}
                          </span>
                          <p className="text-[10px] text-slate-500 leading-relaxed font-semibold">
                            Adicione até 2 imagens que servirão de inspiração.
                          </p>
                        </div>

                        {((personalizationValues[field.id] || "").split(",").filter(Boolean)).length > 0 && (
                          <div className="flex flex-wrap gap-3 pt-1">
                            {(personalizationValues[field.id] || "").split(",").filter(Boolean).map((imgUrl, imgIdx) => (
                              <div key={imgIdx} className="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 group bg-white shadow-xs">
                                <img src={imgUrl.trim()} alt={`Referência ${imgIdx + 1}`} className="w-full h-full object-cover" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const currentUrls = (personalizationValues[field.id] || "").split(",").filter(Boolean);
                                    const updatedUrls = currentUrls.filter((_, i) => i !== imgIdx);
                                    setPersonalizationValues({
                                      ...personalizationValues,
                                      [field.id]: updatedUrls.join(",")
                                    });
                                  }}
                                  className="absolute top-1 right-1 p-1 bg-red-500 hover:bg-red-600 text-white rounded-lg opacity-90 hover:opacity-100 shadow-sm transition-all flex items-center justify-center"
                                >
                                  <X size={10} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {((personalizationValues[field.id] || "").split(",").filter(Boolean)).length < 2 && (
                          <div className="relative">
                            <input
                              type="file"
                              accept="image/*"
                              id={`ref-upload-page-${field.id}`}
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;

                                const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
                                if (!allowedTypes.includes(file.type)) {
                                  setUploadError("Formato não suportado. PNG, JPG ou WEBP.");
                                  return;
                                }

                                try {
                                  setUploadingFieldId(field.id);
                                  setUploadProgress(0);

                                  const compressedFile = await compressImage(file);
                                  const path = `sales_personalization/ref_${Date.now()}`;
                                  const { promise } = uploadImage(compressedFile, path, (progress) => {
                                    setUploadProgress(Math.round(progress));
                                  });

                                  const url = await promise;
                                  const currentUrls = (personalizationValues[field.id] || "").split(",").filter(Boolean);
                                  const updatedUrls = [...currentUrls, url];
                                  setPersonalizationValues({
                                    ...personalizationValues,
                                    [field.id]: updatedUrls.join(",")
                                  });
                                } catch (err) {
                                  console.error(err);
                                  setUploadError("Erro ao enviar a imagem de referência.");
                                } finally {
                                  setUploadingFieldId(null);
                                  setUploadProgress(0);
                                }
                              }}
                              disabled={uploadingFieldId !== null}
                            />
                            
                            {uploadingFieldId === field.id ? (
                              <div className="flex flex-col items-center justify-center p-6 border border-dashed border-slate-200 bg-white rounded-xl space-y-2">
                                <Loader2 className="animate-spin text-indigo-500" size={20} />
                                <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                                  Enviando... {uploadProgress}%
                                </span>
                              </div>
                            ) : (
                              <label
                                htmlFor={`ref-upload-page-${field.id}`}
                                className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-slate-200 bg-white rounded-xl hover:border-slate-300 transition-all cursor-pointer text-slate-500 hover:text-slate-700"
                              >
                                <Upload size={16} className="mb-1" />
                                <span className="text-[10px] uppercase tracking-wider font-black">
                                  Enviar Imagem
                                </span>
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Addons (strictly linked to this product) */}
          {availableAddons.length > 0 && (
            <div className="border-t border-neutral-100 pt-6">
              <OrderItemAddonsSelector
                availableAddons={availableAddons}
                selectedAddons={normalizedSelectedAddons}
                itemQuantity={quantity}
                onChange={(next) => setSelectedAddons(next)}
                variant="storefront"
                title="Adicionais disponíveis"
              />
            </div>
          )}

          {uploadError && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 font-semibold">
              {uploadError}
            </div>
          )}

          {/* AÇÕES DE COMPRA */}
          <div className="space-y-6 mt-8 pt-6 border-t border-neutral-100">
            <div className="flex flex-col sm:flex-row items-center gap-4">
              {/* Seletor de Quantidade */}
              <div className="flex flex-col gap-2 w-full sm:w-auto">
                <div className="flex items-center bg-white rounded-2xl p-1.5 border border-neutral-100 shadow-sm">
                  <button 
                    onClick={() => handleQuantityChange(quantity - 1)}
                    className="w-12 h-12 flex items-center justify-center text-neutral-400 hover:text-neutral-900 transition-colors disabled:opacity-30 cursor-pointer"
                    disabled={quantity <= minPurchaseQty}
                  >
                    <Minus size={18} />
                  </button>
                  <input 
                    type="number" 
                    value={quantity}
                    onChange={(e) => {
                      const val = parseInt(e.target.value);
                      if (!isNaN(val)) handleQuantityChange(val);
                    }}
                    className="w-16 text-center bg-transparent border-none focus:ring-0 text-base font-sans font-bold text-neutral-900 tabular-nums"
                    min={minPurchaseQty}
                  />
                  <button 
                    onClick={() => handleQuantityChange(quantity + 1)}
                    className="w-12 h-12 flex items-center justify-center text-neutral-400 hover:text-neutral-900 transition-colors cursor-pointer"
                  >
                    <Plus size={18} />
                  </button>
                </div>
                {minPurchaseQty > 1 && (
                  <p className="text-[9px] font-sans font-bold uppercase tracking-widest text-[#A88334] text-center">
                    Pedido mínimo: {minPurchaseQty} un.
                  </p>
                )}
              </div>

              {/* Botão Adicionar */}
              <button 
                onClick={() => {
                  if (quantity < minPurchaseQty) {
                    setUploadError(`A quantidade mínima de compra para este produto é ${minPurchaseQty} unidade(s).`);
                    return;
                  }
                  // Validate required personalization fields
                  if (product.personalizationSettings) {
                    for (const field of product.personalizationSettings) {
                      if (field.isRequired && !personalizationValues[field.id]?.trim()) {
                        setUploadError(`Por favor, preencha o campo obrigatório "${field.label}"`);
                        return;
                      }
                    }
                  }

                  const selectedVariationString = Object.entries(selectedVariations)
                    .map(([varName, optName]) => `${varName}: ${optName}`)
                    .join(', ');

                  const itemTotals = computeOrderItemTotals({
                    quantity,
                    baseUnitPrice,
                    selectedAddons: normalizedSelectedAddons,
                  });

                  const packedProduct: Product & { 
                    selectedVariation?: string; 
                    personalizationValues?: Record<string, string>; 
                    selectedAddons?: SelectedOrderAddon[];
                    baseUnitPrice?: number;
                    addonsTotal?: number;
                    totalItem?: number;
                    appliedWholesaleTierLabel?: string;
                  } = {
                    ...product,
                    retail_price: baseUnitPrice,
                    current_price: baseUnitPrice,
                    baseUnitPrice,
                    addonsTotal: itemTotals.addonsTotal,
                    totalItem: itemTotals.totalItem,
                    selectedVariation: selectedVariationString || undefined,
                    personalizationValues: Object.keys(personalizationValues).length > 0 ? personalizationValues : undefined,
                    selectedAddons: itemTotals.selectedAddons.length > 0 ? itemTotals.selectedAddons : undefined,
                    appliedWholesaleTierLabel: resolvedPricing.tierLabel || undefined,
                  };

                  onAddToCart(packedProduct, quantity);
                }}
                className={`flex-1 w-full flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-3 py-4 px-8 rounded-2xl text-xs font-sans font-bold uppercase tracking-[0.2em] transition-all shadow-xl active:scale-[0.98] cursor-pointer ${theme.btnPrimary}`}
              >
                <span className="inline-flex items-center gap-2">
                  <ShoppingCart size={18} />
                  Adicionar ao Carrinho
                </span>
                <span className="text-[11px] font-bold text-[#D4AF37] tabular-nums">
                  R$ {subtotalWithAddons.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </button>
            </div>

            {/* Ícones Secundários */}
            <div className="flex items-center gap-4">
              <button 
                onClick={() => {
                  const nextFav = !isFavorite;
                  setIsFavorite(nextFav);
                  try {
                    const saved = JSON.parse(localStorage.getItem('unified_favorites_v2') || '[]');
                    const updated = nextFav
                      ? (saved.some((f: any) => f.id === product.id) ? saved : [...saved, product])
                      : saved.filter((f: any) => f.id !== product.id);
                    localStorage.setItem('unified_favorites_v2', JSON.stringify(updated));
                    window.dispatchEvent(new Event('favorites-updated'));
                  } catch (e) {
                    console.error(e);
                  }
                }}
                title="Favoritar"
                className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all border group relative ${
                  isFavorite ? 'bg-rose-50 border-rose-100 text-rose-500' : 'bg-white border-neutral-100 text-neutral-400 hover:text-neutral-900 hover:border-neutral-200 shadow-sm'
                }`}
              >
                <Heart size={22} fill={isFavorite ? "currentColor" : "none"} />
                <span className="absolute -top-10 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-neutral-900 text-white text-[10px] font-bold uppercase tracking-widest rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap shadow-xl">
                  Favoritar
                </span>
              </button>
              <button 
                onClick={() => onAddToGiftList?.(product)}
                title="Lista de Presentes"
                className="w-14 h-14 bg-white border border-neutral-100 rounded-2xl flex items-center justify-center text-neutral-400 hover:text-neutral-900 hover:border-neutral-200 shadow-sm transition-all group relative"
              >
                <Gift size={22} />
                <span className="absolute -top-10 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-neutral-900 text-white text-[10px] font-bold uppercase tracking-widest rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap shadow-xl">
                  Lista de Presentes
                </span>
              </button>
            </div>

            {/* ESPECIFICAÇÕES & PRAZOS (Movidos para o lado direito) */}
            <div className="mt-8 pt-6 border-t border-neutral-100 bg-white/70 rounded-2xl p-5 sm:p-6 border shadow-xs space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-serif text-neutral-900 italic font-semibold">Detalhes Técnicos</h3>
                  <ul className="space-y-2 text-xs text-neutral-500 font-sans">
                    <li className="flex justify-between border-b border-neutral-100 pb-1.5">
                      <span>Código:</span>
                      <span className="font-bold text-neutral-700">{product.code}</span>
                    </li>
                    <li className="flex justify-between border-b border-neutral-100 pb-1.5">
                      <span>Categoria:</span>
                      <span className="font-bold text-neutral-700">{product.category}</span>
                    </li>
                    {product.dimensions && (
                      <li className="flex justify-between border-b border-neutral-100 pb-1.5">
                        <span>Dimensões:</span>
                        <span className="font-bold text-neutral-700">
                          {product.dimensions.length}x{product.dimensions.width}x{product.dimensions.height} cm
                        </span>
                      </li>
                    )}
                    {product.weight && (
                      <li className="flex justify-between border-b border-neutral-100 pb-1.5">
                        <span>Peso:</span>
                        <span className="font-bold text-neutral-700">{product.weight}g</span>
                      </li>
                    )}
                  </ul>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-serif text-neutral-900 italic font-semibold">Prazos & Produção</h3>
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Produção sob demanda. Prazo médio de <strong>{product.productionTime || 5} dias úteis</strong> após a confirmação do pedido.
                  </p>
                  <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-100 flex items-start gap-2.5">
                    <div className="w-6 h-6 rounded-full bg-white flex items-center justify-center text-neutral-500 shrink-0 shadow-xs">
                      <Check size={12} />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-neutral-900 uppercase tracking-wider">Qualidade Garantida</p>
                      <p className="text-[9.5px] text-neutral-500 font-sans">Revisão minuciosa antes do envio.</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Informação de Personalização */}
              <div className="pt-3 border-t border-neutral-100 flex items-center gap-2.5">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs ${
                  (product.personalizationSettings && product.personalizationSettings.length > 0) ? 'bg-emerald-50 text-emerald-600' : 'bg-neutral-100 text-neutral-400'
                }`}>
                  {(product.personalizationSettings && product.personalizationSettings.length > 0) ? <Check size={12} /> : <X size={12} />}
                </div>
                <p className="text-xs font-sans font-medium text-neutral-600">
                  {(product.personalizationSettings && product.personalizationSettings.length > 0)
                    ? 'Este produto pode ser personalizado com suas preferências.' 
                    : 'Este produto é enviado conforme o modelo padrão.'}
                </p>
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
};
