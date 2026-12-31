import { buildApiUrl } from "@lapallyra/api-client";
import type { CanonicalProductionStage, Product } from "@lapallyra/contracts";
import { getAdminAuthHeaders } from "../utils/adminAuthHeader";

export const startProductProduction = async (
  orderId: string,
  _product: Product,
  userId: string
) => {
  try {
    const res = await fetch(buildApiUrl('/api/production/start'), {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify({ orderId, userId })
    });
    const result = await res.json();
    if (!res.ok || !result.success) {
      return { 
        success: false, 
        error: result.error || "Erro ao iniciar produção no servidor.", 
        warnings: result.warnings || [] 
      };
    }
    return { success: true, warnings: [] };
  } catch (error: any) {
    console.error("Error starting production via API:", error);
    return { success: false, error: error.message || "Erro de conexão ao iniciar produção." };
  }
};

export const startProductionAPI = async (payload: {
  orderId?: string;
  batchId?: string;
  userId: string;
  allowPartialStock?: boolean;
}) => {
  try {
    const res = await fetch(buildApiUrl('/api/production/start'), {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok || !result.success) {
      const err = new Error(result.error || "Erro ao iniciar produção via API.") as any;
      err.warnings = result.warnings || [];
      throw err;
    }
    return result;
  } catch (error) {
    console.error("Error in startProductionAPI:", error);
    throw error;
  }
};

export const cancelProductionAPI = async (payload: {
  orderId?: string;
  batchId?: string;
  userId: string;
  recoveredItems?: Array<{ insumoId: string; quantity: number }>;
  notes?: string;
}) => {
  try {
    const res = await fetch(buildApiUrl('/api/production/cancel'), {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok || !result.success) {
      const err = new Error(result.error || "Erro ao cancelar produção via API.") as any;
      err.warnings = result.warnings || [];
      throw err;
    }
    return result;
  } catch (error) {
    console.error("Error in cancelProductionAPI:", error);
    throw error;
  }
};

export const updateProductionStageAPI = async (payload: {
  orderId: string;
  stage: CanonicalProductionStage;
  userId: string;
  notes?: string;
}) => {
  const res = await fetch(buildApiUrl('/api/production/stage'), {
    method: 'POST',
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao atualizar etapa de produção.");
  }
  return result;
};

export const reserveOrderStockAPI = async (payload: {
  orderId: string;
  orderData?: any;
  userId: string;
}) => {
  const res = await fetch(buildApiUrl('/api/inventory/reserve-order'), {
    method: 'POST',
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao reservar materiais do pedido.");
  }
  return result;
};

export const deductOrderStockAPI = async (payload: {
  orderId: string;
  orderData?: any;
  userId: string;
  allowPartialStock?: boolean;
}) => {
  const res = await fetch(buildApiUrl('/api/inventory/deduct-order'), {
    method: 'POST',
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    const err = new Error(result.error || "Erro ao dar baixa no estoque do pedido.") as any;
    err.warnings = result.warnings || [];
    throw err;
  }
  return result;
};

export const cancelAndRecoverOrderAPI = async (payload: {
  orderId: string;
  recoveredItems: Array<{ insumoId: string; quantity: number }>;
  userId: string;
  notes?: string;
  restoreProducts?: boolean;
  restoreAddons?: boolean;
  markOrderCancelled?: boolean;
}) => {
  const res = await fetch(buildApiUrl('/api/inventory/cancel-recover-order'), {
    method: 'POST',
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao processar cancelamento e recuperação.");
  }
  return result;
};

export const recordOrderEquipmentUsageAPI = async (payload: {
  orderId: string;
  actualUsages: Array<{
    equipmentId: string;
    equipmentName?: string;
    equipmentCode?: string;
    usageUnit?: string;
    estimatedQuantity?: number;
    actualQuantity: number;
    notes?: string;
  }>;
  estimatedUsages?: Array<{
    equipmentId: string;
    equipmentName?: string;
    equipmentCode?: string;
    usageUnit?: string;
    estimatedQuantity: number;
    actualQuantity?: number;
  }>;
  userId?: string;
  notes?: string;
}) => {
  const res = await fetch(buildApiUrl('/api/production/equipment-usage'), {
    method: 'POST',
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao registrar uso de equipamentos na produção.");
  }
  return result;
};

export const listProductionLossesAPI = async (params?: {
  orderId?: string;
  limit?: number;
}) => {
  const qs = new URLSearchParams();
  if (params?.orderId) qs.set("orderId", params.orderId);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetch(buildApiUrl(`/api/production/losses${suffix}`), {
    method: "GET",
    headers: await getAdminAuthHeaders(false),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao carregar perdas e retrabalhos.");
  }
  return result;
};

export const registerProductionLossesAPI = async (payload: {
  orderId: string;
  companyId?: string;
  batchIdempotencyKey?: string;
  userId?: string;
  entries: Array<{
    idempotencyKey?: string;
    lossType: string;
    itemId?: string | null;
    itemName?: string;
    itemCode?: string;
    orderItemId?: string | null;
    orderItemUnitId?: string | null;
    productLabel?: string;
    unitLabel?: string;
    quantity: number;
    unit: string;
    packageMultiplier?: number;
    stockUnit?: string;
    unitCost?: number;
    totalCost?: number;
    additionalMinutes?: number;
    reason: string;
    occurredDate?: string;
    notes?: string;
    damageCategory?: string;
    setEquipmentStatus?: "em_manutencao" | "inoperante" | null;
    linkExistingMovementId?: string | null;
    laborRatePerMinute?: number;
  }>;
}) => {
  const res = await fetch(buildApiUrl("/api/production/losses"), {
    method: "POST",
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao registrar perdas e retrabalhos.");
  }
  return result;
};

export const reverseProductionLossAPI = async (
  lossId: string,
  payload: {
    reason: string;
    restoreStock?: boolean;
    idempotencyKey?: string;
    userId?: string;
  }
) => {
  const res = await fetch(buildApiUrl(`/api/production/losses/${encodeURIComponent(lossId)}/reverse`), {
    method: "POST",
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    throw new Error(result.error || "Erro ao estornar perda.");
  }
  return result;
};
