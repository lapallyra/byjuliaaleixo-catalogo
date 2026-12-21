import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Minus, Plus, Share2, ShoppingCart, Gift, Upload, Trash2, Loader2, Check, Sparkles, Clock, ZoomIn } from 'lucide-react';
import { PriceDisplay } from './ui/PriceDisplay';
import { appToast } from './AppDialogProvider';
import { Product, CompanyId, ServicePersonalizationGroup } from '../types';
import { themes, getTheme } from '../lib/theme';
import { formatCurrency } from '../lib/currencyUtils';
import { getAddons } from '../services/firebaseService';
import { cleanOptionName, extractPriceFromOption } from '../utils/priceUtils';
import { ImageWithFallback } from './ImageWithFallback';
import { compressImage } from '../services/firebaseStorageService';
import {
  MAX_PERSONALIZATION_IMAGE_BYTES,
  deletePersonalizationImage,
  uploadPersonalizationImage,
} from '../utils/personalizationFiles';
import { PersonalizationImagePreview } from './shared/PersonalizationImagePreview';
import { OrderItemAddonsSelector } from './OrderItemAddonsSelector';
import {
  computeOrderItemTotals,
  getLinkedAddonsForProduct,
  normalizeSelectedAddonsForItem,
} from '../utils/addons';
import type { CheckoutAddon, SelectedOrderAddon } from '../types';
import { hydrateProductGallery, isValidProductImageUrl, MAX_PRODUCT_DETAIL_IMAGES } from '../utils/productPricing';
import { WholesaleTiersTable } from './WholesaleTiersTable';
import {
  getProductMinPurchaseQty,
  isWholesaleEnabledForProduct,
} from '../utils/wholesalePricing';
import { resolveProductLeadTimeForQty } from '../utils/productionLeadTime';
import {
  formatVariationPriceHint,
  formatVariationStockBadge,
  getInitialVariationSelection,
  getOptionAvailabilityForSelection,
  getVariationDisplayName,
  normalizeProductVariations,
  resolveVariationSelectionContext,
} from '../utils/productVariations';
import { ServiceHighlightCard } from './ServiceHighlightCard';
import { ServicePersonalizationGroupsEditor } from './ServicePersonalizationGroupsEditor';
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from '../utils/serviceOrders';

