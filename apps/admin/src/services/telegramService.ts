import { buildApiUrl } from "@lapallyra/api-client";
import { getAdminAuthHeaders } from '../utils/adminAuthHeader';

export interface TelegramPreferences {
  telegram_enabled: boolean;
  notify_new_order: boolean;
  notify_payment_confirmed: boolean;
  notify_order_canceled: boolean;
  notify_order_completed: boolean;
  notify_low_stock: boolean;
  notify_new_client: boolean;
}

export interface TelegramPublicStatus {
  configured: boolean;
  tokenConfigured: boolean;
  tokenPresent: boolean;
  chatIdConfigured: boolean;
  chatIdPresent: boolean;
  missingEnvVars: string[];
  configIssue: string | null;
  connected: boolean;
  lastTestAt: string | null;
  lastTestError: string | null;
  lastTestStep: string | null;
  botUsername: string | null;
  chatTitle: string | null;
  preferences: TelegramPreferences;
}

export interface TelegramLogItem {
  id: string;
  type: string;
  message: string;
  status: 'success' | 'error' | 'skipped';
  httpStatus?: number | null;
  errorCode?: string | null;
  errorDetails?: string;
  source?: string;
  telegramMessageId?: number | null;
  attemptCount?: number;
  createdAtIso: string | null;
  resentAtIso?: string | null;
  lastResendStatus?: 'success' | 'error' | null;
}

export interface TelegramActionResult {
  ok: boolean;
  status?: 'sent' | 'skipped' | 'error';
  code?: string | null;
  error?: string | null;
  statusCode?: number;
  messageId?: number | null;
  logId?: string | null;
}

export interface TelegramTestResult extends TelegramActionResult {
  connected: boolean;
  step?: string | null;
  botUsername?: string | null;
  chatTitle?: string | null;
  missingEnvVars?: string[];
  testedAt?: string | null;
  publicStatus?: TelegramPublicStatus | null;
}

export const TELEGRAM_EVENT_LABELS: Record<string, string> = {
  new_order: 'Novo Pedido',
  payment_confirmed: 'Pagamento Confirmado',
  order_canceled: 'Pedido Cancelado',
  order_completed: 'Pedido Finalizado',
  low_stock: 'Estoque Baixo',
  new_client: 'Novo Cliente',
  test: 'Teste de Conexão',
  ownership_verification: 'Confirmação de Titularidade',
};

const parseJsonSafe = async (res: Response): Promise<any> => {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 240) };
  }
};

const hasBearerHeader = (headers: HeadersInit): boolean => {
  const h = headers as Record<string, string>;
  return Boolean(h && typeof h.Authorization === 'string' && h.Authorization.startsWith('Bearer '));
};

