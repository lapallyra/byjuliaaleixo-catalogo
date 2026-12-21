import React, { useState } from 'react';
import { Heart, Check, Gift, Eye } from 'lucide-react';
import { AnimatePresence } from 'framer-motion';
import { Product } from '../../types';
import { ImageWithFallback } from '../ImageWithFallback';
import { ProductDetailModal } from '../ProductDetailModal';
import { formatCurrency } from '../../lib/currencyUtils';
import { getProductCardPricingSummary } from '../../utils/wholesalePricing';
import { ServiceHighlightCard } from '../ServiceHighlightCard';
import { isServiceProduct } from '../../utils/serviceOrders';

interface ProductCardProps {
  product: Product;
  themeColor?: string;
  theme?: any; // Backwards compatibility
  onAddToCart?: (product: Product, quantity: number) => void;
  onClick?: (product: Product) => void;
  onAddToGiftList?: (product: Product) => void;
  onAddToFavorite?: (product: Product) => void;
  isLoading?: boolean;
  isFeatured?: boolean;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onAddToCart,
  onClick,
  onAddToGiftList,
  onAddToFavorite,
  isLoading = false,
}) => {
  const [addedGift, setAddedGift] = useState(false);
  const [addedFavorite, setAddedFavorite] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const handleOpenProduct = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (onClick) {
      onClick(product);
    } else {
      setIsDrawerOpen(true);
    }
  };

  const handleQuickAction = (
    e: React.MouseEvent,
    action: (() => void) | undefined,
    setStatus: (val: boolean) => void
  ) => {
    e.stopPropagation();
    if (!action) {
      handleOpenProduct();
      return;
    }
    action();
    setStatus(true);
    setTimeout(() => setStatus(false), 1800);
  };

  if (isLoading) {
    return (
      <div className="w-full h-full flex flex-col rounded-2xl overflow-hidden bg-white animate-pulse border border-[#E8E0D1]">
        <div className="aspect-[4/3] w-full bg-[#F3ECDF]/60" />
        <div className="p-3 sm:p-3.5 flex flex-col gap-2 flex-1">
          <div className="w-2/3 h-2.5 bg-[#E8E0D1] rounded" />
          <div className="w-full h-4 bg-[#E8E0D1] rounded" />
          <div className="w-1/2 h-5 bg-[#E8E0D1] rounded mt-1" />
          <div className="w-full h-9 bg-[#E8E0D1] rounded-xl mt-auto" />
        </div>
      </div>
    );
  }

  const pricing = getProductCardPricingSummary(product);
  const categoryLabel = [product.category, product.productType].filter(Boolean)[0] || '';

  return (
    <>
      <article
        onClick={() => handleOpenProduct()}
        className="group w-full h-full flex flex-col rounded-2xl overflow-hidden bg-white border border-[#E2D8C7] hover:border-[#D4AF37] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(15,44,89,0.08)] cursor-pointer font-poppins"
      >
        {/* Main Photo — proportional 4:3, zero distortion */}
        <div className="w-full aspect-[4/3] relative overflow-hidden bg-[#FAF8F5] shrink-0">
          <ImageWithFallback
            src={product.image || product.main_image || ''}
            alt={product.product_name}
            className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
          />

          {/* Quiet utility actions (Favorite & Gift List) */}
          <div className="absolute top-2 right-2 flex flex-col gap-1.5 z-10">
            <button
              type="button"
              onClick={(e) => handleQuickAction(e, onAddToFavorite ? () => onAddToFavorite(product) : undefined, setAddedFavorite)}
              title="Favoritar"
              aria-label={`Favoritar ${product.product_name}`}
              className="w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-[#E2D8C7]/90 flex items-center justify-center text-[#0F2C59] transition-colors cursor-pointer shadow-xs"
            >
              <Heart
                size={14}
                strokeWidth={1.8}
                className={addedFavorite ? 'text-rose-500 fill-rose-500' : 'text-[#0F2C59]'}
              />
            </button>
            <button
              type="button"
              onClick={(e) => handleQuickAction(e, onAddToGiftList ? () => onAddToGiftList(product) : undefined, setAddedGift)}
              title="Adicionar à lista de presentes"
              aria-label={`Adicionar ${product.product_name} à lista de presentes`}
              className="w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-[#E2D8C7]/90 flex items-center justify-center text-[#0F2C59] transition-colors cursor-pointer shadow-xs"
            >
              {addedGift ? (
                <Check size={14} strokeWidth={2.2} className="text-emerald-600" />
              ) : (
                <Gift size={14} strokeWidth={1.8} className="text-[#A88334]" />
              )}
            </button>
          </div>
        </div>

        {/* Clean Card Body */}
        <div className="flex-1 flex flex-col p-3 sm:p-3.5 bg-[#FCF9F3] border-t border-[#ECE4D6]/80">
          {/* Quiet unboxed metadata line */}
          {(categoryLabel || pricing.wholesaleBadgeLabel) && (
            <div className="flex items-center gap-1.5 text-[10.5px] text-[#1B2537]/55 mb-1 min-w-0">
              {categoryLabel && <span className="truncate">{categoryLabel}</span>}
              {categoryLabel && pricing.wholesaleBadgeLabel && (
                <span aria-hidden="true">·</span>
              )}
              {pricing.wholesaleBadgeLabel && (
                <span className="text-[#A88334] font-semibold whitespace-nowrap shrink-0">
                  {pricing.wholesaleBadgeLabel}
                </span>
              )}
            </div>
          )}

          {/* Product Name */}
          <h3 className="text-[13px] sm:text-[14px] font-semibold text-[#0F2C59] leading-snug line-clamp-2 min-h-[2.45em] mb-2">
            {product.product_name}
          </h3>

          {isServiceProduct(product) && (
            <ServiceHighlightCard compact className="mb-2" />
          )}

          {/* Pricing Block (Retail vs. Progressive Wholesale) */}
          <div className="mt-auto pt-1 pb-2.5 flex flex-col gap-0.5">
            {pricing.isStartingFromPrice ? (
              <>
                <span className="text-[11px] font-medium text-[#A88334] leading-tight">
                  A partir de
                </span>
                <div className="flex items-baseline gap-1 flex-wrap">
                  <span className="text-base sm:text-lg font-bold text-[#0F2C59] tabular-nums leading-tight">
                    {formatCurrency(pricing.displayPrice)}
                  </span>
                  <span className="text-[11px] text-[#1B2537]/60 font-medium whitespace-nowrap">
                    /unid.
                  </span>
                </div>
                <span className="text-[10.5px] text-[#1B2537]/65 tabular-nums leading-tight">
                  a partir de {pricing.minQtyForBestPrice} unid.
                </span>
              </>
            ) : (
              <>
                {pricing.originalPrice > pricing.displayPrice && (
                  <span className="text-[11px] text-[#1B2537]/45 line-through tabular-nums leading-tight">
                    {formatCurrency(pricing.originalPrice)}
                  </span>
                )}
                <span className="text-base sm:text-lg font-bold text-[#0F2C59] tabular-nums leading-tight">
                  {formatCurrency(pricing.displayPrice)}
                </span>
                {pricing.hasWholesale && pricing.minPurchaseQty > 1 ? (
                  <span className="text-[10.5px] text-[#A88334] font-medium tabular-nums leading-tight">
                    Mínimo {pricing.minPurchaseQty} unid.
                  </span>
                ) : pricing.displayPrice > 0 ? (
                  <span className="text-[10.5px] text-[#1B2537]/55 tabular-nums leading-tight">
                    à vista no Pix ou cartão
                  </span>
                ) : null}
              </>
            )}
          </div>

          {/* Primary Action: View Product */}
          <button
            type="button"
            onClick={(e) => handleOpenProduct(e)}
            className="w-full h-9 px-3 rounded-xl bg-[#0F2C59] hover:bg-[#163B74] text-[#FAF8F5] text-xs font-medium tracking-wide inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Eye size={13} className="text-[#D4AF37] shrink-0" />
            <span>Ver Produto</span>
          </button>
        </div>
      </article>

      <AnimatePresence>
        {isDrawerOpen && (
          <ProductDetailModal
            product={product}
            onClose={() => setIsDrawerOpen(false)}
            onAddToCart={(prod, qty) => {
              onAddToCart?.(prod, qty);
              setIsDrawerOpen(false);
            }}
            onAddToGiftList={onAddToGiftList}
            companyId={product.company}
          />
        )}
      </AnimatePresence>
    </>
  );
};
