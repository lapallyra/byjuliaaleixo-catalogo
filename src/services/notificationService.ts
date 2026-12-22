import { AppConfig, CartItem, CheckoutData } from '../types';
import { buildWhatsappUrl, normalizeWhatsappLinkDigits } from '../lib/whatsapp';
import { OFFICIAL_COMPANY_NAME } from '../config/company';
import { formatCurrency } from '../lib/currencyUtils';
import { safeFormat } from '../lib/dateUtils';

export const sendNotifications = async (
  config: AppConfig,
  cart: CartItem[],
  checkoutData: CheckoutData,
  total: number,
  selectedCompany: string
) => {
  const itemsSummary = cart
    .map(item => {
      let line = `*${item.product_name}* (x${item.quantity}) - ${formatCurrency(item.retail_price * item.quantity)}`;
      if ((item as any).selectedVariation) {
        line += `\n   • Opção: ${(item as any).selectedVariation}`;
      }
      if ((item as any).customName) {
        line += `\n   • Nome para gravação: ${(item as any).customName}`;
      }
      if ((item as any).customPhrase) {
        line += `\n   • Frase: ${(item as any).customPhrase}`;
      }
      if ((item as any).customFile) {
        line += `\n   • Arquivo: ${(item as any).customFile}`;
      }
      if ((item as any).customNotes) {
        line += `\n   • Obs.: ${(item as any).customNotes}`;
      }
      if (item.giftInfo) {
        line += `\n   🎁 Brinde: ${item.giftInfo}`;
      }
      return line;
    })
    .join('\n\n');

  const deliveryInfo = checkoutData.deliveryType === 'retirada'
    ? `Retirada na ${OFFICIAL_COMPANY_NAME}`
    : checkoutData.deliveryType === 'delivery'
    ? `Entrega local em: ${checkoutData.address}, ${checkoutData.city} - ${checkoutData.state}`
    : `Envio Correios/Transportadora: ${checkoutData.address}, ${checkoutData.city} - ${checkoutData.state}`;

  const changeAmountFormatted = checkoutData.changeAmount
    ? formatCurrency(checkoutData.changeAmount)
    : '';

  const paymentInfo = checkoutData.paymentMethod === 'pix'
    ? `Pagamento via PIX\nCNPJ: ${config.store_cnpj}\nValor: ${formatCurrency(total)}`
    : checkoutData.paymentMethod === 'credit_card'
    ? `Pagamento via Cartão de Crédito (${checkoutData.installments}x)`
    : checkoutData.paymentMethod === 'pix_parcelado'
    ? `Pagamento via PIX Parcelado (${checkoutData.installments}x)`
    : `Pagamento em Dinheiro${checkoutData.needsChange === 'SIM' && changeAmountFormatted ? ` (Troco para ${changeAmountFormatted})` : ''}`;

  const phoneNumber = normalizeWhatsappLinkDigits(config.whatsapp_number);
  const now = new Date();
  const formattedDate = safeFormat(now, 'dd/MM/yyyy');
  const formattedTime = safeFormat(now, 'HH:mm');

  const brandLabel = OFFICIAL_COMPANY_NAME.toUpperCase();
  const message = `Olá, vim pelo Catálogo ${brandLabel} e gostaria de finalizar meu pedido:\n\n` +
    `DETALHES DO PEDIDO\n` +
    `---------------------------\n\n` +
    `CLIENTE\n` +
    `Nome: ${checkoutData.name}\n` +
    `Contato: ${checkoutData.contact}\n\n` +
    `PRODUTOS\n${itemsSummary}\n` +
    (checkoutData.roulettePrize || checkoutData.wonPrize ? `🎁 Brinde Cards Surpresa: ${checkoutData.roulettePrize || checkoutData.wonPrize}\n` : '') +
    `\nTOTAL DO PEDIDO: ${formatCurrency(total)}\n\n` +
    `FORMA DE ENTREGA\n${deliveryInfo}\n\n` +
    `FORMA DE PAGAMENTO\n${paymentInfo}\n\n` +
    `OBSERVAÇÕES\n${checkoutData.observations || 'Nenhuma'}\n\n` +
    `Pedido gerado via sistema em ${formattedDate} às ${formattedTime}`;

  // Log for debugging
  console.log('✅ Notification ready for WhatsApp:', phoneNumber);

  // Return WhatsApp URL for the client to open
  const waUrl = buildWhatsappUrl(config.whatsapp_number, message);
  return waUrl;
};
