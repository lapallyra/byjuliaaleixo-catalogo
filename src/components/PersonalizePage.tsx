import React, { useState } from 'react';
import { motion } from 'motion/react';
import { 
  Sparkles, 
  Heart, 
  CheckCircle2, 
  ArrowRight, 
  SlidersHorizontal,
  ShieldCheck,
  Award,
  Wand2
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import plainWhiteMug from '../assets/images/mug_before_plain_1788055335130.jpg';
import personalizedFloralMug from '../assets/images/mug_after_personalized_1788055350285.jpg';
import monogramMug from '../assets/images/mug_after_monogram_1788055362695.jpg';
import photoMug from '../assets/images/mug_after_photo_1788055375307.jpg';

interface BeforeAfterItem {
  id: string;
  category: string;
  atelier: string;
  atelierColor: string;
  title: string;
  subtitle: string;
  beforeImage: string;
  afterImage: string;
  beforeDesc: string;
  afterDesc: string;
  details: string[];
}

const BEFORE_AFTER_ITEMS: BeforeAfterItem[] = [
  {
    id: 'caneca-florais',
    category: 'Caneca de Porcelana Personalizada',
    atelier: 'Linha Floral',
    atelierColor: '#8C6D37',
    title: 'Caneca com Caligrafia & Florais',
    subtitle: 'De uma simples caneca branca lisa a um mimo cheio de afeto e elegância',
    beforeImage: plainWhiteMug,
    afterImage: personalizedFloralMug,
    beforeDesc: 'Caneca de porcelana branca lisa e neutra, sem gravação ou elementos sentimentais.',
    afterDesc: 'Caneca em porcelana nobre com ilustração botânica feita sob medida, seu nome em caligrafia artística e detalhe em ouro.',
    details: [
      'Porcelana de alta alvura e brilho espelhado',
      'Ilustração artesanal botânica em alta definição',
      'Seu nome em caligrafia artística elegante',
      'Embalada em caixa presenteável com laço e aroma'
    ]
  },
  {
    id: 'caneca-monograma',
    category: 'Caneca de Porcelana Executiva',
    atelier: 'Linha Executiva',
    atelierColor: '#6D5443',
    title: 'Caneca com Monograma Dourado',
    subtitle: 'Sofisticação e requinte para acompanhar seu café todos os dias',
    beforeImage: plainWhiteMug,
    afterImage: monogramMug,
    beforeDesc: 'Caneca branca genérica sem identificação.',
    afterDesc: 'Caneca de porcelana com monograma metalizado dourado, friso fino e acabamento de madrinha.',
    details: [
      'Monograma personalizado com suas iniciais',
      'Estampa metálica resistente e reluzente',
      'Design clássico minimalista e atemporal',
      'Caixinha cartonada rígida inclusa'
    ]
  },
  {
    id: 'caneca-foto-frase',
    category: 'Caneca Afetiva com Foto & Mensagem',
    atelier: 'Linha Afetiva',
    atelierColor: '#B38F4D',
    title: 'Caneca com Foto & Frase Afetiva',
    subtitle: 'Eternize momentos inesquecíveis e frases que aquecem o coração',
    beforeImage: plainWhiteMug,
    afterImage: photoMug,
    beforeDesc: 'Caneca de porcelana simples de prateleira.',
    afterDesc: 'Caneca com foto marcante tratada com carinho e frase especial em tipografia delicada.',
    details: [
      'Impressão de foto em altíssima resolução',
      'Tratamento de imagem e diagramação afetiva',
      'Resistente a lava-louças e micro-ondas',
      'Cheirinho exclusivo da Madrinha na entrega'
    ]
  }
];

export const PersonalizePage: React.FC = () => {
  const navigate = useNavigate();
  const [selectedItemIndex, setSelectedItemIndex] = useState(0);
  const [sliderPosition, setSliderPosition] = useState(50); // percentage 0 to 100

  const currentItem = BEFORE_AFTER_ITEMS[selectedItemIndex];

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1B2537] font-sans pb-20 overflow-x-clip">
      
      {/* HERO BANNER */}
      <section className="relative overflow-visible bg-gradient-to-b from-[#F3ECDF]/60 via-[#FAF8F5] to-[#FAF8F5] pt-14 sm:pt-12 pb-12 px-2 sm:px-3 border-b border-[#D4AF37]/25">
        <div className="w-full text-center">
          
          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white border border-[#D4AF37]/40 text-[#0F2C59] text-xs font-bold uppercase tracking-[0.2em] mb-4 shadow-xs"
          >
            <Sparkles size={14} className="text-[#D4AF37]" />
            <span>Transforme o Comum em Inesquecível</span>
          </motion.div>

          <motion.h1 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.5rem,5vw,3.75rem)] text-[#0F2C59] leading-[1.42] py-1.5 px-1.5 mb-4"
          >
            A Magia da Personalização
          </motion.h1>

          <motion.p 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="text-sm sm:text-base md:text-lg text-[#1B2537]/75 font-light max-w-2xl mx-auto leading-relaxed mb-6"
          >
            Nenhum presente fala tão alto ao coração quanto aquele pensado exclusivamente para quem você ama. 
            Veja como uma simples <span className="font-semibold text-[#0F2C59]">caneca de porcelana branca</span> ganha vida e se transforma em uma peça única e inesquecível.
          </motion.p>

          {/* Key Value Badges */}
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.3 }}
            className="flex flex-wrap items-center justify-center gap-3 text-xs font-medium text-[#0F2C59]"
          >
            <div className="flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-full border border-[#D4AF37]/40 shadow-xs">
              <CheckCircle2 size={15} className="text-[#D4AF37]" />
              <span>Aprovação Prévia da Arte</span>
            </div>
            <div className="flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-full border border-[#D4AF37]/40 shadow-xs">
              <CheckCircle2 size={15} className="text-[#D4AF37]" />
              <span>Porcelana Nobre de Alta Alvura</span>
            </div>
            <div className="flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-full border border-[#D4AF37]/40 shadow-xs">
              <CheckCircle2 size={15} className="text-[#D4AF37]" />
              <span>Embalagem Perfumada Pronta</span>
            </div>
          </motion.div>

        </div>
      </section>

      {/* DEMONSTRATION SECTION: BEFORE & AFTER SLIDER ONLY */}
      <section className="w-full px-2 sm:px-3 py-10">
        
        {/* Section Title */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 text-[#D4AF37] font-bold text-xs uppercase tracking-[0.25em] mb-2">
            <Wand2 size={14} />
            <span>Barra Interativa Antes &amp; Depois</span>
          </div>
          <h2 className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.25rem,4.3vw,2.95rem)] text-[#0F2C59] leading-[1.42] py-1 px-1.5">
            Arraste para Ver a Transformação
          </h2>
          <p className="text-xs sm:text-sm text-[#1B2537]/75 font-light max-w-md mx-auto mt-1">
            Mova o marcador central para comparar a caneca branca lisa com o modelo personalizado da Madrinha.
          </p>
        </div>

        {/* Option Tabs */}
        <div className="flex flex-wrap items-center justify-center gap-2 mb-6 sm:mb-8">
          {BEFORE_AFTER_ITEMS.map((item, idx) => {
            const isSelected = idx === selectedItemIndex;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setSelectedItemIndex(idx);
                  setSliderPosition(50);
                }}
                className={`px-3 sm:px-4 py-1.5 sm:py-2 rounded-full text-[11px] sm:text-xs font-semibold transition-all duration-200 cursor-pointer flex items-center gap-1.5 sm:gap-2 ${
                  isSelected
                    ? 'bg-[#0F2C59] text-white shadow-md sm:scale-105'
                    : 'bg-white text-[#0F2C59] border border-[#D4AF37]/40 hover:border-[#D4AF37] hover:bg-[#FAF8F5]'
                }`}
              >
                <Sparkles size={13} className="text-[#D4AF37] shrink-0" />
                <span>{item.title}</span>
              </button>
            );
          })}
        </div>

        {/* Item Info Header */}
        <div className="flex items-center justify-between mb-3 bg-white px-3 sm:px-4 py-2.5 rounded-xl border border-[#D4AF37]/30 max-w-4xl mx-auto">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs font-bold text-[#0F2C59]">
            <span className="px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#D4AF37]/30 text-[#0F2C59] text-[10px] sm:text-[11px] shrink-0">
              Madrinha {currentItem.atelier}
            </span>
            <span className="hidden sm:inline">•</span>
            <span className="text-[11px] sm:text-xs text-[#1B2537]/80 font-normal">{currentItem.subtitle}</span>
          </div>
        </div>

        {/* COMPACT INTERACTIVE COMPARISON CONTAINER */}
        <div className="relative max-w-4xl mx-auto w-full h-[280px] sm:h-[360px] md:h-[400px] rounded-2xl overflow-hidden shadow-xl border border-[#E8DFC8] bg-black select-none">
          
          {/* AFTER Image (Background Base - Personalized Mug) */}
          <img
            src={currentItem.afterImage}
            alt="Caneca personalizada"
            className="absolute inset-0 w-full h-full object-cover"
          />
          {/* AFTER Label */}
          <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-20 bg-[#2C1810]/90 backdrop-blur-md text-white px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full border border-[#CCA062]/50 shadow-md flex items-center gap-1 sm:gap-1.5 text-[9.5px] sm:text-[11px] font-bold">
            <Sparkles size={11} className="text-[#CCA062] shrink-0" />
            <span className="sm:hidden">DEPOIS</span>
            <span className="hidden sm:inline">DEPOIS: Caneca Personalizada</span>
          </div>

          {/* BEFORE Image (Clipped overlay based on sliderPosition - White Plain Mug) */}
          <div
            className="absolute inset-0 z-10 overflow-hidden"
            style={{ width: `${sliderPosition}%` }}
          >
            <img
              src={currentItem.beforeImage}
              alt="Caneca branca lisa"
              className="absolute inset-0 w-full h-full object-cover"
              style={{ width: '100%', maxWidth: 'none' }}
            />
            {/* BEFORE Label */}
            <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-20 bg-black/75 backdrop-blur-md text-white px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full border border-white/20 shadow-md flex items-center gap-1 text-[9.5px] sm:text-[11px] font-bold whitespace-nowrap">
              <span className="sm:hidden">ANTES</span>
              <span className="hidden sm:inline">ANTES: Caneca Branca Lisa</span>
            </div>
          </div>

          {/* SLIDER HANDLE / DIVIDER LINE */}
          <div
            className="absolute top-0 bottom-0 z-30 w-1 bg-white cursor-ew-resize shadow-[0_0_12px_rgba(0,0,0,0.6)]"
            style={{ left: `${sliderPosition}%` }}
          >
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-9 h-9 rounded-full bg-white text-[#2C1810] shadow-xl flex items-center justify-center border-2 border-[#8C6D37] cursor-ew-resize active:scale-110 transition-transform">
              <SlidersHorizontal size={16} className="text-[#8C6D37]" />
            </div>
          </div>

          {/* Range Input Overlay for Dragging */}
          <input
            type="range"
            min="0"
            max="100"
            value={sliderPosition}
            onChange={(e) => setSliderPosition(Number(e.target.value))}
            className="absolute inset-0 z-40 w-full h-full opacity-0 cursor-ew-resize"
            aria-label="Controle de comparação antes e depois"
          />

          {/* Bottom Floating Hint */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 bg-black/60 backdrop-blur-md text-white/90 text-[9.5px] sm:text-[11px] font-medium px-3 py-1 rounded-full border border-white/20 pointer-events-none flex items-center gap-1.5 whitespace-nowrap">
            <span>◄ Arraste a barra para comparar ►</span>
          </div>
        </div>

        {/* DETAILS OF PERSONALIZATION FOR THIS ITEM */}
        <div className="mt-6 w-full bg-white rounded-2xl p-4 sm:p-6 border border-[#D4AF37]/30 shadow-xs">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4 pb-4 border-b border-[#D4AF37]/20">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-widest text-[#D4AF37]">
                {currentItem.category}
              </span>
              <h3 className="font-mea-culpa text-2xl sm:text-3xl text-[#0F2C59] mt-0.5">
                {currentItem.title}
              </h3>
            </div>
            
            <button
              onClick={() => navigate('/comomontar')}
              className="px-5 py-2.5 rounded-full bg-[#0F2C59] hover:bg-[#1B3F7A] text-white text-[11px] font-bold uppercase tracking-widest transition-all shadow-xs flex items-center gap-2 cursor-pointer shrink-0 border border-[#D4AF37]/30"
            >
              <span>Personalizar Minha Caneca</span>
              <ArrowRight size={13} className="text-[#D4AF37]" />
            </button>
          </div>

          <h4 className="text-[11px] font-bold text-[#0F2C59] uppercase tracking-wider mb-3">
            O que torna essa caneca especial:
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {currentItem.details.map((detail, dIdx) => (
              <div 
                key={dIdx} 
                className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAF8F5] border border-[#D4AF37]/30"
              >
                <div className="w-5 h-5 rounded-full bg-[#0F2C59] text-[#D4AF37] flex items-center justify-center shrink-0 mt-0.5 text-[10px] font-bold shadow-xs">
                  ✓
                </div>
                <span className="text-xs text-[#1B2537] font-medium leading-snug">
                  {detail}
                </span>
              </div>
            ))}
          </div>
        </div>

      </section>

      {/* WHY PERSONALIZE SECTION (INCENTIVES) */}
      <section className="bg-[#F3ECDF]/55 py-12 border-y border-[#D4AF37]/20 mt-6">
        <div className="w-full px-2 sm:px-3">
          
          <div className="text-center mb-10">
            <span className="text-[#D4AF37] text-xs font-bold uppercase tracking-[0.2em]">
              Por Que Escolher a Personalização?
            </span>
            <h2 className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.25rem,4.3vw,2.95rem)] text-[#0F2C59] mt-1 leading-[1.42] py-1 px-1.5">
              Motivos para Adoçar &amp; Surpreender
            </h2>
            <p className="text-xs sm:text-sm text-[#1B2537]/75 font-light max-w-xl mx-auto mt-1">
              Transformar uma caneca ou um mimo comum em um objeto personalizado mostra cuidado e afeto em cada detalhe.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            
            {/* Card 1 */}
            <div className="bg-white rounded-2xl p-6 border border-[#D4AF37]/30 shadow-xs flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-xl bg-[#FAF8F5] text-[#D4AF37] flex items-center justify-center mb-4 shadow-xs border border-[#D4AF37]/30">
                <Heart size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg text-[#0F2C59] mb-2 font-semibold">
                Memórias Inesquecíveis
              </h3>
              <p className="text-xs text-[#1B2537]/75 font-light leading-relaxed">
                Um item genérico é guardado na gaveta. Uma caneca personalizada com nome ou mensagem vira um momento especial a cada gole de café.
              </p>
            </div>

            {/* Card 2 */}
            <div className="bg-white rounded-2xl p-6 border border-[#D4AF37]/30 shadow-xs flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-xl bg-[#FAF8F5] text-[#D4AF37] flex items-center justify-center mb-4 shadow-xs border border-[#D4AF37]/30">
                <Award size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg text-[#0F2C59] mb-2 font-semibold">
                Acabamento Premium
              </h3>
              <p className="text-xs text-[#1B2537]/75 font-light leading-relaxed">
                Porcelana fina com estampas de alta fixação que não descascam e preservam a nitidez das cores e do brilho por anos.
              </p>
            </div>

            {/* Card 3 */}
            <div className="bg-white rounded-2xl p-6 border border-[#D4AF37]/30 shadow-xs flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-xl bg-[#FAF8F5] text-[#D4AF37] flex items-center justify-center mb-4 shadow-xs border border-[#D4AF37]/30">
                <ShieldCheck size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg text-[#0F2C59] mb-2 font-semibold">
                Aprovação da Arte Sem Susto
              </h3>
              <p className="text-xs text-[#1B2537]/75 font-light leading-relaxed">
                Sua produção só inicia após o envio da prévia digital no WhatsApp e sua aprovação total da tipografia e do layout.
              </p>
            </div>

          </div>

        </div>
      </section>

      {/* HOW IT WORKS: STEP BY STEP */}
      <section className="w-full px-2 sm:px-3 py-12">
        <div className="text-center mb-8">
          <span className="text-[#D4AF37] text-xs font-bold uppercase tracking-[0.2em]">
            Passo a Passo Simples
          </span>
          <h2 className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.3rem,4.4vw,2.95rem)] text-[#0F2C59] mt-1 leading-[1.42] py-1 px-1.5">
            Como Encomendar Seu Mimo Único
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              step: '01',
              title: 'Escolha o Produto',
              desc: 'Selecione a caneca ou mimo desejado no catálogo ou monte um kit completo.'
            },
            {
              step: '02',
              title: 'Envie as Infos',
              desc: 'Indique os nomes, iniciais, frases ou fotos no pedido.'
            },
            {
              step: '03',
              title: 'Aprove a Arte',
              desc: 'Receba a prévia digital para validar todos os detalhes antes da gravação.'
            },
            {
              step: '04',
              title: 'Receba Encantado',
              desc: 'Receba seu produto embalado para presente, com aroma e muito carinho.'
            }
          ].map((item, index) => (
            <div 
              key={index}
              className="bg-white rounded-xl p-5 border border-[#D4AF37]/30 shadow-xs flex flex-col justify-between"
            >
              <div>
                <span className="text-2xl font-mea-culpa text-[#D4AF37] block mb-1">
                  Passo {item.step}
                </span>
                <h3 className="font-serif text-sm font-bold text-[#0F2C59] mb-1">
                  {item.title}
                </h3>
                <p className="text-[11px] text-[#1B2537]/75 font-light leading-relaxed">
                  {item.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* CTA BANNER */}
      <section className="w-full px-2 sm:px-3 mt-4">
        <div className="bg-gradient-to-r from-[#0F2C59] via-[#16396E] to-[#0F2C59] rounded-2xl p-5 sm:p-10 text-white shadow-xl relative overflow-visible border border-[#D4AF37]/40 text-center sm:text-left flex flex-col sm:flex-row items-center justify-between gap-6">
          
          <div className="max-w-lg z-10 min-w-0 overflow-visible w-full">
            <span className="text-[#D4AF37] font-bold text-xs uppercase tracking-[0.2em] block mb-1">
              Pronto para encantar?
            </span>
            <h2 className="whitespace-nowrap overflow-visible font-mea-culpa text-[clamp(1.3rem,4.3vw,2.7rem)] text-white leading-[1.42] py-1 px-1.5 mb-2">
              Crie Sua Caneca Personalizada
            </h2>
            <p className="text-xs text-[#FAF8F5]/85 font-light leading-relaxed">
              Explore nossa vitrine de mimos artesanais ou monte um presente exclusivo hoje mesmo.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3 shrink-0 z-10 w-full sm:w-auto">
            <button
              onClick={() => navigate('/vitrine')}
              className="w-full sm:w-auto px-6 py-3 rounded-full bg-[#D4AF37] hover:bg-[#c19c2a] text-[#0F2C59] text-[11px] font-bold uppercase tracking-widest transition-all shadow-md cursor-pointer"
            >
              Ver Produtos
            </button>
            <button
              onClick={() => navigate('/comomontar')}
              className="w-full sm:w-auto px-6 py-3 rounded-full bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold uppercase tracking-widest border border-[#D4AF37]/40 transition-all cursor-pointer"
            >
              Montar Kit
            </button>
          </div>

        </div>
      </section>

    </div>
  );
};
