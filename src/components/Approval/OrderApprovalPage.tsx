import React from "react";
import { OrderReviewPage } from "../Site/OrderReviewPage";

/**
 * Wrapper de compatibilidade para a rota legada /approval/:code.
 * Encaminha integralmente para a nova página segura e autenticada por token
 * de conferência, edição controlada, confirmação e pagamento do cliente.
 */
export const OrderApprovalPage: React.FC = () => {
  return <OrderReviewPage />;
};
