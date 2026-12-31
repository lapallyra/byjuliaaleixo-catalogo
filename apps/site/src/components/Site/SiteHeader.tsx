import React, { useState, useEffect } from 'react';
import { Search, User as UserIcon, ShoppingBag } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthProvider';
import { getSiteSettings } from '../../services/firebaseService';
import { SiteSettings } from '@lapallyra/contracts';

interface SiteHeaderProps {
  onOpenSearch?: () => void;
  cartCount?: number;
  onCartClick?: () => void;
}

/**
 * SiteHeader:
 * Header superior nobre e clean com escrita cursiva dourada neon "MADRINHA"
 * e barra de navegação oficial da nova arquitetura:
 * - LANDINGPAGE (Início)
 * - LOJA (Catálogo Completo)
 * - MONTE SEU KIT
 * - KIT PRONTO
 * - LISTA DE PRESENTES
 */
export const SiteHeader: React.FC<SiteHeaderProps> = ({ cartCount = 0, onCartClick }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [searchCode, setSearchCode] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);

  useEffect(() => {
    let active = true;
    getSiteSettings('madrinha').then((data) => {
      if (active && data) {
        setSiteSettings(data);
        if (data.store_isotipo) {
          let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
          if (!link) {
            link = document.createElement('link');
            link.type = 'image/png';
            link.rel = 'shortcut icon';
            document.getElementsByTagName('head')[0].appendChild(link);
          }
          link.href = data.store_isotipo;

          let appleLink: HTMLLinkElement | null = document.querySelector("link[rel='apple-touch-icon']");
          if (!appleLink) {
            appleLink = document.createElement('link');
            appleLink.rel = 'apple-touch-icon';
            document.getElementsByTagName('head')[0].appendChild(appleLink);
          }
          appleLink.href = data.store_isotipo;
        }
        if (!document.title || document.title === 'Ateliê dos Personalizados') {
          document.title = data.store_name || 'Madrinha dos Personalizados';
        }
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const currentPath = location.pathname;

  const navLinks = [
    { label: 'Início', path: '/', isExact: true },
    { label: 'Loja', path: '/loja', isExact: false, matchPrefixes: ['/loja', '/vitrine', '/produtos'] },
    { label: 'Monte seu Kit', path: '/monte-seu-kit', isExact: false, matchPrefixes: ['/monte-seu-kit', '/kit-meukit', '/comomontar'] },
    { label: 'Kit Pronto', path: '/kits', isExact: false, matchPrefixes: ['/kits'] },
    { label: 'Lista de Presentes', path: '/listadepresentes', isExact: false, matchPrefixes: ['/listadepresentes', '/consulta'] },
  ];

  const isLinkActive = (link: typeof navLinks[0]) => {
    if (link.isExact) return currentPath === link.path;
    if (link.matchPrefixes) {
      return link.matchPrefixes.some(p => currentPath.startsWith(p));
    }
    return currentPath.startsWith(link.path);
  };

  const handleTrackingSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchCode.trim()) {
      navigate(`/document?code=${searchCode.trim().toUpperCase()}`);
    } else {
      navigate('/document');
    }
    setMobileSearchOpen(false);
  };

  return (
    <header className="w-full relative z-30 select-none bg-[linear-gradient(180deg,#F2EAE0_0%,#F7F2EA_58%,#FAF8F5_100%)]">
      {/* Glow champanhe ultra sutil unificando todo o cabeçalho */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_50%_0%,rgba(212,175,55,0.10)_0%,rgba(250,248,245,0)_75%)] pointer-events-none" />

      {/* HEADER SUPERIOR NOBRE EM TONS PRÓXIMOS AO CORPO */}
      <div className="w-full py-2 sm:py-3.5 relative">
        <div className="public-container grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 relative z-10">
          {/* Busca Rápida no Topo (Esquerda) */}
          <div className="flex items-center justify-start min-w-0">
            {/* Mobile compact trigger */}
            <button
              type="button"
              onClick={() => setMobileSearchOpen(prev => !prev)}
              className="sm:hidden w-8 h-8 rounded-full bg-white/75 hover:bg-white text-[#0F2C59] border border-[#D4AF37]/35 hover:border-[#D4AF37] flex items-center justify-center transition-all duration-200 cursor-pointer"
              title="Rastrear pedido"
              aria-label="Rastrear pedido"
              aria-expanded={mobileSearchOpen}
            >
              <Search size={15} strokeWidth={1.9} />
            </button>

            {/* Tablet/Desktop inline form */}
            <form 
              onSubmit={handleTrackingSubmit}
              className="hidden sm:flex items-center gap-2 bg-white/70 border border-[#D4AF37]/30 rounded-full px-3.5 py-1.5 text-xs text-[#1B2537] hover:border-[#D4AF37]/65 focus-within:border-[#D4AF37] focus-within:bg-white/95 transition-all duration-200 w-full max-w-[210px] md:max-w-[240px]"
            >
              <Search size={13} strokeWidth={2} className="text-[#B38F4D] shrink-0" />
              <input 
                type="text" 
                value={searchCode}
                onChange={(e) => setSearchCode(e.target.value)}
                placeholder="Rastrear pedido..." 
                className="bg-transparent focus:outline-none w-full text-[#1B2537] placeholder-[#1B2537]/50 font-medium text-[11px] border-none p-0 tracking-[0.03em]" 
              />
            </form>
          </div>

          {/* Logotipo Principal ou Escrita Cursiva */}
          <div 
            onClick={() => navigate('/')}
            className="flex flex-col items-center justify-center cursor-pointer group py-0.5 px-1 min-w-0"
            role="button"
            aria-label="Ir para a página inicial da Madrinha"
          >
            {siteSettings?.store_logo ? (
              <div className="flex items-center justify-center py-1">
                <img
                  src={siteSettings.store_logo}
                  alt={siteSettings.store_name || "Madrinha dos Personalizados"}
                  className="object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                  style={{
                    maxHeight: window.innerWidth < 640 
                      ? `${siteSettings.store_logo_mobile_height || 36}px` 
                      : `${siteSettings.store_logo_desktop_height || 48}px`,
                    width: 'auto'
                  }}
                  referrerPolicy="no-referrer"
                />
              </div>
            ) : (
              <>
                <span
                  className="font-meaculpa text-[clamp(2.25rem,8vw,3.75rem)] text-[#0F2C59] leading-none tracking-wide text-center transition-all duration-300 group-hover:scale-[1.03] whitespace-nowrap"
                  style={{
                    fontFamily: "'Mea Culpa', cursive",
                    textShadow: '0 2px 18px rgba(212, 175, 55, 0.24)'
                  }}
                >
                  Madrinha
                </span>
                <span className="text-[8px] sm:text-[9px] uppercase tracking-[0.26em] sm:tracking-[0.32em] text-[#9E7B3B] font-sans font-semibold -mt-0.5 sm:-mt-1">
                  dos Personalizados
                </span>
              </>
            )}
          </div>

          {/* Ações Rápidas no Topo (Direita) */}
          <div className="flex items-center gap-1.5 sm:gap-2 justify-end shrink-0">
            {/* Sacola de compras / Carrinho rápido */}
            <button
              onClick={() => {
                if (onCartClick) {
                  onCartClick();
                } else if (currentPath.startsWith('/loja')) {
                  window.dispatchEvent(new CustomEvent('open-cart-drawer'));
                } else {
                  navigate('/loja?openCart=true');
                }
              }}
              className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/75 hover:bg-white text-[#0F2C59] border border-[#D4AF37]/35 hover:border-[#D4AF37] flex items-center justify-center transition-all duration-200 group cursor-pointer"
              title="Sacola de Compras"
              aria-label="Sacola de Compras"
            >
              <ShoppingBag size={15} strokeWidth={1.8} className="sm:w-4 sm:h-4 transition-transform group-hover:scale-110" />
              {cartCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-[#0F2C59] text-[#FAF8F5] border border-[#D4AF37]/70 text-[9px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                  {cartCount > 99 ? '99+' : cartCount}
                </span>
              )}
            </button>

            {/* Área do Cliente */}
            <button
              onClick={() => navigate('/minha-experiencia')}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/75 hover:bg-white text-[#0F2C59] border border-[#D4AF37]/35 hover:border-[#D4AF37] flex items-center justify-center transition-all duration-200 group cursor-pointer"
              title={user ? (user.displayName || 'Minha Conta') : 'Área do Cliente'}
              aria-label="Área do Cliente"
            >
              <UserIcon size={15} strokeWidth={1.8} className="sm:w-4 sm:h-4 transition-transform group-hover:scale-110" />
            </button>
          </div>
        </div>

        {/* Mobile expandable tracking bar */}
        {mobileSearchOpen && (
          <form 
            onSubmit={handleTrackingSubmit}
            className="sm:hidden mt-2 flex items-center gap-2 bg-white/90 border border-[#D4AF37]/45 rounded-full px-3.5 py-1.5 text-xs text-[#1B2537] shadow-xs relative z-10"
          >
            <Search size={13} strokeWidth={2} className="text-[#B38F4D] shrink-0" />
            <input 
              type="text" 
              value={searchCode}
              onChange={(e) => setSearchCode(e.target.value)}
              placeholder="Digite o código para rastrear pedido..." 
              autoFocus
              className="bg-transparent focus:outline-none w-full text-[#1B2537] placeholder-[#1B2537]/50 font-medium text-xs border-none p-0 tracking-[0.02em]" 
            />
            <button
              type="submit"
              className="text-[10px] font-bold uppercase tracking-wider text-[#0F2C59] px-2 py-0.5 rounded-full bg-[#FAF8F5] border border-[#D4AF37]/40 shrink-0"
            >
              Buscar
            </button>
          </form>
        )}
      </div>

      {/* BARRA DE NAVEGAÇÃO INTEGRADA AO CORPO DO SITE */}
      <nav className={`w-full ${currentPath === '/' ? 'border-b-0' : 'border-b border-[#E8E2D5]/70'} pt-0.5 pb-2.5 overflow-x-auto scrollbar-hide relative z-10`}>
        <div className="public-container flex items-center justify-center">
          <div className="w-max min-w-full flex items-center justify-center gap-1 sm:gap-3 md:gap-5 whitespace-nowrap mx-auto">
          {navLinks.map((link) => {
            const active = isLinkActive(link);
            return (
              <button
                key={link.path}
                onClick={() => navigate(link.path)}
                className={`px-2.5 sm:px-3.5 py-1.5 rounded-full text-[10px] sm:text-[11px] font-medium tracking-[0.08em] sm:tracking-[0.14em] uppercase transition-all duration-200 cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  active 
                    ? 'bg-[#D4AF37]/16 text-[#0F2C59] border border-[#D4AF37]/55 font-semibold' 
                    : 'text-[#1B2537]/70 hover:text-[#0F2C59] hover:bg-[#D4AF37]/10 border border-transparent'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full transition-colors ${active ? 'bg-[#D4AF37]' : 'bg-transparent'}`} />
                <span>{link.label}</span>
              </button>
            );
          })}
          </div>
        </div>
      </nav>
    </header>
  );
};
