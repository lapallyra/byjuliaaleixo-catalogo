import { Suspense, useState, useEffect, useMemo } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { EntryView } from '../EntryView';
import { Footer } from '../Footer';
import { BotaoVoltar } from '../BotaoVoltar';
import { SiteHeader } from './SiteHeader';
import { CustomerSocialProofToast } from '../CustomerSocialProofToast';
import { INITIAL_CONFIG } from '@lapallyra/brand-tokens';
import { AppConfig, Product, CompanyId, CartItem } from '@lapallyra/contracts';
import { subscribeToAppConfig, subscribeToProducts } from '../../services/firebaseService';

const HowToBuildKitView = lazyWithRetry(() => import('../HowToBuildKitView').then((m) => ({ default: m.HowToBuildKitView })));
const GiftListHowItWorksView = lazyWithRetry(() => import('../GiftListHowItWorksView').then((m) => ({ default: m.GiftListHowItWorksView })));
const CustomerFeedbackView = lazyWithRetry(() => import('../CustomerFeedbackView').then((m) => ({ default: m.CustomerFeedbackView })));
const ColecoesView = lazyWithRetry(() => import('../ColecoesView').then((m) => ({ default: m.ColecoesView })));
const KitsView = lazyWithRetry(() => import('../KitsView').then((m) => ({ default: m.KitsView })));
const KitConstructor = lazyWithRetry(() => import('../KitConstructor').then((m) => ({ default: m.KitConstructor })));
const AboutMeView = lazyWithRetry(() => import('../AboutMeView').then((m) => ({ default: m.AboutMeView })));
const GiftListInfoView = lazyWithRetry(() => import('../GiftListInfoView').then((m) => ({ default: m.GiftListInfoView })));
const GiftListView = lazyWithRetry(() => import('../GiftListView').then((m) => ({ default: m.GiftListView })));
const CheckoutPage = lazyWithRetry(() => import('../CheckoutPage').then((m) => ({ default: m.CheckoutPage })));
const PublicOrderPaymentPage = lazyWithRetry(() => import('../PublicOrderPaymentPage').then((m) => ({ default: m.PublicOrderPaymentPage })));
const TrackingView = lazyWithRetry(() => import('../TrackingView').then((m) => ({ default: m.TrackingView })));
const MinhaExperienciaPage = lazyWithRetry(() => import('../cliente/MinhaExperienciaPage').then((m) => ({ default: m.MinhaExperienciaPage })));
const DocumentSearch = lazyWithRetry(() => import('../DocumentSearch').then((m) => ({ default: m.DocumentSearch })));
const StudioPage = lazyWithRetry(() => import('../../studiomockup/pages/StudioPage').then((m) => ({ default: m.StudioPage })));
const CompanyCatalogWrapper = lazyWithRetry(() => import('./CompanyCatalogWrapper').then((m) => ({ default: m.CompanyCatalogWrapper })));
const GlobalSearchView = lazyWithRetry(() => import('../GlobalSearchView').then((m) => ({ default: m.GlobalSearchView })));
const CommemorativeCampaignPage = lazyWithRetry(() => import('../CommemorativeCampaignPage').then((m) => ({ default: m.CommemorativeCampaignPage })));
const PromotionalCampaignPage = lazyWithRetry(() => import('../PromotionalCampaignPage').then((m) => ({ default: m.PromotionalCampaignPage })));
const PersonalizePage = lazyWithRetry(() => import('../PersonalizePage').then((m) => ({ default: m.PersonalizePage })));

const SiteRouteLoader = () => (
  <div className="min-h-[60vh] w-full flex flex-col items-center justify-center bg-[#FAF8F5] text-[#0F2C59] px-3 py-12">
    <Loader2 className="w-8 h-8 animate-spin text-[#D4AF37]" />
    <p className="mt-3 text-xs uppercase tracking-[0.2em] text-[#0F2C59]/70 font-semibold">
      Carregando experiência...
    </p>
  </div>
);

