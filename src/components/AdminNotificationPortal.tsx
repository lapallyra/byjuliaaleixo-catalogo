import React, { useEffect, useRef } from 'react';
import { useAdminOrchestrator } from './AdminOrchestratorSystem';
import { eventBus } from '../services/eventBus';
import { showToast, ToastVariant } from './ui/ToastNotification';

/**
 * Headless event bridge for the Admin panel.
 * Routes ERP eventBus and legacy AdminOrchestrator events exclusively through
 * the single global Liquid Glass 3D Luminous toast viewport (no separate container,
 * no dark surface, no progress bar, no "Agora mesmo" timestamp, no duplicates).
 */
export const AdminNotificationPortal: React.FC = () => {
  const orchestrator = useAdminOrchestrator();
  const lastProcessedEventId = useRef<string | null>(null);

  useEffect(() => {
    const unsubCreated = eventBus.on('ORDER_CREATED', ({ order }) => {
      const totalFormatted = new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      }).format(order.total);
      showToast({
        title: 'Novo pedido recebido',
        message: `${order.code ? `#${order.code} · ` : ''}${order.customerName} · ${totalFormatted}`,
        variant: 'success',
        dedupeKey: `order-created-${order.id || order.code || order.customerName}`,
      });
    });

    const unsubPaid = eventBus.on('ORDER_PAID', ({ order }) => {
      showToast({
        title: 'Pagamento confirmado',
        message: `Pedido ${order.code ? `#${order.code} ` : ''}de ${order.customerName} pago.`,
        variant: 'success',
        dedupeKey: `order-paid-${order.id || order.code || order.customerName}`,
      });
    });

    const unsubUpdated = eventBus.on('ORDER_UPDATED', ({ order }) => {
      showToast({
        title: 'Status do pedido atualizado',
        message: `Pedido ${order.code ? `#${order.code} ` : ''}alterado para "${order.status || 'atualizado'}".`,
        variant: 'info',
        dedupeKey: `order-updated-${order.id || order.code}-${order.status || ''}`,
      });
    });

    const unsubStock = eventBus.on('STOCK_LOW', ({ product, currentStock }) => {
      showToast({
        title: 'Estoque baixo',
        message: `${product.product_name} com apenas ${currentStock} un. em estoque.`,
        variant: 'warning',
        dedupeKey: `stock-low-${product.id || product.product_name}-${currentStock}`,
      });
    });

    const unsubClient = eventBus.on('CLIENT_CREATED', ({ customer }) => {
      showToast({
        title: 'Novo cliente cadastrado',
        message: `${customer.name} adicionado com sucesso.`,
        variant: 'success',
        dedupeKey: `client-created-${customer.id || customer.name}`,
      });
    });

    return () => {
      unsubCreated();
      unsubPaid();
      unsubUpdated();
      unsubStock();
      unsubClient();
    };
  }, []);

  useEffect(() => {
    const latest = orchestrator.latestEvent;
    if (!latest || latest.id === lastProcessedEventId.current) return;
    lastProcessedEventId.current = latest.id;

    // Skip events already bridged by eventBus to avoid duplicates
    if (latest.type === 'REAL_SALE' || latest.type === 'NEW_ORDER') {
      return;
    }

    let variant: ToastVariant = 'info';
    let title: string | undefined;

    if (latest.type === 'STATUS_UPDATE') {
      variant = 'success';
      title = 'Status alterado';
    } else if (latest.type === 'FEEDBACK') {
      const isSuccess = Boolean(latest.data?.success);
      variant = isSuccess ? 'success' : 'warning';
      title = latest.data?.title || undefined;
    }

    showToast({
      title,
      message: latest.message,
      variant,
      dedupeKey: `orch-${latest.type}-${latest.message}`,
    });
  }, [orchestrator.latestEvent]);

  return null;
};
