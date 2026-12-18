import React, { useEffect, useState } from 'react';
import { motion, useScroll, useTransform, AnimatePresence } from 'framer-motion';
import { Quote, Heart, Sparkles, Star, X } from 'lucide-react';
import { subscribeToApprovedFeedbacks, addFeedback } from '../services/firebaseService';
import { ContinueExploring } from './ContinueExploring';
import { appToast } from './AppDialogProvider';

import FEEDBACK_HERO_IMAGE from '../assets/images/customer_feedback_editorial_1784216601476.jpg';

export const CustomerFeedbackView: React.FC = () => {
  const [feedbacks, setFeedbacks] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [fbName, setFbName] = useState('');
  const [fbText, setFbText] = useState('');
  const [fbStars, setFbStars] = useState(5);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { scrollYProgress } = useScroll();
  
  const heroOpacity = useTransform(scrollYProgress, [0, 0.2], [1, 0]);
  const heroScale = useTransform(scrollYProgress, [0, 0.2], [1, 1.1]);

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbName.trim() || !fbText.trim()) {
      appToast('Preencha seu nome e depoimento.', 'warning');
      return;
    }
    setIsSubmitting(true);
    try {
      await addFeedback(fbName.trim(), fbText.trim(), fbStars, 'pending');
      appToast('Obrigado! Seu depoimento foi enviado para avaliação.', 'success');
      setFbName('');
      setFbText('');
      setFbStars(5);
      setIsModalOpen(false);
    } catch {
      appToast('Não foi possível enviar agora. Tente novamente.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    const unsub = subscribeToApprovedFeedbacks((results) => {
      setFeedbacks(results);
    });
    return () => unsub();
  }, []);

  const defaultFeedbacks = [
    {
      author: "Juliana Silva",
      text: "Simplesmente encantada com o cuidado em cada detalhe. O kit chegou impecável e a personalização ficou exatamente como eu imaginei. Uma experiência de presente verdadeiramente única.",
      date: "Maio 2024"
    },
    {
      author: "Ricardo Mendes",
      text: "A papelaria artesanal é de uma qualidade absurda. O acabamento em cartonagem é resistente e elegantíssimo. Meus clientes ficaram impressionados com os brindes corporativos.",
      date: "Abril 2024"
    },
    {
      author: "Mariana Costa",
      text: "Minha lista de presentes foi um sucesso. Os convidados elogiaram muito a facilidade de escolha e a beleza dos produtos. Receber cada item foi como ganhar um abraço.",
      date: "Março 2024"
    }
  ];

  const displayFeedbacks = feedbacks.length > 0 ? feedbacks : defaultFeedbacks;

  return (
    <div className="bg-[#FAF8F5] min-h-screen text-[#1B2537] font-sans selection:bg-[#FAF0DC] selection:text-[#0F2C59] overflow-x-clip relative">
      
      {/* Hero Section */}
      <section className="relative min-h-[70vh] sm:h-[85vh] py-16 flex items-center justify-center overflow-hidden">
        <motion.div 
          style={{ opacity: heroOpacity, scale: heroScale }}
          className="absolute inset-0 z-0"
        >
          <img 
            src={FEEDBACK_HERO_IMAGE} 
            alt="Hero" 
            className="w-full h-full object-cover brightness-[0.75]"
          />
          <div className="absolute inset-0 bg-black/20" />
        </motion.div>

        <div className="relative z-10 text-center px-3 sm:px-4 max-w-4xl">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1, ease: "easeOut" }}
          >
            <span className="inline-block mb-6 text-white/80 uppercase tracking-[0.4em] text-[10px] font-medium bg-black/20 backdrop-blur-md px-4 py-1.5 rounded-full border border-white/10">
              Confiança & Experiência
            </span>
            <h1 className="text-white font-mea-culpa text-[clamp(1.65rem,5.5vw,5rem)] mb-5 sm:mb-6 tracking-tight drop-shadow-sm whitespace-nowrap overflow-visible leading-[1.42] py-1.5 px-2">
              Feedback que Amamos
            </h1>
            <p className="text-white/90 text-base md:text-xl font-light tracking-wide max-w-2xl mx-auto leading-relaxed mb-8 sm:mb-12">
              Histórias de carinho e conexões reais transformadas em mimos artesanais. Veja o que nossos clientes sentem ao receber um pedacinho dos nossos madrinhas.
            </p>
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                const el = document.getElementById('feedback-feed');
                el?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="w-full sm:w-auto bg-white text-black px-8 sm:px-10 py-3.5 sm:py-4 rounded-full text-xs uppercase tracking-[0.2em] font-bold shadow-xl hover:shadow-2xl transition-all"
            >
              Ver Depoimentos
            </motion.button>
          </motion.div>
        </div>

        {/* Scroll Indicator */}
        <motion.div 
          animate={{ y: [0, 10, 0] }}
          transition={{ duration: 2, repeat: Infinity }}
          className="hidden sm:flex absolute bottom-10 left-1/2 -translate-x-1/2 text-white/50 flex-col items-center gap-2"
        >
          <span className="text-[9px] uppercase tracking-[0.3em]">Scroll</span>
          <div className="w-[1px] h-12 bg-gradient-to-b from-white/50 to-transparent" />
        </motion.div>
      </section>

      {/* Feedback Feed */}
      <section id="feedback-feed" className="py-14 md:py-28 px-2 sm:px-3 w-full space-y-14 sm:space-y-24">
        {displayFeedbacks.map((item, index) => (
          <motion.div
            key={index}
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8 }}
            className="text-center space-y-6 sm:space-y-8"
          >
            <Quote className="w-10 h-10 sm:w-12 sm:h-12 text-[#D4AF37]/30 mx-auto" strokeWidth={1} />
            <p className="text-[#0F2C59] font-serif text-xl sm:text-2xl md:text-4xl italic leading-relaxed font-light max-w-4xl mx-auto">
              "{item.text}"
            </p>
            <div className="flex flex-col items-center gap-2">
              <span className="text-[#0F2C59] text-[11px] font-bold uppercase tracking-[0.3em]">
                {item.author}
              </span>
              {item.date && (
                <span className="text-[#1B2537]/60 text-[9px] uppercase tracking-widest">
                  {item.date}
                </span>
              )}
            </div>
          </motion.div>
        ))}
      </section>

      {/* Middle Section: Visual Narrative */}
      <section className="bg-white py-14 sm:py-24 px-2 sm:px-3">
        <div className="w-full text-center">
          <Sparkles className="w-8 h-8 text-[#D4AF37]/40 mx-auto mb-6 sm:mb-8" />
          <h2 className="whitespace-nowrap overflow-visible text-[#0F2C59] font-mea-culpa text-[clamp(1.45rem,4.8vw,3.5rem)] mb-6 leading-[1.42] py-1 px-1.5">O afeto está nos detalhes</h2>
          <p className="text-[#1B2537]/70 text-sm md:text-base font-light tracking-wide max-w-xl mx-auto leading-relaxed uppercase">
            Cada depoimento é uma confirmação de que o trabalho manual carrega uma energia única, capaz de emocionar e criar memórias eternas.
          </p>
        </div>
      </section>

      {/* Continue Exploring Section */}
      <ContinueExploring currentPath="/feedclientes" />

      {/* Final CTA */}
      <section className="py-14 md:py-28 px-2 sm:px-3 bg-[#FAF8F5] text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="w-full"
        >
          <Heart className="w-8 h-8 text-[#D4AF37]/40 mx-auto mb-6 sm:mb-8" />
          <h2 className="whitespace-nowrap overflow-visible text-[#0F2C59] font-mea-culpa text-[clamp(1.35rem,4.6vw,3.5rem)] mb-6 leading-[1.42] py-1 px-1.5">
            Queremos ouvir sua história
          </h2>
          <p className="text-[#1B2537]/70 text-sm md:text-base font-light tracking-wide mb-8 sm:mb-12 uppercase leading-relaxed">
            Recebeu um mimo ou criou uma lista conosco? Conte-nos como foi sua experiência.
          </p>
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setIsModalOpen(true)}
            className="w-full sm:w-auto bg-[#0F2C59] text-white px-8 sm:px-12 py-4 sm:py-5 rounded-full text-xs uppercase tracking-[0.3em] font-bold shadow-2xl border border-[#D4AF37]/40 hover:bg-[#1B3F7A] transition-all cursor-pointer"
          >
            Enviar feedback
          </motion.button>
        </motion.div>
      </section>

      <AnimatePresence>
        {isModalOpen && (
          <div
            className="fixed inset-0 z-[1000] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setIsModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-3xl shadow-2xl w-full max-w-lg p-6 sm:p-8 text-left relative"
            >
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="absolute top-5 right-5 w-9 h-9 rounded-full bg-white border border-[#D4AF37]/30 flex items-center justify-center text-[#0F2C59] hover:bg-[#F3ECDF] transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
              <h3 className="text-xl font-bold text-[#0F2C59] mb-1">Conte sua experiência</h3>
              <p className="text-xs text-[#1B2537]/70 mb-5">Seu depoimento inspira novas memórias e é exibido após curadoria.</p>

              <form onSubmit={handleFeedbackSubmit} className="space-y-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-[#0F2C59] mb-1.5">Seu nome</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={fbName}
                    onChange={(e) => setFbName(e.target.value)}
                    placeholder="Ex: Maria Clara"
                    className="w-full px-4 py-2.5 rounded-xl bg-white border border-[#D4AF37]/35 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-[#0F2C59] mb-1.5">Avaliação</label>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setFbStars(n)}
                        className="p-1.5 rounded-lg hover:bg-white transition-colors cursor-pointer"
                      >
                        <Star size={20} className={n <= fbStars ? 'text-[#D4AF37] fill-[#D4AF37]' : 'text-[#1B2537]/25'} />
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-[#0F2C59] mb-1.5">Seu depoimento</label>
                  <textarea
                    required
                    rows={4}
                    maxLength={1500}
                    value={fbText}
                    onChange={(e) => setFbText(e.target.value)}
                    placeholder="Como foi receber seu mimo ou organizar sua lista conosco?"
                    className="w-full px-4 py-3 rounded-xl bg-white border border-[#D4AF37]/35 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59] resize-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-bold uppercase tracking-wider text-[#1B2537]/75 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-6 py-2.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold uppercase tracking-wider border border-[#D4AF37]/40 hover:bg-[#1B3F7A] disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? 'Enviando...' : 'Publicar depoimento'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Decorative Footer */}
      <div className="pb-16 bg-[#FAF8F5] flex justify-center">
        <div className="w-12 h-[1px] bg-[#D4AF37]/40" />
      </div>

    </div>
  );
};
