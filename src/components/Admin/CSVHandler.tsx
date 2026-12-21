import React, { useState, useRef } from 'react';
import Papa from 'papaparse';
import {
  FileUp,
  FileDown,
  Download,
  X,
  AlertTriangle,
  CheckCircle2,
  Upload,
  RefreshCw,
  AlertOctagon,
  Copy,
  Database
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { db } from '../../lib/firebase';
import { collection, query, getDocs, doc } from 'firebase/firestore';
import { addCustomer, updateCustomer, recalculateCustomerIndicators } from '../../services/firebaseService';
import { createAuditLog } from '../../services/auditService';
import { CompanyId } from '../../types';
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from '../../config/company';
import { calculateCustomerStatus } from '../../utils/customerStatus';

interface CSVHandlerProps {
  moduleName: string;
  data: any[];
  fields: string[];
  onImport: (newData: any[]) => void;
  companyId?: CompanyId;
}

export const CSVHandler: React.FC<CSVHandlerProps> = ({ moduleName, data, fields, onImport }) => {
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [validationReport, setValidationReport] = useState<{
    total: number;
    validCount: number;
    duplicateCount: number;
    errorCount: number;
    errors: { line: number; name: string; message: string }[];
    duplicates: { row: any; existing: any }[];
    validRows: any[];
  } | null>(null);

  const [duplicatePolicy, setDuplicatePolicy] = useState<'update' | 'ignore' | 'create'>('update');

  const [isImporting, setIsImporting] = useState(false);
  const [processedCount, setProcessedCount] = useState(0);
  const [currentProcessingName, setCurrentProcessingName] = useState('');

  const [finalReport, setFinalReport] = useState<{
    imported: number;
    updated: number;
    ignored: number;
    errors: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const downloadTemplate = () => {
    const csv = Papa.unparse([fields]);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Modelo_${moduleName}.csv`;
    link.click();
  };

  const exportCSV = () => {
    const csv = Papa.unparse(data);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${moduleName}_Export.csv`;
    link.click();
  };

  const validateRow = (row: any) => {
    const errors: string[] = [];

    const name = (row.name || '').trim();
    if (!name) {
      errors.push('Nome é obrigatório');
    }

    const contact = (row.contact || '').trim();
    if (!contact) {
      errors.push('Telefone/Contato está vazio');
    }

    const email = (row.email || '').trim();
    if (email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        errors.push('E-mail mal formatado');
      }
    }

    const cpfCnpj = (row.cpfCnpj || '').trim();
    if (cpfCnpj) {
      const digits = cpfCnpj.replace(/\D/g, '');
      if (digits.length !== 11 && digits.length !== 14) {
        errors.push('CPF/CNPJ inválido (deve conter 11 ou 14 dígitos)');
      } else if (/^(\d)\1+$/.test(digits)) {
        errors.push('CPF/CNPJ inválido (todos os dígitos repetidos)');
      }
    }

    return errors;
  };

  const findDuplicateInList = (row: any, existingCustomers: any[]) => {
    const cleanPhone = (p?: string) => p ? p.replace(/\D/g, '') : '';
    const cleanCpfCnpj = (c?: string) => c ? c.replace(/\D/g, '') : '';

    const rowId = (row.id || row.customerId || row.code || '').toString().trim();
    const rowCpf = cleanCpfCnpj(row.cpfCnpj || row.cpf || row.cnpj);
    const rowPhone = cleanPhone(row.contact || row.telefone || row.phone || row.whatsapp);
    const rowEmail = (row.email || '').toLowerCase().trim();

    for (const cust of existingCustomers) {
      if (rowId && (cust.id === rowId || cust.code === rowId)) {
        return cust;
      }
      if (rowCpf && cleanCpfCnpj(cust.cpfCnpj) === rowCpf) {
        return cust;
      }
      if (rowPhone && cleanPhone(cust.contact) === rowPhone) {
        return cust;
      }
      if (rowEmail && cust.email && cust.email.toLowerCase().trim() === rowEmail) {
        return cust;
      }
    }
    return null;
  };

  const runPreValidation = async (rows: any[]) => {
    try {
      const q = query(collection(db, 'customers'));
      const snap = await getDocs(q);
      const existingCustomers = snap.docs
        .map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
        .filter(c => isOfficialOperationRecord(c));

      const errors: { line: number; name: string; message: string }[] = [];
      const duplicates: { row: any; existing: any }[] = [];
      const validRows: any[] = [];

      let errorCount = 0;
      let duplicateCount = 0;
      let validCount = 0;

      rows.forEach((row, idx) => {
        const lineNum = idx + 2;
        const rowErrors = validateRow(row);
        const name = row.name || `Linha ${lineNum}`;

        if (rowErrors.length > 0) {
          errorCount++;
          errors.push({
            line: lineNum,
            name,
            message: rowErrors.join(', ')
          });
        } else {
          const existing = findDuplicateInList(row, existingCustomers);
          if (existing) {
            duplicateCount++;
            duplicates.push({ row, existing });
          } else {
            validCount++;
          }
          validRows.push(row);
        }
      });

      setValidationReport({
        total: rows.length,
        validCount,
        duplicateCount,
        errorCount,
        errors,
        duplicates,
        validRows
      });
    } catch (err) {
      console.error('Error pre-validating rows:', err);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      setFile(droppedFile);
      processFile(droppedFile);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      processFile(selectedFile);
    }
  };

  const processFile = (selectedFile: File) => {
    Papa.parse(selectedFile, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        runPreValidation(results.data);
      }
    });
  };

  const startImport = async () => {
    if (!validationReport) return;
    const targetCompanyId: CompanyId = OFFICIAL_COMPANY_ID;

    setIsImporting(true);
    setProcessedCount(0);

    let successCreated = 0;
    let successUpdated = 0;
    let ignoredCount = 0;
    let errorCount = validationReport.errorCount;

    const totalToProcess = validationReport.validRows.length;

    for (let i = 0; i < totalToProcess; i++) {
      const row = validationReport.validRows[i];
      setProcessedCount(i + 1);
      setCurrentProcessingName(row.name || 'Cliente');

      const dupInfo = validationReport.duplicates.find(d => d.row === row);

      try {
        if (dupInfo) {
          if (duplicatePolicy === 'ignore') {
            ignoredCount++;
            continue;
          } else if (duplicatePolicy === 'update') {
            const existingId = dupInfo.existing.id;
            const updatedData = {
              name: row.name || dupInfo.existing.name,
              contact: row.contact || dupInfo.existing.contact,
              email: row.email || dupInfo.existing.email || '',
              cpfCnpj: row.cpfCnpj || dupInfo.existing.cpfCnpj || '',
              birthDate: row.birthDate || dupInfo.existing.birthDate || '',
              address: row.address || dupInfo.existing.address || '',
              city: row.city || dupInfo.existing.city || '',
              state: row.state || dupInfo.existing.state || '',
              zipCode: row.zipCode || dupInfo.existing.zipCode || '',
              status: calculateCustomerStatus({ ...dupInfo.existing, ...row }, []).status,
              notes: row.notes || dupInfo.existing.notes || '',
              companyId: dupInfo.existing.companyId || targetCompanyId
            };

            await updateCustomer(existingId, updatedData);

            const custRef = doc(db, 'customers', existingId);
            await recalculateCustomerIndicators(custRef, targetCompanyId);

            successUpdated++;
          } else {
            const autoStatus = calculateCustomerStatus(row, []).status;
            const newCustId = await addCustomer(
              {
                name: row.name,
                contact: row.contact,
                email: row.email || '',
                cpfCnpj: row.cpfCnpj || '',
                birthDate: row.birthDate || '',
                address: row.address || '',
                city: row.city || '',
                state: row.state || '',
                zipCode: row.zipCode || '',
                status: autoStatus,
                notes: row.notes || '',
                totalSpent: parseFloat(row.totalSpent) || 0,
                ordersCount: parseInt(row.ordersCount) || 0,
                companyId: targetCompanyId
              },
              { bypassCpfCheck: true }
            );

            if (newCustId) {
              const custRef = doc(db, 'customers', newCustId);
              await recalculateCustomerIndicators(custRef, targetCompanyId);
            }
            successCreated++;
          }
        } else {
          const autoStatus = calculateCustomerStatus(row, []).status;
          const newCustId = await addCustomer(
            {
              name: row.name,
              contact: row.contact,
              email: row.email || '',
              cpfCnpj: row.cpfCnpj || '',
              birthDate: row.birthDate || '',
              address: row.address || '',
              city: row.city || '',
              state: row.state || '',
              zipCode: row.zipCode || '',
              status: autoStatus,
              notes: row.notes || '',
              totalSpent: parseFloat(row.totalSpent) || 0,
              ordersCount: parseInt(row.ordersCount) || 0,
              companyId: targetCompanyId
            },
            { bypassCpfCheck: true }
          );

          if (newCustId) {
            const custRef = doc(db, 'customers', newCustId);
            await recalculateCustomerIndicators(custRef, targetCompanyId);
          }
          successCreated++;
        }
      } catch (err) {
        console.error('Error in batch import step:', err);
        errorCount++;
      }
    }

    try {
      await createAuditLog(
        'Clientes',
        'Atualização',
        'import_' + Date.now(),
        `Importação de CSV (${validationReport.total} registros)`,
        {
          newData: {
            totalRecords: validationReport.total,
            imported: successCreated,
            updated: successUpdated,
            ignored: ignoredCount,
            errors: errorCount,
          }
        },
        targetCompanyId
      );
    } catch (auditErr) {
      console.error('Error logging import audit:', auditErr);
    }

    setFinalReport({
      imported: successCreated,
      updated: successUpdated,
      ignored: ignoredCount,
      errors: errorCount
    });

    setIsImporting(false);
    onImport([]);
  };

  const handleCloseModal = () => {
    setIsImportModalOpen(false);
    setFile(null);
    setValidationReport(null);
    setFinalReport(null);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2 items-center">
        <button
          type="button"
          onClick={downloadTemplate}
          className="admin-btn-secondary h-[38px] px-3.5 inline-flex items-center gap-2 rounded-[10px] text-[13px] font-medium whitespace-nowrap cursor-pointer"
          id="btn-download-csv-template"
        >
          <Download size={16} /> Modelo
        </button>
        <button
          type="button"
          onClick={exportCSV}
          className="admin-btn-secondary h-[38px] px-3.5 inline-flex items-center gap-2 rounded-[10px] text-[13px] font-medium whitespace-nowrap cursor-pointer"
          id="btn-export-csv"
        >
          <FileDown size={16} /> Exportar
        </button>
        <button
          type="button"
          onClick={() => setIsImportModalOpen(true)}
          className="admin-btn-primary h-[38px] px-4 inline-flex items-center gap-2 rounded-[10px] text-[13px] font-semibold whitespace-nowrap cursor-pointer"
          id="btn-import-csv-trigger"
        >
          <FileUp size={16} /> Importar
        </button>
      </div>

      <AnimatePresence>
        {isImportModalOpen && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4 bg-[#0F2C59]/45 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="admin-glass-elevated bg-white rounded-[12px] p-4 max-w-lg w-full max-h-[90vh] overflow-y-auto flex flex-col space-y-3"
              id="csv-import-modal-container"
            >
              <div className="flex items-start justify-between border-b border-slate-100 pb-3 gap-3">
                <div>
                  <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                    Importação de {moduleName}
                  </h3>
                  <p className="text-[12px] text-[#64748B]">
                    Processamento em lotes e prevenção de duplicidades
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="admin-btn-ghost admin-btn-compact shrink-0"
                  id="csv-import-close-btn"
                >
                  <X size={16} />
                </button>
              </div>

              {/* 1. Drag & Drop File Upload Stage */}
              {!validationReport && !isImporting && !finalReport && (
                <div
                  onDragEnter={handleDrag}
                  onDragOver={handleDrag}
                  onDragLeave={handleDrag}
                  onDrop={handleDrop}
                  className={`border-2 border-dashed rounded-[12px] p-6 text-center transition-all ${
                    dragActive ? 'border-[#0F2C59] bg-[#0F2C59]/5' : 'border-slate-200 hover:border-[#0F2C59]/40'
                  } cursor-pointer flex flex-col items-center justify-center min-h-[180px]`}
                  onClick={() => fileInputRef.current?.click()}
                  id="csv-drag-drop-zone"
                >
                  <Upload className="mx-auto text-[#0F2C59] mb-2" size={24} />
                  <span className="text-[13px] font-semibold text-[#1B2537] block mb-1">
                    Arraste e solte seu arquivo CSV aqui
                  </span>
                  <span className="text-[12px] text-[#64748B]">
                    ou clique para procurar no dispositivo
                  </span>
                  <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    accept=".csv"
                    onChange={handleFileChange}
                    id="csv-file-input-field"
                  />
                </div>
              )}

              {/* 2. Pre-Import Review Stage */}
              {validationReport && !isImporting && !finalReport && (
                <div className="space-y-3 flex-1 flex flex-col" id="csv-preview-report-view">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-[10px] p-3 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2 gap-2">
                      <span className="text-[12px] font-medium text-[#64748B]">Arquivo</span>
                      <span className="text-[12px] font-semibold text-[#0F2C59] font-mono truncate">{file?.name}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="bg-white p-2.5 rounded-[10px] border border-slate-200/80 flex items-center gap-2.5">
                        <Database className="text-[#0F2C59] shrink-0" size={16} />
                        <div>
                          <p className="text-[12px] text-[#64748B]">Total</p>
                          <p className="text-[16px] font-semibold text-[#1B2537] font-mono">{validationReport.total}</p>
                        </div>
                      </div>
                      <div className="bg-white p-2.5 rounded-[10px] border border-slate-200/80 flex items-center gap-2.5">
                        <CheckCircle2 className="text-emerald-600 shrink-0" size={16} />
                        <div>
                          <p className="text-[12px] text-[#64748B]">Novos Válidos</p>
                          <p className="text-[16px] font-semibold text-emerald-700 font-mono">{validationReport.validCount}</p>
                        </div>
                      </div>
                      <div className="bg-white p-2.5 rounded-[10px] border border-slate-200/80 flex items-center gap-2.5">
                        <Copy className="text-amber-600 shrink-0" size={16} />
                        <div>
                          <p className="text-[12px] text-[#64748B]">Duplicatas</p>
                          <p className="text-[16px] font-semibold text-amber-700 font-mono">{validationReport.duplicateCount}</p>
                        </div>
                      </div>
                      <div className="bg-white p-2.5 rounded-[10px] border border-slate-200/80 flex items-center gap-2.5">
                        <AlertOctagon className="text-rose-600 shrink-0" size={16} />
                        <div>
                          <p className="text-[12px] text-[#64748B]">Erros</p>
                          <p className="text-[16px] font-semibold text-rose-700 font-mono">{validationReport.errorCount}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {validationReport.duplicateCount > 0 && (
                    <div className="bg-amber-50/60 border border-amber-200 rounded-[10px] p-3" id="csv-duplicate-policy-section">
                      <label className="admin-form-label text-amber-900">
                        Tratamento de Duplicidades
                      </label>
                      <select
                        value={duplicatePolicy}
                        onChange={(e) => setDuplicatePolicy(e.target.value as any)}
                        className="admin-form-select"
                        id="csv-duplicate-policy-select"
                      >
                        <option value="update">Atualizar cadastro existente (Recomendado)</option>
                        <option value="ignore">Ignorar registros duplicados</option>
                        <option value="create">Criar novos cadastros duplicados</option>
                      </select>
                      <p className="text-[12px] text-amber-800 mt-1.5">
                        A comparação prioriza ID/Código, CPF/CNPJ, WhatsApp/Telefone e E-mail.
                      </p>
                    </div>
                  )}

                  {validationReport.errors.length > 0 && (
                    <div className="border border-rose-200 rounded-[10px] p-3 bg-rose-50/40 max-h-36 overflow-y-auto" id="csv-validation-errors-section">
                      <div className="flex items-center gap-2 mb-1.5">
                        <AlertTriangle className="text-rose-600" size={16} />
                        <span className="text-[13px] font-semibold text-rose-900">
                          Detalhes dos Registros Inválidos
                        </span>
                      </div>
                      <div className="space-y-1 text-left font-mono text-[12px] text-rose-800">
                        {validationReport.errors.map((err, i) => (
                          <div key={i} className="border-b border-rose-100 pb-1">
                            <span className="font-semibold">Linha {err.line}:</span> {err.name} — {err.message}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2.5 pt-3 border-t border-slate-100 mt-auto">
                    <button
                      type="button"
                      onClick={() => setValidationReport(null)}
                      className="admin-btn-secondary flex-1 justify-center"
                      id="csv-back-to-upload-btn"
                    >
                      Voltar
                    </button>
                    <button
                      type="button"
                      onClick={startImport}
                      className="admin-btn-primary flex-1 justify-center"
                      id="csv-confirm-import-btn"
                    >
                      Iniciar Importação
                    </button>
                  </div>
                </div>
              )}

              {/* 3. Progressive Batch Importing Progress Stage */}
              {isImporting && (
                <div className="py-6 text-center space-y-4" id="csv-importing-progress-view">
                  <div className="flex justify-center">
                    <RefreshCw className="animate-spin text-[#0F2C59]" size={28} />
                  </div>
                  <div>
                    <h4 className="text-[14px] font-semibold text-[#0F2C59]">
                      Processando Dados no Banco
                    </h4>
                    <p className="text-[12px] text-[#64748B] mt-0.5">
                      Gravando sequencialmente para evitar sobrecarga...
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <motion.div
                        className="bg-[#0F2C59] h-full rounded-full"
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.round((processedCount / (validationReport?.validRows.length || 1)) * 100)}%` }}
                        transition={{ duration: 0.1 }}
                      />
                    </div>
                    <div className="flex justify-between text-[12px] text-[#64748B] font-medium">
                      <span>{processedCount} de {validationReport?.validRows.length}</span>
                      <span>{Math.round((processedCount / (validationReport?.validRows.length || 1)) * 100)}%</span>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-[10px] inline-flex items-center gap-2 max-w-full">
                    <span className="text-[12px] text-[#64748B]">Atual:</span>
                    <span className="text-[12px] text-[#1B2537] font-semibold truncate max-w-[200px]">{currentProcessingName}</span>
                  </div>
                </div>
              )}

              {/* 4. Final Import Summary Report Stage */}
              {finalReport && (
                <div className="space-y-3" id="csv-final-report-view">
                  <div className="text-center space-y-1.5">
                    <div className="inline-flex items-center justify-center p-2.5 bg-emerald-50 text-emerald-600 rounded-[12px] border border-emerald-200">
                      <CheckCircle2 size={24} />
                    </div>
                    <h4 className="text-[16px] font-semibold text-[#0F2C59]">
                      Importação Concluída
                    </h4>
                    <p className="text-[12px] text-[#64748B]">
                      O banco de dados do CRM foi sincronizado
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="bg-emerald-50/50 border border-emerald-200 p-3 rounded-[10px] text-center">
                      <p className="text-[12px] font-medium text-emerald-800 mb-0.5">Importados</p>
                      <p className="text-[20px] font-semibold text-emerald-700 font-mono">{finalReport.imported}</p>
                    </div>
                    <div className="bg-blue-50/50 border border-blue-200 p-3 rounded-[10px] text-center">
                      <p className="text-[12px] font-medium text-blue-800 mb-0.5">Atualizados</p>
                      <p className="text-[20px] font-semibold text-blue-700 font-mono">{finalReport.updated}</p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 p-3 rounded-[10px] text-center">
                      <p className="text-[12px] font-medium text-[#64748B] mb-0.5">Ignorados</p>
                      <p className="text-[20px] font-semibold text-[#1B2537] font-mono">{finalReport.ignored}</p>
                    </div>
                    <div className="bg-rose-50/50 border border-rose-200 p-3 rounded-[10px] text-center">
                      <p className="text-[12px] font-medium text-rose-800 mb-0.5">Erros</p>
                      <p className="text-[20px] font-semibold text-rose-700 font-mono">{finalReport.errors}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="admin-btn-primary w-full justify-center"
                    id="csv-conclude-import-btn"
                  >
                    Concluir
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};