export function SiteApp() {
  const [config, setConfig] = useState<AppConfig>(INITIAL_CONFIG);
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const effectiveConfig = config || INITIAL_CONFIG;
  const location = useLocation();

  const isHomeOrCatalog = useMemo(() => {
    const path = location.pathname;
    return path === '/' || path.startsWith('/loja') || path.startsWith('/kits') || path.startsWith('/monte-seu-kit');
  }, [location.pathname]);

  const currentCompany = useMemo(() => {
    return 'madrinha' as CompanyId;
  }, []);

  useEffect(() => {
    const unsubConfig = subscribeToAppConfig((newConfig) => {
      if (newConfig && Object.keys(newConfig).length > 0) {
        setConfig((prev) => ({ ...prev, ...newConfig }));
      }
    });

    const unsubProducts = subscribeToProducts((loaded) => {
      setAllProducts(Array.isArray(loaded) ? loaded : []);
    });

    return () => {
      unsubConfig();
      unsubProducts();
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const [unifiedCart, setUnifiedCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('unified_cart_v2');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [unifiedGiftList, setUnifiedGiftList] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem('unified_gift_list_v2');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [unifiedFavorites, setUnifiedFavorites] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem('unified_favorites_v2');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem('unified_cart_v2', JSON.stringify(unifiedCart));
  }, [unifiedCart]);

  useEffect(() => {
    const handleCartUpdate = () => {
      try {
        const saved = localStorage.getItem('unified_cart_v2');
        if (saved) setUnifiedCart(JSON.parse(saved));
      } catch (e) {
        console.error(e);
      }
    };
    window.addEventListener('cart-updated', handleCartUpdate);
    return () => window.removeEventListener('cart-updated', handleCartUpdate);
  }, []);

  useEffect(() => {
    localStorage.setItem('unified_gift_list_v2', JSON.stringify(unifiedGiftList));
  }, [unifiedGiftList]);

  useEffect(() => {
    localStorage.setItem('unified_favorites_v2', JSON.stringify(unifiedFavorites));
  }, [unifiedFavorites]);

  useEffect(() => {
    const handleGiftListUpdate = () => {
      try {
        const saved = localStorage.getItem('unified_gift_list_v2');
        if (saved) setUnifiedGiftList(JSON.parse(saved));
      } catch (e) {
        console.error(e);
      }
    };
    const handleFavoritesUpdate = () => {
      try {
        const saved = localStorage.getItem('unified_favorites_v2');
        if (saved) setUnifiedFavorites(JSON.parse(saved));
      } catch (e) {
        console.error(e);
      }
    };
    window.addEventListener('giftlist-updated', handleGiftListUpdate);
    window.addEventListener('favorites-updated', handleFavoritesUpdate);
    return () => {
      window.removeEventListener('giftlist-updated', handleGiftListUpdate);
      window.removeEventListener('favorites-updated', handleFavoritesUpdate);
    };
  }, []);

  const totalCartCount = useMemo(() => {
    return unifiedCart.reduce((sum, item) => sum + (item.quantity || 1), 0);
  }, [unifiedCart]);

  const isCustomerPortalRoute = [
    '/minha-experiencia',
    '/cliente',
    '/login',
    '/cadastro',
    '/perfil',
  ].some((route) => location.pathname.startsWith(route));

  if (isCustomerPortalRoute) {
    return (
      <div
        data-surface="site"
        className="site-root app-wrapper w-full min-h-screen bg-[#FAF8F5] text-[#1B2537] overflow-x-clip"
      >
        <Suspense fallback={<SiteRouteLoader />}>
          <Routes>
            <Route path="/minha-experiencia/*" element={<MinhaExperienciaPage />} />
            <Route path="/cliente/*" element={<MinhaExperienciaPage />} />
            <Route path="/login" element={<MinhaExperienciaPage />} />
            <Route path="/cadastro" element={<MinhaExperienciaPage />} />
            <Route path="/perfil" element={<MinhaExperienciaPage />} />
            <Route path="*" element={<Navigate to="/minha-experiencia" replace />} />
          </Routes>
        </Suspense>
      </div>
    );
  }

  return (
    <div
      data-surface="site"
      className="site-root app-wrapper w-full flex flex-col items-stretch min-h-screen bg-[#FAF8F5] text-[#1B2537] overflow-x-clip"
    >
      <SiteHeader
        onOpenSearch={() => setIsGlobalSearchOpen(true)}
        cartCount={totalCartCount}
      />

      <div className="flex-grow flex flex-col relative">
        {location.pathname !== '/' && !location.pathname.startsWith('/loja') && (
          <div className="block">
            <BotaoVoltar variant="dark" />
          </div>
        )}

        <Suspense fallback={<SiteRouteLoader />}>
          <Routes>
            {/* 1. LANDINGPAGE (Entrada institucional / comercial permanente) */}
            <Route
              path="/"
              element={
                <EntryView
                  config={effectiveConfig}
                  allProducts={allProducts}
                  onOpenSearch={() => setIsGlobalSearchOpen(true)}
                />
              }
            />

            {/* 2. LOJA (Catálogo completo de produtos disponíveis) */}
            <Route
              path="/loja"
              element={
                <CompanyCatalogWrapper
                  allProducts={allProducts}
                  companyId="madrinha"
                  config={effectiveConfig}
                  cart={unifiedCart}
                  setCart={setUnifiedCart}
                  giftList={unifiedGiftList}
                  setGiftList={setUnifiedGiftList}
                  favorites={unifiedFavorites}
                  setFavorites={setUnifiedFavorites}
                  onOpenGlobalSearch={() => setIsGlobalSearchOpen(true)}
                />
              }
            />

            {/* 3. LISTA DE PRESENTES */}
            <Route path="/listadepresentes" element={<GiftListInfoView />} />
            <Route path="/consulta/:code" element={<GiftListView setCarts={setUnifiedCart} config={effectiveConfig} />} />
            <Route path="/comofunciona-lp" element={<GiftListHowItWorksView />} />

            {/* 4. MONTE SEU KIT */}
            <Route path="/monte-seu-kit" element={<KitConstructor allProducts={allProducts} setCarts={setUnifiedCart} />} />
            <Route path="/kit-meukit" element={<Navigate to="/monte-seu-kit" replace />} />
            <Route path="/comomontar" element={<HowToBuildKitView />} />

            {/* 5. KIT PRONTO */}
            <Route path="/kits" element={<KitsView allProducts={allProducts} setCarts={setUnifiedCart} />} />
            <Route path="/kits-prontos" element={<Navigate to="/kits" replace />} />

            {/* 6. CHECKOUT */}
            <Route path="/checkout" element={<CheckoutPage config={effectiveConfig} />} />
            <Route path="/checkout/:id" element={<CheckoutPage config={effectiveConfig} />} />
            <Route path="/ped-:code" element={<CheckoutPage config={effectiveConfig} />} />
            <Route path="/checkoutdois/:code" element={<CheckoutPage config={effectiveConfig} />} />
            <Route path="/client-checkout/:code" element={<CheckoutPage config={effectiveConfig} />} />
            <Route path="/pagamento-restante/:slug" element={<PublicOrderPaymentPage />} />
            <Route path="/pagamento/:slug" element={<PublicOrderPaymentPage />} />

            {/* Páginas Institucionais & Campanhas */}
            <Route path="/comemorativas/:slug" element={<CommemorativeCampaignPage allProducts={allProducts} />} />
            <Route path="/promocao/:slug" element={<PromotionalCampaignPage allProducts={allProducts} />} />
            <Route path="/feedclientes" element={<CustomerFeedbackView />} />
            <Route path="/colecoes" element={<ColecoesView allProducts={allProducts} />} />
            <Route path="/personalize" element={<PersonalizePage />} />
            <Route path="/sobrenos" element={<AboutMeView />} />
            <Route path="/rastreamento" element={<TrackingView onBack={() => window.history.back()} />} />
            <Route path="/document" element={<DocumentSearch onGoBack={() => window.history.back()} />} />
            <Route path="/studiomockup" element={<StudioPage />} />

            {/* Aliases de Compatibilidade */}
            <Route path="/vitrine" element={<Navigate to="/loja" replace />} />
            <Route path="/produtos" element={<Navigate to="/loja" replace />} />
            <Route path="/atelies" element={<Navigate to="/loja" replace />} />
            <Route path="/lapallyra" element={<Navigate to="/loja" replace />} />
            <Route path="/pallyra" element={<Navigate to="/loja" replace />} />
            <Route path="/comamorguennita" element={<Navigate to="/loja" replace />} />
            <Route path="/guennita" element={<Navigate to="/loja" replace />} />
            <Route path="/mimadasim" element={<Navigate to="/loja" replace />} />
            <Route path="/mimada" element={<Navigate to="/loja" replace />} />
            <Route path="/tuttymimo" element={<Navigate to="/loja" replace />} />
            <Route path="/tutty" element={<Navigate to="/loja" replace />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </div>
      <Footer config={effectiveConfig} />
      {isHomeOrCatalog && <CustomerSocialProofToast currentCompany={currentCompany} products={allProducts} />}

      {isGlobalSearchOpen && (
        <Suspense fallback={null}>
          <GlobalSearchView
            isOpen={isGlobalSearchOpen}
            onClose={() => setIsGlobalSearchOpen(false)}
            allProducts={allProducts}
          />
        </Suspense>
      )}
    </div>
  );
}
