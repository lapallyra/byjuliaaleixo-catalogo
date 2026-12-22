export const formatCep = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length > 5) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return digits;
};

export interface CepAddressResult {
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  zipCode: string;
}

const fetchWithTimeout = async (url: string, timeoutMs = 6000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

export const fetchAddressByCep = async (cep: string): Promise<CepAddressResult | null> => {
  const cleanCep = cep.replace(/\D/g, "");
  if (cleanCep.length !== 8) return null;

  const formattedZip = formatCep(cleanCep);

  // 1. Primary: ViaCEP
  try {
    const response = await fetchWithTimeout(`https://viacep.com.br/ws/${cleanCep}/json/`);
    if (response.ok) {
      const data = await response.json();
      if (!data.erro && (data.localidade || data.logradouro || data.uf)) {
        return {
          address: data.logradouro || "",
          neighborhood: data.bairro || "",
          city: data.localidade || "",
          state: data.uf || "",
          zipCode: formattedZip,
        };
      }
    }
  } catch (error) {
    console.warn("ViaCEP lookup failed, trying BrasilAPI fallback:", error);
  }

  // 2. Fallback: BrasilAPI
  try {
    const fallbackRes = await fetchWithTimeout(`https://brasilapi.com.br/api/cep/v1/${cleanCep}`);
    if (fallbackRes.ok) {
      const data = await fallbackRes.json();
      if (data && (data.city || data.street || data.state)) {
        return {
          address: data.street || "",
          neighborhood: data.neighborhood || "",
          city: data.city || "",
          state: data.state || "",
          zipCode: formattedZip,
        };
      }
    }
  } catch (error) {
    console.error("BrasilAPI CEP fallback error:", error);
  }

  return null;
};

export interface StructuredAddress {
  cep: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

export const EMPTY_STRUCTURED_ADDRESS: StructuredAddress = {
  cep: "",
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
};

export const isPickupAddressString = (raw?: string | null): boolean => {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return false;
  return (
    s.startsWith("retirada no ateli") ||
    s.startsWith("retirada no local") ||
    s.startsWith("retirada agendada")
  );
};

export const composeFullAddress = (parts?: Partial<StructuredAddress> | null): string => {
  if (!parts) return "";
  const street = String(parts.street || "").trim();
  const number = String(parts.number || "").trim();
  const complement = String(parts.complement || "").trim();
  const neighborhood = String(parts.neighborhood || "").trim();
  const city = String(parts.city || "").trim();
  const state = String(parts.state || "").trim().toUpperCase().slice(0, 2);
  const cepDigits = String(parts.cep || "").replace(/\D/g, "").slice(0, 8);
  const cepFmt = cepDigits.length === 8 ? formatCep(cepDigits) : "";

  const numberWithComplement =
    number && complement ? `${number} - ${complement}` : number || complement;
  const cityWithState = city && state ? `${city}/${state}` : city || state;

  const base = [street, numberWithComplement, neighborhood, cityWithState]
    .filter(Boolean)
    .join(", ");

  if (cepFmt) {
    return base ? `${base} | CEP ${cepFmt}` : `CEP ${cepFmt}`;
  }
  return base;
};

const VALID_BR_UFS = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
  "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

export const parseLegacyAddressString = (raw?: string | null): Partial<StructuredAddress> => {
  const input = String(raw || "").trim();
  if (!input || isPickupAddressString(input)) return {};

  const parsed: Partial<StructuredAddress> = {};
  let working = input;

  // Extract CEP anywhere in string
  const cepMatch = working.match(/(?:\|?\s*CEP[:\s]*)?(\d{5})-?(\d{3})\b/i);
  if (cepMatch) {
    parsed.cep = `${cepMatch[1]}-${cepMatch[2]}`;
    working = working.replace(cepMatch[0], "").replace(/\|\s*$/, "").trim();
  }

  // Split by pipe or comma
  const rawParts = working
    .split(/\s*[|,]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (rawParts.length === 0) return parsed;

  // Inspect trailing part for Cidade/UF, Cidade - UF, or standalone UF
  const lastIdx = rawParts.length - 1;
  const lastPart = rawParts[lastIdx];
  const cityUfMatch = lastPart.match(/^(.+?)\s*[\/\-]\s*([A-Za-z]{2})$/);
  if (cityUfMatch && VALID_BR_UFS.has(cityUfMatch[2].toUpperCase())) {
    parsed.city = cityUfMatch[1].trim();
    parsed.state = cityUfMatch[2].toUpperCase();
    rawParts.pop();
  } else if (lastPart.length === 2 && VALID_BR_UFS.has(lastPart.toUpperCase())) {
    parsed.state = lastPart.toUpperCase();
    rawParts.pop();
    if (rawParts.length > 0 && rawParts.length >= 2) {
      parsed.city = rawParts.pop()!;
    }
  } else if (rawParts.length >= 4) {
    // e.g. "Rua X, 123, Bairro, Cidade"
    parsed.city = rawParts.pop()!;
  }

  if (rawParts.length >= 1) {
    parsed.street = rawParts[0];
  }

  if (rawParts.length >= 2) {
    const second = rawParts[1];
    // Handle "123 - Apto 4" or "nº 123 - Bloco B" or "S/N"
    const numCompMatch = second.match(/^(?:n[º°.]?\s*)?([0-9]+[A-Za-z]?|S\/?N)\s*(?:[-–]\s*(.+))?$/i);
    if (numCompMatch) {
      parsed.number = numCompMatch[1].trim();
      if (numCompMatch[2]) parsed.complement = numCompMatch[2].trim();
      if (rawParts.length >= 3) parsed.neighborhood = rawParts.slice(2).join(", ");
    } else if (/^(?:n[º°.]?\s*)?\d+/i.test(second)) {
      parsed.number = second.replace(/^n[º°.]?\s*/i, "").trim();
      if (rawParts.length >= 3) parsed.neighborhood = rawParts.slice(2).join(", ");
    } else {
      // No clear number in 2nd segment: keep 2nd as neighborhood if only 2 segments remain, else complement
      if (rawParts.length === 2) {
        parsed.neighborhood = second;
      } else {
        parsed.complement = second;
        parsed.neighborhood = rawParts.slice(2).join(", ");
      }
    }
  }

  return parsed;
};

export const extractOrderStructuredAddress = (order?: {
  address?: string | null;
  customerAddress?: string | null;
  customerCep?: string | null;
  customerStreet?: string | null;
  customerNumber?: string | null;
  customerComplement?: string | null;
  customerNeighborhood?: string | null;
  customerCity?: string | null;
  customerState?: string | null;
} | null): StructuredAddress => {
  if (!order) return { ...EMPTY_STRUCTURED_ADDRESS };
  const rawLegacy = !isPickupAddressString(order.address)
    ? order.address
    : !isPickupAddressString(order.customerAddress)
    ? order.customerAddress
    : "";
  const legacy = parseLegacyAddressString(rawLegacy);
  const rawCep = String(order.customerCep || legacy.cep || "").trim();
  const cepDigits = rawCep.replace(/\D/g, "").slice(0, 8);

  return {
    cep: cepDigits.length === 8 ? formatCep(cepDigits) : rawCep,
    street: String(order.customerStreet || legacy.street || "").trim(),
    number: String(order.customerNumber || legacy.number || "").trim(),
    complement: String(order.customerComplement || legacy.complement || "").trim(),
    neighborhood: String(order.customerNeighborhood || legacy.neighborhood || "").trim(),
    city: String(order.customerCity || legacy.city || "").trim(),
    state: String(order.customerState || legacy.state || "").trim().toUpperCase().slice(0, 2),
  };
};

export const extractCustomerStructuredAddress = (customer?: {
  addresses?: Array<{
    zipCode?: string;
    street?: string;
    number?: string;
    complement?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    isMain?: boolean;
  }>;
  zipCode?: string;
  address?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
} | null): StructuredAddress => {
  if (!customer) return { ...EMPTY_STRUCTURED_ADDRESS };
  const list = Array.isArray(customer.addresses) ? customer.addresses : [];
  const mainAddr = list.find((a) => a && a.isMain) || list[0] || null;
  if (mainAddr && (mainAddr.street || mainAddr.zipCode || mainAddr.city)) {
    const rawCep = String(mainAddr.zipCode || "").trim();
    const cepDigits = rawCep.replace(/\D/g, "").slice(0, 8);
    return {
      cep: cepDigits.length === 8 ? formatCep(cepDigits) : rawCep,
      street: String(mainAddr.street || "").trim(),
      number: String(mainAddr.number || "").trim(),
      complement: String(mainAddr.complement || "").trim(),
      neighborhood: String(mainAddr.neighborhood || "").trim(),
      city: String(mainAddr.city || "").trim(),
      state: String(mainAddr.state || "").trim().toUpperCase().slice(0, 2),
    };
  }

  const legacy = parseLegacyAddressString(customer.address);
  const rawCep = String(customer.zipCode || legacy.cep || "").trim();
  const cepDigits = rawCep.replace(/\D/g, "").slice(0, 8);

  return {
    cep: cepDigits.length === 8 ? formatCep(cepDigits) : rawCep,
    street: String(legacy.street || customer.address || "").trim(),
    number: String(customer.number || legacy.number || "").trim(),
    complement: String(customer.complement || legacy.complement || "").trim(),
    neighborhood: String(customer.neighborhood || legacy.neighborhood || "").trim(),
    city: String(customer.city || legacy.city || "").trim(),
    state: String(customer.state || legacy.state || "").trim().toUpperCase().slice(0, 2),
  };
};
