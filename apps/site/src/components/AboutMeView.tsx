import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Heart, Award, Smile, Camera } from 'lucide-react';
import { getSiteSettings } from '../services/firebaseService';
import { ImageWithFallback } from './ImageWithFallback';
import { LoadingScreen } from './LoadingScreen';
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from '@lapallyra/brand-tokens';

export const AboutMeView: React.FC = () => {
  const navigate = useNavigate();
  const [aboutSettings, setAboutSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadAbout = async () => {
      try {
        const primary = await getSiteSettings(OFFICIAL_COMPANY_ID);
        if (primary && (primary.about_me_title || primary.about_me_bio || primary.about_me_photo)) {
          setAboutSettings(primary);
        } else {
          const legacy = await getSiteSettings('pallyra');
          if (legacy) {
            setAboutSettings(legacy);
          } else if (primary) {
            setAboutSettings(primary);
          }
        }
      } catch {
        // fallback to default institutional copy
      } finally {
        setLoading(false);
      }
    };
    loadAbout();
  }, []);

  const title = aboutSettings?.about_me_title || "Olá, sou a Julia Aleixo!";
  
  const bio = aboutSettings?.about_me_bio || 
    `Sempre fui apaixonada pelo poder que mimos feitos à mão possuem de tocar corações e selar laços. Para mim, o verdadeiro artesanato não se resume à beleza externa do produto; ele consiste no afeto, no tempo depositado e na lembrança afetiva que aquela peça trará toda vez que for admirada.\n\nFoi guiada por essa paixão que criei a ${OFFICIAL_COMPANY_NAME}, um espaço singular dedicado a transformar cada detalhe em memórias especiais:`;

  const purpose = aboutSettings?.about_me_purpose || 
    "Queremos resgatar a proximidade, o diálogo e a satisfação de dar ou receber algo pensado especificamente para você. Por isso, oferecemos uma consultoria contínua: sua arte passa por um meticuloso ciclo de aprovação com até 3 alterações totalmente grátis para garantir que cada centímetro expresse perfeitamente o seu desejo.\n\nCada pedido produzido de forma individual entra em nossa esteira exclusiva e é cuidadosamente verificado antes de seguir viagem diretamente para as suas mãos.";

  const photo = aboutSettings?.about_me_photo || "https://images.unsplash.com/photo-1544717297-fa95b6ee9643?q=80&w=800&auto=format&fit=crop";

  return (
    <div className="bg-[#FAF8F5] min-h-screen text-[#1B2537] font-sans selection:bg-[#FAF0DC] selection:text-[#0F2C59] pt-14 pb-8 sm:py-12 select-none overflow-x-clip relative">
      {/* BACKGROUND GRAPHICS */}
      <div className="absolute top-0 left-0 w-full h-[400px] bg-gradient-to-b from-[#F3ECDF]/60 to-transparent pointer-events-none -z-10" />
      
      <div className="w-full px-2 sm:px-3">
        
        {/* HEADER */}
        <div className="text-center mb-10 sm:mb-16">
          <h1 id="about-us-title" className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.65rem,5.5vw,3.75rem)] text-[#0F2C59] mb-3 leading-[1.42] py-1.5 px-1.5">
            Quem Faz Acontecer
          </h1>
          <p id="about-us-subtitle" className="text-xs sm:text-sm font-semibold uppercase tracking-widest text-[#D4AF37] flex items-center justify-center gap-2">
            A história por trás da {OFFICIAL_COMPANY_NAME}
          </p>
        </div>

        {loading ? (
          <LoadingScreen fullScreen={false} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-16 items-start mb-12 sm:mb-16">
            
            {/* LEFT: PERSONAL PHOTO */}
            <motion.div 
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8 }}
              className="md:col-span-5 flex flex-col items-center"
            >
              <div id="author-photo-container" className="relative group p-2.5 bg-white border border-[#D4AF37]/40 rounded-[2rem] shadow-xl overflow-hidden aspect-[4/5] w-full max-w-sm">
                <div className="absolute inset-0 bg-[#D4AF37]/10 opacity-0 group-hover:opacity-100 transition-opacity duration-500 z-10 rounded-[1.75rem]" />
                <ImageWithFallback 
                  src={photo} 
                  alt="Julia Aleixo" 
                  className="w-full h-full object-cover rounded-[1.75rem] shadow-inner filter brightness-[0.98] contrast-[1.01]" 
                />
              </div>
              <div className="flex items-center gap-1.5 mt-4 text-[#D4AF37] text-[10px] uppercase font-bold tracking-widest">
                <Camera size={12} /> Artesã &amp; Criadora
              </div>
            </motion.div>

            {/* RIGHT: TEXT PROFILE */}
            <div className="md:col-span-7 space-y-8 text-[#1B2537] leading-relaxed text-sm min-w-0">
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6 }}
                className="space-y-6"
              >
                <div className="flex items-center gap-3 text-[#D4AF37] min-w-0">
                  <Smile size={24} className="shrink-0" />
                  <h2 id="about-me-greeting" className="whitespace-nowrap overflow-visible font-serif text-[clamp(1.05rem,3.6vw,1.5rem)] md:text-[clamp(1.1rem,1.8vw,1.5rem)] text-[#0F2C59] tracking-wide font-normal">
                    {title}
                  </h2>
                </div>
                
                <p className="whitespace-pre-line text-[#1B2537]/80 font-light text-sm leading-relaxed">
                  {bio}
                </p>
                
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
                  <div className="border border-[#D4AF37]/30 rounded-2xl p-4 bg-white/80 shadow-xs">
                    <h4 className="font-bold text-[#0F2C59] text-[10px] uppercase tracking-wider mb-1">Papelaria Afetiva</h4>
                    <p className="text-[11px] text-[#1B2537]/70 leading-relaxed">Encadernações e papelaria afetiva para organizar e guardar ideias.</p>
                  </div>
                  <div className="border border-[#D4AF37]/30 rounded-2xl p-4 bg-white/80 shadow-xs">
                    <h4 className="font-bold text-[#0F2C59] text-[10px] uppercase tracking-wider mb-1">Buquês Eternos</h4>
                    <p className="text-[11px] text-[#1B2537]/70 leading-relaxed">Romantismo infinito em delicados buquês de cetim exclusivos.</p>
                  </div>
                  <div className="border border-[#D4AF37]/30 rounded-2xl p-4 bg-white/80 shadow-xs">
                    <h4 className="font-bold text-[#0F2C59] text-[10px] uppercase tracking-wider mb-1">Lembranças & Festas</h4>
                    <p className="text-[11px] text-[#1B2537]/70 leading-relaxed">Lembranças criativas e alegres para celebrar momentos especiais.</p>
                  </div>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8 }}
                className="space-y-4 pl-4 border-l-2 border-[#D4AF37]/50"
              >
                <h3 className="font-serif text-lg tracking-wider text-[#0F2C59] flex items-center gap-2">
                  <Award size={18} className="text-[#D4AF37]" /> Nosso Propósito
                </h3>
                <p className="text-[#1B2537]/80 leading-relaxed font-light whitespace-pre-line text-sm">
                  {purpose}
                </p>
              </motion.div>
            </div>

          </div>
        )}

        {/* CUTE SIGNATURE FOOT */}
        <div className="text-center">
          <div className="flex items-center justify-center w-full max-w-sm mx-auto mb-6 gap-3">
            <div className="h-[1px] flex-1 border-t border-dashed border-[#D4AF37]/40"></div>
            <Heart size={14} fill="currentColor" strokeWidth={1.5} className="text-[#D4AF37]" />
            <div className="h-[1px] flex-1 border-t border-dashed border-[#D4AF37]/40"></div>
          </div>
          <p id="about-us-signature" className="font-cursive text-4xl sm:text-5xl text-[#0F2C59] mb-2 leading-[1.42] py-1 px-2 overflow-visible">
            Julia Aleixo
          </p>
          <span className="text-[9px] uppercase tracking-[0.25em] text-[#D4AF37] font-black">
            Artesã • Idealizadora • Apaixonada por Detalhes
          </span>
        </div>

      </div>
    </div>
  );
};
