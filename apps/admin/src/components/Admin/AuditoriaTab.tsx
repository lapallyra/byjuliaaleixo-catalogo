import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  LayoutDashboard, 
  Layers, 
  Users, 
  TrendingUp, 
  Play, 
  Percent, 
  FileDown, 
  Plus, 
  Edit, 
  Trash2, 
  Info, 
  CheckCircle, 
  AlertTriangle, 
  ArrowRight,
  Package,
  Calendar,
  DollarSign,
  Briefcase,
  Search,
  Check,
  RefreshCw,
  Box,
  ClipboardList
} from 'lucide-react';
import { Product, Insumo, Order, CompanyId } from '@lapallyra/contracts';
import { formatCurrency, formatCurrencyPerUnit } from '@lapallyra/domain-rules';
import { db } from '../../lib/firebase';
import { collection, addDoc, getDocs, updateDoc, doc, deleteDoc, query, serverTimestamp } from '../../services/backendDataStore';
import { jsPDF } from 'jspdf';
import { safeFormat } from '@lapallyra/domain-rules';
import { addInsumo, updateInsumo } from '../../services/firebaseService';
import { filterByAtelierScope, matchesAtelierScope } from '@lapallyra/domain-rules';

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from './AdminFormPageShell';
import { appConfirm, appToast } from '../AppDialogProvider';
import { openExternalUrl } from '../../lib/openExternal';
import { calculateProductProductionCapacity } from '@lapallyra/domain-rules';
import { calculateInsumoLineCost } from '../../lib/finance';
import {
  expandStockRequirementsDetailedForItem,
  getEffectiveInsumoUnitCost,
} from '@lapallyra/domain-rules';
import { NumericInput } from "../ui/NumericInput";

interface AuditoriaTabProps {
  companyId?: CompanyId;
  orders: Order[];
  products: Product[];
  insumos: Insumo[];
}

interface Supplier {
  id: string;
  name: string;
  type: string;
  contact: string;
  defaultDiscount: number;
  notes: string;
}

