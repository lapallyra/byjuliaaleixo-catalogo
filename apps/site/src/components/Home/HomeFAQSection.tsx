import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface FAQItem {
  question: string;
  answer: string;
}

export const HomeFAQSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const faqs: FAQItem[] = [
    {
      question: 'Como funciona a solicitação e aprovação da personalização?',
      answer:
        'Após a confirmação do pedido, nossa equipe de design elabora a prévia digital da arte (monogramas, paleta de cores, caligrafia e mensagens). Você recebe um link exclusivo para conferir e aprovar todos os detalhes antes de iniciarmos a confecção artesanal, com direito a até 3 alterações gratuitas.',
    },
    {
      question: 'Quais são os prazos de produção e entrega?',
      answer:
        'A previsão padrão de entrega é calculada automaticamente em 15 dias corridos a partir da data do pedido. O prazo de confecção artesanal varia de 5 a 12 dias úteis, complementado pelo envio ou agendamento de retirada no ateliê.',
    },
    {
      question: 'Quais são as modalidades de entrega e retirada disponíveis?',
      answer:
        'Você pode optar pela Retirada Gratuita no ateliê em horário agendado ou receber com segurança em casa através de envio via Correios ou Transportadora parceira para todo o Brasil.',
    },
    {
      question: 'Quais são as formas de pagamento aceitas?',
      answer:
        'Aceitamos pagamento via Pix com aprovação imediata e desconto, ou cartão de crédito parcelado em até 12x através do ambiente seguro do Mercado Pago. A produção do pedido inicia-se imediatamente após a confirmação do pagamento.',
    },
    {
      question: 'Como funcionam os pedidos com urgência?',
      answer:
        'Para eventos com datas próximas, disponibilizamos a opção de Atendimento de Urgência no checkout, que insere o seu pedido na fila prioritária de produção da Madrinha dos Personalizados.',
    },
    {
      question: 'Como posso montar kits personalizados?',
      answer:
        'Através da ferramenta interativa "Monte seu Kit", você escolhe a caixa cartonada de luxo e combina itens de papelaria fina, lembranças perfumadas e mimos em nosso carrinho unificado.',
    },
    {
      question: 'Qual é a regra e validade da Lista de Presentes?',
      answer:
        'A Lista de Presentes é 100% gratuita para criar, possui validade efetiva de 60 dias a partir da data de criação, conta com painel de mensagens dos convidados e garante entrega unificada com seguro para o organizador.',
    },
    {
      question: 'Como posso acompanhar o andamento do meu pedido?',
      answer:
        'Você pode consultar o status em tempo real a qualquer momento utilizando o código de rastreamento de 5 dígitos (ex: MD123) na seção de Rastreamento de Pedido ou através do link enviado para o seu WhatsApp e e-mail.',
    },
  ];

  const toggleAccordion = (index: number) => {
    setOpenIndex(openIndex === index ? null : index);
  };

  return (
    <section className="w-full py-10 sm:py-14">
      <div className="public-container">
        {/* Section Title */}
        <div className="text-center max-w-2xl mx-auto mb-7 sm:mb-10">
          <div className="inline-flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[0.25em] sm:tracking-[0.3em] text-[#0F2C59]/75 mb-2.5 sm:mb-3">
            <span className="w-5 h-px bg-[#D4AF37]" />
            <span>Dúvidas Frequentes</span>
            <span className="w-5 h-px bg-[#D4AF37]" />
          </div>
          <h2 className="whitespace-nowrap overflow-visible text-[clamp(1.5rem,4.5vw,3rem)] font-mea-culpa text-[#0F2C59] tracking-tight leading-[1.42] py-1 px-1.5">
            Perguntas &amp; Respostas
          </h2>
        </div>

        {/* Accordion List */}
        <div className="w-full space-y-2.5 sm:space-y-3">
          {faqs.map((faq, idx) => {
            const isOpen = openIndex === idx;

            return (
              <div
                key={idx}
                className={`rounded-2xl border transition-all duration-200 overflow-hidden ${
                  isOpen
                    ? 'border-[#D4AF37]/60 bg-white shadow-[0_2px_14px_rgba(15,44,89,0.03)]'
                    : 'border-[#E8E2D5]/80 bg-white/60 hover:bg-white hover:border-[#D4AF37]/45'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleAccordion(idx)}
                  className="w-full flex items-center justify-between p-4 sm:p-5 text-left cursor-pointer gap-3 sm:gap-4 select-none"
                >
                  <span className="text-xs sm:text-base font-medium text-[#1B2537] leading-snug">
                    {faq.question}
                  </span>
                  <span
                    className={`p-1.5 rounded-full border border-[#D4AF37]/35 text-[#0F2C59] shrink-0 transition-transform duration-300 ${
                      isOpen ? 'rotate-180 bg-[#FAF8F5]' : 'bg-white'
                    }`}
                  >
                    <ChevronDown size={14} strokeWidth={1.6} />
                  </span>
                </button>

                {isOpen && (
                  <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-2 text-xs sm:text-sm text-[#1B2537]/75 font-light leading-relaxed border-t border-[#E8E2D5]/50">
                    <p>{faq.answer}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
