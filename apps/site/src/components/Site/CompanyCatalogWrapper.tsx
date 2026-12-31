import { useState, useCallback, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Product, AppConfig, CompanyId, CartItem } from '@lapallyra/contracts';
import { CatalogView } from '../CatalogView';
import { SuccessOverlay } from '../SuccessOverlay';
import { checkIsAdminDomain } from '../../lib/utils';
import { buildCartAddonKey } from '@lapallyra/domain-rules';
import {
  buildCartPersonalizationListKey,
  getProductMinPurchaseQty,
} from '@lapallyra/domain-rules';
import { extractPriceFromOption } from '@lapallyra/domain-rules';
import { resolveVariationSelectionContext } from '@lapallyra/domain-rules';
import {
  buildServiceCartSignature,
  isServiceProduct,
  resolveServiceItemPricing,
} from '@lapallyra/domain-rules';

export function CompanyCatalogWrapper({ 
  companyId, 
  config, 
  cart, 
  setCart, 
  giftList, 
  setGiftList, 
  favorites,
  setFavorites,
  allProducts,
  onOpenGlobalSearch
}: { 
  companyId: CompanyId, 
  config: AppConfig, 
  cart: CartItem[], 
  setCart: any, 
  giftList: Product[], 
  setGiftList: any, 
  favorites: Product[],
  setFavorites: any,
  allProducts: Product[],
  onOpenGlobalSearch?: () => void
}) {
  const [showSuccess, setShowSuccess] = useState(false);
  const [orderCode, setOrderCode] = useState<string | undefined>(undefined);
  const navigate = useNavigate();
  const location = useLocation();
  
  const handleClearCart = useCallback(() => {
    setCart([]);
  }, [setCart]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const paymentStatus = params.get('collection_status') || params.get('payment_status') || params.get('status');
    const urlOrderId = params.get('order_id');
    
    if (paymentStatus === 'approved') {
      if (urlOrderId) setOrderCode(urlOrderId);
      setShowSuccess(true);
      navigate(location.pathname, { replace: true });
    }
  }, [location.search, config, navigate, location.pathname]);
  
  const computeCartUnitPrice = (
    sourceProd: Product,
    qty: number,
    item: Partial<CartItem>
  ) => {
    const personalizationExtra = Object.values(item.personalizationValues || {}).reduce(
      (sum, val) => sum + extractPriceFromOption(val),
      0
    );

    if (isServiceProduct(item, sourceProd)) {
      const srv = resolveServiceItemPricing({
        product: sourceProd,
        quantity: qty,
        servicePersonalizationGroups: item.servicePersonalizationGroups,
        selectedVariations: item.selectedVariations,
        selectedVariationText: item.selectedVariation,
        enforceSelection: false,
      });
      return {
        unitPrice: Number(Math.max(0, srv.unitPrice + personalizationExtra).toFixed(2)),
        tierLabel: srv.baseContext.wholesaleTierLabel || undefined,
        maxAvailableStock: null,
      };
    }

    const res = resolveVariationSelectionContext({
      product: sourceProd,
      quantity: qty,
      selectedVariations: item.selectedVariations,
      selectedVariationText: item.selectedVariation,
      enforceSelection: false,
      enforceStock: false,
    });
    return {
      unitPrice: Number(Math.max(0, res.unitPrice + personalizationExtra).toFixed(2)),
      tierLabel: res.wholesaleTierLabel || undefined,
      maxAvailableStock: res.maxAvailableStock,
    };
  };

  const handleAddToCart = (product: Product, quantity: number = 1) => {
    // Generate a unique ID for different configurations of variations or personalizations
    const variationKey =
      (product as any).variationKey || (product as any).selectedVariation || "";
    const personalizationKey = (product as any).personalizationValues 
      ? Object.entries((product as any).personalizationValues).map(([k, v]) => `${k}:${v}`).join(',')
      : "";
    const addonKey = buildCartAddonKey((product as any).selectedAddons);
    const personalizationListKey = buildCartPersonalizationListKey((product as any).personalizationList);
    const serviceKey = buildServiceCartSignature(product);
    
    // Create unique cart item ID
    const cartItemId = [product.id, variationKey, personalizationKey, addonKey, personalizationListKey, serviceKey]
      .filter(Boolean)
      .join('_');

    setCart((prev: CartItem[]) => {
      const existingIdx = prev.findIndex(item => item.id === cartItemId);
      if (existingIdx > -1) {
        return prev.map((item, idx) => {
          if (idx !== existingIdx) return item;
          const sourceProd = allProducts.find(p => p.id === (item.productId || product.id)) || item;
          const rawNextQty = item.quantity + quantity;
          const preview = computeCartUnitPrice(sourceProd, rawNextQty, item);
          const cappedQty =
            preview.maxAvailableStock !== null && preview.maxAvailableStock > 0
              ? Math.min(rawNextQty, preview.maxAvailableStock)
              : rawNextQty;
          const finalPricing = computeCartUnitPrice(sourceProd, cappedQty, item);
          return {
            ...item,
            quantity: cappedQty,
            retail_price: finalPricing.unitPrice,
            current_price: finalPricing.unitPrice,
            baseUnitPrice: finalPricing.unitPrice,
            appliedWholesaleTierLabel: finalPricing.tierLabel,
          };
        });
      }
      return [...prev, { ...product, id: cartItemId, productId: product.id, quantity }];
    });
  };

  const handleRemoveFromCart = (productId: string) => {
    setCart((prev: CartItem[]) => prev.filter(item => item.id !== productId));
  };

  const applyCartQuantityUpdate = (item: CartItem, nextRawQty: number): CartItem => {
    const sourceProd = allProducts.find(p => p.id === (item.productId || item.id)) || item;
    const minQty = getProductMinPurchaseQty(sourceProd);
    let nextQty = nextRawQty <= 0 ? 0 : Math.max(minQty, nextRawQty);
    if (nextQty === 0) return { ...item, quantity: 0 };
    const pricingPreview = computeCartUnitPrice(sourceProd, nextQty, item);
    if (
      nextRawQty > item.quantity &&
      pricingPreview.maxAvailableStock !== null &&
      pricingPreview.maxAvailableStock > 0
    ) {
      nextQty = Math.max(minQty, Math.min(nextQty, pricingPreview.maxAvailableStock));
    }
    const finalPricing = computeCartUnitPrice(sourceProd, nextQty, item);
    return {
      ...item,
      quantity: nextQty,
      retail_price: finalPricing.unitPrice,
      current_price: finalPricing.unitPrice,
      baseUnitPrice: finalPricing.unitPrice,
      appliedWholesaleTierLabel: finalPricing.tierLabel,
    };
  };

  const handleUpdateQuantity = (productId: string, delta: number) => {
    setCart((prev: CartItem[]) => {
      return prev.map(item => {
        if (item.id === productId) {
          const sourceProd = allProducts.find(p => p.id === (item.productId || item.id)) || item;
          const minQty = getProductMinPurchaseQty(sourceProd);
          const candidate = item.quantity + delta;
          const nextQty = delta < 0 && item.quantity <= minQty ? minQty : candidate;
          return applyCartQuantityUpdate(item, nextQty);
        }
        return item;
      }).filter(item => item.quantity > 0);
    });
  };

  const handleSetQuantity = (productId: string, quantity: number) => {
    setCart((prev: CartItem[]) => {
      return prev.map(item => {
        if (item.id === productId) {
          return applyCartQuantityUpdate(item, Math.max(0, quantity));
        }
        return item;
      }).filter(item => item.quantity > 0);
    });
  };

  const handleAddToGiftList = (product: Product) => {
    setGiftList((prev: Product[]) => {
      if (prev.find(item => item.id === product.id)) return prev;
      return [...prev, product];
    });
  };

  const handleAddToFavorite = (product: Product) => {
    setFavorites((prev: Product[]) => {
      if (prev.find(item => item.id === product.id)) {
        return prev.filter(item => item.id !== product.id);
      }
      return [...prev, product];
    });
  };

  const handleRemoveFromGiftList = (productId: string) => {
    setGiftList((prev: Product[]) => prev.filter(item => item.id !== productId));
  };

  return (
    <>
      <CatalogView
        companyId={companyId}
        config={config}
        allProducts={allProducts}
        cart={cart}
        giftList={giftList}
        onAddToCart={handleAddToCart}
        onRemoveFromCart={handleRemoveFromCart}
        onUpdateQuantity={handleUpdateQuantity}
        onSetQuantity={handleSetQuantity}
        onAddToGiftList={handleAddToGiftList}
        onRemoveFromGiftList={handleRemoveFromGiftList}
        onAddToFavorite={handleAddToFavorite}
        onGoBack={() => navigate('/')}
        onCheckoutComplete={() => setShowSuccess(true)}
        onOpenAdmin={() => {
          const isAdminDomain = checkIsAdminDomain();
          navigate(isAdminDomain ? '/' : '/admin');
        }}
        onOpenGlobalSearch={onOpenGlobalSearch}
      />
      {showSuccess && (
        <SuccessOverlay 
          orderCode={orderCode}
          onContinue={() => {
            setShowSuccess(false);
            setOrderCode(undefined);
            handleClearCart();
          }} 
        />
      )}
    </>
  );
}
