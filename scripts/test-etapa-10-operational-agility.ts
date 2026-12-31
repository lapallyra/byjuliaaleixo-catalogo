import assert from "node:assert/strict";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../apps/api/src/db/schema.js";
import { createPostgresRelationalStore } from "../apps/api/src/repositories/postgres/PostgresRelationalStore.js";
import {
  buildOrderDraftFromSource,
  buildOrderTemplateFromItems,
  computeMultiPersonalizationSummary,
  consolidateOrderProductionSummary,
  detectOrderPersonalizationAssets,
  duplicateOrderItemDraft,
  ensureOrderItemUnits,
  expandAddonStockRequirements,
  instantiateItemsFromTemplate,
  syncSelectedAddonsFromMultiPersonalizations,
} from "../packages/domain-rules/src/index.js";
import { hasPermission } from "../packages/contracts/src/rbac.js";
import type {
  CartItem,
  CheckoutAddon,
  Componente,
  Order,
  OrderItemPersonalizationDef,
  Product,
} from "../packages/contracts/src/index.js";

function createCatalogFixtures(): {
  products: Product[];
  addons: CheckoutAddon[];
  components: Componente[];
} {
  const products: Product[] = [
    {
      id: "prod_agenda_a5",
      name: "Agenda Executiva A5",
      category: "agendas",
      price: 42,
      retail_price: 42,
      current_price: 42,
      cost: 18,
      active: true,
      stock: 50,
    } as unknown as Product,
    {
      id: "prod_caderno_b5",
      name: "Caderno Corporativo B5",
      category: "cadernos",
      price: 55,
      retail_price: 55,
      current_price: 55,
      cost: 22,
      active: true,
      stock: 30,
    } as unknown as Product,
  ];

  const addons: CheckoutAddon[] = [
    {
      id: "addon_bopp_glitter",
      name: "BOPP Glitter",
      price: 8.5, // preço vigente atualizado (era 6.00 no pedido original)
      chargeMode: "per_unit",
      sourceType: "stock",
      sourceInsumoId: "ins_bopp_glitter",
      unit: "unid",
      active: true,
    } as unknown as CheckoutAddon,
    {
      id: "addon_elastico_dourado",
      name: "Elástico Dourado",
      price: 4,
      chargeMode: "per_unit",
      sourceType: "stock",
      sourceInsumoId: "ins_elastico_dourado",
      unit: "unid",
      active: true,
    } as unknown as CheckoutAddon,
  ];

  const components: Componente[] = [];
  return { products, addons, components };
}

