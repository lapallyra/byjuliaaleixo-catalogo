import React, { useState, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  ArrowLeft, 
  Search, 
  Filter, 
  ShoppingCart, 
  Package, 
  ChevronLeft, 
  ChevronRight,
  X,
  Sparkle,
  Diamond,
  Heart,
  Flower2,
  Stamp,
  Briefcase,
  ShoppingBasket,
  Coffee,
  Palette,
  LayoutGrid,
  Database,
  LogIn,
  Flame,
  Star,
  TrendingUp,
  Sparkles,
  Gift,
  Share2,
  MessageCircle,
  MessageSquare,
  Wand2,
  Loader2,
  Check,
  Megaphone,
  Clock
} from 'lucide-react';
import { CompanyId, AppConfig, Product, CartItem, SiteSettings, Campaign, ProductTaxonomy } from '../types';
import { CartSidebar } from './CartSidebar';
import { GiftListSidebar } from './GiftListSidebar';
import { SuggestionBox } from './SuggestionBox';
import { ProductDetailPage } from './ProductDetailPage';
import { ColecoesView } from './ColecoesView';
import { ProductCard } from './ui/ProductCard';


import { CatalogHeader } from './Catalog/CatalogHeader';
import { FloatingMenu } from './Catalog/FloatingMenu';
import { CatalogInfoBar } from './Catalog/CatalogInfoBar';
import { CatalogHierarchyNav } from './Catalog/CatalogHierarchyNav';
import { FeaturedProductsCarousel } from './Catalog/FeaturedProductsCarousel';
import { subscribeToProducts, addProduct, getSiteSettings, getGlobalSettings, getGiftList, subscribeToCampaigns } from '../services/firebaseService';
import { subscribeToProductTaxonomy } from '../services/productTaxonomyService';
import {
  buildPublicStoreTaxonomyTree,
  EMPTY_PRODUCT_TAXONOMY,
  matchesProductHierarchyFilter,
  matchesProductTaxonomySearch,
  normalizeTaxonomyName,
} from '../utils/productTaxonomy';
import { functions } from '../lib/firebase';
import { httpsCallable } from 'firebase/functions';
import { PRODUCTS, INITIAL_CONFIG } from '../constants';
import { useAuth } from './AuthProvider';
import { login } from '../lib/firebase';
import { useNavigate, useLocation } from 'react-router-dom';
import { themes, getTheme } from '../lib/theme';
import { formatCurrency } from '../lib/currencyUtils';
import { ImageWithFallback } from './ImageWithFallback';
import { buildWhatsappUrl } from '../lib/whatsapp';
import { matchesAtelierScope } from '../services/atelierScopePolicy';
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from '../config/company';