export const formatTelegramLogDate = (log: any): string => {
  const candidates = [
    log?.createdAtIso,
    log?.createdAt,
  ];
  for (const val of candidates) {
    if (!val) continue;
    let date: Date | null = null;
    if (typeof val === 'string' || typeof val === 'number') {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) date = parsed;
    } else if (typeof val?.toDate === 'function') {
      const parsed = val.toDate();
      if (parsed instanceof Date && !Number.isNaN(parsed.getTime())) date = parsed;
    } else if (typeof val?.seconds === 'number') {
      const parsed = new Date(val.seconds * 1000);
      if (!Number.isNaN(parsed.getTime())) date = parsed;
    } else if (val instanceof Date && !Number.isNaN(val.getTime())) {
      date = val;
    }
    if (date) {
      return date.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return 'Data pendente';
};

export const getTelegramStatus = async (): Promise<{
  ok: boolean;
  status?: TelegramPublicStatus;
  error?: string;
}> => {
  try {
    const headers = await getAdminAuthHeaders(false);
    if (!hasBearerHeader(headers)) {
      return { ok: false, error: 'Sessão administrativa necessária para consultar o Telegram.' };
    }
    const res = await fetch(buildApiUrl('/api/telegram/status'), {
      method: 'GET',
      headers,
    });
    const data = await parseJsonSafe(res);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        error: data?.error || `Não foi possível consultar o status do Telegram (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      status: {
        configured: Boolean(data.configured),
        tokenConfigured: Boolean(data.tokenConfigured),
        tokenPresent: Boolean(data.tokenPresent),
        chatIdConfigured: Boolean(data.chatIdConfigured),
        chatIdPresent: Boolean(data.chatIdPresent),
        missingEnvVars: Array.isArray(data.missingEnvVars) ? data.missingEnvVars : [],
        configIssue: data.configIssue || null,
        connected: Boolean(data.connected),
        lastTestAt: data.lastTestAt || null,
        lastTestError: data.lastTestError || null,
        lastTestStep: data.lastTestStep || null,
        botUsername: data.botUsername || null,
        chatTitle: data.chatTitle || null,
        preferences: {
          telegram_enabled: Boolean(data.preferences?.telegram_enabled),
          notify_new_order: data.preferences?.notify_new_order !== false,
          notify_payment_confirmed: data.preferences?.notify_payment_confirmed !== false,
          notify_order_canceled: data.preferences?.notify_order_canceled !== false,
          notify_order_completed: data.preferences?.notify_order_completed !== false,
          notify_low_stock: data.preferences?.notify_low_stock !== false,
          notify_new_client: data.preferences?.notify_new_client !== false,
        },
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro de rede ao consultar status do Telegram no servidor.',
    };
  }
};

export const updateTelegramPreferences = async (
  patch: Partial<TelegramPreferences>
): Promise<{
  ok: boolean;
  status?: TelegramPublicStatus;
  error?: string;
}> => {
  try {
    const headers = await getAdminAuthHeaders(true);
    if (!hasBearerHeader(headers)) {
      return { ok: false, error: 'Sessão administrativa expirada. Faça login novamente.' };
    }
    const res = await fetch(buildApiUrl('/api/telegram/preferences'), {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        error: data?.error || `Falha ao salvar preferências do Telegram (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      status: {
        configured: Boolean(data.configured),
        tokenConfigured: Boolean(data.tokenConfigured),
        tokenPresent: Boolean(data.tokenPresent),
        chatIdConfigured: Boolean(data.chatIdConfigured),
        chatIdPresent: Boolean(data.chatIdPresent),
        missingEnvVars: Array.isArray(data.missingEnvVars) ? data.missingEnvVars : [],
        configIssue: data.configIssue || null,
        connected: Boolean(data.connected),
        lastTestAt: data.lastTestAt || null,
        lastTestError: data.lastTestError || null,
        lastTestStep: data.lastTestStep || null,
        botUsername: data.botUsername || null,
        chatTitle: data.chatTitle || null,
        preferences: data.preferences,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro de rede ao salvar preferências do Telegram.',
    };
  }
};

export const testTelegramConnection = async (): Promise<TelegramTestResult> => {
  try {
    const headers = await getAdminAuthHeaders(true);
    if (!hasBearerHeader(headers)) {
      return {
        ok: false,
        connected: false,
        error: 'Sessão administrativa expirada. Faça login novamente para testar a conexão.',
      };
    }
    const res = await fetch(buildApiUrl('/api/telegram/test'), {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const data = await parseJsonSafe(res);
    const connected = Boolean(res.ok && data?.success && data?.connected);
    return {
      ok: connected,
      connected,
      statusCode: res.status,
      step: data?.step || null,
      code: data?.code || null,
      error: connected
        ? null
        : data?.error || `Falha ao testar conexão com o Telegram (HTTP ${res.status}).`,
      botUsername: data?.botUsername || null,
      chatTitle: data?.chatTitle || null,
      missingEnvVars: Array.isArray(data?.missingEnvVars) ? data.missingEnvVars : [],
      testedAt: data?.testedAt || null,
      messageId: data?.messageId ?? null,
      logId: data?.logId ?? null,
      publicStatus: data?.status || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      connected: false,
      error: err?.message || 'Erro de rede ao contatar o servidor para testar o Telegram.',
    };
  }
};

export const fetchTelegramLogs = async (limit = 25): Promise<{
  ok: boolean;
  logs: TelegramLogItem[];
  error?: string;
}> => {
  try {
    const headers = await getAdminAuthHeaders(false);
    if (!hasBearerHeader(headers)) {
      return { ok: false, logs: [], error: 'Sessão administrativa necessária.' };
    }
    const res = await fetch(buildApiUrl(`/api/telegram/logs?limit=${encodeURIComponent(String(limit))}`), {
      method: 'GET',
      headers,
    });
    const data = await parseJsonSafe(res);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        logs: [],
        error: data?.error || `Falha ao carregar histórico de notificações (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      logs: Array.isArray(data.logs) ? data.logs : [],
    };
  } catch (err: any) {
    return {
      ok: false,
      logs: [],
      error: err?.message || 'Erro de rede ao carregar histórico de notificações.',
    };
  }
};

export const resendTelegramNotification = async (
  logId: string,
  _legacyLogData?: any
): Promise<TelegramActionResult> => {
  try {
    const cleanId = String(logId || '').trim();
    if (!cleanId) {
      return {
        ok: false,
        status: 'error',
        error: 'Registro de notificação inválido para reenvio.',
      };
    }
    const headers = await getAdminAuthHeaders(true);
    if (!hasBearerHeader(headers)) {
      return {
        ok: false,
        status: 'error',
        error: 'Sessão administrativa expirada. Faça login novamente para reenviar.',
      };
    }
    const res = await fetch(buildApiUrl(`/api/telegram/resend/${encodeURIComponent(cleanId)}`), {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: 'error',
        statusCode: res.status,
        code: data?.code || null,
        error: data?.error || `Falha ao reenviar notificação (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      status: 'sent',
      statusCode: res.status,
      messageId: data?.messageId ?? null,
      logId: data?.logId ?? null,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'error',
      error: err?.message || 'Erro de rede ao reenviar notificação pelo servidor.',
    };
  }
};

/**
 * Dispatches an admin-authenticated Telegram alert solely through the backend `/api/telegram/send`.
 * Never calls api.telegram.org directly and never exposes credentials in the browser.
 */
export const sendTelegramNotification = async (
  type: string,
  message: string
): Promise<TelegramActionResult> => {
  try {
    const headers = await getAdminAuthHeaders(true);
    // Avoid noisy HTTP 401 requests during anonymous storefront actions (server handles public checkout alerts)
    if (!hasBearerHeader(headers)) {
      return {
        ok: false,
        status: 'skipped',
        code: 'NO_ADMIN_SESSION',
      };
    }

    const res = await fetch(buildApiUrl('/api/telegram/send'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, message }),
    });
    const data = await parseJsonSafe(res);

    if (res.ok && data?.success) {
      return {
        ok: true,
        status: data?.status === 'skipped' ? 'skipped' : 'sent',
        code: data?.code || null,
        messageId: data?.messageId ?? null,
        logId: data?.logId ?? null,
      };
    }

    return {
      ok: false,
      status: 'error',
      statusCode: res.status,
      code: data?.code || null,
      error: data?.error || `Falha ao enviar notificação ao Telegram (HTTP ${res.status}).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'error',
      error: err?.message || 'Erro de rede ao enviar notificação pelo servidor.',
    };
  }
};
