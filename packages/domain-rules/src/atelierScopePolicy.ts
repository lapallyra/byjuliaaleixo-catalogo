import { CompanyId } from "@lapallyra/contracts";
import {
  HISTORICAL_COMPANY_IDS,
  OFFICIAL_COMPANY_ID,
  OFFICIAL_COMPANY_NAME,
  isOfficialOperationRecord,
  preserveOrDefaultCompanyId,
} from "@lapallyra/brand-tokens";

/**
 * Classificação formal dos recursos da operação unificada.
 */
export type ScopeClassification = 'exclusive' | 'shared' | 'unscoped' | 'hybrid';

export interface ResourceScopeInfo {
  resource: string;
  classification: ScopeClassification;
  identifierField: string;
  description: string;
  notes?: string;
}

/**
 * Registro central de recursos sob a empresa única Madrinha dos Personalizados.
 */
export const ATELIER_SCOPE_REGISTRY: Record<string, ResourceScopeInfo> = {
  produtos: {
    resource: 'produtos',
    classification: 'shared',
    identifierField: 'company / companyId',
    description: 'Catálogo unificado da Madrinha dos Personalizados.',
    notes: 'Preserva leitura de registros históricos (pallyra, guennita, mimada, tuttymimo, madrinha). Novos cadastros usam "madrinha".'
  },
  kits: {
    resource: 'kits',
    classification: 'shared',
    identifierField: 'company (isKit: true)',
    description: 'Kits montados ou prontos da Madrinha dos Personalizados.'
  },
  coleções: {
    resource: 'coleções',
    classification: 'unscoped',
    identifierField: 'product_collections',
    description: 'Coleções editoriais unificadas da empresa.'
  },
  insumos: {
    resource: 'insumos',
    classification: 'unscoped',
    identifierField: 'insumos',
    description: 'Matérias-primas e componentes de produção da oficina.'
  },
  estoque: {
    resource: 'estoque',
    classification: 'shared',
    identifierField: 'Product.stock / Insumo.quantity',
    description: 'Estoque unificado de produtos acabados e insumos.'
  },
  clientes: {
    resource: 'clientes',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Base única de clientes da Madrinha dos Personalizados.'
  },
  pedidos: {
    resource: 'pedidos',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Pedidos, orçamentos e vendas centralizados preservando códigos históricos.'
  },
  financeiro: {
    resource: 'financeiro',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Lançamentos de receita, despesa, DRE e fluxo de caixa consolidados da empresa.'
  },
  cupons: {
    resource: 'cupons',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Cupons de desconto unificados da empresa.'
  },
  campanhas: {
    resource: 'campanhas',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Campanhas promocionais unificadas.'
  },
  configurações: {
    resource: 'configurações',
    classification: 'shared',
    identifierField: 'SiteSettings / AppConfig',
    description: 'Configurações oficiais da Madrinha dos Personalizados.'
  },
  fornecedores: {
    resource: 'fornecedores',
    classification: 'unscoped',
    identifierField: 'companyId (opcional)',
    description: 'Fornecedores cadastrados da empresa.'
  },
  compras: {
    resource: 'compras',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Ordens de compra de insumos e materiais.'
  },
  produção: {
    resource: 'produção',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Lotes de produção e fila operacional.'
  },
  auditoria: {
    resource: 'auditoria',
    classification: 'shared',
    identifierField: 'companyId',
    description: 'Trilha de auditoria unificada da operação.'
  }
};

export const SUPPORTED_ATELIERS: CompanyId[] = [...HISTORICAL_COMPANY_IDS];

export const LEGACY_DEFAULT_ATELIER: CompanyId = OFFICIAL_COMPANY_ID;

/**
 * Na operação de empresa única, valida se o registro pertence à operação autorizada
 * da Madrinha dos Personalizados (incluindo marcas históricas consolidadas).
 */
export function matchesAtelierScope<T>(
  item: T,
  _targetAtelier?: CompanyId | 'all',
  _resourceName?: string
): boolean {
  return isOfficialOperationRecord(item);
}

/**
 * Filtra uma coleção mantendo exclusivamente registros pertencentes à operação autorizada.
 */
export function filterByAtelierScope<T>(
  items: T[],
  _targetAtelier?: CompanyId | 'all',
  _resourceName?: string
): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => isOfficialOperationRecord(item));
}

/**
 * Assegura que um payload a ser gravado no Firestore possua companyId válido.
 * Novos registros recebem automaticamente 'madrinha'; registros com histórico válido preservam seu ID.
 */
export function ensureAtelierScope<T extends Record<string, any>>(
  data: T,
  targetAtelier: CompanyId = OFFICIAL_COMPANY_ID
): T & { companyId: CompanyId } {
  return {
    ...data,
    companyId: data.companyId ? preserveOrDefaultCompanyId(data.companyId) : targetAtelier
  };
}

/**
 * Nome oficial da empresa única.
 */
export function getAtelierDisplayName(_companyId?: CompanyId | string | null): string {
  return OFFICIAL_COMPANY_NAME;
}
