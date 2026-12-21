import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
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
  Clock,
  Sparkles,
  ZoomIn,
} from 'lucide-react';
import { Product, CompanyId, Variation, ServicePersonalizationGroup } from '../types';
import { ImageWithFallback } from './ImageWithFallback';
import { getAddons } from '../services/firebaseService';
import { cleanOptionName, extractPriceFromOption } from '../utils/priceUtils';
import { formatCurrency } from '../lib/currencyUtils';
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
import {
  hydrateProductGallery,
  isValidProductImageUrl,
  MAX_PRODUCT_DETAIL_IMAGES,
} from '../utils/productPricing';
import { WholesaleTiersTable } from './WholesaleTiersTable';
import {
  getProductMinPurchaseQty,
  isWholesaleEnabledForProduct,
  isWholesaleOnlyProduct,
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
  campaignYear,
}) => {
  const [quantity, setQuantity] = useState(1);
  const [selectedVariations, setSelectedVariations] = useState<Record<string, string>>({});
  const [imageIndex, setImageIndex] = useState(0);
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);

  // Personalization states
  const [personalizationValues, setPersonalizationValues] = useState<Record<string, string>>({});
  const [uploadingFieldId, setUploadingFieldId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState(false);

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
      try {
        const addons = await getAddons(companyId);
        if (!active) return;
        setAvailableAddons(
          getLinkedAddonsForProduct(product, addons as CheckoutAddon[], { onlyActive: true })
        );
      } catch {
        if (active) setAvailableAddons([]);
      }
    };
    fetchAddons();
    return () => {
      active = false;
    };
  }, [companyId, product]);

  // Gallery: 1 main showcase photo + up to 5 detail photos (+ variation previews when distinct)
  const images = useMemo(() => {
    const hydratedGallery = hydrateProductGallery(product);
    const coreGallery = [
      hydratedGallery.mainImage,
      ...hydratedGallery.detailImages.slice(0, MAX_PRODUCT_DETAIL_IMAGES),
    ].filter(Boolean) as string[];

    const variationImages = (product.variations || [])
      .flatMap((v) => v.options || [])
      .map((opt) => opt.image)
      .filter(isValidProductImageUrl) as string[];

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const url of [...coreGallery, ...variationImages]) {
      if (!seen.has(url)) {
        seen.add(url);
        unique.push(url);
      }
    }
    return unique;
  }, [product]);

  const hasWholesale = isWholesaleEnabledForProduct(product);
  const wholesaleOnly = isWholesaleOnlyProduct(product);
  const minPurchaseQty = getProductMinPurchaseQty(product);

  useEffect(() => {
    const nextMinQty = getProductMinPurchaseQty(product);
    setQuantity(nextMinQty);
    setSelectedVariations({});
    setImageIndex(0);
    setAddedFeedback(false);
    try {
      const savedFavs = JSON.parse(localStorage.getItem('unified_favorites_v2') || '[]');
      setIsFavorite(savedFavs.some((f: any) => f.id === product.id));
    } catch {
      setIsFavorite(false);
    }
    setPersonalizationValues({});
    setSelectedAddons([]);
    setCustomerSuppliedProductName('');
    setCustomerSuppliedProductDescription('');
    setServicePersonalizationGroups([]);
    setUploadError(null);
    setSelectedVariations(getInitialVariationSelection(product, nextMinQty));

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [product]);

  const handleQuantityChange = (val: number) => {
    const safeVal = Number.isFinite(val) ? Math.floor(val) : minPurchaseQty;
    setQuantity(safeVal < minPurchaseQty ? minPurchaseQty : safeVal);
  };

  const nextImage = () => {
    if (images.length <= 1) return;
    setImageIndex((prev) => (prev + 1) % images.length);
  };
  const prevImage = () => {
    if (images.length <= 1) return;
    setImageIndex((prev) => (prev - 1 + images.length) % images.length);
  };

  useEffect(() => {
    if (!isZoomOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsZoomOpen(false);
      else if (e.key === 'ArrowRight' && images.length > 1) {
        setImageIndex((prev) => (prev + 1) % images.length);
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        setImageIndex((prev) => (prev - 1 + images.length) % images.length);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isZoomOpen, images.length]);

  const normalizedVariations = useMemo(
    () => normalizeProductVariations(product.variations),
    [product.variations]
  );

  // Price & stock resolution (wholesale tiers + variations + service groups)
  const servicePricing = useMemo(
    () =>
      isService
        ? resolveServiceItemPricing({
            product,
            quantity,
            servicePersonalizationGroups,
            selectedVariations,
            enforceSelection:
              normalizedVariations.length > 0 && servicePersonalizationGroups.length === 0,
          })
        : null,
    [
      isService,
      product,
      quantity,
      servicePersonalizationGroups,
      selectedVariations,
      normalizedVariations.length,
    ]
  );

  const variationResolution = useMemo(
    () =>
      servicePricing
        ? servicePricing.baseContext
        : resolveVariationSelectionContext({
            product,
            quantity,
            selectedVariations,
            enforceSelection: normalizedVariations.length > 0,
            enforceStock: true,
          }),
    [servicePricing, product, quantity, selectedVariations, normalizedVariations.length]
  );

  const personalizationExtra = Object.values(personalizationValues).reduce(
    (sum, val) => sum + extractPriceFromOption(val),
    0
  );

  const currentPrice =
    (servicePricing ? servicePricing.unitPrice : variationResolution.unitPrice) +
    personalizationExtra;
  const isTierWholesaleApplied = variationResolution.isWholesaleTierApplied;

  const baseUnitPrice = Math.max(0, currentPrice);
  const normalizedSelectedAddons = normalizeSelectedAddonsForItem(selectedAddons, quantity);
  const addonsTotal = normalizedSelectedAddons.reduce((sum, a) => sum + a.totalPrice, 0);
  const productsSubtotal = servicePricing
    ? Number((servicePricing.totalServicePrice + personalizationExtra * quantity).toFixed(2))
    : baseUnitPrice * quantity;
  const subtotalWithAddons = productsSubtotal + addonsTotal;

  const originalPrice = product.original_price || 0;
  const breadcrumb = [product.category, product.subcategory, product.productType]
    .filter(Boolean)
    .join(' › ');
  const resolvedLeadTime = useMemo(
    () => resolveProductLeadTimeForQty(product, quantity),
    [product, quantity]
  );

  const handleToggleFavorite = () => {
    const nextFav = !isFavorite;
    setIsFavorite(nextFav);
    try {
      const saved = JSON.parse(localStorage.getItem('unified_favorites_v2') || '[]');
      const updated = nextFav
        ? saved.some((f: any) => f.id === product.id)
          ? saved
          : [...saved, product]
        : saved.filter((f: any) => f.id !== product.id);
      localStorage.setItem('unified_favorites_v2', JSON.stringify(updated));
      window.dispatchEvent(new Event('favorites-updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const handleAddToCartSubmit = () => {
    setUploadError(null);
    if (quantity < minPurchaseQty) {
      setUploadError(
        `A quantidade mínima de compra para este produto é ${minPurchaseQty} unidade(s).`
      );
      return;
    }
    if (normalizedVariations.length > 0 && !variationResolution.isAvailable) {
      setUploadError(
        variationResolution.unavailableReason ||
          'A combinação de variação selecionada está indisponível.'
      );
      return;
    }
    if (product.personalizationSettings) {
      for (const field of product.personalizationSettings) {
        if (field.isRequired && !personalizationValues[field.id]?.trim()) {
          setUploadError(`Por favor, preencha o campo obrigatório "${field.label}".`);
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
      personalizationValues:
        Object.keys(personalizationValues).length > 0 ? personalizationValues : undefined,
      selectedAddons: itemTotals.selectedAddons.length > 0 ? itemTotals.selectedAddons : undefined,
      appliedWholesaleTierLabel: variationResolution.wholesaleTierLabel || undefined,
      ...(isService
        ? {
            isCustomerSuppliedService: true,
            customerSuppliedProductName: customerSuppliedProductName.trim() || undefined,
            customerSuppliedProductDescription:
              customerSuppliedProductDescription.trim() || undefined,
            servicePersonalizationGroups:
              normalizedGroups.length > 0 ? normalizedGroups : undefined,
          }
        : {}),
    };

    onAddToCart(packedProduct, quantity);
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 2000);
  };

  const saleModeLabel = isService
    ? 'Serviço'
    : hasWholesale
      ? wholesaleOnly
        ? 'Venda no atacado'
        : 'Varejo e atacado'
      : '';

  return (
    <div className="w-full bg-[#FAF8F5] min-h-screen text-[#1B2537] pb-16 font-poppins pt-3 sm:pt-5">
      <div className="w-full max-w-[1200px] mx-auto px-3 sm:px-5 lg:px-6">
        {/* Compact back link */}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F2C59] hover:text-[#A88334] mb-3.5 transition-colors cursor-pointer"
        >
          <ArrowLeft size={14} className="text-[#D4AF37]" />
          <span>Voltar ao catálogo</span>
        </button>

        {/* Two proportional columns: 42% gallery / 58% purchase info on desktop, 24px gap */}
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,44%)_minmax(0,56%)] lg:grid-cols-[minmax(0,42%)_minmax(0,58%)] gap-5 lg:gap-6 items-start">
          {/* COLUNA ESQUERDA (42%): Foto principal (<= 450px) + Miniaturas + Tabela atacado */}
          <div className="w-full min-w-0 flex flex-col gap-3 md:sticky md:top-4">
            <div className="w-full h-[320px] sm:h-[400px] lg:h-[450px] bg-white rounded-2xl overflow-hidden relative border border-[#E2D8C7]/90 group flex items-center justify-center">
              <button
                type="button"
                onClick={() => images[imageIndex] && setIsZoomOpen(true)}
                aria-label="Ampliar imagem do produto"
                className="w-full h-full flex items-center justify-center cursor-zoom-in p-2 sm:p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2C59]"
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={imageIndex}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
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
                  title="Ampliar foto"
                  className="absolute bottom-2.5 right-2.5 w-8 h-8 bg-white/90 hover:bg-white rounded-full flex items-center justify-center text-[#0F2C59] border border-[#E2D8C7] shadow-xs transition-opacity cursor-pointer"
                >
                  <ZoomIn size={15} />
                </button>
              )}

              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={prevImage}
                    aria-label="Foto anterior"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 hover:bg-white rounded-full flex items-center justify-center text-[#0F2C59] border border-[#E2D8C7] shadow-xs transition-opacity cursor-pointer"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={nextImage}
                    aria-label="Próxima foto"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 hover:bg-white rounded-full flex items-center justify-center text-[#0F2C59] border border-[#E2D8C7] shadow-xs transition-opacity cursor-pointer"
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )}
            </div>

            {/* Thumbnails strip (1 main + up to 5 detail images) */}
            {images.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
                {images.map((img, i) => (
                  <button
                    key={`thumb-${i}`}
                    type="button"
                    onClick={() => setImageIndex(i)}
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer bg-white ${
                      i === imageIndex
                        ? 'border-[#0F2C59]'
                        : 'border-[#E2D8C7] opacity-65 hover:opacity-100'
                    }`}
                    aria-label={`Ver foto ${i + 1}`}
                  >
                    <ImageWithFallback
                      src={img}
                      alt={`${product.product_name} - foto ${i + 1}`}
                      className="w-full h-full object-cover"
                      isThumbnail={true}
                    />
                  </button>
                ))}
              </div>
            )}

            {/* Lista clicável de quantidades e preços de atacado — imediatamente abaixo da galeria */}
            {hasWholesale && (
              <div className="w-full pt-1 space-y-1.5">
                <p className="text-xs font-semibold text-[#0F2C59]">
                  Tabela de preços por quantidade
                </p>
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

          {/* COLUNA DIREITA (58%): Informações comerciais compactas */}
          <div className="w-full min-w-0 flex flex-col gap-4">
            {/* 1. Categoria/modalidade, Nome, Aviso de serviço (se serviço) e Preço */}
            <div className="space-y-2 border-b border-[#E2D8C7]/85 pb-4">
              {(breadcrumb || saleModeLabel || isExclusive || product.isExclusive || campaignYear || product.edition_year) && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-[#A88334]">
                  {breadcrumb && <span>{breadcrumb}</span>}
                  {breadcrumb && saleModeLabel && <span aria-hidden="true">·</span>}
                  {saleModeLabel && (
                    <span className="text-[#0F2C59] font-semibold">
                      {saleModeLabel}
                    </span>
                  )}
                  {(isExclusive || product.isExclusive) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-[#A88334] font-semibold">
                        <Sparkles size={11} />
                        Exclusivo
                      </span>
                    </>
                  )}
                  {(campaignYear || product.edition_year) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#0F2C59]">
                        Edição {campaignYear || product.edition_year}
                      </span>
                    </>
                  )}
                </div>
              )}

              <h1 className="text-[clamp(1.25rem,2.2vw,1.75rem)] font-semibold text-[#0F2C59] leading-snug tracking-tight">
                {product.product_name}
              </h1>

              {isService && <ServiceHighlightCard compact className="mt-1.5" />}

              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
                <span className="text-2xl sm:text-[1.75rem] font-bold text-[#0F2C59] tabular-nums leading-tight">
                  {formatCurrency(currentPrice)}
                  <span className="text-xs font-medium text-[#1B2537]/55 ml-1">/unid.</span>
                </span>
                {originalPrice > currentPrice && (
                  <span className="text-sm text-[#1B2537]/40 line-through tabular-nums">
                    {formatCurrency(originalPrice)}
                  </span>
                )}
                {isTierWholesaleApplied && variationResolution.wholesaleTierLabel && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <Check size={13} strokeWidth={2.5} />
                    {variationResolution.wholesaleTierLabel}
                  </span>
                )}
              </div>
            </div>

            {/* Variações */}
            {normalizedVariations.length > 0 && (
              <div className="space-y-4 border-b border-[#ECE4D6] pb-4">
                {normalizedVariations.map((v: Variation, vIdx) => {
                  const activeOptions = v.options.filter((o) => o.active !== false);
                  if (activeOptions.length === 0) return null;

                  return (
                    <div key={v.id || `v-group-${vIdx}`} className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#0F2C59]">
                          {getVariationDisplayName(v)}
                        </h4>
                        {selectedVariations[v.name] && (
                          <span className="text-[11px] text-[#A88334] font-medium">
                            {selectedVariations[v.name]}
                          </span>
                        )}
                      </div>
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
                              className={`px-3 py-2 text-left rounded-xl border transition-colors ${
                                !avail.selectable
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-75'
                                  : isSelected
                                  ? 'bg-[#0F2C59] text-white border-[#0F2C59] cursor-pointer shadow-xs'
                                  : 'bg-[#FAF8F5] text-[#1B2537] border-[#E2D8C7] hover:border-[#0F2C59]/45 cursor-pointer'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 text-xs font-medium leading-tight">
                                <span>{cleanOptionName(opt.name)}</span>
                                {priceHint && (
                                  <span
                                    className={`text-[11px] font-semibold tabular-nums ${
                                      isSelected ? 'text-[#D4AF37]' : 'text-[#0F2C59]'
                                    }`}
                                  >
                                    ({priceHint})
                                  </span>
                                )}
                              </div>
                              {(opt.description || stockBadge) && (
                                <div
                                  className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] mt-0.5 ${
                                    isSelected
                                      ? 'text-white/80'
                                      : stockBadge?.isOut
                                      ? 'text-rose-600'
                                      : 'text-[#1B2537]/60'
                                  }`}
                                >
                                  {opt.description && <span>{opt.description}</span>}
                                  {stockBadge && (
                                    <span className="font-medium tabular-nums">
                                      {stockBadge.text}
                                    </span>
                                  )}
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
                  <p className="text-xs text-rose-600 font-medium">
                    {variationResolution.unavailableReason}
                  </p>
                )}
              </div>
            )}

            {/* Organização de produto fornecido e grupos de personalização (Serviço) */}
            {isService && (
              <div className="border-b border-[#ECE4D6] pb-4">
                <ServicePersonalizationGroupsEditor
                  productName={product.product_name}
                  productVariations={product.variations}
                  contractedQuantity={quantity}
                  onContractedQuantityChange={(nextQty) => handleQuantityChange(nextQty)}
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

            {/* Personalizações do produto */}
            {product.personalizationSettings && product.personalizationSettings.length > 0 && (
              <div className="space-y-4 border-b border-[#ECE4D6] pb-4">
                <h4 className="text-xs font-semibold text-[#0F2C59]">Personalização</h4>
                <div className="space-y-3.5">
                  {product.personalizationSettings.map((field) => (
                    <div key={field.id} className="space-y-1.5">
                      {field.type !== 'image' && (
                        <label className="text-xs font-medium text-[#1B2537] flex items-center gap-1">
                          {field.label}{' '}
                          {field.isRequired && <span className="text-rose-500">*</span>}
                        </label>
                      )}
                      {field.type === 'text' && (
                        <input
                          type="text"
                          placeholder={field.placeholder || ''}
                          maxLength={field.charLimit}
                          value={personalizationValues[field.id] || ''}
                          onChange={(e) =>
                            setPersonalizationValues({
                              ...personalizationValues,
                              [field.id]: e.target.value,
                            })
                          }
                          className="w-full px-3.5 py-2.5 rounded-xl border border-[#DFD5C5] text-sm focus:border-[#0F2C59] outline-none bg-[#FAF8F5] focus:bg-white text-[#1B2537]"
                        />
                      )}
                      {field.type === 'select' && field.options && (
                        <div className="flex flex-wrap gap-2">
                          {field.options.map((opt, oIdx) => (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() =>
                                setPersonalizationValues({
                                  ...personalizationValues,
                                  [field.id]: opt,
                                })
                              }
                              className={`px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                                personalizationValues[field.id] === opt
                                  ? 'bg-[#0F2C59] text-white border-[#0F2C59]'
                                  : 'bg-[#FAF8F5] text-[#1B2537] border-[#E2D8C7] hover:border-[#0F2C59]/45'
                              }`}
                            >
                              {cleanOptionName(opt)}
                            </button>
                          ))}
                        </div>
                      )}
                      {field.type === 'image' && (
                        <div className="space-y-2.5 bg-[#FAF8F5] p-3.5 rounded-xl border border-[#E2D8C7]">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs font-medium text-[#1B2537] flex items-center gap-1">
                              Imagens de referência{' '}
                              {field.isRequired && <span className="text-rose-500">*</span>}
                            </span>
                            <p className="text-[11px] text-[#1B2537]/60">
                              Envie até 2 imagens para referência da arte.
                            </p>
                          </div>

                          {(personalizationValues[field.id] || '').split(',').filter(Boolean)
                            .length > 0 && (
                            <div className="flex flex-wrap gap-2.5 pt-1">
                              {(personalizationValues[field.id] || '')
                                .split(',')
                                .filter(Boolean)
                                .map((imgUrl, imgIdx) => (
                                  <div
                                    key={imgIdx}
                                    className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#E2D8C7] bg-white"
                                  >
                                    <PersonalizationImagePreview
                                      refValue={imgUrl.trim()}
                                      alt={`Referência ${imgIdx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const currentUrls = (
                                          personalizationValues[field.id] || ''
                                        )
                                          .split(',')
                                          .filter(Boolean);
                                        const removedUrl = currentUrls[imgIdx];
                                        if (removedUrl) {
                                          void deletePersonalizationImage(removedUrl);
                                        }
                                        setPersonalizationValues({
                                          ...personalizationValues,
                                          [field.id]: currentUrls
                                            .filter((_, i) => i !== imgIdx)
                                            .join(','),
                                        });
                                      }}
                                      aria-label="Remover imagem"
                                      className="absolute top-1 right-1 p-1 bg-rose-600 text-white rounded-lg cursor-pointer"
                                    >
                                      <X size={10} />
                                    </button>
                                  </div>
                                ))}
                            </div>
                          )}

                          {(personalizationValues[field.id] || '').split(',').filter(Boolean)
                            .length < 2 && (
                            <div>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                id={`ref-upload-page-${field.id}`}
                                className="hidden"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!file) return;
                                  const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
                                  if (!allowedTypes.includes(file.type)) {
                                    setUploadError('Formato não suportado. Use PNG, JPG ou WEBP.');
                                    return;
                                  }
                                  if (file.size > MAX_PERSONALIZATION_IMAGE_BYTES) {
                                    setUploadError('A imagem excede o limite máximo de 5 MB.');
                                    return;
                                  }
                                  try {
                                    setUploadError(null);
                                    setUploadingFieldId(field.id);
                                    setUploadProgress(0);
                                    const compressedFile = await compressImage(file);
                                    const uploaded = await uploadPersonalizationImage(
                                      compressedFile,
                                      (progress) => setUploadProgress(Math.round(progress))
                                    );
                                    const currentUrls = (
                                      personalizationValues[field.id] || ''
                                    )
                                      .split(',')
                                      .filter(Boolean);
                                    setPersonalizationValues({
                                      ...personalizationValues,
                                      [field.id]: [...currentUrls, uploaded.ref].join(','),
                                    });
                                  } catch (err: any) {
                                    console.error(err);
                                    setUploadError(
                                      err?.message || 'Erro ao enviar a imagem de referência.'
                                    );
                                  } finally {
                                    setUploadingFieldId(null);
                                    setUploadProgress(0);
                                  }
                                }}
                                disabled={uploadingFieldId !== null}
                              />
                              {uploadingFieldId === field.id ? (
                                <div className="flex flex-col items-center justify-center p-4 border border-dashed border-[#DFD5C5] bg-white rounded-xl gap-1.5">
                                  <Loader2 className="animate-spin text-[#0F2C59]" size={18} />
                                  <span className="text-[11px] font-medium text-[#1B2537]/65">
                                    Enviando... {uploadProgress}%
                                  </span>
                                </div>
                              ) : (
                                <label
                                  htmlFor={`ref-upload-page-${field.id}`}
                                  className="flex flex-col items-center justify-center p-4 border border-dashed border-[#DFD5C5] bg-white rounded-xl hover:border-[#0F2C59]/45 transition-colors cursor-pointer text-[#0F2C59]"
                                >
                                  <Upload size={15} className="mb-1 text-[#D4AF37]" />
                                  <span className="text-xs font-medium">Enviar imagem</span>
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

            {/* 2. Seleção de quantidade */}
            <div className="flex items-center justify-between gap-4 border-b border-[#ECE4D6] pb-4">
              <div>
                <p className="text-xs font-semibold text-[#0F2C59]">Quantidade</p>
                {minPurchaseQty > 1 && (
                  <p className="text-[11px] text-[#A88334] font-medium tabular-nums">
                    Pedido mínimo: {minPurchaseQty} unid.
                  </p>
                )}
              </div>

              <div className="flex items-center bg-[#FAF8F5] rounded-xl p-1 border border-[#E2D8C7]">
                <button
                  type="button"
                  onClick={() => handleQuantityChange(quantity - 1)}
                  disabled={quantity <= minPurchaseQty}
                  aria-label="Diminuir quantidade"
                  className="w-10 h-10 flex items-center justify-center text-[#0F2C59] hover:bg-white rounded-lg transition-colors disabled:opacity-35 cursor-pointer"
                >
                  <Minus size={16} />
                </button>
                <input
                  type="number"
                  value={quantity}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (!isNaN(val)) handleQuantityChange(val);
                  }}
                  aria-label="Quantidade de unidades"
                  className="w-16 text-center bg-transparent border-none outline-none text-sm font-bold text-[#0F2C59] tabular-nums"
                  min={minPurchaseQty}
                />
                <button
                  type="button"
                  onClick={() => handleQuantityChange(quantity + 1)}
                  aria-label="Aumentar quantidade"
                  className="w-10 h-10 flex items-center justify-center text-[#0F2C59] hover:bg-white rounded-lg transition-colors cursor-pointer"
                >
                  <Plus size={16} />
                </button>
              </div>
            </div>

            {/* 3. Adicionais disponíveis */}
            {availableAddons.length > 0 && (
              <div className="border-b border-[#ECE4D6] pb-4">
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

            {/* 4. Prazo de produção */}
            <div className="flex items-center gap-3 p-3.5 rounded-xl bg-[#FCF9F3] border border-[#E8DEC9]">
              <Clock size={18} className="text-[#A88334] shrink-0" />
              <div className="text-xs leading-snug text-[#1B2537]/80">
                <p className="font-semibold text-[#0F2C59]">
                  {resolvedLeadTime.isPending
                    ? resolvedLeadTime.label
                    : `Prazo de produção: ${resolvedLeadTime.label}`}
                </p>
                <p className="text-[11px] text-[#1B2537]/60 mt-0.5">
                  {resolvedLeadTime.isPending
                    ? 'Confirmaremos o prazo após a análise da quantidade solicitada.'
                    : 'Contagem iniciada após confirmação do pagamento.'}
                </p>
              </div>
            </div>

            {/* 5. Valor total atualizado */}
            <div className="bg-[#FAF8F5] border border-[#E2D8C7] rounded-xl p-4 space-y-1.5">
              <div className="flex justify-between text-xs text-[#1B2537]/70 tabular-nums">
                <span>
                  Produto ({quantity} × {formatCurrency(baseUnitPrice)})
                </span>
                <span>{formatCurrency(productsSubtotal)}</span>
              </div>
              {addonsTotal > 0 && (
                <div className="flex justify-between text-xs text-[#1B2537]/70 tabular-nums">
                  <span>Adicionais selecionados</span>
                  <span>{formatCurrency(addonsTotal)}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-2 border-t border-[#E2D8C7]">
                <span className="text-xs font-semibold text-[#0F2C59]">Valor total</span>
                <span className="text-xl sm:text-2xl font-bold text-[#0F2C59] tabular-nums">
                  {formatCurrency(subtotalWithAddons)}
                </span>
              </div>
            </div>

            {uploadError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                {uploadError}
              </div>
            )}

            {/* 6. Botão Adicionar ao carrinho + Favorito / Lista de presentes */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleAddToCartSubmit}
                className={`flex-1 h-12 px-5 rounded-xl text-xs sm:text-sm font-semibold tracking-wide inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  addedFeedback
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#0F2C59] hover:bg-[#163B74] text-[#FAF8F5]'
                }`}
              >
                {addedFeedback ? (
                  <>
                    <Check size={17} strokeWidth={2.5} />
                    <span>Adicionado ao carrinho</span>
                  </>
                ) : (
                  <>
                    <ShoppingCart size={17} className="text-[#D4AF37]" />
                    <span>Adicionar ao carrinho</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleFavorite}
                title={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
                aria-label={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
                className={`w-12 h-12 rounded-xl flex items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                  isFavorite
                    ? 'bg-rose-50 border-rose-200 text-rose-500'
                    : 'bg-white border-[#E2D8C7] text-[#0F2C59] hover:border-[#D4AF37]'
                }`}
              >
                <Heart size={19} fill={isFavorite ? 'currentColor' : 'none'} />
              </button>

              {onAddToGiftList && (
                <button
                  type="button"
                  onClick={() => onAddToGiftList(product)}
                  title="Adicionar à lista de presentes"
                  aria-label="Adicionar à lista de presentes"
                  className="w-12 h-12 bg-white border border-[#E2D8C7] hover:border-[#D4AF37] rounded-xl flex items-center justify-center text-[#A88334] transition-colors cursor-pointer shrink-0"
                >
                  <Gift size={19} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Full Description & Technical Specifications below the two columns */}
        {(() => {
          const hasDims = Boolean(
            product.dimensions &&
              (Number(product.dimensions.length) > 0 ||
                Number(product.dimensions.width) > 0 ||
                Number(product.dimensions.height) > 0)
          );
          const hasWeight = Boolean(Number(product.weight) > 0);
          const hasSpecs = Boolean(product.code || product.category || hasDims || hasWeight);
          if (!product.description && !hasSpecs) return null;

          return (
            <section
              aria-label="Descrição completa do produto"
              className="mt-8 pt-6 border-t border-[#E2D8C7]"
            >
              <div className="rounded-2xl bg-[#FCF9F3] border border-[#E8DEC9] p-5 sm:p-7 space-y-5">
                {product.description && (
                  <div className="space-y-3">
                    <h2 className="whitespace-nowrap text-[clamp(1.05rem,2vw,1.25rem)] font-semibold text-[#0F2C59]">
                      Descrição do produto
                    </h2>
                    <div className="text-sm sm:text-[15px] text-[#1B2537]/85 leading-[1.7] whitespace-pre-line max-w-[92ch]">
                      {product.description}
                    </div>
                  </div>
                )}

                {hasSpecs && (
                  <div
                    className={`${
                      product.description ? 'pt-4 border-t border-[#ECE4D6]' : ''
                    } flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#1B2537]/75`}
                  >
                    {product.code && (
                      <p>
                        <span className="text-[#1B2537]/50">Código: </span>
                        <strong className="text-[#0F2C59] font-mono">{product.code}</strong>
                      </p>
                    )}
                    {product.category && (
                      <p>
                        <span className="text-[#1B2537]/50">Categoria: </span>
                        <strong className="text-[#0F2C59]">{product.category}</strong>
                      </p>
                    )}
                    {hasDims && product.dimensions && (
                      <p>
                        <span className="text-[#1B2537]/50">Dimensões: </span>
                        <strong className="text-[#0F2C59] tabular-nums">
                          {product.dimensions.length}×{product.dimensions.width}×
                          {product.dimensions.height} cm
                        </strong>
                      </p>
                    )}
                    {hasWeight && (
                      <p>
                        <span className="text-[#1B2537]/50">Peso: </span>
                        <strong className="text-[#0F2C59] tabular-nums">{product.weight} g</strong>
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })()}
      </div>

      {/* Image Zoom Lightbox */}
      <AnimatePresence>
        {isZoomOpen && images[imageIndex] && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setIsZoomOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label={`Visualização ampliada de ${product.product_name}`}
            className="fixed inset-0 z-[3000] bg-[#081220]/90 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomOpen(false);
              }}
              aria-label="Fechar ampliação"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X size={20} />
            </button>

            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    prevImage();
                  }}
                  aria-label="Foto anterior"
                  className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft size={22} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    nextImage();
                  }}
                  aria-label="Próxima foto"
                  className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight size={22} />
                </button>
              </>
            )}

            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-[92vw] max-h-[86vh] flex flex-col items-center gap-3"
            >
              <img
                src={images[imageIndex]}
                alt={product.product_name}
                referrerPolicy="no-referrer"
                className="max-w-[92vw] max-h-[80vh] object-contain rounded-xl shadow-2xl bg-white/5"
              />
              {images.length > 1 && (
                <span className="text-xs text-white/80 font-medium tabular-nums">
                  {imageIndex + 1} / {images.length}
                </span>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
