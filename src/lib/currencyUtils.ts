import { asNumber } from "../utils/safeData.js";

export const formatCurrency = (value: number | string | null | undefined): string => {
  const amount = asNumber(value, 0);
  const safeAmount = Math.abs(amount) < 0.005 ? 0 : amount;

  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeAmount);
};