interface ProductDetailModalProps {
  product: Product;
  onClose: () => void;
  onAddToCart: (product: Product, quantity: number) => void;
  onBuyNow?: (product: Product, quantity: number) => void;
  onAddToGiftList?: (product: Product) => void;
  companyId: CompanyId;
  isReadOnly?: boolean;
  isKitConstructor?: boolean;
  allProducts?: Product[];
  isExclusive?: boolean;
  campaignYear?: number | string;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  onClose,
  onAddToCart,
  onAddToGiftList,
  companyId,
  isKitConstructor = false,
  allProducts = [],
  isExclusive = false,
  campaignYear
}) => {
  const theme = getTheme(companyId);
  const accentColor = '#D4AF37'; // Dourado Realeza

  const [quantity, setQuantity] = useState(1);
  const [imageIndex, setImageIndex] = useState(0);
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedVariations, setSelectedVariations] = useState<Record<string, string>>({});

  useEffect(() => {
    if (uploadError) {
      const timer = setTimeout(() => setUploadError(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [uploadError]);

  // Custom personalization states
  const [personalizationValues, setPersonalizationValues] = useState<Record<string, string>>({});
  const [uploadingFieldId, setUploadingFieldId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  
  // Addons states
  const [availableAddons, setAvailableAddons] = useState<CheckoutAddon[]>([]);
  const [selectedAddons, setSelectedAddons] = useState<SelectedOrderAddon[]>([]);

  // Customer-supplied service states (automatic when product.type === 'servico')
  const isService = isServiceProduct(product);
  const [customerSuppliedProductName, setCustomerSuppliedProductName] = useState('');
  const [customerSuppliedProductDescription, setCustomerSuppliedProductDescription] = useState('');
  const [servicePersonalizationGroups, setServicePersonalizationGroups] = useState<ServicePersonalizationGroup[]>([]);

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

  useEffect(() => {
    const minQty = getProductMinPurchaseQty(product);
    setQuantity(minQty);
    setSelectedVariations(getInitialVariationSelection(product, minQty));
    setImageIndex(0);
    setSelectedAddons([]);
    setCustomerSuppliedProductName('');
    setCustomerSuppliedProductDescription('');
    setServicePersonalizationGroups([]);
  }, [product]);

  const handleShare = () => {
    const url = `${window.location.origin}/?product=${product.id}`;
    navigator.clipboard.writeText(url).then(() => {
      appToast('Link copiado!', 'success');
    });
  };

  const variationImages = (product.variations || [])
    .flatMap(v => v.options || [])
    .map(opt => opt.image)
    .filter(isValidProductImageUrl) as string[];

  const hydratedGallery = hydrateProductGallery(product);
  const productImages = [
    hydratedGallery.mainImage,
    ...hydratedGallery.detailImages.slice(0, MAX_PRODUCT_DETAIL_IMAGES),
    ...variationImages,
  ].filter(Boolean) as string[];
  
  const images = productImages.filter((img, index, self) => self.indexOf(img) === index); 
  
  const hasWholesale = isWholesaleEnabledForProduct(product);
  const minPurchaseQty = getProductMinPurchaseQty(product);
  const normalizedVariations = normalizeProductVariations(product.variations);
  const servicePricing = isService
    ? resolveServiceItemPricing({
        product,
        quantity,
        servicePersonalizationGroups,
        selectedVariations,
        enforceSelection:
          normalizedVariations.length > 0 && servicePersonalizationGroups.length === 0,
      })
    : null;
  const variationResolution = servicePricing
    ? servicePricing.baseContext
    : resolveVariationSelectionContext({
        product,
        quantity,
        selectedVariations,
        enforceSelection: normalizedVariations.length > 0,
        enforceStock: true,
      });
  const isWholesaleActive = variationResolution.isWholesaleTierApplied;

  const personalizationExtra = Object.values(personalizationValues).reduce(
    (sum, val) => sum + extractPriceFromOption(val),
    0
  );
  const currentPrice =
    (servicePricing ? servicePricing.unitPrice : variationResolution.unitPrice) +
    personalizationExtra;

  const baseUnitPrice = Math.max(0, currentPrice);
  const normalizedSelectedAddons = normalizeSelectedAddonsForItem(selectedAddons, quantity);
  const addonsTotal = normalizedSelectedAddons.reduce((sum, a) => sum + a.totalPrice, 0);
  const productsSubtotal = servicePricing
    ? Number((servicePricing.totalServicePrice + personalizationExtra * quantity).toFixed(2))
    : baseUnitPrice * quantity;
  const displayedTotal = productsSubtotal + addonsTotal;

  const oldPrice = product.original_price || (baseUnitPrice * 1.25);

  return (
    <div className="fixed inset-0 z-[2000] flex justify-end overflow-hidden">
      {/* Backdrop overlay */}
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        className="absolute inset-0 bg-[#081220]/50 backdrop-blur-xs cursor-pointer"
      />
      
      {/* Drawer content sliding from right */}
      <motion.div 
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "tween", duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="w-full sm:max-w-md md:max-w-lg lg:max-w-xl h-full shadow-2xl relative flex flex-col z-10 bg-[#FAF8F5] overflow-hidden"
      >
        {/* Header do Drawer */}
        <div className="p-4 sm:p-5 md:p-6 border-b border-[#E8E2D5] flex justify-between items-center gap-3 bg-white/95 backdrop-blur-md sticky top-0 z-50 shadow-[0_2px_15px_rgba(15,44,89,0.03)]">
          <div className="flex flex-col min-w-0">
            <span className="text-[9px] font-black uppercase tracking-[0.25em] sm:tracking-[0.3em] text-[#0F2C59]">
              {product.isKit ? 'Kit Pronto' : (product.category || 'Coleção Exclusiva')}
            </span>
            <h3 className="text-sm sm:text-base font-serif italic text-[#1B2537] line-clamp-1">
              {product.product_name}
            </h3>
          </div>
          <button 
            onClick={onClose}
            className="p-2 rounded-full hover:bg-[#FAF8F5] transition-colors text-neutral-400 hover:text-[#1B2537] border border-[#E8E2D5] bg-white shadow-xs cursor-pointer shrink-0"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 space-y-6 sm:space-y-8 no-scrollbar pb-44 sm:pb-40">
          {/* Main image carousel */}
          <div className="space-y-3 flex flex-col items-center">
            <div className="w-full max-w-[22rem] h-[260px] sm:h-[300px] bg-white rounded-2xl overflow-hidden relative border border-[#E8E2D5] shadow-xs flex items-center justify-center">
              <button
                type="button"
                onClick={() => images[imageIndex] && setIsZoomOpen(true)}
                aria-label="Ampliar imagem"
                className="w-full h-full flex items-center justify-center p-2 cursor-zoom-in"
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={imageIndex}
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 1.02 }}
                    transition={{ duration: 0.2 }}
                    className="w-full h-full flex items-center justify-center"
                  >
                    <ImageWithFallback 
                      src={images[imageIndex] || ''} 
                      alt={product.product_name}
                      className="max-w-full max-h-full w-auto h-auto object-contain rounded-lg"
                      isCritical={true}
                      fetchPriority="high"
                    />
                  </motion.div>
                </AnimatePresence>
              </button>
              {images[imageIndex] && (
                <button
                  type="button"
                  onClick={() => setIsZoomOpen(true)}
                  aria-label="Ampliar foto"
                  className="absolute bottom-2 right-2 w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-[#E8E2D5] text-[#0F2C59] flex items-center justify-center shadow-xs cursor-pointer"
                >
                  <ZoomIn size={14} />
                </button>
              )}
            </div>

            {/* Miniaturas das outras fotos cadastradas do mesmo produto */}
            {images.length > 1 && (
              <div className="flex flex-wrap gap-2 justify-center max-w-full">
                {images.map((img, i) => (
                  <button 
                    key={`thumb-${i}`}
                    type="button"
                    onClick={() => setImageIndex(i)}
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border-2 transition-all shrink-0 cursor-pointer bg-white ${
                      i === imageIndex ? 'scale-105 shadow-md border-[#0F2C59]' : 'opacity-55 hover:opacity-100 border-[#E8E2D5]'
                    }`}
                    aria-label={`Ver foto ${i + 1}`}
                  >
                    <ImageWithFallback src={img || ''} alt={`${product.product_name} ${i + 1}`} className="w-full h-full object-cover" isThumbnail={true} />
                  </button>
                ))}
              </div>
            )}

            {/* Lista clicável de quantidades e preços de atacado */}
            {hasWholesale && (
              <div className="w-full max-w-[22rem] pt-1">
                <WholesaleTiersTable
                  product={product}
                  quantity={quantity}
                  variant="storefront"
                  effectiveUnitPrice={baseUnitPrice}
                  addonsTotal={addonsTotal}
                  onSelectQuantity={(qty) => setQuantity(Math.max(minPurchaseQty, qty))}
                />
              </div>
            )}
          </div>

          {/* Product details */}
          <div className="space-y-3">
            {/* Badges / Selos */}
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="text-[10px] font-sans font-bold uppercase tracking-[0.25em] text-[#4A5568]">
                {product.category || 'Madrinha'}
              </span>
              {(isExclusive || product.isExclusive) && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest bg-gradient-to-r from-[#D4AF37] to-[#B38F4D] text-white shadow-xs">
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

            <h2 className="text-xl sm:text-2xl font-serif italic text-[#1B2537]">
              {product.product_name}
            </h2>

            {isService && <ServiceHighlightCard compact className="mt-1" />}
            
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-xl sm:text-2xl font-black text-[#D4AF37] tabular-nums">
                {formatCurrency(currentPrice)}
                <span className="text-xs font-semibold text-[#64748B] ml-1">/un.</span>
              </span>
              {oldPrice > currentPrice && (
                <span className="text-xs sm:text-sm text-neutral-400 line-through font-bold tabular-nums">
                  {formatCurrency(oldPrice)}
                </span>
              )}
              {isWholesaleActive && variationResolution.wholesaleTierLabel && (
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {variationResolution.wholesaleTierLabel}
                </span>
              )}
            </div>
          </div>

          {/* Kit Items */}
          {product.isKit && product.kitItems && product.kitItems.length > 0 && (
            <div className="border-t border-[#E8E2D5] pt-6">
              <h4 className="text-[10px] font-black uppercase tracking-widest text-[#4A5568] mb-4 pb-2 border-b border-[#E8E2D5]/50">
                Itens Inclusos no Kit
              </h4>
              <div className="space-y-3">
                {product.kitItems.map((item: any, i: number) => {
                  const matchedProd = allProducts?.find(p => p.id === item.id);
                  return (
                    <div key={i} className="flex items-center gap-3 bg-white p-3 rounded-2xl border border-[#E8E2D5]">
                      <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0 border border-[#E8E2D5] bg-[#FAF8F5]">
                        <ImageWithFallback src={matchedProd?.image || product.image} alt={matchedProd?.product_name || "Item"} className="w-full h-full object-cover" />
                      </div>
                      <div className="flex-1 min-w-0 text-left">
                        <p className="text-xs font-bold text-[#1B2537] truncate">
                          {matchedProd?.product_name || "Produto do Kit"}
                        </p>
                        <p className="text-[10px] text-[#4A5568] uppercase font-semibold">
                          Quantidade: {item.quantity}x
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Variations */}
          {normalizedVariations.length > 0 && (
            <div className="border-t border-[#E8E2D5] pt-6 space-y-5 text-left">
              {normalizedVariations.map((v, vIdx) => {
                const activeOptions = v.options.filter(o => o.active !== false);
                if (activeOptions.length === 0) return null;
                return (
                  <div key={v.id || `v-group-${vIdx}`} className="space-y-2.5">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-[#0F2C59]">
                      {getVariationDisplayName(v)}:
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {activeOptions.map((opt, oIdx) => {
                        const isSelected = selectedVariations[v.name] === opt.name;
                        const avail = getOptionAvailabilityForSelection({
                          product,
                          groupIdOrName: v.id,
                          optionNameOrId: opt.name,
                          currentSelections: selectedVariations,
                          quantity,
                        });
                        const priceHint = formatVariationPriceHint(
                          opt,
                          Boolean(v.isBasePriceGroup),
                          product,
                          quantity
                        );
                        const stockBadge = formatVariationStockBadge(
                          opt,
                          avail.stockControlled ? avail.availableStock : undefined
                        );
                        return (
                          <button
                            key={opt.id || `var-${vIdx}-${oIdx}`}
                            type="button"
                            disabled={!avail.selectable && !isSelected}
                            onClick={() => {
                              if (!avail.selectable) return;
                              setSelectedVariations({ ...selectedVariations, [v.name]: opt.name });
                              if (opt.image) {
                                const idx = images.indexOf(opt.image);
                                if (idx > -1) setImageIndex(idx);
                              }
                            }}
                            className={`px-3.5 py-2 text-left rounded-xl border-2 transition-all duration-150 ${
                              !avail.selectable
                                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                                : isSelected
                                ? 'scale-[1.02] shadow-md bg-[#0F2C59] text-white border-transparent cursor-pointer'
                                : 'bg-white border-[#E8E2D5] text-[#1B2537] hover:border-[#0F2C59]/40 cursor-pointer'
                            }`}
                          >
                            <div className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5">
                              <span>{cleanOptionName(opt.name)}</span>
                              {priceHint && (
                                <span className={isSelected ? 'text-[#D4AF37]' : 'text-[#0F2C59]'}>
                                  ({priceHint})
                                </span>
                              )}
                            </div>
                            {(opt.description || stockBadge) && (
                              <div
                                className={`text-[10px] mt-0.5 flex flex-wrap gap-x-2 ${
                                  isSelected
                                    ? 'text-white/80'
                                    : stockBadge?.isOut
                                    ? 'text-rose-600'
                                    : 'text-[#4A5568]'
                                }`}
                              >
                                {opt.description && <span>{opt.description}</span>}
                                {stockBadge && <span>{stockBadge.text}</span>}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {!variationResolution.isAvailable && variationResolution.unavailableReason && (
                <p className="text-xs text-rose-600 font-semibold">
                  {variationResolution.unavailableReason}
                </p>
              )}
            </div>
          )}

          {/* Organização de produto fornecido e grupos de personalização (Serviço) */}
          {isService && (
            <div className="border-t border-[#E8E2D5] pt-6 text-left">
              <ServicePersonalizationGroupsEditor
                productName={product.product_name}
                productVariations={product.variations}
                contractedQuantity={quantity}
                onContractedQuantityChange={(nextQty) =>
                  setQuantity(Math.max(minPurchaseQty, nextQty))
                }
                customerSuppliedProductName={customerSuppliedProductName}
                customerSuppliedProductDescription={customerSuppliedProductDescription}
                onCustomerSuppliedChange={(patch) => {
                  if (patch.customerSuppliedProductName !== undefined) {
                    setCustomerSuppliedProductName(patch.customerSuppliedProductName);
                  }
                  if (patch.customerSuppliedProductDescription !== undefined) {
                    setCustomerSuppliedProductDescription(
                      patch.customerSuppliedProductDescription
                    );
                  }
                }}
                groups={servicePersonalizationGroups}
                onGroupsChange={(next) => setServicePersonalizationGroups(next)}
                variant="storefront"
              />
            </div>
          )}

          {/* Advanced Personalizations */}
          {product.personalizationSettings && product.personalizationSettings.length > 0 && (
            <div className="border-t border-[#E8E2D5] pt-6 space-y-6 text-left">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-[#0F2C59]">Personalização:</h4>
              <div className="space-y-4">
                {product.personalizationSettings.map((field) => (
                  <div key={field.id} className="space-y-2">
                    {field.type !== 'image' && (
                      <label className="text-[11px] font-bold text-[#1B2537] flex items-center gap-1">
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
                        className="w-full p-4 rounded-xl border border-[#E8E2D5] text-sm focus:border-[#0F2C59] outline-none bg-white text-[#1B2537] shadow-2xs"
                      />
                    )}
                    {field.type === 'select' && field.options && (
                      <div className="flex flex-wrap gap-2">
                        {field.options.map((opt, oIdx) => (
                          <button
                            key={oIdx}
                            onClick={() => setPersonalizationValues({...personalizationValues, [field.id]: opt})}
                            className={`px-4 py-2.5 text-[11px] font-bold rounded-xl border-2 transition-all duration-150 uppercase tracking-widest cursor-pointer ${
                              personalizationValues[field.id] === opt 
                                ? 'scale-[1.03] shadow-md bg-[#0F2C59] text-white border-transparent' 
                                : 'bg-white border-[#E8E2D5] text-[#1B2537] hover:border-[#0F2C59]/40'
                            }`}
                          >
                            {cleanOptionName(opt)}
                          </button>
                        ))}
                      </div>
                    )}
                    {field.type === 'image' && (
                      <div className="space-y-3 bg-white p-4 rounded-2xl border border-[#E8E2D5] text-left shadow-2xs">
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-bold text-[#1B2537] flex items-center gap-1">
                            Imagens de Referência {field.isRequired && <span className="text-rose-500">*</span>}
                          </span>
                          <p className="text-[10px] text-[#4A5568] leading-relaxed font-medium">
                            Adicione até 2 imagens que servirão de inspiração.
                          </p>
                        </div>

                        {((personalizationValues[field.id] || "").split(",").filter(Boolean)).length > 0 && (
                          <div className="flex flex-wrap gap-3 pt-1">
                            {(personalizationValues[field.id] || "").split(",").filter(Boolean).map((imgUrl, imgIdx) => (
                              <div key={imgIdx} className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#E8E2D5] group bg-[#FAF8F5] shadow-xs">
                                <PersonalizationImagePreview
                                  refValue={imgUrl.trim()}
                                  alt={`Referência ${imgIdx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const currentUrls = (personalizationValues[field.id] || "").split(",").filter(Boolean);
                                    const removedUrl = currentUrls[imgIdx];
                                    if (removedUrl) {
                                      void deletePersonalizationImage(removedUrl);
                                    }
                                    const updatedUrls = currentUrls.filter((_, i) => i !== imgIdx);
                                    setPersonalizationValues({
                                      ...personalizationValues,
                                      [field.id]: updatedUrls.join(",")
                                    });
                                  }}
                                  className="absolute top-1 right-1 p-1 bg-rose-500 hover:bg-rose-600 text-white rounded-lg opacity-90 shadow-sm transition-all flex items-center justify-center cursor-pointer"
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
                              accept="image/png,image/jpeg,image/webp"
                              id={`ref-upload-modal-${field.id}`}
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (!file) return;

                                const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
                                if (!allowedTypes.includes(file.type)) {
                                  setUploadError("Formato não suportado. PNG, JPG ou WEBP.");
                                  return;
                                }
                                if (file.size > MAX_PERSONALIZATION_IMAGE_BYTES) {
                                  setUploadError("A imagem excede o limite máximo de 5 MB.");
                                  return;
                                }

                                try {
                                  setUploadError(null);
                                  setUploadingFieldId(field.id);
                                  setUploadProgress(0);

                                  const compressedFile = await compressImage(file);
                                  const uploaded = await uploadPersonalizationImage(
                                    compressedFile,
                                    (progress) => {
                                      setUploadProgress(Math.round(progress));
                                    }
                                  );

                                  const currentUrls = (personalizationValues[field.id] || "").split(",").filter(Boolean);
                                  const updatedUrls = [...currentUrls, uploaded.ref];
                                  setPersonalizationValues({
                                    ...personalizationValues,
                                    [field.id]: updatedUrls.join(",")
                                  });
                                } catch (err: any) {
                                  console.error(err);
                                  setUploadError(err?.message || "Erro ao enviar a imagem de referência.");
                                } finally {
                                  setUploadingFieldId(null);
                                  setUploadProgress(0);
                                }
                              }}
                              disabled={uploadingFieldId !== null}
                            />
                            
                            {uploadingFieldId === field.id ? (
                              <div className="flex flex-col items-center justify-center p-6 border border-dashed border-[#E8E2D5] bg-[#FAF8F5] rounded-xl space-y-2">
                                <Loader2 className="animate-spin text-[#0F2C59]" size={20} />
                                <span className="text-[10px] uppercase tracking-wider font-bold text-[#4A5568]">
                                  Enviando... {uploadProgress}%
                                </span>
                              </div>
                            ) : (
                              <label
                                htmlFor={`ref-upload-modal-${field.id}`}
                                className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-[#E8E2D5] bg-[#FAF8F5] rounded-xl hover:border-[#0F2C59]/40 transition-all cursor-pointer text-[#4A5568] hover:text-[#0F2C59]"
                              >
                                <Upload size={16} className="mb-1 text-[#D4AF37]" />
                                <span className="text-[10px] uppercase tracking-wider font-black">
                                  Enviar Imagem de Referência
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
            <div className="border-t border-[#E8E2D5] pt-6 text-left">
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

          {/* Descrição completa abaixo das opções de compra */}
          {product.description && (
            <div className="border-t border-[#E8E2D5] pt-6 text-left space-y-2">
              <h4 className="text-xs font-semibold text-[#0F2C59]">
                Descrição do produto
              </h4>
              <p className="text-[#1B2537]/80 text-xs sm:text-sm leading-relaxed whitespace-pre-line">
                {product.description}
              </p>
            </div>
          )}
        </div>

        {/* Sticky bottom actions */}
        <div className="p-4 sm:p-5 md:p-6 border-t border-[#E8E2D5] bg-white/95 backdrop-blur-md absolute bottom-0 left-0 right-0 z-50 space-y-3 sm:space-y-4 shadow-[0_-10px_30px_rgba(15,44,89,0.04)]">
          {hasWholesale && (
            <div className="text-[10px] uppercase font-bold tracking-wider text-[#0F2C59] flex items-center gap-1.5 bg-[#FCF9F3] p-2 sm:p-2.5 rounded-xl border border-[#D4AF37]/35 justify-center">
              {isWholesaleActive
                ? `Faixa ativa: ${variationResolution.wholesaleTierLabel || 'Atacado'} (${formatCurrency(variationResolution.basePriceBeforeVariations)}/un.)`
                : minPurchaseQty > 1
                  ? `Compra mínima: ${minPurchaseQty} un.`
                  : 'Descontos progressivos disponíveis por quantidade'}
            </div>
          )}

          {!product.isKit && (
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-widest text-[#4A5568]">
                Quantidade{minPurchaseQty > 1 ? ` (mín. ${minPurchaseQty})` : ''}
              </span>
              <div className="flex items-center bg-[#FAF8F5] rounded-xl p-1 border border-[#E8E2D5]">
                <button
                  onClick={() => setQuantity(q => Math.max(minPurchaseQty, q - 1))}
                  disabled={quantity <= minPurchaseQty}
                  className="w-8 h-8 flex items-center justify-center text-[#4A5568] hover:text-[#1B2537] disabled:opacity-30 transition-colors cursor-pointer"
                >
                  <Minus size={14} />
                </button>
                <span className="w-10 text-center font-bold text-sm text-[#1B2537] tabular-nums">{quantity}</span>
                <button
                  onClick={() => setQuantity(q => q + 1)}
                  className="w-8 h-8 flex items-center justify-center text-[#4A5568] hover:text-[#1B2537] transition-colors cursor-pointer"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>
          )}

          {(() => {
            const modalLeadTime = resolveProductLeadTimeForQty(product, quantity);
            return (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FCF9F3] border border-[#E8DEC9] text-[11px] text-[#1B2537]/80">
                <Clock size={13} className="text-[#A88334] shrink-0" />
                <span className="font-semibold text-[#0F2C59]">
                  {modalLeadTime.isPending
                    ? modalLeadTime.label
                    : `Prazo de produção: ${modalLeadTime.label}`}
                </span>
                {!modalLeadTime.isPending && (
                  <span className="text-[#1B2537]/55 hidden sm:inline">
                    · após pagamento
                  </span>
                )}
              </div>
            );
          })()}

          {uploadError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 font-semibold mb-2">
              {uploadError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 sm:gap-4 pt-0.5">
            <div className="shrink-0">
              <p className="text-[8.5px] sm:text-[9px] font-bold uppercase tracking-widest text-[#4A5568]">Valor Total</p>
              <p className="text-lg sm:text-xl font-black text-[#D4AF37] whitespace-nowrap">
                {formatCurrency(displayedTotal)}
              </p>
              {addonsTotal > 0 && (
                <p className="text-[9px] text-[#4A5568] font-medium whitespace-nowrap">
                  Inclui + {formatCurrency(addonsTotal)} em adicionais
                </p>
              )}
            </div>

            <button
              onClick={() => {
                if (quantity < minPurchaseQty) {
                  setUploadError(`A quantidade mínima de compra para este produto é ${minPurchaseQty} unidade(s).`);
                  return;
                }
                if (normalizedVariations.length > 0 && !variationResolution.isAvailable) {
                  setUploadError(variationResolution.unavailableReason || 'A variação selecionada está indisponível.');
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

                const normalizedGroups = isService
                  ? normalizeServicePersonalizationGroups(servicePersonalizationGroups)
                  : [];
                const hasGroupVariationAllocations = normalizedGroups.some((g) =>
                  g.allocations.some(
                    (a) =>
                      Number(a.quantity || 0) > 0 &&
                      a.selectedVariations &&
                      Object.keys(a.selectedVariations).length > 0
                  )
                );

                const itemTotals = computeOrderItemTotals({
                  quantity,
                  baseUnitPrice,
                  selectedAddons: normalizedSelectedAddons,
                });
                const effectiveTotalItem = servicePricing
                  ? Number((productsSubtotal + itemTotals.addonsTotal).toFixed(2))
                  : itemTotals.totalItem;
                const packedProduct: Product & {
                  selectedVariation?: string;
                  selectedVariations?: Record<string, string>;
                  selectedVariationDetails?: typeof variationResolution.selectedVariationDetails;
                  variationKey?: string;
                  personalizationValues?: Record<string, string>;
                  selectedAddons?: SelectedOrderAddon[];
                  baseUnitPrice?: number;
                  addonsTotal?: number;
                  totalItem?: number;
                  appliedWholesaleTierLabel?: string;
                  isCustomerSuppliedService?: boolean;
                  customerSuppliedProductName?: string;
                  customerSuppliedProductDescription?: string;
                  servicePersonalizationGroups?: ServicePersonalizationGroup[];
                } = {
                  ...product,
                  retail_price: baseUnitPrice,
                  current_price: baseUnitPrice,
                  baseUnitPrice,
                  addonsTotal: itemTotals.addonsTotal,
                  totalItem: effectiveTotalItem,
                  selectedVariation: hasGroupVariationAllocations
                    ? undefined
                    : variationResolution.selectedVariationText || undefined,
                  selectedVariations:
                    !hasGroupVariationAllocations &&
                    Object.keys(variationResolution.selectedVariations).length > 0
                      ? variationResolution.selectedVariations
                      : undefined,
                  selectedVariationDetails:
                    !hasGroupVariationAllocations &&
                    variationResolution.selectedVariationDetails.length > 0
                      ? variationResolution.selectedVariationDetails
                      : undefined,
                  variationKey: hasGroupVariationAllocations
                    ? undefined
                    : variationResolution.variationKey || undefined,
                  personalizationValues: Object.keys(personalizationValues).length > 0 ? personalizationValues : undefined,
                  selectedAddons: itemTotals.selectedAddons.length > 0 ? itemTotals.selectedAddons : undefined,
                  appliedWholesaleTierLabel: variationResolution.wholesaleTierLabel || undefined,
                  ...(isService
                    ? {
                        isCustomerSuppliedService: true,
                        customerSuppliedProductName:
                          customerSuppliedProductName.trim() || undefined,
                        customerSuppliedProductDescription:
                          customerSuppliedProductDescription.trim() || undefined,
                        servicePersonalizationGroups:
                          normalizedGroups.length > 0 ? normalizedGroups : undefined,
                      }
                    : {}),
                };
                onAddToCart(packedProduct, quantity);
                onClose();
              }}
              className="flex-1 min-w-0 px-4 sm:px-6 py-3.5 sm:py-4 rounded-xl text-[9.5px] sm:text-[10px] font-bold uppercase tracking-wider sm:tracking-widest transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2 bg-[#0F2C59] hover:bg-[#081220] text-white cursor-pointer"
            >
              <ShoppingCart size={15} className="text-[#D4AF37] shrink-0" />
              <span className="truncate">{isKitConstructor ? 'Adicionar ao Kit' : 'Adicionar à Sacola'}</span>
            </button>
          </div>
        </div>
      </motion.div>

      <AnimatePresence>
        {isZoomOpen && images[imageIndex] && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsZoomOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label={`Imagem ampliada de ${product.product_name}`}
            className="fixed inset-0 z-[3000] bg-[#081220]/90 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomOpen(false);
              }}
              aria-label="Fechar ampliação"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X size={20} />
            </button>
            <img
              src={images[imageIndex]}
              alt={product.product_name}
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-[92vw] max-h-[82vh] object-contain rounded-xl shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
