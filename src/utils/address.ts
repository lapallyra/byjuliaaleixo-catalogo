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

