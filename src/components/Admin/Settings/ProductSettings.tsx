import React, { useState, useEffect } from "react";
import { Package, Upload, Type, Shield, Layers } from "lucide-react";
import { getAdminGlobalSettings, saveGlobalSettings } from "../../../services/firebaseService";
import { appPrompt, appToast } from "../../AppDialogProvider";
import { NumericInput } from "../../ui/NumericInput";

export const ProductSettings: React.FC = () => {
  const [allowUpload, setAllowUpload] = useState(true);
  const [fileLimit, setFileLimit] = useState("5");
  const [requireCustom, setRequireCustom] = useState(true);
  const [exclusiveProducts, setExclusiveProducts] = useState(false);
  const [defaultFields, setDefaultFields] = useState<string[]>(["Nome", "Data", "Mensagem"]);

  useEffect(() => {
    getAdminGlobalSettings().then((data) => {
      if (!data) return;
      if (typeof data.product_allow_upload === "boolean") setAllowUpload(data.product_allow_upload);
      if (data.product_file_limit !== undefined) setFileLimit(String(data.product_file_limit));
      if (typeof data.product_require_custom === "boolean") setRequireCustom(data.product_require_custom);
      if (typeof data.product_exclusive === "boolean") setExclusiveProducts(data.product_exclusive);
      if (Array.isArray(data.product_default_fields)) setDefaultFields(data.product_default_fields);
    }).catch(() => {});
  }, []);

  const persistField = async (field: string, value: any) => {
    await saveGlobalSettings({ [field]: value });
    appToast("Configuração de produto salva.", "success");
  };

  const handleAddField = async () => {
    const label = await appPrompt({
      title: "Novo campo padrão",
      message: "Informe o nome do campo personalizado padrão:",
      placeholder: "Ex: Cor da fita"
    });
    const clean = label?.trim();
    if (!clean) return;
    if (defaultFields.some((f) => f.toLowerCase() === clean.toLowerCase())) {
      appToast("Este campo já existe.", "warning");
      return;
    }
    const next = [...defaultFields, clean];
    setDefaultFields(next);
    await persistField("product_default_fields", next);
  };

  const handleRemoveField = async (fieldName: string) => {
    const next = defaultFields.filter((f) => f !== fieldName);
    setDefaultFields(next);
    await persistField("product_default_fields", next);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
          <Package size={16} />
        </div>
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Configurações de Produtos
        </h3>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Upload size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Envio de Arquivos Permitido</p>
              <p className="text-[12px] text-[#64748B]">Permite que clientes enviem imagens/arquivos.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={allowUpload} onChange={() => { const v = !allowUpload; setAllowUpload(v); persistField("product_allow_upload", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Layers size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Limite de Arquivos</p>
              <p className="text-[12px] text-[#64748B]">Máximo de arquivos por produto.</p>
            </div>
          </div>
          <NumericInput
            min="1"
            max="20"
            className="admin-form-input !w-20 text-center shrink-0"
            value={fileLimit}
            onChange={(e) => setFileLimit(e.target.value)}
            onBlur={() => persistField("product_file_limit", Number(fileLimit) || 5)}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Type size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Personalização Obrigatória</p>
              <p className="text-[12px] text-[#64748B]">Exige preenchimento de campos para adicionar.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={requireCustom} onChange={() => { const v = !requireCustom; setRequireCustom(v); persistField("product_require_custom", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex flex-col gap-2 border-b border-slate-200/70 pb-3">
          <p className="text-[13px] font-medium text-[#1B2537]">Campos Personalizados Padrão</p>
          <div className="flex flex-wrap gap-2">
            {defaultFields.map((fieldName) => (
              <button
                key={fieldName}
                type="button"
                onClick={() => handleRemoveField(fieldName)}
                title="Clique para remover"
                className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] text-[12px] hover:border-rose-300 hover:text-rose-700"
              >
                {fieldName} ×
              </button>
            ))}
            <button
              type="button"
              onClick={handleAddField}
              className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] border-dashed text-[12px] text-[#0F2C59]"
            >
              + Adicionar
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Shield size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Produtos Exclusivos</p>
              <p className="text-[12px] text-[#64748B]">Apenas clientes cadastrados podem visualizar.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={exclusiveProducts} onChange={() => { const v = !exclusiveProducts; setExclusiveProducts(v); persistField("product_exclusive", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>
      </div>
    </div>
  );
};

