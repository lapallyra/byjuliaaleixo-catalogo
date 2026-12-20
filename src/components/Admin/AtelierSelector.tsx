import React from 'react';
import { CompanyId } from '../../types';
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from '../../config/company';

export interface AdminAtelierInfo {
  id: CompanyId;
  name: string;
  shortCode: string;
  subtitle: string;
  badgeBg: string;
  accentText: string;
  activeBorder: string;
}

export const ADMIN_ATELIERS: AdminAtelierInfo[] = [
  {
    id: OFFICIAL_COMPANY_ID,
    name: OFFICIAL_COMPANY_NAME,
    shortCode: 'MD',
    subtitle: 'Empresa única',
    badgeBg: 'bg-[#0F2C59] text-[#D4AF37]',
    accentText: 'text-[#0F2C59]',
    activeBorder: 'border-[#D4AF37] bg-[#0F2C59]/10',
  },
];

interface AtelierSelectorProps {
  selectedCompanyId?: CompanyId;
  onSelectCompany?: (companyId: CompanyId) => void;
  variant?: 'sidebar' | 'header' | 'mobile';
  isCollapsed?: boolean;
}

/**
 * Etapa 89 — Empresa Única (Madrinha dos Personalizados):
 * Seletor de empresa/ateliê removido globalmente.
 */
export const AtelierSelector: React.FC<AtelierSelectorProps> = () => null;