function buildSourceOrder(params: {
  id: string;
  code: string;
  personType: "PF" | "PJ";
  customerId: string;
  customerName: string;
  cpfCnpj: string;
  departmentName?: string;
}): Order {
  const units = ensureOrderItemUnits([], 12, {
    selectedVariation: "Capa Dura · Azul Royal",
    selectedVariations: { Cor: "Azul Royal", Tamanho: "A5" },
  });

  const nameDef: OrderItemPersonalizationDef = {
    id: "pers_nome_orig",
    kind: "personalization",
    fieldKey: "nome_individual",
    label: "Nome individual",
    fieldType: "text",
    applicationMode: "individual",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    unitValues: Object.fromEntries(
      units.map((u, idx) => [u.id, { text: idx === 2 ? "Ana Paula" : `Pessoa ${idx + 1}` }])
    ),
  };

  const mascotDef: OrderItemPersonalizationDef = {
    id: "pers_mascote_orig",
    kind: "personalization",
    fieldKey: "mascote_individual",
    label: "Mascote individual",
    fieldType: "image",
    applicationMode: "individual",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    unitValues: Object.fromEntries(
      units.map((u, idx) => [
        u.id,
        idx < 10
          ? {
              fileRef: `personalization://mascote_${idx + 1}.png`,
              fileUrl: `https://storage.local/mascote_${idx + 1}.png`,
              fileName: `mascote_${idx + 1}.png`,
              hasAlpha: true,
            }
          : {},
      ])
    ),
  };

  const logoDef: OrderItemPersonalizationDef = {
    id: "pers_logo_orig",
    kind: "personalization",
    fieldKey: "logomarca",
    label: "Logomarca",
    fieldType: "image",
    applicationMode: "all_units",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    sharedFileRef: "personalization://logo_empresa.png",
    sharedFileUrl: "https://storage.local/logo_empresa.png",
    sharedFileName: "logo_empresa.png",
    sharedHasAlpha: true,
  };

  const boppDef: OrderItemPersonalizationDef = {
    id: "add_bopp_orig",
    kind: "addon",
    fieldKey: "addon_bopp_glitter",
    label: "BOPP Glitter",
    fieldType: "notes",
    applicationMode: "selected_units",
    selectedUnitIds: units.slice(0, 5).map((u) => u.id),
    isIncludedInProduct: false,
    chargeMode: "per_unit",
    unitPrice: 6.0, // preço histórico anterior
    sourceAddonId: "addon_bopp_glitter",
    sourceType: "stock",
    sourceInsumoId: "ins_bopp_glitter",
    unit: "unid",
    unitValues: Object.fromEntries(units.slice(0, 5).map((u) => [u.id, { enabled: true }])),
  };

  const defs = [nameDef, mascotDef, logoDef, boppDef];
  const syncedAddons = syncSelectedAddonsFromMultiPersonalizations([], defs, units, 12);

  const item: CartItem = {
    id: "line_orig_1",
    productId: "prod_agenda_a5",
    product_name: "Agenda Executiva A5",
    name: "Agenda Executiva A5",
    category: "agendas",
    quantity: 12,
    baseUnitPrice: 35, // preço histórico anterior (atual = 42)
    retail_price: 35,
    current_price: 35,
    addonsTotal: 30, // 5 x R$ 6,00
    totalItem: 450,
    selectedVariation: "Capa Dura · Azul Royal",
    selectedVariations: { Cor: "Azul Royal", Tamanho: "A5" },
    selectedAddons: syncedAddons,
    personalizationUnits: units,
    multiPersonalizations: defs,
  } as unknown as CartItem;

  return {
    id: params.id,
    code: params.code,
    companyId: "madrinha",
    operationType: "sale",
    customerId: params.customerId,
    customerName: params.customerName,
    customerCpfCnpj: params.cpfCnpj,
    customerPersonType: params.personType,
    ...(params.personType === "PJ"
      ? {
          customerLegalName: "Grupo Horizonte LTDA",
          customerTradeName: params.departmentName || "Horizonte",
          customerResponsibleName: "Marina Souza",
          customerResponsibleContact: "11999990000",
        }
      : {}),
    contact: "11988887777",
    deliveryType: "retirada",
    shippingCost: 0,
    discount: 0,
    subtotal: 450,
    total: 450,
    paidAmount: 225,
    remainingAmount: 225,
    paymentStatus: "partial",
    status: "production",
    orderDate: "2026-11-10",
    deliveryDate: "2026-11-25",
    estimatedDelivery: "2026-11-25",
    originalDeliveryDate: "2026-11-25",
    isDeliveryRescheduled: true,
    deliveryRescheduledCount: 1,
    rescheduleHistory: [
      {
        id: "rs_1",
        fromDate: "2026-11-20",
        toDate: "2026-11-25",
        reason: "Ajuste de arte",
        timestamp: 1731500000000,
      },
    ],
    payments: [
      {
        id: "pay_orig_1",
        amount: 225,
        method: "pix",
        date: "2026-11-10",
        status: "approved",
        mpPaymentId: "MP-998877",
      },
    ],
    insumosDeducted: true,
    stockControl: {
      state: "deducted",
      consumedItems: [
        { insumoId: "ins_bopp_glitter", name: "BOPP Glitter", quantity: 5, unit: "unid" },
      ],
    },
    mpPaymentId: "MP-998877",
    mpPreferenceId: "PREF-123",
    trackingToken: "TRK-SECRET-ORIG",
    reviewToken: "REV-SECRET-ORIG",
    changeHistory: [{ action: "created", timestamp: 1731200000000 }],
    productionUnitChecklist: {
      "line_orig_1::u1": { produced: true, producedAt: "2026-11-12T10:00:00Z" },
      "line_orig_1::u2": { produced: true, producedAt: "2026-11-12T10:05:00Z" },
    },
    producedUnits: 2,
    totalUnits: 12,
    unitProductionProgress: 17,
    items: [item],
  } as unknown as Order;
}

