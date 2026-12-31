import type { CompanyId } from "@lapallyra/contracts";

/**
 * Configuração centralizada de Empresa Única.
 * A operação oficial consolidada do sistema pertence exclusivamente à
 * MADRINHA DOS PERSONALIZADOS, preservando compatibilidade de leitura
 * com todos os registros históricos das antigas marcas da mesma operação.
 */
export const OFFICIAL_COMPANY_ID: CompanyId = 'madrinha';
export const OFFICIAL_COMPANY_NAME = 'Madrinha dos Personalizados';
export const OFFICIAL_COMPANY_SHORT_NAME = 'Madrinha';
export const OFFICIAL_ORDER_PREFIX = 'MD';

/**
 * Identificadores históricos pertencentes à mesma operação da Madrinha dos Personalizados.
 * Mantidos em compatibilidade de leitura para preservar pedidos, clientes, produtos,
 * financeiro, códigos históricos e demais documentos originais sem migração destrutiva.
 */
export const HISTORICAL_COMPANY_IDS: readonly CompanyId[] = [
  'madrinha',
  'pallyra',
  'guennita',
  'mimada',
  'tuttymimo',
] as const;

/**
 * Identificadores legados de fallback/compartilhamento gerados por versões anteriores.
 */
const LEGACY_SHARED_IDENTIFIERS: ReadonlySet<string> = new Set([
  'madrinha',
  'pallyra',
  'guennita',
  'mimada',
  'tuttymimo',
  'all',
  'shared',
  'global',
  'company_1',
]);

/**
 * Verifica se um identificador de empresa é um CompanyId válido aceito pelas regras do Firestore.
 */
export function isValidCompanyId(value?: unknown): value is CompanyId {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return (HISTORICAL_COMPANY_IDS as readonly string[]).includes(normalized);
}

/**
 * Verifica se um companyId (ou ausência dele em registros legados) pertence
 * à operação autorizada da Madrinha dos Personalizados.
 * Preserva separação caso algum registro externo de outro sistema exista.
 */
export function isAuthorizedCompanyId(value?: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return true;
  return LEGACY_SHARED_IDENTIFIERS.has(normalized);
}

/**
 * Verifica se um documento qualquer (pedido, produto, lançamento, cliente, etc.)
 * pertence à operação autorizada da Madrinha dos Personalizados.
 */
export function isOfficialOperationRecord(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false;
  const data = record as Record<string, unknown>;
  const hasCompanyId = data.companyId !== undefined && data.companyId !== null && String(data.companyId).trim() !== '';
  const hasCompany = data.company !== undefined && data.company !== null && String(data.company).trim() !== '';

  if (!hasCompanyId && !hasCompany) return true;
  if (hasCompanyId && !isAuthorizedCompanyId(data.companyId)) return false;
  if (hasCompany && !isAuthorizedCompanyId(data.company)) return false;
  return true;
}

/**
 * Retorna o identificador oficial para novos cadastros.
 */
export function getDefaultCompanyId(): CompanyId {
  return OFFICIAL_COMPANY_ID;
}

/**
 * Para atualizações de registros existentes: preserva o identificador histórico válido
 * caso já exista no documento original, ou normaliza para o identificador oficial ('madrinha')
 * se ausente ou inválido (como 'company_1').
 */
export function preserveOrDefaultCompanyId(existing?: unknown): CompanyId {
  if (typeof existing === 'string') {
    const normalized = existing.trim().toLowerCase();
    if ((HISTORICAL_COMPANY_IDS as readonly string[]).includes(normalized)) {
      return normalized as CompanyId;
    }
  }
  return OFFICIAL_COMPANY_ID;
}

/**
 * Retorna sempre o nome oficial da empresa para exibição em relatórios, documentos e interface.
 */
export function getOfficialCompanyDisplayName(short = false): string {
  return short ? OFFICIAL_COMPANY_SHORT_NAME : OFFICIAL_COMPANY_NAME;
}