export const AuditoriaTab: React.FC<AuditoriaTabProps> = ({
  companyId: initialCompanyId,
  orders,
  products,
  insumos: rawInsumos
}) => {
  const orchestrator = useAdminOrchestrator();
  // Submenu states
  const [activeSubmenu, setActiveSubmenu] = useState<'dashboard' | 'materials' | 'suppliers' | 'formulas' | 'simulator' | 'viability' | 'reports'>('dashboard');
  
  // Filter states
  const [selectedPeriod, setSelectedPeriod] = useState<'7d' | '30d' | '90d' | 'custom'>('30d');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  // Firebase states
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [isSuppliersLoading, setIsSuppliersLoading] = useState(false);

  const filteredSuppliers = useMemo(() => {
    return filterByAtelierScope(suppliers, undefined, 'fornecedores');
  }, [suppliers]);
  
  // UI Selection states
  const [selectedProductIdForFormula, setSelectedProductIdForFormula] = useState<string>('');
  const [selectedProductIdForReport, setSelectedProductIdForReport] = useState<string>('');
  
  // Simulator states
  const [selectedSimProduct, setSelectedSimProduct] = useState<string>('');

  // Material form modal states
  const [isMaterialModalOpen, setIsMaterialModalOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<Partial<Insumo> | null>(null);
  
  // Supplier form modal states
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Partial<Supplier> | null>(null);

  // Operational settings for product technical sheets (stored locally/fallbacks or can edit in forms)
  const [operationalCosts, setOperationalCosts] = useState<Record<string, { labor: number; package: number; extraTax: number }>>({});

  // Brand names mapping
  const brandNames: Record<string, string> = {
    pallyra: "Madrinha",
    guennita: "Madrinha",
    mimada: "Madrinha",
    tuttymimo: "Madrinha",
    madrinha: "Madrinha"
  };

  // Default fallback suppliers if Firestore is empty
  const defaultSuppliers: Supplier[] = [
    { id: 'sup1', name: 'Kalunga', type: 'Papelaria & Escritório', contact: 'sac@kalunga.com.br', defaultDiscount: 5, notes: 'Principal fornecedor de papel sulfite' },
    { id: 'sup2', name: 'Shopee Distribuidor', type: 'Embalagens & Fitas', contact: 'Via Chat App', defaultDiscount: 10, notes: 'Fitas acetinadas de baixo custo' },
    { id: 'sup3', name: 'Mercado Livre Prata', type: 'Espiral & Wire-o', contact: 'ML Chat', defaultDiscount: 0, notes: 'Entrega Full super rápida' },
    { id: 'sup4', name: 'Papelaria Local Central', type: 'Papel Fotográfico/Especiais', contact: '(11) 98888-7766', defaultDiscount: 8, notes: 'Urgências de impressão' }
  ];

  // Fetch suppliers from firestore
  const fetchSuppliers = async () => {
    setIsSuppliersLoading(true);
    try {
      const q = query(collection(db, 'suppliers'));
      const querySnapshot = await getDocs(q);
      const list: Supplier[] = [];
      querySnapshot.forEach((doc) => {
        list.push({ id: doc.id, ...doc.data() } as Supplier);
      });
      setSuppliers(list);
    } catch (e) {
      console.error('Could not fetch suppliers from firestore:', e);
      setSuppliers([]);
    } finally {
      setIsSuppliersLoading(false);
    }
  };

  useEffect(() => {
    fetchSuppliers();
  }, []);

  // Filter orders based on selected period
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      // Cancelled checkout order check (ignore cancelled for general dashboard conversion)
      if (o.status === 'cancelled') return false;

      // Date parsing
      const orderDate = o.createdAt ? (o.createdAt.toDate ? o.createdAt.toDate() : new Date(o.createdAt)) : new Date();
      const now = new Date();
      
      if (selectedPeriod === '7d') {
        const diff = now.getTime() - orderDate.getTime();
        return diff <= 7 * 24 * 60 * 60 * 1000;
      } else if (selectedPeriod === '30d') {
        const diff = now.getTime() - orderDate.getTime();
        return diff <= 30 * 24 * 60 * 60 * 1000;
      } else if (selectedPeriod === '90d') {
        const diff = now.getTime() - orderDate.getTime();
        return diff <= 90 * 24 * 60 * 60 * 1000;
      } else if (selectedPeriod === 'custom') {
        if (customStartDate && customEndDate) {
          const start = new Date(customStartDate + 'T00:00:00');
          const end = new Date(customEndDate + 'T23:59:59');
          return orderDate >= start && orderDate <= end;
        }
      }
      return true;
    });
  }, [orders, selectedPeriod, customStartDate, customEndDate]);

  // Derived dashboard analytics values
  const dashboardStats = useMemo(() => {
    // 1. Compute total invested in materials
    let totalInvestedInMaterials = 0;
    let totalCurrentStockValue = 0;
    
    rawInsumos.forEach(insumo => {
      // Valor Pago: CostPrice represents total cost or unit purchase cost
      totalInvestedInMaterials += (insumo.costPrice || 0) * (insumo.quantity || 1);
      totalCurrentStockValue += (insumo.unitValue || 0) * (insumo.quantity || 0);
    });

    // 2. Financial calculation for selected range
    let revenue = 0;
    let costOfGoodsSold = 0;
    
    filteredOrders.forEach(order => {
      // Pedidos de investimento não geram receita financeira automática
      if (order.operationType !== 'investment') {
        revenue += (Number(order.total) || 0);
      }
      
      // Calculate material cost of this order based on its product items
      order.items?.forEach(item => {
        // Find matching product
        const prd = products.find(p => p.id === item.productId || p.id === item.id);
        if (prd && prd.insumos) {
          prd.insumos.forEach(req => {
            const ins = rawInsumos.find(i => i.id === req.insumoId);
            if (ins) {
              costOfGoodsSold += (ins.unitValue || 0) * req.quantity * item.quantity;
            }
          });
        }
      });
    });

    // Net profit
    const fixedCostsEstimate = 450; // consolidated operational fixed cost fallback
    const taxesEstimate = revenue * 0.06; // approximation
    const operationalCostsEstimate = costOfGoodsSold * 0.15; // approximation for labor
    
    const totalCosts = costOfGoodsSold + fixedCostsEstimate + taxesEstimate + operationalCostsEstimate;
    const netProfit = Math.max(0, revenue - totalCosts);

    // ROI computation
    const roi = totalCosts > 0 ? (netProfit / totalCosts) * 100 : 0;

    // Best selling & most profitable product
    // Let's count
    const productSalesMap: Record<string, { qty: number; revenue: number; profit: number; name: string }> = {};
    const materialConsMap: Record<string, { qty: number; name: string; unit: string }> = {};

    filteredOrders.forEach(order => {
      order.items?.forEach(item => {
        const prdId = item.productId || item.id;
        const matchingProduct = products.find(p => p.id === prdId);
        const name = matchingProduct?.product_name || item.product_name;
        
        // Cost calculations (recursive for sob_encomenda and unit-converted)
        let matCost = 0;
        const recipe = matchingProduct?.insumos || item.insumos || [];
        recipe.forEach(req => {
          const ins = rawInsumos.find(i => i.id === req.insumoId);
          if (ins) {
            matCost += calculateInsumoLineCost(req, ins, rawInsumos);
            const expanded = expandStockRequirementsDetailedForItem(
              req.insumoId,
              req.quantity * (item.quantity || 1),
              req.unit,
              rawInsumos
            );
            expanded.forEach(exp => {
              const leafIns = rawInsumos.find(i => i.id === exp.insumoId);
              if (!materialConsMap[exp.insumoId]) {
                materialConsMap[exp.insumoId] = {
                  qty: 0,
                  name: leafIns?.name || 'Material',
                  unit: leafIns?.unit || exp.unit
                };
              }
              materialConsMap[exp.insumoId].qty += exp.quantity;
            });
          }
        });

        const price = item.retail_price || 0;
        const profitPerUnit = price - matCost;

        if (!productSalesMap[prdId]) {
          productSalesMap[prdId] = { qty: 0, revenue: 0, profit: 0, name };
        }
        productSalesMap[prdId].qty += item.quantity;
        productSalesMap[prdId].revenue += price * item.quantity;
        productSalesMap[prdId].profit += profitPerUnit * item.quantity;
      });
    });

    let topSellingName = "Nenhum no período";
    let topSellingQty = 0;
    let topProfitableName = "Nenhum no período";
    let topProfitableVal = 0;
    
    Object.values(productSalesMap).forEach(p => {
      if (p.qty > topSellingQty) {
        topSellingQty = p.qty;
        topSellingName = p.name;
      }
      if (p.profit > topProfitableVal) {
        topProfitableVal = p.profit;
        topProfitableName = p.name;
      }
    });

    // Most consumed material
    let topConsumedInsumoName = "Nenhum";
    let topConsumedQty = 0;
    let topConsumedUnit = "";
    Object.values(materialConsMap).forEach(m => {
      if (m.qty > topConsumedQty) {
        topConsumedQty = m.qty;
        topConsumedInsumoName = m.name;
        topConsumedUnit = m.unit;
      }
    });

    return {
      totalInvestedInMaterials,
      totalCurrentStockValue,
      revenue,
      costs: totalCosts,
      netProfit,
      roi,
      topSelling: topSellingQty > 0 ? `${topSellingName} (${topSellingQty} un)` : topSellingName,
      topProfitable: topProfitableVal > 0 ? `${topProfitableName} (${formatCurrency(topProfitableVal)})` : topProfitableName,
      topMaterial: topConsumedQty > 0 ? `${topConsumedInsumoName} (${topConsumedQty.toFixed(1)} ${topConsumedUnit})` : topConsumedInsumoName
    };
  }, [filteredOrders, rawInsumos, products, selectedPeriod]);

  // Product Viability Ranking calculation
  const viabilityRanking = useMemo(() => {
    return products.map(product => {
      // Calculate materials cost recursively with unit conversion
      let materialsCost = 0;
      product.insumos?.forEach(req => {
        const ins = rawInsumos.find(i => i.id === req.insumoId);
        if (ins) {
          materialsCost += calculateInsumoLineCost(req, ins, rawInsumos);
        }
      });

      // Operational, packages and taxes estimation
      const opSet = operationalCosts[product.id] || { labor: 5.0, package: 2.0, extraTax: 6.0 };
      const taxAmount = (product.retail_price || 0) * (opSet.extraTax / 100);
      const totalCost = materialsCost + opSet.labor + opSet.package + taxAmount;
      
      const salePrice = product.retail_price || 0;
      const profit = Math.max(0, salePrice - totalCost);
      const margin = salePrice > 0 ? (profit / salePrice) * 100 : 0;

      let classification: '🟢 Excelente' | '🟡 Boa' | '🟠 Atenção' | '🔴 Baixa Rentabilidade' = '🟠 Atenção';
      let scoreColor = "text-amber-600 bg-amber-50 border-amber-200";
      
      if (margin >= 65) {
        classification = '🟢 Excelente';
        scoreColor = "text-emerald-700 bg-emerald-50 border-emerald-200";
      } else if (margin >= 45) {
        classification = '🟡 Boa';
        scoreColor = "text-[#C6A664] bg-neutral-50 border-[#E5E5EA]";
      } else if (margin >= 25) {
        classification = '🟠 Atenção';
        scoreColor = "text-amber-600 bg-amber-50 border-amber-200";
      } else {
        classification = '🔴 Baixa Rentabilidade';
        scoreColor = "text-rose-600 bg-rose-50 border-rose-200";
      }

      return {
        ...product,
        materialsCost,
        totalCost,
        profit,
        margin,
        classification,
        scoreColor,
        labor: opSet.labor,
        package: opSet.package,
        taxPercent: opSet.extraTax
      };
    }).sort((a, b) => b.margin - a.margin);
  }, [products, rawInsumos, operationalCosts]);

  // Strategic Raw Materials Conversion Forecast (Potencial de Faturamento)
  const potentialProductionList = useMemo(() => {
    const list: { name: string; brand: string; maxUnits: number; potentialRevenue: number; potentialProfit: number }[] = [];
    
    // Filter to products containing technical specifications or kit compositions
    const specsProducts = products.filter(
      p => (p.insumos && p.insumos.length > 0) || (p.isKit && p.kitItems && p.kitItems.length > 0)
    );
    
    specsProducts.forEach(product => {
      const capacity = calculateProductProductionCapacity(product, rawInsumos, products);
      const maxUnits = capacity.hasRecipe ? capacity.maxUnits : 0;

      // Find retail price and compute potential revenue & profit
      const price = product.retail_price || 0;
      
      // Look up margin calculation
      const rank = viabilityRanking.find(r => r.id === product.id);
      const profitPerUnit = rank ? rank.profit : price * 0.50; // fallback to 50% profit

      if (maxUnits > 0) {
        list.push({
          name: product.product_name,
          brand: brandNames[product.company] || product.company,
          maxUnits,
          potentialRevenue: maxUnits * price,
          potentialProfit: maxUnits * profitPerUnit
        });
      }
    });

    return list.sort((a, b) => b.potentialProfit - a.potentialProfit);
  }, [products, rawInsumos, viabilityRanking]);

  // Product selected data calculations for Raio-X & Fórmulas
  const selectedProduct = useMemo(() => {
    const prdId = selectedProductIdForFormula || products[0]?.id;
    if (!prdId) return null;
    return products.find(p => p.id === prdId) || null;
  }, [selectedProductIdForFormula, products]);

  // Materials of selected product
  const selectedProductFormulaDetails = useMemo(() => {
    if (!selectedProduct) return null;
    
    let totalMaterialCost = 0;
    const items = (selectedProduct.insumos || []).map(req => {
      const ins = rawInsumos.find(i => i.id === req.insumoId);
      const cost = ins ? calculateInsumoLineCost(req, ins, rawInsumos) : 0;
      totalMaterialCost += cost;
      const effectiveUnitCost = ins ? getEffectiveInsumoUnitCost(ins, rawInsumos) : 0;
      return {
        id: req.insumoId,
        name: ins?.name || 'Material Desconhecido',
        unit: ins?.unit || 'unid',
        reqUnit: req.unit || ins?.unit || 'unid',
        reqQty: req.quantity,
        unitCost: effectiveUnitCost,
        totalCost: cost,
        stockQty: ins?.quantity || 0
      };
    });

    const opSet = operationalCosts[selectedProduct.id] || { labor: 5.0, package: 2.0, extraTax: 6.0 };
    const taxAmount = (selectedProduct.retail_price || 0) * (opSet.extraTax / 100);
    const totalCost = totalMaterialCost + opSet.labor + opSet.package + taxAmount;
    
    const salePrice = selectedProduct.retail_price || 0;
    const profit = Math.max(0, salePrice - totalCost);
    const margin = salePrice > 0 ? (profit / salePrice) * 100 : 0;
    const roi = totalCost > 0 ? (profit / totalCost) * 100 : 0;

    return {
      totalMaterialCost,
      items,
      laborCost: opSet.labor,
      packageCost: opSet.package,
      taxPercent: opSet.extraTax,
      taxCost: taxAmount,
      totalCost,
      salePrice,
      profit,
      margin,
      roi
    };
  }, [selectedProduct, rawInsumos, operationalCosts]);

  // Executive Summary of selected product
  const executiveSummaryResult = useMemo(() => {
    const prd = products.find(p => p.id === selectedSimProduct) || products[0];
    if (!prd) return null;

    // Materials cost calculation (recursive with unit conversion)
    let materialsCost = 0;
    prd.insumos?.forEach(req => {
      const ins = rawInsumos.find(i => i.id === req.insumoId);
      if (ins) {
        materialsCost += calculateInsumoLineCost(req, ins, rawInsumos);
      }
    });

    // Operational, package, tax costs
    const opSet = operationalCosts[prd.id] || { labor: 5.0, package: 2.0, extraTax: 6.0 };
    const taxAmount = (prd.retail_price || 0) * (opSet.extraTax / 100);
    const totalCost = materialsCost + opSet.labor + opSet.package + taxAmount;

    const salePrice = prd.retail_price || 0;
    const profit = Math.max(0, salePrice - totalCost);
    const margin = salePrice > 0 ? (profit / salePrice) * 100 : 0;
    const productionTime = prd.productionTime || 5;

    return {
      productName: prd.product_name,
      salePrice,
      totalCost,
      profit,
      margin,
      productionTime
    };
  }, [selectedSimProduct, products, rawInsumos, operationalCosts]);

  // Handle adding materials
  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMaterial?.name) return;

    try {
      // Automatically calculate dynamic value per physical unit
      const boughtQty = Number(editingMaterial.quantity) || 1;
      const pricePaid = Number(editingMaterial.costPrice) || 0;
      const unitVal = boughtQty > 0 ? pricePaid / boughtQty : pricePaid;

      const dataToSave = {
        ...editingMaterial,
        unitValue: unitVal,
        quantity: Number(editingMaterial.quantity) || 0,
        costPrice: pricePaid,
        criticalLimit: Number(editingMaterial.criticalLimit) || 10,
        code: editingMaterial.code || 'INS' + Math.floor(Math.random() * 90000 + 10000)
      };

      if (editingMaterial.id) {
        await updateInsumo(editingMaterial.id, dataToSave);
      } else {
        await addInsumo(dataToSave as any);
      }
      
      setIsMaterialModalOpen(false);
      setEditingMaterial(null);
      // Reload on snapshot is handled externally or through real-time state
      window.dispatchEvent(new Event('reload-data')); 
    } catch (saveErr) {
      console.error('Error saving insumo:', saveErr);
    }
  };

  // Handle saving suppliers
  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSupplier?.name) return;

    try {
      const dataToSave = {
        name: editingSupplier.name,
        type: editingSupplier.type || 'Geral',
        contact: editingSupplier.contact || '',
        defaultDiscount: Number(editingSupplier.defaultDiscount) || 0,
        notes: editingSupplier.notes || '',
        companyId: (editingSupplier as any).companyId || 'madrinha',
        createdAt: new Date().toISOString()
      };

      if (editingSupplier.id) {
        await updateDoc(doc(db, 'suppliers', editingSupplier.id), dataToSave);
      } else {
        await addDoc(collection(db, 'suppliers'), dataToSave);
      }
      
      setIsSupplierModalOpen(false);
      setEditingSupplier(null);
      fetchSuppliers();
    } catch (saveErr) {
      console.error('Error saving supplier:', saveErr);
    }
  };

  const handleDeleteSupplier = async (id: string) => {
    if (await appConfirm({ title: 'Remover fornecedor', message: 'Tem certeza que deseja remover este fornecedor?', danger: true, confirmText: 'Excluir' })) {
      try {
        await deleteDoc(doc(db, 'suppliers', id));
        fetchSuppliers();
        appToast('Fornecedor removido com sucesso.', 'success');
      } catch (err) {
        console.error('Error deleting supplier:', err);
        appToast('Erro ao remover fornecedor.', 'error');
      }
    }
  };

  // PDF Report Generator with comprehensive details and executive summary
  const handleGeneratePDF = (productId: string) => {
    const prd = products.find(p => p.id === productId);
    if (!prd) {
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Selecione um produto válido para gerar o relatório.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Aviso' }
    });
      return;
    }

    const rank = viabilityRanking.find(r => r.id === prd.id);
    const costDetails = selectedProductFormulaDetails;
    if (!rank || !costDetails) return;

    const doc = new jsPDF();
    let y = 20;

    // Head Accent Line
    const primaryColor = "#cca062"; 
    doc.setDrawColor(primaryColor);
    doc.setLineWidth(1.5);
    doc.line(15, y, 195, y);
    y += 10;

    // Header branding
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(22);
    doc.setTextColor(primaryColor);
    doc.text("CENTRO DE CUSTOS & ENGENHARIA", 15, y);
    
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor("#7f8c8d");
    doc.text(`MADRINHA DOS PERSONALIZADOS • RELATÓRIO DO PRODUTO`, 15, y + 6);

    // Right Metadata
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor("#2c3e50");
    doc.text(`CÓD: #${prd.code || String(prd.id || '').substring(0,6).toUpperCase()}`, 195, y, { align: "right" });
    
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Gerado em: ${safeFormat(new Date(), "dd/MM/yyyy HH:mm")}`, 195, y + 6, { align: "right" });

    y += 18;

    // Section 1: Product info
    doc.setFillColor("#faf9f6");
    doc.rect(15, y, 180, 24, "F");
    
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor("#4a4444");
    doc.text(`Produto: ${prd.product_name.toUpperCase()}`, 18, y + 7);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Empresa: Madrinha dos Personalizados  |  Categoria: ${prd.category}`, 18, y + 14);
    doc.text(`Status de Catálogo: ${prd.activeInCatalog ? 'Ativo' : 'Oculto'}  |  Venda Sugerida: ${formatCurrency(prd.retail_price)}`, 18, y + 20);

    y += 32;

    // Section 2: Financial and Viability KPIs
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("INDICADORES DE VIABILIDADE", 15, y);
    y += 6;

    // Mini Table of values
    doc.setFontSize(10);
    doc.setFont("Helvetica", "normal");
    doc.text(`Custo de Insumos: ${formatCurrency(costDetails.totalMaterialCost)}`, 18, y);
    doc.text(`Mão de Obra Operacional: ${formatCurrency(costDetails.laborCost)}`, 18, y + 6);
    doc.text(`Embalagem de Envio: ${formatCurrency(costDetails.packageCost)}`, 18, y + 12);
    doc.text(`Impostos Estimados (${costDetails.taxPercent}%): ${formatCurrency(costDetails.taxCost)}`, 18, y + 18);
    
    // Right column
    doc.text(`Custo Total Unitário: ${formatCurrency(costDetails.totalCost)}`, 110, y);
    doc.text(`Preço de Venda Praticado: ${formatCurrency(costDetails.salePrice)}`, 110, y + 6);
    doc.setFont("Helvetica", "bold");
    doc.text(`LUCRO LÍQUIDO UNITÁRIO: ${formatCurrency(costDetails.profit)}`, 110, y + 12);
    doc.setTextColor(rank.margin >= 45 ? "#10b981" : "#ef4444");
    doc.text(`MARGEM BRUTA ESTIMADA: ${costDetails.margin.toFixed(1).replace('.', ',')}%`, 110, y + 18);
    doc.setTextColor("#4a4444");

    y += 28;

    // Section 3: Product Bill of Materials (Ficha Técnica)
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("DETALHAMENTO DA FICHA TÉCNICA (CONSUMO)", 15, y);
    y += 6;

    doc.setFillColor("#2c3e50");
    doc.rect(15, y, 180, 6, "F");
    doc.setFontSize(8);
    doc.setTextColor("#ffffff");
    doc.text("MATERIAL", 18, y + 4.5);
    doc.text("UNIDADE", 78, y + 4.5);
    doc.text("QTD USADA", 108, y + 4.5);
    doc.text("CUSTO UNIT.", 138, y + 4.5);
    doc.text("CUSTO DEDUZIDO", 168, y + 4.5);

    y += 6;
    doc.setTextColor("#4a4444");
    costDetails.items.forEach(item => {
      doc.text(String(item.name || '').substring(0, 30), 18, y + 4.5);
      doc.text(item.unit.toUpperCase(), 78, y + 4.5);
      doc.text(Number(item.reqQty || 0).toLocaleString('pt-BR'), 108, y + 4.5);
      doc.text(formatCurrency(item.unitCost), 138, y + 4.5);
      doc.text(formatCurrency(item.totalCost), 168, y + 4.5);
      
      doc.setDrawColor("#e5e7eb");
      doc.line(15, y + 6, 195, y + 6);
      y += 6;
    });

    y += 10;

    // Track Sales & ROI
    const ordersWithThisProduct = orders.filter(o => o.items?.some(it => it.productId === prd.id || it.id === prd.id) && o.status !== 'cancelled');
    const totalQtySold = ordersWithThisProduct.reduce((sum, o) => {
      const it = o.items.find(i => i.productId === prd.id || i.id === prd.id);
      return sum + (it?.quantity || 0);
    }, 0);
    const totalProductRevenue = totalQtySold * prd.retail_price;
    const totalProductCost = totalQtySold * costDetails.totalCost;
    const totalProductProfit = totalProductRevenue - totalProductCost;

    // Raio-X & Conversion section
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("RAIO-X DO PRODUTO (PERFORMANCE HISTÓRICA)", 15, y);
    y += 6;

    doc.setFontSize(10);
    doc.setFont("Helvetica", "normal");
    doc.text(`Unidades Vendidas (Acumulado): ${totalQtySold} unidades`, 18, y);
    doc.text(`Receita Total Gerada: ${formatCurrency(totalProductRevenue)}`, 18, y + 6);
    doc.text(`Custo Acumulado de Produção: ${formatCurrency(totalProductCost)}`, 18, y + 12);
    
    // Potencial baseado em estoque
    const maxPoss = potentialProductionList.find(p => p.name === prd.product_name)?.maxUnits || 0;
    doc.text(`Materiais Disponíveis em Estoque hoje permitem fazer: ${maxPoss} unidades`, 18, y + 18);
    doc.text(`Potencial Adicional de Faturamento: ${formatCurrency(maxPoss * prd.retail_price)}`, 18, y + 24);

    y += 34;

    // Section 5: Executive summary
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("RESUMO EXECUTIVO DO ENGENHEIRO", 15, y);
    y += 6;

    // Prepare text auto-generated explanation
    const ratingText = rank.margin >= 65 ? "EXCEPCIONAL" : rank.margin >= 45 ? "EXCELENTE" : rank.margin >= 25 ? "CONVENIENTEMENTE VIÁVEL" : "CRÍTICO (BAIXA MARGEM)";
    const evaluationNote = rank.margin >= 45 
      ? `A viabilidade comercial desta engenharia de produto está classificada como ${ratingText}. Apresenta excelente rentabilidade com uma margem líquida por unidade de ${costDetails.margin.toFixed(1).replace('.', ',')}%. Com os insumos atualmente disponíveis no estoque de materiais, a Madrinha possui potencial produtivo imediato para transformar matérias-primas em faturamento excedente de até ${formatCurrency(maxPoss * prd.retail_price)}, gerando lucros de ${formatCurrency(maxPoss * costDetails.profit)}. Recomenda-se continuar as campanhas de marketing focadas e monitorar constantemente o limite crítico de reposição dos materiais.`
      : `O produto está classificado com margem comercial de ${ratingText} (${costDetails.margin.toFixed(1).replace('.', ',')}%). Recomenda-se renegociar os preços de compra com fornecedores parceiros como Shopee ou Kalunga, ou reconfigurar a quantidade de consumo de insumos na ficha técnica, a fim de aumentar a margem líquida para próximo de 45-50%. Atualmente, há capacidade de produção para ${maxPoss} peças que podem render ${formatCurrency(maxPoss * prd.retail_price)} em receita bruta de saldos excedentes.`;

    doc.setFont("Helvetica", "italic");
    doc.setFontSize(9.5);
    doc.setTextColor("#7f8c8d");
    
    // Multi line printing
    const textLines = doc.splitTextToSize(evaluationNote, 180);
    doc.text(textLines, 15, y);

    const pdfBlob = doc.output('blob');
    const pdfUrl = URL.createObjectURL(pdfBlob);
    openExternalUrl(pdfUrl, `auditoria_${prd.product_name.toLowerCase().replace(/ /g, "_")}.pdf`);

    // Save
    doc.save(`auditoria_${prd.product_name.toLowerCase().replace(/ /g, "_")}.pdf`);
  };

  if (isMaterialModalOpen) {
    return (
      <AdminFormPageShell
        title={editingMaterial?.id ? "Editar Material / Insumo" : "Novo Material / Insumo"}
        subtitle="Cadastro técnico para composição de custos e engenharia"
        breadcrumb={editingMaterial?.id ? "Auditoria / Editar Material" : "Auditoria / Novo Material"}
        onBack={() => setIsMaterialModalOpen(false)}
        icon={<Package size={16} />}
      >
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 w-full">
          <form onSubmit={handleSaveMaterial} className="space-y-3">
            <div>
              <label className="admin-form-label">Nome do Material/Insumo *</label>
              <input
                type="text"
                required
                placeholder="Ex: Papel 75g"
                value={editingMaterial?.name || ''}
                onChange={(e) => setEditingMaterial(prev => ({ ...prev, name: e.target.value }))}
                className="admin-form-input"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Unidade de Compra *</label>
                <select
                  value={editingMaterial?.unit || 'pct'}
                  onChange={(e) => setEditingMaterial(prev => ({ ...prev, unit: e.target.value as any }))}
                  className="admin-form-select"
                >
                  <option value="pct">Pacote (pct)</option>
                  <option value="unid">Unidades (unid)</option>
                  <option value="mt">Metros (mt)</option>
                  <option value="cx">Caixa (cx)</option>
                </select>
              </div>
              <div>
                <label className="admin-form-label">Categoria</label>
                <input
                  type="text"
                  placeholder="Ex: Papéis"
                  value={editingMaterial?.category || ''}
                  onChange={(e) => setEditingMaterial(prev => ({ ...prev, category: e.target.value }))}
                  className="admin-form-input"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Preço Pago Total (R$)</label>
                <NumericInput
                  step="0.01"
                  placeholder="0,00"
                  value={editingMaterial?.costPrice ?? ''}
                  onChange={(e) =>
                    setEditingMaterial((prev) => ({
                      ...prev,
                      costPrice: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    }))
                  }
                  className="admin-form-input"
                />
              </div>
              <div>
                <label className="admin-form-label">Quantidade de Compra</label>
                <NumericInput
                  placeholder="500"
                  value={editingMaterial?.quantity ?? ''}
                  onChange={(e) =>
                    setEditingMaterial((prev) => ({
                      ...prev,
                      quantity: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    }))
                  }
                  className="admin-form-input"
                />
              </div>
            </div>
            <div>
              <label className="admin-form-label">Estoque Mínimo Crítico (Aviso)</label>
              <NumericInput
                placeholder="20"
                value={editingMaterial?.criticalLimit ?? ''}
                onChange={(e) =>
                  setEditingMaterial((prev) => ({
                    ...prev,
                    criticalLimit: e.target.value === '' ? undefined : parseFloat(e.target.value),
                  }))
                }
                className="admin-form-input"
              />
            </div>

            <div>
              <label className="admin-form-label">Observações escritas</label>
              <textarea
                placeholder="Especifique dimensões, gramatura, etc."
                value={editingMaterial?.description || ''}
                onChange={(e) => setEditingMaterial(prev => ({ ...prev, description: e.target.value }))}
                className="admin-form-textarea min-h-[88px]"
              />
            </div>

            <div className="flex flex-wrap gap-2.5 justify-end pt-3 border-t border-slate-200/70">
              <button
                type="button"
                onClick={() => setIsMaterialModalOpen(false)}
                className="admin-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="admin-btn-primary"
              >
                Salvar Material
              </button>
            </div>
          </form>
        </div>
      </AdminFormPageShell>
    );
  }

  if (isSupplierModalOpen) {
    return (
      <AdminFormPageShell
        title={editingSupplier?.id ? "Editar Fornecedor" : "Novo Fornecedor"}
        subtitle="Parceiro de suprimentos e condições comerciais"
        breadcrumb={editingSupplier?.id ? "Auditoria / Editar Fornecedor" : "Auditoria / Novo Fornecedor"}
        onBack={() => setIsSupplierModalOpen(false)}
        icon={<Briefcase size={16} />}
      >
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 w-full">
          <form onSubmit={handleSaveSupplier} className="space-y-3">
            <div>
              <label className="admin-form-label">Nome do Fornecedor *</label>
              <input
                type="text"
                required
                placeholder="Ex: Kalunga Distribuidores"
                value={editingSupplier?.name || ''}
                onChange={(e) => setEditingSupplier(prev => ({ ...prev, name: e.target.value }))}
                className="admin-form-input"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Tipo de Insumos fornecidos</label>
                <input
                  type="text"
                  placeholder="Ex: Papelaria"
                  value={editingSupplier?.type || ''}
                  onChange={(e) => setEditingSupplier(prev => ({ ...prev, type: e.target.value }))}
                  className="admin-form-input"
                />
              </div>
              <div>
                <label className="admin-form-label">Contato do Fornecedor</label>
                <input
                  type="text"
                  placeholder="Ex: sac@kalunga.com"
                  value={editingSupplier?.contact || ''}
                  onChange={(e) => setEditingSupplier(prev => ({ ...prev, contact: e.target.value }))}
                  className="admin-form-input"
                />
              </div>
            </div>

            <div>
              <label className="admin-form-label">Desconto Padrão Aplicado (%)</label>
              <NumericInput
                placeholder="5"
                value={editingSupplier?.defaultDiscount ?? ''}
                onChange={(e) =>
                  setEditingSupplier((prev) => ({
                    ...prev,
                    defaultDiscount: e.target.value === '' ? undefined : parseFloat(e.target.value),
                  }))
                }
                className="admin-form-input"
              />
            </div>

            <div>
              <label className="admin-form-label">Histórico e Observações</label>
              <textarea
                placeholder="Especifique canais de compra favoritos ou prazos de entrega..."
                value={editingSupplier?.notes || ''}
                onChange={(e) => setEditingSupplier(prev => ({ ...prev, notes: e.target.value }))}
                className="admin-form-textarea min-h-[88px]"
              />
            </div>

            <div className="flex flex-wrap gap-2.5 justify-end pt-3 border-t border-slate-200/70">
              <button
                type="button"
                onClick={() => setIsSupplierModalOpen(false)}
                className="admin-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="admin-btn-primary"
              >
                Salvar Fornecedor
              </button>
            </div>
          </form>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="text-[#1B2537] space-y-4 pb-4">
      {/* Dynamic Header */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-tight whitespace-nowrap">
            Auditoria e Engenharia
          </h2>
          <p className="text-[12px] text-[#64748B] mt-0.5">
            Centro de Custos, Viabilidade e Aproveitamento de Materiais
          </p>
        </div>

        {/* Interactive Period Selector and Atelier Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-[#0F2C59]/5 border border-[#D4AF37]/40 text-[12px] font-medium rounded-[10px] px-3 min-h-[38px] text-[#0F2C59] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#D4AF37]" />
            Madrinha dos Personalizados
          </div>

          <div className="admin-view-switch flex-wrap">
            {(['7d', '30d', '90d', 'custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={selectedPeriod === p}
                data-admin-selected={selectedPeriod === p ? 'true' : undefined}
                onClick={() => setSelectedPeriod(p)}
                className={`admin-segmented-btn cursor-pointer ${
                  selectedPeriod === p ? 'admin-segmented-btn-active' : ''
                }`}
              >
                {p === '7d' ? '7 Dias' : p === '30d' ? '30 Dias' : p === '90d' ? '90 Dias' : 'Personalizado'}
              </button>
            ))}
          </div>

          {selectedPeriod === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="admin-form-input w-auto !min-h-[38px] !h-[38px] text-[12px]"
              />
              <span className="text-[12px] text-[#64748B]">até</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="admin-form-input w-auto !min-h-[38px] !h-[38px] text-[12px]"
              />
            </div>
          )}
        </div>
      </div>

      {/* Primary auditoria submenu bar */}
      <div className="flex overflow-x-auto gap-2 pb-1 border-b border-slate-200/70">
        {[
          { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
          { id: 'materials', label: 'Materiais (Estoque)', icon: Package },
          { id: 'suppliers', label: 'Fornecedores', icon: Users },
          { id: 'formulas', label: 'Fórmulas dos Produtos', icon: Layers },
          { id: 'simulator', label: 'Resumo Executivo', icon: ClipboardList },
          { id: 'viability', label: 'Viabilidade & Margens', icon: Percent },
          { id: 'reports', label: 'Relatórios PDF', icon: FileDown }
        ].map((sub) => (
          <button
            key={sub.id}
            type="button"
            onClick={() => {
              setActiveSubmenu(sub.id as any);
              if (sub.id === 'formulas' && products.length > 0 && !selectedProductIdForFormula) {
                setSelectedProductIdForFormula(products[0].id);
              }
              if (sub.id === 'simulator' && products.length > 0 && !selectedSimProduct) {
                setSelectedSimProduct(products[0].id);
              }
              if (sub.id === 'reports' && products.length > 0 && !selectedProductIdForReport) {
                setSelectedProductIdForReport(products[0].id);
              }
            }}
            className={`admin-filter-chip whitespace-nowrap shrink-0 ${
              activeSubmenu === sub.id ? 'admin-filter-chip-active' : ''
            }`}
          >
            <sub.icon size={15} />
            {sub.label}
          </button>
        ))}
      </div>

      {/* Render content based on sub-navigation selections */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeSubmenu}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
        >
          {activeSubmenu === 'dashboard' && (
            <div className="space-y-4">
              {/* Stat grid indicators */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { title: "Estoque Investido", value: formatCurrency(dashboardStats.totalInvestedInMaterials), desc: "Investimento total histórico em compras", icon: DollarSign, iconTone: "text-[#A88334] bg-amber-50" },
                  { title: "Valor do Estoque Atual", value: formatCurrency(dashboardStats.totalCurrentStockValue), desc: "Valoração atual pelo custo unitário", icon: Package, iconTone: "text-emerald-700 bg-emerald-50" },
                  { title: "Receita no Período", value: formatCurrency(dashboardStats.revenue), desc: "Soma de faturamentos ativos", icon: TrendingUp, iconTone: "text-sky-700 bg-sky-50" },
                  { title: "Custos do Período", value: formatCurrency(dashboardStats.costs), desc: "Insumos consumidos + variáveis", icon: Briefcase, iconTone: "text-rose-700 bg-rose-50" },
                  { title: "Lucro Estimado", value: formatCurrency(dashboardStats.netProfit), desc: "Diferença líquida do período", icon: CheckCircle, iconTone: "text-[#0F2C59] bg-[#0F2C59]/10" },
                  { title: "ROI Calculado", value: `${dashboardStats.roi.toFixed(1)}%`, desc: "Percentual de retorno sobre custos", icon: Percent, iconTone: "text-teal-700 bg-teal-50" },
                  { title: "Produto Mais Vendido", value: dashboardStats.topSelling, desc: "Maior saída de estoque", icon: Box, iconTone: "text-[#A88334] bg-amber-50" },
                  { title: "Insumo Mais Consumido", value: dashboardStats.topMaterial, desc: "Maior desgaste operacional", icon: Layers, iconTone: "text-[#0F2C59] bg-[#0F2C59]/10" }
                ].map((s, idx) => (
                  <div key={idx} className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <span className="text-[12px] font-medium text-[#64748B] block">{s.title}</span>
                        <div className="text-[18px] font-semibold text-[#0F2C59] mt-0.5 truncate tabular-nums">{s.value}</div>
                      </div>
                      <div className={`p-2 rounded-[10px] shrink-0 ${s.iconTone}`}>
                        <s.icon size={16} />
                      </div>
                    </div>
                    <div className="text-[12px] text-[#64748B] mt-2">{s.desc}</div>
                  </div>
                ))}
              </div>

              {/* Conversion Flow Diagram */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Conversão e Fluxo de Produção</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Transformação física do valor focado na jornada de material a lucro</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 relative">
                  {[
                    { step: "1. Estoque Comprado", title: "Investimento em Matéria Prima", val: formatCurrency(dashboardStats.totalInvestedInMaterials), dsc: "Insumos comprados sob demanda.", color: "border-amber-200/80 bg-amber-50/40" },
                    { step: "2. Estoque Transformado", title: "Fórmulas & Processamento", val: formatCurrency(dashboardStats.totalCurrentStockValue), dsc: "Insumos convertidos em produtos.", color: "border-slate-200/80 bg-slate-50/70" },
                    { step: "3. Faturamento de Vendas", title: "Ativos Vendidos", val: formatCurrency(dashboardStats.revenue), dsc: "Recursos de pedidos ativos.", color: "border-sky-200/80 bg-sky-50/40" },
                    { step: "4. Lucro Gerado", title: "Valor Líquido Realizado", val: formatCurrency(dashboardStats.netProfit), dsc: "Sobras líquidas do ateliê.", color: "border-emerald-200/80 bg-emerald-50/40" }
                  ].map((fl, fidx) => (
                    <div key={fidx} className={`p-3 rounded-[10px] border ${fl.color} relative space-y-1.5`}>
                      <span className="text-[12px] font-medium text-[#64748B] block">{fl.step}</span>
                      <div className="text-[13px] font-semibold text-[#0F2C59] leading-tight">{fl.title}</div>
                      <div className="text-[18px] font-semibold text-[#0F2C59] tabular-nums">{fl.val}</div>
                      <p className="text-[12px] text-[#64748B]">{fl.dsc}</p>

                      {fidx < 3 && (
                        <div className="hidden lg:flex absolute -right-3.5 top-1/2 -translate-y-1/2 z-10 w-6 h-6 rounded-full bg-white border border-slate-200 items-center justify-center text-[#0F2C59] shadow-sm">
                          <ArrowRight size={12} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Potencial de Faturamento */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <div className="xl:col-span-2 admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Potencial de Faturamento Imediato</h3>
                    <p className="text-[12px] text-[#64748B] mt-0.5">Estimado baseado nos insumos hoje disponíveis no inventário físico</p>
                  </div>

                  {/* Mobile list */}
                  <div className="md:hidden space-y-2 max-h-[340px] overflow-y-auto">
                    {potentialProductionList.length > 0 ? (
                      potentialProductionList.map((pot, idx) => (
                        <div key={idx} className="p-3 rounded-[10px] border border-slate-200/80 bg-slate-50/60 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-[13px] font-semibold text-[#0F2C59]">{pot.name}</span>
                            <span className="text-[12px] font-semibold text-[#0F2C59] bg-white px-2 py-0.5 rounded-[6px] border border-slate-200 shrink-0">
                              {pot.maxUnits} un
                            </span>
                          </div>
                          <div className="flex justify-between text-[12px]">
                            <span className="text-[#64748B]">Receita: <strong className="text-[#A88334]">{formatCurrency(pot.potentialRevenue)}</strong></span>
                            <span className="text-[#64748B]">Lucro: <strong className="text-emerald-700">{formatCurrency(pot.potentialProfit)}</strong></span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="p-6 text-center text-[13px] text-[#64748B]">
                        Nenhuma ficha cadastrada com insumos suficientes para predição.
                      </div>
                    )}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block overflow-x-auto max-h-[340px] border border-slate-200/80 rounded-[10px]">
                    <table className="w-full text-left text-[13px]">
                      <thead className="bg-slate-50/90 border-b border-slate-200/80 text-[12px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2.5">Produto</th>
                          <th className="px-3 py-2.5">Madrinha</th>
                          <th className="px-3 py-2.5 text-center">Unid. Possíveis</th>
                          <th className="px-3 py-2.5 text-right">Potencial de Receita</th>
                          <th className="px-3 py-2.5 text-right">Potencial de Lucro</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60">
                        {potentialProductionList.length > 0 ? (
                          potentialProductionList.map((pot, idx) => (
                            <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                              <td className="px-3 py-2.5 text-[#1B2537] font-medium">{pot.name}</td>
                              <td className="px-3 py-2.5 text-[12px] text-[#64748B]">{pot.brand}</td>
                              <td className="px-3 py-2.5 text-center text-[#0F2C59] font-semibold tabular-nums">{pot.maxUnits} un</td>
                              <td className="px-3 py-2.5 text-right text-[#A88334] font-semibold font-mono tabular-nums">{formatCurrency(pot.potentialRevenue)}</td>
                              <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold font-mono tabular-nums">{formatCurrency(pot.potentialProfit)}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                              Nenhuma ficha cadastrada com insumos suficientes para predição.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-slate-50/80 border border-slate-200/70 rounded-[10px] p-3 flex items-center gap-3">
                    <Info size={16} className="text-[#A88334] shrink-0" />
                    <p className="text-[12px] leading-relaxed text-[#475569]">
                      A quantidade limite de fabricação de cada item é controlada automaticamente pelo menor multiplicador de insumos hoje em estoque.
                    </p>
                  </div>
                </div>

                {/* Total Strategic Summary Box */}
                <div className="bg-gradient-to-br from-[#0F2C59] to-[#1B2537] text-white rounded-[12px] p-3 sm:p-4 flex flex-col justify-between shadow-sm">
                  <div className="space-y-2.5">
                    <div className="inline-block bg-[#D4AF37] text-[#0F2C59] text-[12px] font-semibold px-2.5 py-0.5 rounded-[8px]">
                      Resumo Tático de Giro
                    </div>
                    <h3 className="text-[16px] font-semibold whitespace-nowrap">Valor Transformável</h3>
                    <p className="text-[12px] text-white/80 leading-relaxed">
                      Transformando todo o inventário disponível hoje no mix sugerido, você destrava o faturamento abaixo.
                    </p>
                  </div>

                  <div className="space-y-3 my-4">
                    <div>
                      <span className="text-[12px] text-white/70">Faturamento Previsto Acumulado</span>
                      <div className="text-[22px] font-semibold text-[#D4AF37] mt-0.5 font-mono tabular-nums">
                        {formatCurrency(potentialProductionList.reduce((acc, current) => acc + current.potentialRevenue, 0))}
                      </div>
                    </div>
                    <div>
                      <span className="text-[12px] text-white/70">Lucro Estimado Acumulado</span>
                      <div className="text-[20px] font-semibold text-emerald-300 mt-0.5 font-mono tabular-nums">
                        {formatCurrency(potentialProductionList.reduce((acc, current) => acc + current.potentialProfit, 0))}
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-white/15 pt-3 flex items-center justify-between text-[12px]">
                    <span className="text-white/75">Gargalo Crítico</span>
                    <span className="text-rose-300 font-semibold">Papel Fotográfico</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeSubmenu === 'materials' && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Auditoria de Insumos & Custos</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Gerencie embalagens, folhas e insumos com cálculo por unidade operacional</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingMaterial({});
                    setIsMaterialModalOpen(true);
                  }}
                  className="admin-btn-primary self-start sm:self-center"
                >
                  <Plus size={16} /> Cadastrar Insumo
                </button>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-2.5">
                {rawInsumos.map((insumo, idx) => {
                  const costPerUnit = insumo.unitValue || (insumo.costPrice / (insumo.quantity || 1));
                  const isLow = insumo.quantity <= (insumo.criticalLimit || 10);
                  return (
                    <div key={insumo.id || idx} className="p-3 rounded-[10px] border border-slate-200/80 bg-slate-50/60 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[12px] font-mono text-[#64748B]">{insumo.code || 'INS-GP'}</span>
                          <p className="text-[13px] font-semibold text-[#0F2C59] truncate">{insumo.name}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-[8px] text-[12px] font-medium border shrink-0 ${
                          isLow ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>
                          {isLow ? 'Repor' : 'Estável'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[12px]">
                        <div>
                          <span className="text-[#64748B] block">Qtd.</span>
                          <strong className="text-[#1B2537]">{insumo.quantity} {insumo.unit || 'pct'}</strong>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">Custo</span>
                          <strong className="text-[#1B2537] font-mono">{formatCurrency(insumo.costPrice || 0)}</strong>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">Unitário</span>
                          <strong className="text-[#0F2C59] font-mono">{formatCurrency(costPerUnit)}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMaterial(insumo);
                          setIsMaterialModalOpen(true);
                        }}
                        className="admin-btn-secondary w-full !min-h-[34px] !h-[34px] text-[12px]"
                      >
                        <Edit size={14} /> Editar Insumo
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-[10px]">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-slate-50/90 border-b border-slate-200/80 text-[12px] font-semibold text-[#475569]">
                    <tr>
                      <th className="px-3 py-2.5">Código</th>
                      <th className="px-3 py-2.5">Material</th>
                      <th className="px-3 py-2.5">Unid.</th>
                      <th className="px-3 py-2.5 text-center">Qtd. Total</th>
                      <th className="px-3 py-2.5 text-right">Preço de Custo</th>
                      <th className="px-3 py-2.5 text-right">Custo / Unid.</th>
                      <th className="px-3 py-2.5 text-center">Status</th>
                      <th className="px-3 py-2.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60">
                    {rawInsumos.map((insumo, idx) => {
                      const costPerUnit = insumo.unitValue || (insumo.costPrice / (insumo.quantity || 1));
                      const isLow = insumo.quantity <= (insumo.criticalLimit || 10);

                      return (
                        <tr key={insumo.id || idx} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-3 py-2.5 font-mono text-[12px] text-[#64748B]">{insumo.code || 'INS-GP'}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#1B2537]">{insumo.name}</div>
                            {insumo.description && <div className="text-[12px] text-[#64748B]">{insumo.description}</div>}
                          </td>
                          <td className="px-3 py-2.5 text-[12px] text-[#64748B] uppercase">{insumo.unit || 'pct'}</td>
                          <td className="px-3 py-2.5 text-center text-[#0F2C59] font-semibold tabular-nums">{insumo.quantity}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(insumo.costPrice || 0)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#0F2C59] font-mono tabular-nums">
                            {formatCurrency(costPerUnit)} <span className="text-[12px] text-[#64748B] font-normal">/{insumo.unit}</span>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className={`inline-block px-2.5 py-0.5 rounded-[8px] text-[12px] font-medium border ${
                              isLow ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}>
                              {isLow ? 'Repor' : 'Estável'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMaterial(insumo);
                                setIsMaterialModalOpen(true);
                              }}
                              className="admin-btn-secondary !min-h-[34px] !h-[34px] px-2.5 text-[12px] inline-flex"
                            >
                              <Edit size={14} /> Editar
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSubmenu === 'suppliers' && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Diretório de Fornecedores</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Contato direto, canais de suporte e taxas de desconto aplicadas</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplier({});
                    setIsSupplierModalOpen(true);
                  }}
                  className="admin-btn-primary self-start sm:self-center"
                >
                  <Plus size={16} /> Cadastrar Fornecedor
                </button>
              </div>

              {isSuppliersLoading ? (
                <div className="flex justify-center p-8 text-[13px] text-[#64748B]">Carregando fornecedores...</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredSuppliers.map((sup) => (
                    <div key={sup.id} className="p-3 sm:p-4 bg-slate-50/75 border border-slate-200/80 rounded-[10px] space-y-2.5">
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0 space-y-1">
                          <span className="inline-block text-[12px] bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#A88334] px-2.5 py-0.5 rounded-[8px] font-medium">
                            {sup.type}
                          </span>
                          <h4 className="text-[15px] font-semibold text-[#0F2C59] truncate">{sup.name}</h4>
                          <span className="text-[12px] text-[#64748B] block">Contato: {sup.contact}</span>
                        </div>
                        <div className="bg-white text-[#0F2C59] px-2.5 py-1 rounded-[8px] border border-slate-200 text-[12px] font-semibold shrink-0">
                          {sup.defaultDiscount}% Desc.
                        </div>
                      </div>

                      <p className="text-[12px] text-[#475569] leading-relaxed italic">
                        "{sup.notes || 'Nenhuma observação ou histórico cadastrado'}"
                      </p>

                      <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-slate-200/70 text-[12px] text-[#64748B]">
                        <span>Histórico de Compras Ativo</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSupplier(sup);
                              setIsSupplierModalOpen(true);
                            }}
                            className="admin-btn-secondary !min-h-[34px] !h-[34px] px-2.5 text-[12px]"
                          >
                            <Edit size={13} /> Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSupplier(sup.id)}
                            className="admin-btn-secondary !min-h-[34px] !h-[34px] px-2.5 text-[12px] text-rose-600 border-rose-200 hover:bg-rose-50"
                          >
                            <Trash2 size={13} /> Excluir
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeSubmenu === 'formulas' && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
              {/* Left Selector List */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3 h-fit">
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Engenharia de Produtos</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Selecione o produto para avaliar sua Ficha Técnica</p>
                </div>

                <div className="flex flex-col gap-1.5 max-h-[420px] overflow-y-auto pr-1">
                  {products.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedProductIdForFormula(p.id)}
                      className={`flex justify-between items-center p-2.5 rounded-[10px] border text-left text-[13px] font-medium transition-colors cursor-pointer ${
                        selectedProductIdForFormula === p.id || (!selectedProductIdForFormula && products[0]?.id === p.id)
                          ? 'bg-[#0F2C59] border-[#0F2C59] text-white shadow-sm'
                          : 'bg-slate-50/75 border-slate-200/80 text-[#1B2537] hover:bg-white'
                      }`}
                    >
                      <span className="truncate pr-2">{p.product_name}</span>
                      <span className="font-mono font-semibold text-[12px] shrink-0">{formatCurrency(p.retail_price)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Right Formula View */}
              <div className="xl:col-span-2 admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4">
                {selectedProduct ? (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 pb-3 border-b border-slate-200/70">
                      <div className="min-w-0">
                        <span className="text-[12px] bg-slate-100 border border-slate-200 text-[#64748B] font-mono rounded-[6px] px-2 py-0.5">
                          ID: {selectedProduct.id.substring(0, 8).toUpperCase()}
                        </span>
                        <h4 className="text-[16px] font-semibold text-[#0F2C59] mt-1 truncate">{selectedProduct.product_name}</h4>
                        <span className="text-[12px] text-[#64748B] block">Pertence a: {brandNames[selectedProduct.company]}</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2.5 shrink-0">
                        <div className="p-2.5 bg-teal-50/70 border border-teal-200/80 rounded-[10px] text-center min-w-[82px]">
                          <span className="text-[12px] text-teal-700 block">Margem</span>
                          <div className="text-[16px] font-semibold text-teal-800">{selectedProductFormulaDetails?.margin.toFixed(0)}%</div>
                        </div>
                        <div className="p-2.5 bg-emerald-50/70 border border-emerald-200/80 rounded-[10px] text-center min-w-[82px]">
                          <span className="text-[12px] text-emerald-700 block">Lucro</span>
                          <div className="text-[16px] font-semibold text-emerald-800 font-mono">{formatCurrency(selectedProductFormulaDetails?.profit || 0)}</div>
                        </div>
                        <div className="p-2.5 bg-amber-50/70 border border-amber-200/80 rounded-[10px] text-center min-w-[82px]">
                          <span className="text-[12px] text-[#A88334] block">Custo</span>
                          <div className="text-[16px] font-semibold text-[#0F2C59] font-mono">{formatCurrency(selectedProductFormulaDetails?.totalCost || 0)}</div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <h4 className="text-[14px] font-semibold text-[#0F2C59]">
                        Lista de Materiais da Ficha Técnica (Consumo Físico)
                      </h4>

                      <div className="border border-slate-200/80 rounded-[10px] overflow-x-auto">
                        <table className="w-full text-left text-[13px]">
                          <tbody className="divide-y divide-slate-200/60">
                            {selectedProductFormulaDetails?.items.map((it, iIdx) => (
                              <tr key={iIdx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-3 py-2.5 font-medium text-[#1B2537]">{it.name}</td>
                                <td className="px-3 py-2.5 text-[#64748B] uppercase text-[12px]">{it.unit}</td>
                                <td className="px-3 py-2.5 text-[#0F2C59] font-medium">{it.reqQty} {it.reqUnit}</td>
                                <td className="px-3 py-2.5 text-right text-[#64748B] font-mono">
                                  {formatCurrencyPerUnit(it.unitCost, it.unit)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold text-[#0F2C59] font-mono">{formatCurrency(it.totalCost)}</td>
                              </tr>
                            ))}
                            {(!selectedProductFormulaDetails?.items.length) && (
                              <tr>
                                <td colSpan={5} className="px-4 py-6 text-center text-[#64748B] text-[13px]">
                                  Nenhuma matéria-prima associada a este produto no Cadastro Técnico.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Operational Variables simulation adjusters */}
                    <div className="bg-slate-50/80 border border-slate-200/80 rounded-[10px] p-3 sm:p-4 space-y-2.5">
                      <h4 className="text-[14px] font-semibold text-[#0F2C59]">Custos Operacionais e Margem do Produto</h4>
                      <p className="text-[12px] text-[#64748B]">Ajuste os valores operacionais para simulações estratégicas:</p>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                        <div>
                          <label className="admin-form-label">Mão de obra por un. (R$)</label>
                          <NumericInput
                            step="0.5"
                            value={operationalCosts[selectedProduct.id]?.labor ?? 5.0}
                            onChange={(e) => {
                              const val = Math.max(0, parseFloat(e.target.value) || 0);
                              setOperationalCosts(prev => ({
                                ...prev,
                                [selectedProduct.id]: {
                                  labor: val,
                                  package: operationalCosts[selectedProduct.id]?.package ?? 2.0,
                                  extraTax: operationalCosts[selectedProduct.id]?.extraTax ?? 6.0
                                }
                              }));
                            }}
                            className="admin-form-input"
                          />
                        </div>
                        <div>
                          <label className="admin-form-label">Custo de Embalagem (R$)</label>
                          <NumericInput
                            step="0.5"
                            value={operationalCosts[selectedProduct.id]?.package ?? 2.0}
                            onChange={(e) => {
                              const val = Math.max(0, parseFloat(e.target.value) || 0);
                              setOperationalCosts(prev => ({
                                ...prev,
                                [selectedProduct.id]: {
                                  labor: operationalCosts[selectedProduct.id]?.labor ?? 5.0,
                                  package: val,
                                  extraTax: operationalCosts[selectedProduct.id]?.extraTax ?? 6.0
                                }
                              }));
                            }}
                            className="admin-form-input"
                          />
                        </div>
                        <div>
                          <label className="admin-form-label">Impostos e Taxas (%)</label>
                          <NumericInput
                            step="0.5"
                            value={operationalCosts[selectedProduct.id]?.extraTax ?? 6.0}
                            onChange={(e) => {
                              const val = Math.max(0, parseFloat(e.target.value) || 0);
                              setOperationalCosts(prev => ({
                                ...prev,
                                [selectedProduct.id]: {
                                  labor: operationalCosts[selectedProduct.id]?.labor ?? 5.0,
                                  package: operationalCosts[selectedProduct.id]?.package ?? 2.0,
                                  extraTax: val
                                }
                              }));
                            }}
                            className="admin-form-input"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center p-8 text-[#64748B] text-[13px]">Nenhum produto selecionado</div>
                )}
              </div>
            </div>
          )}

          {activeSubmenu === 'simulator' && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4">
              <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 pb-3 border-b border-slate-200/70">
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Resumo Executivo de Viabilidade</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Visão geral dos indicadores financeiros e logísticos do produto selecionado</p>
                </div>

                <div className="w-full lg:w-72">
                  <label className="admin-form-label">Escolha o Produto</label>
                  <select
                    value={selectedSimProduct}
                    onChange={(e) => setSelectedSimProduct(e.target.value)}
                    className="admin-form-select"
                  >
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.product_name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {executiveSummaryResult ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  <div className="p-3 sm:p-4 bg-slate-50/80 border border-slate-200/80 rounded-[10px] flex flex-col justify-between">
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Preço Final</span>
                      <div className="text-[18px] font-semibold text-[#0F2C59] mt-1 font-mono tabular-nums">
                        {formatCurrency(executiveSummaryResult.salePrice)}
                      </div>
                    </div>
                    <p className="text-[12px] text-[#64748B] mt-2">Valor de venda unitário</p>
                  </div>

                  <div className="p-3 sm:p-4 bg-slate-50/80 border border-slate-200/80 rounded-[10px] flex flex-col justify-between">
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Custo Total</span>
                      <div className="text-[18px] font-semibold text-[#0F2C59] mt-1 font-mono tabular-nums">
                        {formatCurrency(executiveSummaryResult.totalCost)}
                      </div>
                    </div>
                    <p className="text-[12px] text-[#64748B] mt-2">Insumos + Operacional</p>
                  </div>

                  <div className="p-3 sm:p-4 bg-emerald-50/70 border border-emerald-200/80 rounded-[10px] flex flex-col justify-between">
                    <div>
                      <span className="text-[12px] text-emerald-700 block">Lucro Estimado</span>
                      <div className="text-[18px] font-semibold text-emerald-800 mt-1 font-mono tabular-nums">
                        {formatCurrency(executiveSummaryResult.profit)}
                      </div>
                    </div>
                    <p className="text-[12px] text-emerald-700 mt-2">Margem líquida unitária</p>
                  </div>

                  <div className="p-3 sm:p-4 bg-sky-50/70 border border-sky-200/80 rounded-[10px] flex flex-col justify-between">
                    <div>
                      <span className="text-[12px] text-sky-700 block">Margem de Lucro</span>
                      <div className="text-[18px] font-semibold text-sky-800 mt-1 font-mono tabular-nums">
                        {executiveSummaryResult.margin.toFixed(1)}%
                      </div>
                    </div>
                    <p className="text-[12px] text-sky-700 mt-2">Rentabilidade do item</p>
                  </div>

                  <div className="p-3 sm:p-4 bg-amber-50/70 border border-amber-200/80 rounded-[10px] flex flex-col justify-between col-span-2 sm:col-span-1">
                    <div>
                      <span className="text-[12px] text-[#A88334] block">Tempo de Produção</span>
                      <div className="text-[18px] font-semibold text-[#0F2C59] mt-1 tabular-nums">
                        {executiveSummaryResult.productionTime} {executiveSummaryResult.productionTime === 1 ? 'Dia' : 'Dias'}
                      </div>
                    </div>
                    <p className="text-[12px] text-[#A88334] mt-2">Tempo médio estimado</p>
                  </div>
                </div>
              ) : (
                <div className="text-center p-8 text-[#64748B] text-[13px]">Insira produtos para gerar o resumo executivo.</div>
              )}
            </div>
          )}

          {activeSubmenu === 'viability' && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Viabilidade Comercial e Ranking</h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">Classificação de rentabilidade por margem líquida</p>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-2.5">
                {viabilityRanking.map((item, idx) => (
                  <div key={item.id} className="p-3 rounded-[10px] border border-slate-200/80 bg-slate-50/60 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[12px] font-mono text-[#64748B]">#{idx + 1}º • {brandNames[item.company]}</span>
                        <p className="text-[13px] font-semibold text-[#0F2C59] truncate">{item.product_name}</p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-[8px] text-[12px] border shrink-0 ${item.scoreColor}`}>
                        {item.classification}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[12px]">
                      <div>
                        <span className="text-[#64748B] block">Venda</span>
                        <strong className="font-mono text-[#1B2537]">{formatCurrency(item.retail_price)}</strong>
                      </div>
                      <div>
                        <span className="text-[#64748B] block">Lucro</span>
                        <strong className="font-mono text-emerald-700">{formatCurrency(item.profit)}</strong>
                      </div>
                      <div>
                        <span className="text-[#64748B] block">Margem</span>
                        <strong className="font-mono text-[#0F2C59]">{item.margin.toFixed(1)}%</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-[10px]">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-slate-50/90 border-b border-slate-200/80 text-[12px] font-semibold text-[#475569]">
                    <tr>
                      <th className="px-3 py-2.5">Rank</th>
                      <th className="px-3 py-2.5">Produto</th>
                      <th className="px-3 py-2.5">Madrinha</th>
                      <th className="px-3 py-2.5 text-right">Insumos</th>
                      <th className="px-3 py-2.5 text-right">Custo Unit.</th>
                      <th className="px-3 py-2.5 text-right">Venda</th>
                      <th className="px-3 py-2.5 text-right">Lucro Unit.</th>
                      <th className="px-3 py-2.5 text-right">Margem</th>
                      <th className="px-3 py-2.5 text-center">Classificação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60">
                    {viabilityRanking.map((item, idx) => (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-3 py-2.5 font-mono text-[#64748B] text-center w-12">{idx + 1}º</td>
                        <td className="px-3 py-2.5 font-medium text-[#1B2537]">{item.product_name}</td>
                        <td className="px-3 py-2.5 text-[12px] text-[#64748B]">{brandNames[item.company]}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(item.materialsCost)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(item.totalCost)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(item.retail_price)}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold font-mono tabular-nums">{formatCurrency(item.profit)}</td>
                        <td className="px-3 py-2.5 text-right text-[#0F2C59] font-semibold font-mono tabular-nums">{item.margin.toFixed(1)}%</td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`inline-block px-2.5 py-0.5 rounded-[8px] text-[12px] font-medium border ${item.scoreColor}`}>
                            {item.classification}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSubmenu === 'reports' && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Emissão do Relatório Integral (PDF)</h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">Gere relatórios gerenciais estruturados em PDF para controlar os custos operacionais</p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 p-3 sm:p-4 bg-slate-50/75 border border-slate-200/80 rounded-[10px] w-full max-w-2xl">
                <div className="flex-1 min-w-0">
                  <label className="admin-form-label">Escolha o Modelo de Produto</label>
                  <select
                    value={selectedProductIdForReport}
                    onChange={(e) => setSelectedProductIdForReport(e.target.value)}
                    className="admin-form-select"
                  >
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.product_name}</option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleGeneratePDF(selectedProductIdForReport)}
                  className="admin-btn-primary shrink-0"
                >
                  <FileDown size={16} /> Emitir Relatório PDF
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};