async function runTests() {
  console.log("=== ETAPA 10 | AGILIDADE OPERACIONAL — BATERIA DE VALIDAÇÃO ===");
  const { products, addons } = createCatalogFixtures();

  // 1) Pedido PF e Pedido PJ com CNPJ compartilhado
  const pfOrder = buildSourceOrder({
    id: "ord_pf_orig",
    code: "LP-2026-1001",
    personType: "PF",
    customerId: "cust_pf_1",
    customerName: "Camila Ferreira",
    cpfCnpj: "12345678901",
  });
  const pjDeptA = buildSourceOrder({
    id: "ord_pj_rh",
    code: "LP-2026-1002",
    personType: "PJ",
    customerId: "cust_pj_rh",
    customerName: "Grupo Horizonte — RH",
    cpfCnpj: "12345678000190",
    departmentName: "Departamento RH",
  });
  const pjDeptB = buildSourceOrder({
    id: "ord_pj_mkt",
    code: "LP-2026-1003",
    personType: "PJ",
    customerId: "cust_pj_mkt",
    customerName: "Grupo Horizonte — Marketing",
    cpfCnpj: "12345678000190",
    departmentName: "Departamento Marketing",
  });

  const pfSnapshotBefore = JSON.stringify(pfOrder);

  // 2) Detecção de nomes e arquivos individuais
  const assets = detectOrderPersonalizationAssets(pfOrder);
  assert.equal(assets.hasIndividualNames, true);
  assert.equal(assets.hasIndividualFiles, true);
  assert.equal(assets.hasSharedFiles, true);
  assert.equal(assets.totalNamesCount, 12);
  assert.equal(assets.totalFilesCount, 11); // 1 logo compartilhada + 10 mascotes individuais

  // 3) Duplicação como rascunho SEM nomes/arquivos individuais (padrão seguro)
  const draftClean = buildOrderDraftFromSource(pfOrder, products, addons, {
    todayIso: "2026-12-31",
    includeIndividualNames: false,
    includeIndividualFiles: false,
    includeSharedFiles: true,
    useCurrentCatalogPrices: true,
  });

  // Pedido original 100% imutável
  assert.equal(JSON.stringify(pfOrder), pfSnapshotBefore, "Pedido original não pode ser mutado");

  // Datas e previsão padrão +15 dias corridos
  assert.equal(draftClean.draftOrder.orderDate, "2026-12-31");
  assert.equal(draftClean.draftOrder.deliveryDate, "2027-01-15", "Previsão deve ser exatamente +15 dias corridos");
  assert.equal(draftClean.draftOrder.status, "quote", "Duplicado deve iniciar como rascunho (quote)");

  // Isolamento financeiro, estoque, tokens, históricos e checklist
  assert.equal((draftClean.draftOrder as any).id, undefined);
  assert.equal((draftClean.draftOrder as any).code, undefined);
  assert.equal(draftClean.draftOrder.payments?.length, 0);
  assert.equal(draftClean.draftOrder.paidAmount, 0);
  assert.equal(draftClean.draftOrder.insumosDeducted, false);
  assert.equal((draftClean.draftOrder as any).stockControl, undefined);
  assert.equal((draftClean.draftOrder as any).mpPaymentId, undefined);
  assert.equal((draftClean.draftOrder as any).trackingToken, undefined);
  assert.equal((draftClean.draftOrder as any).productionUnitChecklist, undefined);
  assert.equal((draftClean.draftOrder as any).rescheduleHistory, undefined);
  assert.equal(draftClean.draftOrder.isDeliveryRescheduled, false);
  assert.equal(draftClean.draftOrder.duplicatedFromOrderId, "ord_pf_orig");

  // Preços vigentes vs históricos
  assert.equal(draftClean.priceDiffs.length, 1);
  assert.equal(draftClean.priceDiffs[0].originalUnitPrice, 35);
  assert.equal(draftClean.priceDiffs[0].currentUnitPrice, 42);
  assert.equal(draftClean.priceDiffs[0].deltaUnit, 7);
  assert.equal(draftClean.priceDiffs[0].deltaTotal, 84);
  assert.equal(draftClean.priceDiffs[0].changed, true);
  // Novo total = 12 * 42 (504) + 5 * 8.50 (42.50) = 546.50
  assert.equal(draftClean.draftOrder.subtotal, 546.5);
  assert.equal(draftClean.draftOrder.total, 546.5);
  assert.equal(draftClean.draftOrder.remainingAmount, 546.5);

  // IDs de unidades e colunas completamente novos + nomes/arquivos individuais limpos
  const origItem = pfOrder.items[0] as any;
  const cleanItem = draftClean.draftOrder.items[0] as any;
  const origUnitIds = new Set(origItem.personalizationUnits.map((u: any) => u.id));
  for (const u of cleanItem.personalizationUnits) {
    assert.equal(origUnitIds.has(u.id), false, "Draft deve gerar novos unit.id únicos");
  }
  const cleanNameDef = cleanItem.multiPersonalizations.find((d: any) => d.fieldKey === "nome_individual");
  const cleanMascotDef = cleanItem.multiPersonalizations.find((d: any) => d.fieldKey === "mascote_individual");
  const cleanLogoDef = cleanItem.multiPersonalizations.find((d: any) => d.fieldKey === "logomarca");
  assert.equal(Object.keys(cleanNameDef.unitValues).length, 0, "Nomes individuais não devem ser copiados sem confirmação");
  assert.equal(Object.keys(cleanMascotDef.unitValues).length, 0, "Arquivos individuais não devem ser copiados sem confirmação");
  assert.equal(cleanLogoDef.sharedFileName, "logo_empresa.png", "Logo compartilhada deve ser preservada");

  // Estoque de adicionais recalculado com precisão (BOPP apenas nas 5 unidades selecionadas)
  const stockReqs = expandAddonStockRequirements([cleanItem], []);
  assert.equal(stockReqs.length, 1);
  assert.equal(stockReqs[0].insumoId, "ins_bopp_glitter");
  assert.equal(stockReqs[0].quantity, 5);

  // 4) Duplicação PJ preservando departamento e CNPJ compartilhado sem misturar IDs
  const draftPjRh = buildOrderDraftFromSource(pjDeptA, products, addons, { todayIso: "2026-12-31" });
  const draftPjMkt = buildOrderDraftFromSource(pjDeptB, products, addons, { todayIso: "2026-12-31" });
  assert.equal(draftPjRh.draftOrder.customerCpfCnpj, "12345678000190");
  assert.equal(draftPjMkt.draftOrder.customerCpfCnpj, "12345678000190");
  assert.notEqual(draftPjRh.draftOrder.customerId, draftPjMkt.draftOrder.customerId);
  assert.equal(draftPjRh.draftOrder.customerTradeName, "Departamento RH");
  assert.equal(draftPjMkt.draftOrder.customerTradeName, "Departamento Marketing");

  // 5) Duplicação de pedido COM confirmação explícita de nomes e arquivos individuais
  const draftWithAssets = buildOrderDraftFromSource(pfOrder, products, addons, {
    todayIso: "2026-12-31",
    includeIndividualNames: true,
    includeIndividualFiles: true,
  });
  const assetsItem = draftWithAssets.draftOrder.items[0] as any;
  const copiedNames = assetsItem.multiPersonalizations.find((d: any) => d.fieldKey === "nome_individual");
  const copiedMascots = assetsItem.multiPersonalizations.find((d: any) => d.fieldKey === "mascote_individual");
  assert.equal(Object.keys(copiedNames.unitValues).length, 12);
  assert.equal(Object.keys(copiedMascots.unitValues).length, 10);

  // 6) Duplicação rápida de item no formulário
  const dupItem = duplicateOrderItemDraft(origItem, { includeIndividualNames: false, includeIndividualFiles: false });
  assert.notEqual(dupItem.id, origItem.id);
  assert.equal((dupItem as any).multiPersonalizations.length, 4);
  assert.equal((dupItem as any).selectedAddons[0].appliedUnitCount, 5);

  // 7) Modelo reutilizável (template sem dados pessoais + hidratação com preço vigente)
  const tpl = buildOrderTemplateFromItems("Kit 12 Agendas Executivas", pfOrder.items, "Padrão corporativo");
  const serializedTpl = JSON.stringify(tpl);
  assert.equal(serializedTpl.includes("Ana Paula"), false, "Template não pode guardar nomes de clientes");
  assert.equal(serializedTpl.includes("mascote_1.png"), false, "Template não pode guardar arquivos individuais");
  const hydratedItems = instantiateItemsFromTemplate(tpl, products, addons);
  assert.equal(hydratedItems.length, 1);
  assert.equal(hydratedItems[0].baseUnitPrice, 42, "Template deve hidratar preço vigente do catálogo");
  assert.equal(hydratedItems[0].quantity, 12);
  assert.equal((hydratedItems[0] as any).multiPersonalizations.length, 4);
  const tplBoppDef = (hydratedItems[0] as any).multiPersonalizations.find((d: any) => d.sourceAddonId === "addon_bopp_glitter");
  assert.equal(tplBoppDef.unitPrice, 8.5, "Template deve hidratar preço vigente do adicional");

  // 8) Ficha de Produção consolidada + alertas de pendência
  const prodSummary = consolidateOrderProductionSummary(pfOrder);
  assert.equal(prodSummary.totalItems, 1);
  assert.equal(prodSummary.totalUnits, 12);
  assert.equal(prodSummary.sharedFilesCount, 1);
  assert.equal(prodSummary.individualFilesCount, 10);
  assert.equal(prodSummary.totalFilesCount, 11);
  assert.equal(prodSummary.addonsSummary.length, 1);
  assert.equal(prodSummary.addonsSummary[0].appliedUnits, 5);
  assert.equal(prodSummary.addonsSummary[0].totalUnits, 12);
  assert.ok(
    prodSummary.incompletePersonalizations.some((msg) => msg.includes("Mascote individual (10/12)")),
    "Ficha de produção deve sinalizar mascotes pendentes (10/12)"
  );

  // Matriz resumo da Etapa 09 continua íntegra
  const mpSummary = computeMultiPersonalizationSummary(
    origItem.multiPersonalizations,
    origItem.personalizationUnits
  );
  assert.equal(mpSummary.isComplete, false);

  // 9) RBAC das ações rápidas
  assert.equal(hasPermission("ADMINISTRADOR", "orders", "soft_delete"), true);
  assert.equal(hasPermission("ADMINISTRADOR", "orders", "create"), true);
  assert.equal(hasPermission("ATENDIMENTO", "orders", "create"), true);
  assert.equal(hasPermission("ATENDIMENTO", "orders", "soft_delete"), false);
  assert.equal(hasPermission("ATENDIMENTO", "orders", "financial"), false);
  assert.equal(hasPermission("PRODUCAO", "orders", "create"), false);
  assert.equal(hasPermission("PRODUCAO", "orders", "soft_delete"), false);
  assert.equal(hasPermission("PRODUCAO", "production", "read"), true);
  assert.equal(hasPermission("FINANCEIRO", "orders", "financial"), true);
  assert.equal(hasPermission("FINANCEIRO", "orders", "create"), false);

  // 10) Dual-mode: Simulação Firebase (documentos independentes)
  const fbStore = new Map<string, Order>();
  fbStore.set(pfOrder.id, structuredClone(pfOrder));
  const fbDraftOrder: Order = {
    ...(draftClean.draftOrder as Order),
    id: "ord_pf_dup_fb",
    code: "LP-2027-0001",
  };
  fbStore.set(fbDraftOrder.id, structuredClone(fbDraftOrder));
  assert.equal(fbStore.size, 2);
  assert.equal(fbStore.get(pfOrder.id)?.paidAmount, 225);
  assert.equal(fbStore.get(pfOrder.id)?.total, 450);
  assert.equal(fbStore.get(fbDraftOrder.id)?.paidAmount, 0);
  assert.equal(fbStore.get(fbDraftOrder.id)?.total, 546.5);
  assert.equal(fbStore.get(fbDraftOrder.id)?.deliveryDate, "2027-01-15");
  console.log("[OK] Modo Firebase: isolamento total entre pedido original e rascunho duplicado.");

  // 11) Dual-mode: PostgreSQL real (PGlite com migrations ./drizzle)
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  const pgStore = createPostgresRelationalStore(db as any);

  const origDocRef = pgStore.collection("orders").doc(pfOrder.id);
  await origDocRef.set({
    ...(pfOrder as any),
    createdAt: new Date().toISOString(),
  });
  const pgDraftOrder: Order = {
    ...(draftClean.draftOrder as Order),
    id: "ord_pf_dup_pg",
    code: "LP-2027-0002",
  };
  const dupDocRef = pgStore.collection("orders").doc(pgDraftOrder.id);
  await dupDocRef.set({
    ...(pgDraftOrder as any),
    createdAt: new Date().toISOString(),
  });

  const dbOrders = await db.select().from(schema.orders);
  assert.equal(dbOrders.length, 2, "Ambos pedidos (original e duplicado) devem existir no PostgreSQL");
  const origRow = dbOrders.find((r) => r.orderCode === pfOrder.code) || dbOrders[0];
  const dupRow = dbOrders.find((r) => r.orderCode === pgDraftOrder.code) || dbOrders[1];

  assert.ok(origRow && dupRow, "Ambos pedidos (original e duplicado) devem existir no PostgreSQL");
  assert.notEqual(origRow.id, dupRow.id);
  assert.equal(Number(origRow.total), 450);
  assert.equal(Number(origRow.paidAmount), 225);
  assert.equal(Number(dupRow.total), 546.5);
  assert.equal(Number(dupRow.paidAmount), 0);

  const origPers = await db
    .select()
    .from(schema.orderItemPersonalizations)
    .where(eq(schema.orderItemPersonalizations.orderId, origRow.id));
  const dupPers = await db
    .select()
    .from(schema.orderItemPersonalizations)
    .where(eq(schema.orderItemPersonalizations.orderId, dupRow.id));

  assert.equal(origPers.length, 4, "Pedido original deve manter 4 definições de personalização");
  assert.equal(dupPers.length, 4, "Rascunho duplicado deve criar 4 novas definições de personalização");

  const origLinks = await db
    .select()
    .from(schema.orderPersonalizationUnitLinks)
    .where(inArray(schema.orderPersonalizationUnitLinks.personalizationId, origPers.map((p) => p.id)));
  const dupLinks = await db
    .select()
    .from(schema.orderPersonalizationUnitLinks)
    .where(inArray(schema.orderPersonalizationUnitLinks.personalizationId, dupPers.map((p) => p.id)));

  assert.ok(origLinks.length > 0, "Pedido original deve manter vínculos relacionais intactos");
  assert.ok(dupLinks.length > 0, "Rascunho duplicado deve gravar novos vínculos relacionais");
  const origUnitSet = new Set(origLinks.map((l) => l.orderItemUnitId));
  for (const dl of dupLinks) {
    assert.equal(origUnitSet.has(dl.orderItemUnitId), false, "Vínculos do pedido duplicado não podem colidir com as unidades do original");
  }
  console.log(
    `[OK] Modo PostgreSQL (PGlite): 2 pedidos distintos (orig R$ 450 / pago R$ 225, dup R$ 546,50 / pago R$ 0), links orig=${origLinks.length} vs dup=${dupLinks.length}.`
  );

  await client.close();
  console.log("=== TODAS AS VALIDAÇÕES DA ETAPA 10 PASSARAM COM SUCESSO ===");
}

runTests().catch((err) => {
  console.error("[ERRO] Etapa 10 falhou:", err);
  process.exit(1);
});
