import { useState, useCallback, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Product, AppConfig, CompanyId, CartItem } from '../../types';
import { CatalogView } from '../CatalogView';
import { SuccessOverlay } from '../SuccessOverlay';
import { checkIsAdminDomain } from '../../lib/utils';
import { buildCartAddonKey } from '../../utils/addons';
import {
  buildCartPersonalizationListKey,
  getProductMinPurchaseQty,
  resolveProductUnitPriceForQty,
} from '../../utils/wholesalePricing';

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
  
  const handleAddToCart = (product: Product, quantity: number = 1) => {
    // Generate a unique ID for different configurations of variations or personalizations
    const variationKey = (product as any).selectedVariation || "";
    const personalizationKey = (product as any).personalizationValues 
      ? Object.entries((product as any).personalizationValues).map(([k, v]) => `${k}:${v}`).join(',')
      : "";
    const addonKey = buildCartAddonKey((product as any).selectedAddons);
    const personalizationListKey = buildCartPersonalizationListKey((product as any).personalizationList);
    
    // Create unique cart item ID
    const cartItemId = [product.id, variationKey, personalizationKey, addonKey, personalizationListKey]
      .filter(Boolean)
      .join('_');

    setCart((prev: CartItem[]) => {
      const existingIdx = prev.findIndex(item => item.id === cartItemId);
      if (existingIdx > -1) {
        return prev.map((item, idx) => {
          if (idx !== existingIdx) return item;
          const nextQty = item.quantity + quantity;
          const sourceProd = allProducts.find(p => p.id === (item.productId || product.id)) || item;
          const prevBase = resolveProductUnitPriceForQty(sourceProd, item.quantity).unitPrice;
          const nextResolved = resolveProductUnitPriceForQty(sourceProd, nextQty);
          const extra = Math.max(0, (item.baseUnitPrice ?? item.retail_price ?? prevBase) - prevBase);
          const nextBaseUnit = Number((nextResolved.unitPrice + extra).toFixed(2));
          return {
            ...item,
            quantity: nextQty,
            retail_price: nextBaseUnit,
            current_price: nextBaseUnit,
            baseUnitPrice: nextBaseUnit,
            appliedWholesaleTierLabel: nextResolved.tierLabel || undefined,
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
    const nextQty = nextRawQty <= 0 ? 0 : Math.max(minQty, nextRawQty);
    if (nextQty === 0) return { ...item, quantity: 0 };
    const prevBase = resolveProductUnitPriceForQty(sourceProd, item.quantity).unitPrice;
    const nextResolved = resolveProductUnitPriceForQty(sourceProd, nextQty);
    const extra = Math.max(0, (item.baseUnitPrice ?? item.retail_price ?? prevBase) - prevBase);
    const nextBaseUnit = Number((nextResolved.unitPrice + extra).toFixed(2));
    return {
      ...item,
      quantity: nextQty,
      retail_price: nextBaseUnit,
      current_price: nextBaseUnit,
      baseUnitPrice: nextBaseUnit,
      appliedWholesaleTierLabel: nextResolved.tierLabel || undefined,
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