interface CatalogViewProps {
  companyId: CompanyId;
  config: AppConfig;
  allProducts: Product[]; // Keep for initial/fallback, but we'll use state
  cart: CartItem[];
  giftList: Product[];
  onAddToCart: (product: Product, quantity?: number) => void;
  onRemoveFromCart: (id: string) => void;
  onUpdateQuantity: (id: string, delta: number) => void;
  onSetQuantity: (id: string, quantity: number) => void;
  onAddToGiftList: (product: Product) => void;
  onAddToFavorite?: (product: Product) => void;
  onRemoveFromGiftList: (id: string) => void;
  onGoBack: () => void;
  onCheckoutComplete: () => void;
  onOpenAdmin: () => void;
  onOpenGlobalSearch?: () => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  companyId,
  config,
  allProducts,
  cart,
  giftList,
  onAddToCart,
  onRemoveFromCart,
  onUpdateQuantity,
  onSetQuantity,
  onAddToGiftList,
  onAddToFavorite,
  onRemoveFromGiftList,
  onGoBack,
  onCheckoutComplete,
  onOpenAdmin,
  onOpenGlobalSearch
}) => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useMemo(() => getTheme(companyId), [companyId]);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  useEffect(() => {
    const unsubCampaigns = subscribeToCampaigns((data) => {
      setCampaigns(data);
    }, companyId);
    return () => unsubCampaigns();
  }, [companyId]);

  const activeCampaigns = useMemo(() => {
    const now = new Date();
    return campaigns.filter(c => {
      if (!c.active) return false;
      
      // Check target pages
      if (c.targetPages && !c.targetPages.includes('catalog')) return false;

      // Check dates
      if (c.startDate) {
        const start = new Date(c.startDate);
        if (start > now) return false;
      }
      if (c.endDate) {
        const end = new Date(c.endDate);
        end.setHours(23, 59, 59, 999);
        if (end < now) return false;
      }

      return true;
    });
  }, [campaigns]);

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [globalSettings, setGlobalSettings] = useState<any>(null);
  const [taxonomy, setTaxonomy] = useState<ProductTaxonomy>(EMPTY_PRODUCT_TAXONOMY);
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(null);
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string | null>(null);
  const [selectedProductTypeId, setSelectedProductTypeId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'latest' | 'price_asc' | 'price_desc' | 'alphabetical' | 'bestselling'>('latest');
  const [view, setView] = useState<'catalog' | 'collections'>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState<{ label: string, type: 'product' | 'category' }[]>([]);
  const [isFiltering, setIsFiltering] = useState(false);

  useEffect(() => {
    const unsubTaxonomy = subscribeToProductTaxonomy(setTaxonomy);
    return () => unsubTaxonomy();
  }, []);

  const isLoja = !companyId || companyId === 'madrinha' || (companyId as string) === 'all';

  const companyProducts = useMemo(() => {
    const base = isLoja
      ? allProducts.filter(p => !p.isKit && p.isVisible !== false)
      : allProducts.filter(p => matchesAtelierScope(p, companyId, 'produtos') && !p.isKit && p.isVisible !== false);
    return base;
  }, [allProducts, companyId, isLoja]);

  const storeTaxonomyTree = useMemo(
    () => buildPublicStoreTaxonomyTree(companyProducts, taxonomy),
    [companyProducts, taxonomy]
  );

  // Auto-reset selections if a selected node is deactivated or no longer has available products
  useEffect(() => {
    if (!selectedCategoryKey) return;
    const catNode = storeTaxonomyTree.find((c) => c.key === selectedCategoryKey);
    if (!catNode) {
      setSelectedCategoryKey(null);
      setSelectedSubcategoryId(null);
      setSelectedProductTypeId(null);
      return;
    }
    if (selectedSubcategoryId) {
      const subNode = catNode.subcategories.find((s) => s.id === selectedSubcategoryId);
      if (!subNode) {
        setSelectedSubcategoryId(null);
        setSelectedProductTypeId(null);
        return;
      }
      if (selectedProductTypeId && !subNode.types.some((t) => t.id === selectedProductTypeId)) {
        setSelectedProductTypeId(null);
      }
    }
  }, [storeTaxonomyTree, selectedCategoryKey, selectedSubcategoryId, selectedProductTypeId]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const searchParam = params.get('search');
    if (searchParam) {
      setSearchQuery(searchParam);
    }
    const catParam = params.get('categoria');
    if (catParam && storeTaxonomyTree.length > 0) {
      const norm = normalizeTaxonomyName(catParam);
      const foundCat = storeTaxonomyTree.find(
        (c) => c.key === catParam || normalizeTaxonomyName(c.name) === norm
      );
      if (foundCat) {
        setSelectedCategoryKey(foundCat.key);
        const subParam = params.get('subcategoria');
        if (subParam) {
          const normSub = normalizeTaxonomyName(subParam);
          const foundSub = foundCat.subcategories.find(
            (s) => s.id === subParam || normalizeTaxonomyName(s.name) === normSub
          );
          if (foundSub) {
            setSelectedSubcategoryId(foundSub.id);
            const tipoParam = params.get('tipo');
            if (tipoParam) {
              const normTipo = normalizeTaxonomyName(tipoParam);
              const foundTipo = foundSub.types.find(
                (t) => t.id === tipoParam || normalizeTaxonomyName(t.name) === normTipo
              );
              if (foundTipo) {
                setSelectedProductTypeId(foundTipo.id);
              }
            }
          }
        }
      }
    }
  }, [location.search, storeTaxonomyTree]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSuggestions([]);
      return;
    }
    const q = normalizeTaxonomyName(searchQuery);
    const productMatches = companyProducts
      .filter(p => normalizeTaxonomyName(p.product_name).includes(q))
      .slice(0, 3)
      .map(p => ({ label: p.product_name, type: 'product' as const }));

    const taxonomyLabels: string[] = [];
    for (const cat of storeTaxonomyTree) {
      taxonomyLabels.push(cat.name);
      for (const sub of cat.subcategories) {
        taxonomyLabels.push(sub.name);
        for (const typ of sub.types) {
          taxonomyLabels.push(typ.name);
        }
      }
    }

    const categoryMatches = Array.from(new Set(taxonomyLabels))
      .filter(label => normalizeTaxonomyName(label).includes(q))
      .slice(0, 3)
      .map(label => ({ label, type: 'category' as const }));

    setSuggestions([...productMatches, ...categoryMatches]);
  }, [searchQuery, companyProducts, storeTaxonomyTree]);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  
  const highlights = useMemo(() => {
    if (!companyProducts || companyProducts.length === 0) return [];
    
    // Novidades: products from the last 7 days
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const newProducts = companyProducts.filter(p => {
      if (!p.createdAt) return false;
      let createdAtDate: Date;
      if (typeof (p.createdAt as any)?.toMillis === 'function') {
        createdAtDate = new Date((p.createdAt as any).toMillis());
      } else if (p.createdAt instanceof Date) {
        createdAtDate = p.createdAt;
      } else {
        const parsed = new Date(p.createdAt as any);
        createdAtDate = isNaN(parsed.getTime()) ? new Date(0) : parsed;
      }
      return createdAtDate >= sevenDaysAgo;
    });

    return newProducts.slice(0, 10);
  }, [companyProducts]);

  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isGiftListOpen, setIsGiftListOpen] = useState(false);
  const [isSuggestionOpen, setIsSuggestionOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isReadOnlyProduct, setIsReadOnlyProduct] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    // Auto deep-link to product details on load
    const prodParam = params.get('product');
    if (prodParam && allProducts.length > 0) {
      const found = allProducts.find(p => p.id === prodParam);
      if (found) {
        setSelectedProduct(found);
      }
    }
    if (params.get('openCart') === 'true') {
      setIsCartOpen(true);
      params.delete('openCart');
      const cleaned = params.toString();
      navigate(cleaned ? `${location.pathname}?${cleaned}` : location.pathname, { replace: true });
    }
  }, [location.search, location.pathname, allProducts, navigate]);

  useEffect(() => {
    const handleOpenCart = () => setIsCartOpen(true);
    window.addEventListener('open-cart-drawer', handleOpenCart);
    return () => window.removeEventListener('open-cart-drawer', handleOpenCart);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedProduct) {
      if (params.get('product') !== selectedProduct.id) {
        params.set('product', selectedProduct.id);
        const newSearch = params.toString();
        window.history.pushState(null, '', `${window.location.pathname}?${newSearch}`);
      }
    } else {
      if (params.has('product')) {
        params.delete('product');
        const newSearch = params.toString();
        const newPath = newSearch ? `${window.location.pathname}?${newSearch}` : window.location.pathname;
        window.history.pushState(null, '', newPath);
      }
    }
  }, [selectedProduct]);

  const [isSeeding, setIsSeeding] = useState(false);
  const [adminClickCount, setAdminClickCount] = useState(0);
  const [isAdminLoggingIn, setIsAdminLoggingIn] = useState(false);
  const highlightsScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollIntervalRef = useRef<NodeJS.Timeout | null>(null);

  const startScrolling = (direction: 'left' | 'right') => {
    if (scrollIntervalRef.current) return;
    scrollIntervalRef.current = setInterval(() => {
      if (highlightsScrollRef.current) {
        highlightsScrollRef.current.scrollBy({
          left: direction === 'right' ? 5 : -5,
          behavior: 'auto'
        });
      }
    }, 10);
  };

  const stopScrolling = () => {
    if (scrollIntervalRef.current) {
      clearInterval(scrollIntervalRef.current);
      scrollIntervalRef.current = null;
    }
  };

  const [searchedGiftList, setSearchedGiftList] = useState<any | null>(null);
  const [isSearchingList, setIsSearchingList] = useState(false);
  const [listSearchCode, setListSearchCode] = useState('');
  const [isSearchingLoading, setIsSearchingLoading] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'gift' } | null>(null);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const handleListSearch = async () => {
    if (!listSearchCode || listSearchCode.length < 5) return;
    setIsSearchingLoading(true);
    try {
      const code = listSearchCode.trim().toUpperCase();
      const list = await getGiftList(code);
      if (list) {
        setIsSearchingList(false);
        setListSearchCode('');
        navigate(`/consulta/${list.code}`);
      } else {
        setToast({ message: "Lista não encontrada. Verifique o código.", type: 'success' });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsSearchingLoading(false);
    }
  };

  // Dynamic Theme Injection
  useEffect(() => {
    if (!siteSettings) return;
    
    const root = document.documentElement;
    const prefix = 'madrinha';
    
    if (siteSettings.theme_primary_color) root.style.setProperty(`--theme-primary-${prefix}`, siteSettings.theme_primary_color);
    if (siteSettings.theme_accent_color) root.style.setProperty(`--theme-accent-${prefix}`, siteSettings.theme_accent_color);
    if (siteSettings.theme_text_color) root.style.setProperty(`--theme-text-${prefix}`, siteSettings.theme_text_color);
    
    // Inject global variables for usage in tailwind or inline styles
    root.style.setProperty('--dynamic-accent', siteSettings.theme_accent_color || theme.accentColor);
    root.style.setProperty('--dynamic-primary', siteSettings.theme_primary_color || theme.primaryColor);
    root.style.setProperty('--dynamic-text', siteSettings.theme_text_color || theme.textPrimary);
  }, [siteSettings, theme]);

  const handleSearch = async (val: string) => {
    setSearchQuery(val);
    setCurrentPage(1);
    
    // Check for gift list code
    if (val.length >= 7 && val.toUpperCase().startsWith('L') && val.toUpperCase().endsWith('P')) {
      const list = await getGiftList(val.toUpperCase());
      if (list) {
        setSearchedGiftList(list);
      }
    }
  };

  const handleBuyNow = (product: Product, quantity: number) => {
    onAddToCart(product, quantity);
    setIsCartOpen(true);
    setSelectedProduct(null);
  };

  const handleShare = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: companyName,
          text: 'Confira nosso catálogo de produtos!',
          url: url
        });
      } catch (err) {
        console.error('Erro ao compartilhar', err);
      }
    } else {
      navigator.clipboard.writeText(url);
      setToast({ message: 'Link copiado para a área de transferência!', type: 'success' });
    }
  };

  const handleHiddenAdminClick = () => {
    if (isAdmin) {
      onOpenAdmin();
      return;
    }
    const next = adminClickCount + 1;
    if (next >= 5) {
      onOpenAdmin();
      setAdminClickCount(0);
    } else {
      setAdminClickCount(next);
    }
  };

  const createSparkles = (e: React.MouseEvent) => {
    const pixieChars = ['✦', '✧', '•', '⋆'];
    const accentColor = siteSettings?.theme_accent_color || theme.accentColor;
    
    for (let i = 0; i < 4; i++) {
      setTimeout(() => {
        const pixie = document.createElement('div');
        pixie.className = 'pixie-dust';
        pixie.innerHTML = pixieChars[Math.floor(Math.random() * pixieChars.length)];
        
        const size = Math.random() * 10 + 5;
        pixie.style.fontSize = `${size}px`;
        pixie.style.left = `${e.clientX + (Math.random() - 0.5) * 20}px`;
        pixie.style.top = `${e.clientY + (Math.random() - 0.5) * 20}px`;
        pixie.style.color = accentColor;
        pixie.style.position = 'fixed';
        pixie.style.pointerEvents = 'none';
        pixie.style.zIndex = '100000';
        pixie.style.filter = `drop-shadow(0 0 5px ${accentColor}88)`;
        
        pixie.style.setProperty('--dx', `${(Math.random() - 0.5) * 100}px`);
        pixie.style.setProperty('--dy', `${(Math.random() - 0.5) * 100}px`);
        
        document.body.appendChild(pixie);
        setTimeout(() => pixie.remove(), 800);
      }, i * 50);
    }
  };

  useEffect(() => {
    // Force allow scroll
    document.body.style.overflow = 'auto';
    return () => {
      document.body.style.overflow = 'auto';
    };
  }, []);

  useEffect(() => {
    const loadSettings = async () => {
      const primary = await getSiteSettings(OFFICIAL_COMPANY_ID);
      const data = primary || await getSiteSettings('pallyra');
      if (data) setSiteSettings(data);
      const global = await getGlobalSettings();
      if (global) setGlobalSettings(global);
    };
    loadSettings();
  }, [companyId]);

  const seedDatabase = async () => {
    if (!isAdmin || isSeeding) return;
    setIsSeeding(true);
    try {
      const productsToSeed = PRODUCTS;
      for (const p of productsToSeed) {
        await addProduct(p);
      }
      setToast({ message: 'Produtos sincronizados com sucesso!', type: 'success' });
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      console.error(e);
      setToast({ message: 'Erro ao sincronizar produtos.', type: 'success' });
    } finally {
      setIsSeeding(false);
    }
  };

  const getCategoryIcon = (category: string) => {
    const icons: Record<string, any> = {
      'Papelaria': Stamp,
      'Corporativo': Briefcase,
      'Decoração': Palette,
      'Home Decor': Flower2,
      'Luxo': Diamond,
      'Beleza': Sparkle,
      'Fashion': ShoppingBasket,
      'Acessórios': Heart,
      'Utensílios': Coffee,
    };
    const Icon = icons[category] || Sparkle;
    return <Icon size={14} className="opacity-70" />;
  };

  const handleCategoryClick = (categoryKey: string | null) => {
    setIsFiltering(false);
    setSelectedCategoryKey(categoryKey);
    setSelectedSubcategoryId(null);
    setSelectedProductTypeId(null);
    setCurrentPage(1);
  };

  const handleSubcategoryClick = (subcategoryId: string | null) => {
    setIsFiltering(false);
    setSelectedSubcategoryId(subcategoryId);
    setSelectedProductTypeId(null);
    setCurrentPage(1);
  };

  const handleProductTypeClick = (productTypeId: string | null) => {
    setIsFiltering(false);
    setSelectedProductTypeId(productTypeId);
    setCurrentPage(1);
  };

  const selectedCategoryNode = useMemo(
    () => storeTaxonomyTree.find((c) => c.key === selectedCategoryKey) || null,
    [storeTaxonomyTree, selectedCategoryKey]
  );
  const selectedSubcategoryNode = useMemo(
    () =>
      selectedCategoryNode?.subcategories.find((s) => s.id === selectedSubcategoryId) ||
      null,
    [selectedCategoryNode, selectedSubcategoryId]
  );
  const selectedProductTypeNode = useMemo(
    () =>
      selectedSubcategoryNode?.types.find((t) => t.id === selectedProductTypeId) || null,
    [selectedSubcategoryNode, selectedProductTypeId]
  );

  const selectedCategory = selectedCategoryNode?.name || null;

  const companyName = config.site_name || OFFICIAL_COMPANY_NAME;
  const isotipo = siteSettings?.store_isotipo;

  const filteredProducts = useMemo(() => {
    let filtered = companyProducts.filter(p => {
      const matchesHierarchy = matchesProductHierarchyFilter(
        p,
        {
          categoryKey: selectedCategoryKey,
          subcategoryId: selectedSubcategoryId,
          productTypeId: selectedProductTypeId,
        },
        taxonomy
      );
      const matchesSearch = matchesProductTaxonomySearch(p, searchQuery, taxonomy);
      
      return matchesHierarchy && matchesSearch;
    });

    // Sort logic
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'price_asc':
          return (a.retail_price || 0) - (b.retail_price || 0);
        case 'price_desc':
          return (b.retail_price || 0) - (a.retail_price || 0);
        case 'alphabetical':
          return a.product_name.localeCompare(b.product_name);
        case 'bestselling':
          return (b.salesCount || 0) - (a.salesCount || 0);
        case 'latest':
        default:
          const dateA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
          const dateB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
          return dateB - dateA;
      }
    });
  }, [
    companyProducts,
    selectedCategoryKey,
    selectedSubcategoryId,
    selectedProductTypeId,
    taxonomy,
    searchQuery,
    sortBy,
  ]);

  const clearFilters = () => {
    setSelectedCategoryKey(null);
    setSelectedSubcategoryId(null);
    setSelectedProductTypeId(null);
    setSearchQuery('');
    setSortBy('latest');
    setCurrentPage(1);
  };

  const hasActiveFilters =
    selectedCategoryKey || selectedSubcategoryId || selectedProductTypeId || searchQuery || sortBy !== 'latest';

  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage);
  const paginatedProducts = filteredProducts.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const cartTotal = cart.reduce((sum, item) => sum + (item.retail_price * item.quantity), 0);

  const renderProductImage = (image: string | undefined | null, className: string = "", transform?: any) => {
    return (
      <ImageWithFallback 
        src={image || ''} 
        alt="Product"
        className={`${className} object-cover w-full h-full`}
        containerClassName="w-full h-full absolute inset-0"
        isThumbnail={true}
      />
    );
  };

  return (
    <div 
      className={`vitrine-root min-h-[100dvh] pt-0 ${theme.bg} flex flex-col relative theme-madrinha`}
    >
      <CatalogHeader 
        companyName={companyName}
        theme={theme}
        onCartClick={() => setIsCartOpen(true)}
        cartCount={cart.reduce((sum, i) => sum + i.quantity, 0)}
        onSearch={handleSearch}
        onGoBack={() => {
          if (selectedProduct) {
            setSelectedProduct(null);
            setIsReadOnlyProduct(false);
          } else if (window.history.length > 1) {
            navigate(-1);
          } else {
            onGoBack();
          }
        }}
        onGiftListClick={() => setIsSearchingList(true)}
        giftListCount={giftList.length}
        onViewAll={() => { handleCategoryClick(null); setView('catalog'); }}
        onViewCollections={() => setView('collections')}
        onViewNews={() => highlightsScrollRef.current?.scrollIntoView({ behavior: 'smooth' })}
        onViewContact={() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })}
        onProfileClick={() => {
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        }}
        onFilterClick={() => {
          const catMenu = document.querySelector('.category-pill-container') || document.querySelector('.catalog-info-bar');
          if (catMenu) catMenu.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
        logoUrl={isotipo}
        companyId={companyId}
        searchQuery={searchQuery}
        suggestions={suggestions}
        onSelectSuggestion={(label) => handleSearch(label)}
        onOpenGlobalSearch={onOpenGlobalSearch}
      />
      
      <div className="flex-1 flex overflow-hidden">
        {selectedProduct ? (
          <div className="flex-1 overflow-y-auto bg-[#FAFAF9]" id="product-detail-scroll-container">
            <ProductDetailPage 
              product={selectedProduct}
              onClose={() => {
                setSelectedProduct(null);
                setIsReadOnlyProduct(false);
              }}
              onAddToCart={(prod, qty) => {
                if (qty === 0) {
                  setSelectedProduct(prod);
                  const container = document.getElementById('product-detail-scroll-container');
                  if (container) container.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                  onAddToCart(prod, qty);
                }
              }}
              onAddToGiftList={isReadOnlyProduct ? undefined : (prod) => {
                onAddToGiftList?.(prod);
              }}
              allProducts={allProducts}
              companyId={companyId}
            />
          </div>
        ) : view === 'collections' ? (
          <ColecoesView allProducts={allProducts} />
        ) : (
          <>
            {/* Content Area */}
            <div className="flex-1 flex flex-col min-h-0 bg-[#FAF8F5] overflow-y-auto scrollbar-none pt-1">
              
              {!selectedCategory && !searchQuery && highlights.length > 0 && (
                <div ref={highlightsScrollRef} className="border-b border-[#D4AF37]/15 pb-4">
                  <div className="w-full px-2 sm:px-3 pt-6 pb-2 text-left">
                    <span className="text-[9px] font-sans font-black tracking-[0.3em] uppercase text-[#D4AF37]">
                      Lançamentos
                    </span>
                    <h2 className="whitespace-nowrap overflow-visible text-[clamp(1.45rem,4.5vw,2.25rem)] font-mea-culpa text-[#0F2C59] tracking-tight leading-[1.42] py-1 px-1.5 mt-1">
                      Novidades
                    </h2>
                  </div>
                  <FeaturedProductsCarousel 
                    products={highlights}
                    theme={theme}
                    companyId={companyId}
                    onSelectProduct={(product) => setSelectedProduct(product)}
                    onAddToCart={(prod, qty) => onAddToCart(prod, qty)}
                    onAddToGiftList={(prod) => onAddToGiftList?.(prod)}
                    onAddToFavorite={(prod) => onAddToFavorite?.(prod)}
                  />
                </div>
              )}

              {/* Campaign Carousels & Product Highlights */}
              {!selectedCategory && !searchQuery && activeCampaigns.map((camp) => {
                if (camp.type === 'carousel') {
                  const campaignProducts = companyProducts.filter(p => camp.items?.includes(p.id));
                  if (campaignProducts.length === 0) return null;
                  return (
                    <div key={camp.id} className="border-b border-[#D4AF37]/15 pb-4 mt-4">
                      <div className="w-full px-2 sm:px-3 pt-6 pb-2 text-left">
                        <span className="text-[9px] font-sans font-black tracking-[0.3em] uppercase text-[#D4AF37]">
                          {camp.subtitle || "Seleção Exclusiva"}
                        </span>
                        <h2 className="whitespace-nowrap overflow-visible text-[clamp(1.35rem,4.2vw,2.2rem)] font-mea-culpa text-[#0F2C59] tracking-tight leading-[1.42] py-1 px-1.5 mt-1">
                          {camp.title}
                        </h2>
                        {camp.description && (
                          <p className="text-xs text-[#1B2537]/70 font-sans tracking-wide max-w-lg mt-1">
                            {camp.description}
                          </p>
                        )}
                      </div>
                      <FeaturedProductsCarousel 
                        products={campaignProducts}
                        theme={theme}
                        companyId={companyId}
                        onSelectProduct={(product) => setSelectedProduct(product)}
                        onAddToCart={(prod, qty) => onAddToCart(prod, qty)}
                        onAddToGiftList={(prod) => onAddToGiftList?.(prod)}
                        onAddToFavorite={(prod) => onAddToFavorite?.(prod)}
                      />
                    </div>
                  );
                }

                if (camp.type === 'product_highlight' && camp.highlightProductId) {
                  const highlightProd = companyProducts.find(p => p.id === camp.highlightProductId);
                  if (!highlightProd) return null;
                  return (
                    <div key={camp.id} className="w-full px-2 sm:px-3 py-8 border-b border-[#D4AF37]/15">
                      <div className="bg-white rounded-3xl p-4 sm:p-8 border border-[#D4AF37]/30 shadow-xs flex flex-col md:flex-row items-center gap-5 md:gap-10">
                        <div className="w-full md:w-1/2 aspect-square rounded-2xl overflow-hidden bg-[#FAF8F5] border border-[#E8E2D5]">
                          <img src={highlightProd.image} className="w-full h-full object-cover hover:scale-103 transition-transform duration-500" referrerPolicy="no-referrer" />
                        </div>
                        <div className="w-full md:w-1/2 text-left space-y-4 md:space-y-6 min-w-0">
                          <span className="text-[9px] font-sans font-black tracking-[0.3em] uppercase text-[#D4AF37]">
                            {camp.subtitle || "Destaque do Madrinha"}
                          </span>
                          <h2 className="whitespace-nowrap overflow-visible text-[clamp(1.3rem,4vw,2.35rem)] font-mea-culpa text-[#0F2C59] tracking-tight leading-[1.42] py-1 px-1.5">
                            {highlightProd.product_name}
                          </h2>
                          {highlightProd.description && (
                            <p className="text-xs md:text-sm text-[#1B2537]/75 font-sans tracking-wide leading-relaxed max-w-md">
                              {highlightProd.description}
                            </p>
                          )}
                          <div className="space-y-1">
                            {(() => {
                              const highlightPrice = highlightProd.retail_price || highlightProd.current_price || 0;
                              return (
                                <>
                                  {highlightProd.original_price && highlightProd.original_price > highlightPrice && (
                                    <span className="text-[11px] font-poppins font-medium tracking-tight text-[#1B2537]/50 line-through tabular-nums">
                                      {formatCurrency(highlightProd.original_price)}
                                    </span>
                                  )}
                                  <div className="text-2xl font-poppins font-semibold text-[#0F2C59] tracking-tight tabular-nums">
                                    {formatCurrency(highlightPrice)}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                          <div className="flex flex-wrap gap-2.5 sm:gap-4 pt-2">
                            <button 
                              onClick={() => setSelectedProduct(highlightProd)}
                              className="px-4 py-3 bg-[#0F2C59] text-white rounded-full text-[10px] font-sans font-bold uppercase tracking-widest hover:bg-[#1B3F7A] transition-all shadow-sm cursor-pointer"
                            >
                              Ver Detalhes
                            </button>
                            <button 
                              onClick={() => onAddToCart(highlightProd, 1)}
                              className="px-4 py-3 bg-[#FAF8F5] border border-[#D4AF37]/60 text-[#0F2C59] rounded-full text-[10px] font-sans font-bold uppercase tracking-widest hover:bg-[#D4AF37]/15 transition-all shadow-sm cursor-pointer"
                            >
                              Adicionar à Sacola
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                }

                return null;
              })}
              
              {/* Main Scroll Content */}
              <main className="px-2 sm:px-3 py-2 relative">

                <div className="w-full h-full flex flex-col pt-1">
                  
                  <CatalogHierarchyNav
                    tree={storeTaxonomyTree}
                    selectedCategoryKey={selectedCategoryKey}
                    selectedSubcategoryId={selectedSubcategoryId}
                    selectedProductTypeId={selectedProductTypeId}
                    totalAvailableProducts={companyProducts.length}
                    onSelectCategory={handleCategoryClick}
                    onSelectSubcategory={handleSubcategoryClick}
                    onSelectProductType={handleProductTypeClick}
                  />

                  <CatalogInfoBar 
                    selectedCategory={selectedCategory}
                    selectedSubcategory={selectedSubcategoryNode?.name || null}
                    selectedProductType={selectedProductTypeNode?.name || null}
                    sortBy={sortBy}
                    onSortChange={(val) => setSortBy(val as any)}
                    hasActiveFilters={!!hasActiveFilters}
                    onClearFilters={clearFilters}
                    searchQuery={searchQuery}
                    totalResults={filteredProducts.length}
                    onClearSearch={() => handleSearch('')}
                  />

              {/* Loading Overlay between Filters */}
              <AnimatePresence mode="wait">
                {isFiltering ? (
                  <motion.div 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="flex flex-col items-center justify-center py-40"
                  >
                    <div className="relative mb-6">
                      <motion.div 
                        animate={{ rotate: 360 }}
                        transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
                        className="text-[#3D2E24]/10"
                      >
                        <Loader2 size={40} strokeWidth={1} />
                      </motion.div>
                    </div>
                    <span className="text-[9px] font-sans font-bold uppercase tracking-[0.4em] text-[#3D2E24]/40">Carregando Loja</span>
                  </motion.div>
                ) : (
                  <motion.div
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -15 }}
                    transition={{ duration: 0.5 }}
                  >
                    {/* Grid - Premium Vertical Cards Showcase */}
                    {filteredProducts.length > 0 ? (
                      <>
                      <div id="catalog-grid" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 lg:gap-4 pb-20 px-0">
                        {paginatedProducts.map((product, idx) => (
                            <ProductCard 
                              key={`prod-${product.id}-${idx}`}
                              product={product}
                              theme={theme}
                              onAddToCart={(prod, qty) => onAddToCart(prod, qty)}
                              onAddToGiftList={(prod) => onAddToGiftList?.(prod)}
                              onAddToFavorite={(prod) => onAddToFavorite?.(prod)}
                              onClick={() => setSelectedProduct(product)}
                            />
                        ))}
                      </div>
                      
                      {/* Pagination Controls */}
                      {totalPages > 1 && (
                        <div className="flex justify-center items-center gap-4 py-8 pb-32">
                          <button 
                            onClick={() => {
                              setCurrentPage(p => Math.max(1, p - 1));
                              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            disabled={currentPage === 1}
                            className={`p-2 rounded-full border border-neutral-200 text-neutral-600 hover:bg-neutral-50 disabled:opacity-30 disabled:cursor-not-allowed`}
                          >
                            <ChevronLeft size={20} />
                          </button>
                          <span className="text-neutral-500 font-sans tracking-widest uppercase font-black text-[10px]">
                            {currentPage} / {totalPages}
                          </span>
                          <button 
                            onClick={() => {
                              setCurrentPage(p => Math.min(totalPages, p + 1));
                              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            disabled={currentPage === totalPages}
                            className={`p-2 rounded-full border border-neutral-200 text-neutral-600 hover:bg-neutral-50 disabled:opacity-30 disabled:cursor-not-allowed`}
                          >
                            <ChevronRight size={20} />
                          </button>
                        </div>
                      )}
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center py-16 px-3 text-center max-w-3xl mx-auto">
                        <div className="w-16 h-16 bg-white border border-[#e8dcc8]/40 rounded-full flex items-center justify-center mb-6 text-[#cca062] shadow-sm animate-pulse">
                          <Search size={28} strokeWidth={1.5} />
                        </div>
                        <h3 className="text-2xl font-serif text-[#3A312D] mb-2 italic">Nenhum tesouro encontrado</h3>
                        <p className="text-xs text-neutral-500 font-sans tracking-wide max-w-md mb-8 leading-relaxed">
                          Não encontramos produtos para "<span className="font-semibold text-neutral-800">{searchQuery}</span>" {selectedCategory ? `na categoria ${selectedCategory}` : ''}. Que tal ajustar sua busca ou explorar as coleções do nosso madrinha?
                        </p>

                        <div className="flex flex-wrap justify-center gap-3 mb-10">
                          <button 
                            onClick={() => handleSearch('')}
                            className="px-5 py-2.5 bg-[#3A312D] text-white rounded-full text-[10px] font-sans font-bold uppercase tracking-widest hover:bg-[#52443e] transition-all shadow-sm cursor-pointer"
                          >
                            Limpar Busca
                          </button>
                          <button 
                            onClick={clearFilters}
                            className="px-5 py-2.5 bg-white border border-[#e8dcc8]/60 text-neutral-700 rounded-full text-[10px] font-sans font-bold uppercase tracking-widest hover:bg-neutral-50 transition-all shadow-sm cursor-pointer"
                          >
                            Ver Todo o Catálogo
                          </button>
                        </div>

                        {/* Smart Category Discovery */}
                        <div className="w-full bg-white/40 backdrop-blur-sm border border-[#e8dcc8]/20 rounded-2xl p-6 text-left">
                          <h4 className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#cca062] mb-4 font-poppins text-center">Explorar Outras Coleções</h4>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {storeTaxonomyTree.map((cat) => {
                              return (
                                <button
                                  key={cat.key}
                                  onClick={() => {
                                    handleCategoryClick(cat.key);
                                    handleSearch('');
                                  }}
                                  className="flex items-center gap-3 p-3 bg-white hover:bg-white/95 border border-neutral-100 hover:border-[#cca062]/40 rounded-xl transition-all shadow-sm hover:shadow-md text-left group cursor-pointer"
                                >
                                  <div className="w-8 h-8 flex items-center justify-center rounded-full bg-[#3A312D]/5 group-hover:bg-[#3A312D] text-[#3A312D] group-hover:text-[#cca062] transition-all shrink-0">
                                    {getCategoryIcon(cat.name)}
                                  </div>
                                  <span className="text-[11px] font-bold text-neutral-700 group-hover:text-neutral-900 transition-colors uppercase tracking-wider truncate">
                                    {cat.name}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

          {/* Sticky Boutique Floating Checkout Trigger - Removed as requested */}
          
        </main>
      </div>
      </>
      )}
    </div>

    {/* Footer Legal & Copyright - Slim & Compact */}
    <footer className={`flex-shrink-0 w-full py-4 sm:py-5 border-t ${theme.borderLine} text-center px-2 sm:px-3 bg-white/70 backdrop-blur-md relative z-10`}>
        <div className="w-full">
          <p className="text-[8px] font-sans font-black tracking-[0.25em] mb-1.5 uppercase text-neutral-600 opacity-70 text-center">
            Avisos Legais, Direitos e Produção
          </p>
          <p className="text-[8.5px] sm:text-[9px] leading-relaxed font-normal font-sans text-neutral-500 max-w-4xl mx-auto text-center">
            Ao realizar um pedido em nossa plataforma, você consente com os termos regulados de confecção artesanal exclusiva. O ciclo de produção e entrega dos produtos sob encomenda respeita o prazo especificado em cada item, dependendo da especificidade, complexidade e ordem de fila de solicitações do madrinha. As fotografias são meramente ilustrativas e editoriais; cores e acabamentos podem sofrer mudanças de cor dependendo da configuração de seu dispositivo. Dados de faturamento coletados operam sob conformidade e proteção legal vigentes.
          </p>
        </div>
    </footer>

    <AnimatePresence>
        {isCartOpen && (
          <CartSidebar
            key="cart-sidebar"
            cart={cart}
            onClose={() => setIsCartOpen(false)}
            onRemove={onRemoveFromCart}
            onUpdateQty={onUpdateQuantity}
            onSetQty={onSetQuantity}
            companyId={companyId}
          />
        )}

        {isGiftListOpen && (
          <GiftListSidebar
            key="gift-list-sidebar"
            giftList={giftList}
            onClose={() => setIsGiftListOpen(false)}
            onRemove={onRemoveFromGiftList}
            theme={theme}
            companyId={companyId}
          />
        )}

        <SuggestionBox
           key="suggestion-box"
           companyId={companyId}
           hideTrigger
           isOpenExternal={isSuggestionOpen}
           onCloseExternal={() => setIsSuggestionOpen(false)}
        />
        
        {isSearchingList && (
          <div key="gift-list-search-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
            {/* Backdrop style */}
            <div 
              onClick={() => setIsSearchingList(false)}
              className="absolute inset-0 bg-[#3A312D]/40 backdrop-blur-sm transition-opacity"
            />
            {/* Modal Body */}
            <div className="bg-white rounded-[24px] w-full max-w-sm border border-[#e8dcc8]/50 p-6 shadow-xl relative z-10 animate-fade-in text-center font-sans">
              <h3 className="text-xl font-mea-culpa text-[#3A312D] mb-1 font-normal">Buscar Lista</h3>
              <p className="text-[10.5px] text-[#6d5443]/70 font-light mb-4">Insira o código de 5 dígitos para encontrar a lista de presentes</p>
              
              <input 
                type="text"
                maxLength={5}
                value={listSearchCode}
                onChange={(e) => setListSearchCode(e.target.value.toUpperCase())}
                placeholder="Ex: LUISA"
                className="w-full text-center tracking-[0.15em] font-semibold text-sm uppercase px-3 py-2.5 bg-white border border-[#e8dcc8]/40 rounded-xl focus:outline-none focus:border-[#cca062] mb-4 text-[#3A312D] font-poppins"
              />

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsSearchingList(false)}
                  className="flex-1 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider font-poppins border border-[#e8dcc8]/60 text-[#3A312D] hover:bg-[#3A312D]/5 transition-all outline-none cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleListSearch}
                  disabled={isSearchingLoading || listSearchCode.length < 5}
                  className="flex-1 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider font-poppins bg-[#3A312D] text-white hover:bg-[#cca062] hover:text-[#3A312D] transition-all disabled:opacity-50 disabled:pointer-events-none outline-none cursor-pointer"
                >
                  {isSearchingLoading ? 'Buscando...' : 'Buscar'}
                </button>
              </div>
            </div>
          </div>
        )}



        {toast && (
          <motion.div
            key="catalog-toast"
            initial={{ opacity: 0, y: 50, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 50, x: '-50%' }}
            className="fixed bottom-6 sm:bottom-32 left-1/2 -translate-x-1/2 z-[5000] px-5 sm:px-8 py-4 sm:py-5 bg-black text-white text-xs font-black uppercase tracking-widest rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.5)] border border-white/20 flex items-center gap-3 sm:gap-4 w-[calc(100vw-1.5rem)] max-w-sm justify-center"
          >
            {toast.type === 'gift' ? (
              <div className="p-2 rounded-full bg-pink-500 text-white">
                <Gift size={18} strokeWidth={2.5} />
              </div>
            ) : (
              <div className="p-2 rounded-full bg-amber-500 text-white">
                <ShoppingCart size={18} strokeWidth={2.5} />
              </div>
            )}
            <span className="flex-1 text-center">{toast.message}</span>
            <div className="w-8 h-px bg-white/20 mx-2" />
            <Sparkles size={14} className="text-[#D4AF37] animate-pulse" />
          </motion.div>
        )}
      </AnimatePresence>

        <FloatingMenu 
          cartCount={cart.reduce((sum, i) => sum + i.quantity, 0)}
          giftListCount={giftList.length}
          onCartClick={() => setIsCartOpen(true)}
          onGiftListClick={() => setIsGiftListOpen(true)}
          onSuggestionClick={() => setIsSuggestionOpen(true)}
          whatsappUrl={buildWhatsappUrl(config.whatsapp_number)}
          theme={theme}
        />
        
    </div>
  );
};
