import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Mail, Search, User, Info, ShieldCheck, QrCode, CreditCard } from 'lucide-react';
import { AppConfig } from '@lapallyra/contracts';
import { ATELIERS } from '@lapallyra/brand-tokens';
import { checkIsAdminDomain } from '../lib/utils';
import { appAlert } from './AppDialogProvider';
import { buildWhatsappUrl, OFFICIAL_WHATSAPP_CONTACT } from '@lapallyra/domain-rules';

interface FooterProps {
  config: AppConfig;
}

export const Footer: React.FC<FooterProps> = ({ config }) => {
  const navigate = useNavigate();

  return (
    <footer className="bg-[#FAF8F5] border-t border-[#D4AF37]/25 pt-8 pb-5 sm:pt-10 sm:pb-6 font-sans overflow-hidden mt-auto select-none">
      <div className="public-container">
        <div className="w-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-6 sm:gap-8 mb-6">
        
        {/* Col 1: Bio & Quick Icons */}
        <div className="col-span-2 sm:col-span-1 lg:col-span-1 min-w-0 flex flex-col items-start text-left">
          <p className="text-[11px] text-[#6d5443]/85 mb-4 max-w-[240px] leading-relaxed font-light font-tahoma">
            Kits afetivos luxuosos e presentes exclusivos sob medida para demonstrar carinho em momentos memoráveis.
          </p>
          <div className="flex items-center gap-3.5 text-[#cca062]">
            <button type="button" onClick={() => navigate('/colecoes')} className="hover:text-[#3A312D] transition-colors outline-none cursor-pointer" title="Nossas coleções"><Info size={15} /></button>
            <a href={buildWhatsappUrl(config.whatsapp_number)} target="_blank" rel="noopener noreferrer" className="hover:text-[#3A312D] transition-colors" title="Fale pelo WhatsApp"><Mail size={15} /></a>
            <button onClick={() => navigate('/document')} className="hover:text-[#3A312D] transition-colors outline-none cursor-pointer" title="Verificar documentos"><Search size={15} /></button>
            <button onClick={() => {
              const isAdminDomain = checkIsAdminDomain();
              navigate(isAdminDomain ? '/' : '/admin');
            }} className="hover:text-[#3A312D] transition-colors outline-none cursor-pointer" title="Entrar no Painel"><User size={15} /></button>
          </div>
        </div>

        {/* Col 2: Contato & Horário de Atendimento (Movido para frente de Madrinhas) */}
        <div className="min-w-0">
           <h4 className="text-[9.5px] font-bold tracking-[0.2em] text-[#3A312D] uppercase mb-3 font-poppins">Contato</h4>
           <ul className="space-y-1.5 text-[11px] font-light text-[#6d5443]/80 font-tahoma">
               <li className="break-words">E-mail: lapallyra@gmail.com</li>
               <li>Contato: {OFFICIAL_WHATSAPP_CONTACT}</li>
               <li className="pt-1.5">
                   <span className="font-bold text-[#3A312D] block mb-1">Horário de atendimento</span>
                   <span className="inline-block bg-[#e8dcc8]/40 px-2 py-0.5 rounded text-[10px] font-bold text-[#3A312D]">14:00 às 20:00</span>
                   <p className="mt-1 text-[10px] text-[#6d5443]/70">Segunda | Terça | Quinta</p>
                   <p className="text-[10px] text-[#6d5443]/70">Sexta e Domingo</p>
               </li>
           </ul>
        </div>
        
        {/* Col 3: Áreas Principais */}
        <div className="min-w-0">
           <h4 className="text-[9.5px] font-bold tracking-[0.2em] text-[#3A312D] uppercase mb-3 font-poppins">Loja & Criação</h4>
           <ul className="space-y-2 text-[11px] font-light text-[#6d5443]/80 font-tahoma">
             <li><button onClick={() => navigate('/')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Início</button></li>
             <li><button onClick={() => navigate('/loja')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Loja (Catálogo)</button></li>
             <li><button onClick={() => navigate('/monte-seu-kit')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Monte seu Kit</button></li>
             <li><button onClick={() => navigate('/kits')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Kits Prontos</button></li>
             <li><button onClick={() => navigate('/listadepresentes')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Lista de Presentes</button></li>
           </ul>
        </div>

        {/* Col 4: Institucional */}
        <div className="min-w-0">
           <h4 className="text-[9.5px] font-bold tracking-[0.2em] text-[#3A312D] uppercase mb-3 font-poppins">Institucional</h4>
           <ul className="space-y-2 text-[11px] font-light text-[#6d5443]/80 font-tahoma">
             <li><button onClick={() => navigate('/sobrenos')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Sobre a Madrinha</button></li>
             <li><button onClick={() => navigate('/personalize')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Personalização</button></li>
             <li><button onClick={() => navigate('/feedclientes')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Depoimentos</button></li>
             <li><button onClick={() => navigate('/colecoes')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Coleções</button></li>
           </ul>
        </div>

        {/* Col 5: Suporte */}
        <div className="min-w-0">
           <h4 className="text-[9.5px] font-bold tracking-[0.2em] text-[#3A312D] uppercase mb-3 font-poppins">Suporte</h4>
           <ul className="space-y-2 text-[11px] font-light text-[#6d5443]/80 font-tahoma">
              <li><button onClick={() => navigate('/rastreamento')} className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left">Rastreamento de Pedido</button></li>
              <li>
                <button
                  type="button"
                  onClick={() => appAlert({
                    title: 'Prazos e Entregas',
                    message: 'Cada peça artesanal é produzida sob medida após aprovação da arte.\n\n• Produção padrão: 5 a 12 dias úteis conforme o item e quantidade.\n• Retirada no ateliê ou envio pelos Correios/Transportadora conforme o CEP informado no checkout.\n• Acompanhe cada etapa em tempo real pelo código de rastreamento do seu pedido.'
                  })}
                  className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left"
                >
                  Prazos e Entregas
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => appAlert({
                    title: 'Trocas e Devoluções',
                    message: `Produtos personalizados sob encomenda possuem conferência prévia da arte com o cliente antes da produção.\n\n• Em caso de avaria no transporte ou defeito de fabricação, entre em contato pelo WhatsApp ${OFFICIAL_WHATSAPP_CONTACT} em até 7 dias corridos após o recebimento.\n• Itens sem personalização seguem o prazo legal de troca/arrependimento em até 7 dias corridos com embalagem intacta.`
                  })}
                  className="hover:text-[#cca062] transition-colors outline-none cursor-pointer text-left"
                >
                  Trocas e devoluções
                </button>
              </li>
           </ul>
        </div>

        {/* Col 6: Pagamento */}
        <div className="min-w-0 flex flex-col items-start">
           <h4 className="text-[9.5px] font-bold tracking-[0.2em] text-[#3A312D] uppercase mb-3 font-poppins">Pagamento</h4>
           <div className="flex flex-col gap-2 w-full max-w-[170px]">
              
              {/* PIX Instantâneo Badge */}
              <div className="flex items-center gap-2 bg-[#FAF7F2] border border-[#EAE4DC] px-3 py-2 rounded-xl shadow-2xs">
                <div className="w-6 h-6 rounded-lg bg-[#32BCAD]/10 text-[#32BCAD] flex items-center justify-center shrink-0">
                  <QrCode size={13} strokeWidth={2.5} />
                </div>
                <div className="flex flex-col">
                  <span className="text-[10px] font-bold tracking-wider text-[#32BCAD] leading-none uppercase">PIX</span>
                  <span className="text-[8.5px] font-medium text-[#6d5443]/70 leading-tight">Aprovação Imediata</span>
                </div>
              </div>

              {/* Cartões de Crédito */}
              <div className="flex items-center gap-2 bg-[#FAF7F2] border border-[#EAE4DC] px-3 py-2 rounded-xl shadow-2xs">
                <div className="w-6 h-6 rounded-lg bg-[#B38F4D]/10 text-[#B38F4D] flex items-center justify-center shrink-0">
                  <CreditCard size={13} strokeWidth={2} />
                </div>
                <div className="flex flex-col">
                  <span className="text-[10px] font-bold tracking-wider text-[#3A312D] leading-none uppercase">Cartões</span>
                  <span className="text-[8.5px] font-medium text-[#6d5443]/70 leading-tight">Em até 12x no cartão</span>
                </div>
              </div>

              {/* Ambiente Seguro SSL */}
              <div className="flex items-center gap-1.5 pt-1 text-[9px] text-[#6d5443]/65">
                <ShieldCheck size={12} className="text-[#32BCAD] shrink-0" />
                <span>Ambiente 100% Seguro</span>
              </div>

           </div>
        </div>

      </div>

      {/* FINAL LEGAL COMPACT FOOTER */}
      <div className="w-full border-t border-[#D4AF37]/20 pt-3 mt-3 text-center select-none">
        <p className="font-sans text-[11px] text-[#6d5443]/75 tracking-normal font-normal leading-tight">
          © 2026 Madrinha dos Personalizados by Julia Aleixo. Todos os direitos reservados. CNPJ 63.348.579/0001-06
        </p>
      </div>
      </div>
    </footer>
  );
};
