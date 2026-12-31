import assert from "node:assert/strict";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../apps/api/src/db/schema.js";
import { createPostgresRelationalStore } from "../apps/api/src/repositories/postgres/PostgresRelationalStore.js";
import {
  applyNamesListToUnits,
  collectItemCustomizationLines,
  computeMultiPersonalizationSummary,
  computeOrderItemTotals,
  ensureOrderItemUnits,
  expandAddonStockRequirements,
  extractOrderChecklistUnits,
  formatMultiPersonalizationLines,
  parsePastedPersonalizationNames,
  syncSelectedAddonsFromMultiPersonalizations,
  unitHasFilledPersonalizations,
} from "../packages/domain-rules/src/index.js";
import type {
  CartItem,
  Componente,
  OrderItemPersonalizationDef,
} from "../packages/contracts/src/index.js";

function buildTwelveAgendasScenario() {
  const units = ensureOrderItemUnits([], 12, {
    selectedVariation: "Capa Dura · A5",
    selectedVariations: { Cor: "Azul Royal", Modelo: "Agenda 2026" },
  });

  assert.equal(units.length, 12, "Deve criar exatamente 12 unidades");
  assert.equal(new Set(units.map((u) => u.id)).size, 12, "Cada unidade deve ter ID único");

  const pastedRaw = [
    "Ana Paula",
    "Beatriz Lima",
    "Ana Paula", // Nome repetido intencionalmente!
    "Carla Souza",
    "Daniela Alves",
    "Eduarda Dias",
    "Fernanda Melo",
    "Gabriela Rocha",
    "Helena Costa",
    "Isabela Nunes",
    "Juliana Pires",
    "Ana Paula", // Terceira ocorrência do mesmo nome!
  ].join("\n");

  const parsedNames = parsePastedPersonalizationNames(pastedRaw);
  assert.equal(parsedNames.length, 12, "Colagem deve preservar todos os 12 nomes, incluindo repetidos");
  assert.equal(
    parsedNames.filter((n) => n === "Ana Paula").length,
    3,
    "As 3 ocorrências de 'Ana Paula' devem ser preservadas"
  );

  let nameDef: OrderItemPersonalizationDef = {
    id: "pers_nome",
    kind: "personalization",
    fieldKey: "nome_individual",
    label: "Nome individual",
    fieldType: "text",
    applicationMode: "individual",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    unitValues: {},
  };
  nameDef = applyNamesListToUnits(units, nameDef, parsedNames, 0);

  const mascotValues: Record<string, any> = {};
  units.forEach((u, idx) => {
    mascotValues[u.id] = {
      fileRef: `personalization://mascote_${idx + 1}.png`,
      fileUrl: `https://preview.local/mascote_${idx + 1}.png`,
      fileName: `mascote_${idx + 1}.png`,
      hasAlpha: true,
    };
  });

  const mascotDef: OrderItemPersonalizationDef = {
    id: "pers_mascote",
    kind: "personalization",
    fieldKey: "mascote_individual",
    label: "Mascote individual",
    fieldType: "image",
    applicationMode: "individual",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    unitValues: mascotValues,
  };

  const logoDef: OrderItemPersonalizationDef = {
    id: "pers_logo",
    kind: "personalization",
    fieldKey: "logomarca",
    label: "Logomarca",
    fieldType: "image",
    applicationMode: "all_units",
    isIncludedInProduct: true,
    chargeMode: "included",
    unitPrice: 0,
    sharedFileRef: "personalization://logo_empresa.png",
    sharedFileUrl: "https://preview.local/logo_empresa.png",
    sharedFileName: "logo_empresa.png",
    sharedHasAlpha: true,
  };

  const boppDef: OrderItemPersonalizationDef = {
    id: "add_bopp",
    kind: "addon",
    fieldKey: "addon_bopp_glitter",
    label: "BOPP Glitter",
    fieldType: "notes",
    applicationMode: "all_units",
    isIncludedInProduct: false,
    chargeMode: "per_unit",
    unitPrice: 4.5,
    sourceAddonId: "stock_ins_bopp",
    sourceType: "stock",
    sourceInsumoId: "ins_bopp",
    unit: "unid",
  };

  const defs: OrderItemPersonalizationDef[] = [nameDef, mascotDef, logoDef, boppDef];
  const syncedAddons = syncSelectedAddonsFromMultiPersonalizations([], defs, units, 12);

  const item: Partial<CartItem> = {
    id: "prod_agenda_a5",
    productId: "prod_agenda_a5",
    code: "AG-001",
    product_name: "Agenda Personalizada A5",
    quantity: 12,
    baseUnitPrice: 35,
    retail_price: 35,
    current_price: 35,
    selectedVariation: "Capa Dura · A5",
    selectedVariations: { Cor: "Azul Royal", Modelo: "Agenda 2026" },
    personalizationUnits: units,
    multiPersonalizations: defs,
    selectedAddons: syncedAddons,
  };

  return { units, defs, item };
}

function buildMixedAddonsScenario() {
  const { units, defs: baseDefs } = buildTwelveAgendasScenario();
  const groupA = units.slice(0, 5).map((u) => u.id); // #1..#5
  const groupB = units.slice(3, 8).map((u) => u.id); // #4..#8 (sobreposição intencional em #4 e #5!)
  const groupC = units.slice(8, 12).map((u) => u.id); // #9..#12

  const elasticoDef: OrderItemPersonalizationDef = {
    id: "add_elastico",
    kind: "addon",
    fieldKey: "addon_elastico_dourado",
    label: "Elástico Dourado",
    fieldType: "notes",
    applicationMode: "selected_units",
    isIncludedInProduct: false,
    chargeMode: "per_unit",
    unitPrice: 3.0,
    sourceAddonId: "stock_ins_elastico",
    sourceType: "stock",
    sourceInsumoId: "ins_elastico",
    unit: "unid",
    selectedUnitIds: groupA,
  };

  const tasselDef: OrderItemPersonalizationDef = {
    id: "add_tassel",
    kind: "addon",
    fieldKey: "addon_tassel",
    label: "Tassel",
    fieldType: "notes",
    applicationMode: "selected_units",
    isIncludedInProduct: false,
    chargeMode: "per_unit",
    unitPrice: 6.0,
    sourceAddonId: "stock_ins_tassel",
    sourceType: "stock",
    sourceInsumoId: "ins_tassel",
    unit: "unid",
    selectedUnitIds: groupB,
  };

  const ajusteArteDef: OrderItemPersonalizationDef = {
    id: "add_ajuste_arte",
    kind: "addon",
    fieldKey: "addon_ajuste_arte",
    label: "Ajuste de arte especial",
    fieldType: "notes",
    applicationMode: "selected_units",
    isIncludedInProduct: false,
    chargeMode: "per_item", // fixo 1x mesmo com 4 unidades selecionadas
    unitPrice: 15.0,
    sourceAddonId: "srv_ajuste_arte",
    sourceType: "service",
    selectedUnitIds: groupC,
  };

  const defs = [...baseDefs, elasticoDef, tasselDef, ajusteArteDef];
  const syncedAddons = syncSelectedAddonsFromMultiPersonalizations([], defs, units, 12);

  const item: Partial<CartItem> = {
    id: "prod_agenda_a5",
    productId: "prod_agenda_a5",
    code: "AG-001",
    product_name: "Agenda Personalizada A5",
    quantity: 12,
    baseUnitPrice: 35,
    retail_price: 35,
    current_price: 35,
    personalizationUnits: units,
    multiPersonalizations: defs,
    selectedAddons: syncedAddons,
  };

  return { units, defs, item };
}

async function runTests() {
  console.log("🧪 [ETAPA 09] Iniciando testes de múltiplas personalizações...");

  // 1) Cenário obrigatório: 12 agendas
  const s1 = buildTwelveAgendasScenario();
  const sum1 = computeMultiPersonalizationSummary(s1.defs, s1.units);
  assert.equal(sum1.isComplete, true, "12 agendas totalmente preenchidas deve estar completo");
  assert.equal(sum1.totalSurcharge, 54, "BOPP Glitter R$ 4,50 × 12 = R$ 54,00");

  const totals1 = computeOrderItemTotals(s1.item);
  assert.equal(totals1.baseUnitPrice, 35);
  assert.equal(totals1.addonsTotal, 54);
  assert.equal(totals1.totalItem, 474, "12 × 35 + 54 = R$ 474,00");

  // Checklist individual com nomes repetidos independentes
  const checklist1 = extractOrderChecklistUnits({ items: [s1.item] });
  assert.equal(checklist1.length, 12, "Checklist deve gerar 12 unidades independentes");
  assert.equal(new Set(checklist1.map((c) => c.id)).size, 12, "IDs do checklist não podem colidir");
  assert.equal(
    checklist1.filter((c) => c.name === "Ana Paula").length,
    3,
    "As 3 agendas 'Ana Paula' devem aparecer separadas no checklist"
  );

  // Guarda de remoção
  assert.equal(unitHasFilledPersonalizations(s1.units[0].id, s1.defs), true);

  // Documentos / PDF
  const docLines1 = collectItemCustomizationLines(s1.item);
  assert.ok(
    docLines1.variationLines.some((l) => l.includes("Nome individual (12/12 ind.")),
    "Documento deve resumir nomes individuais"
  );
  assert.ok(
    docLines1.variationLines.some((l) => l.includes("Logomarca (todas (12/12)")),
    "Documento deve resumir logomarca compartilhada"
  );
  assert.ok(
    docLines1.variationLines.some((l) => l.includes("BOPP Glitter")),
    "Documento deve incluir BOPP Glitter"
  );

  // Estoque: BOPP = 12 un.
  const catalogItems: Partial<Componente>[] = [
    { id: "ins_bopp", name: "BOPP Glitter", unit: "unid", isManufactured: false },
    { id: "ins_elastico", name: "Elástico Dourado", unit: "unid", isManufactured: false },
    { id: "ins_tassel", name: "Tassel", unit: "unid", isManufactured: false },
  ];
  const stock1 = expandAddonStockRequirements([s1.item], catalogItems);
  assert.equal(stock1.find((r) => r.insumoId === "ins_bopp")?.quantity, 12);

  console.log("✅ Cenário 1 (12 agendas: nome ind. + mascote ind. + logo comp. + BOPP Glitter) OK");

  // 2) Cenário obrigatório: combinações diferentes de adicionais entre grupos
  const s2 = buildMixedAddonsScenario();
  const sum2 = computeMultiPersonalizationSummary(s2.defs, s2.units);
  // BOPP (54) + Elástico (5 × 3 = 15) + Tassel (5 × 6 = 30) + Ajuste arte (1 × 15 = 15) = 114
  assert.equal(sum2.totalSurcharge, 114, "Soma dos adicionais mistos deve ser R$ 114,00");

  const totals2 = computeOrderItemTotals(s2.item);
  assert.equal(totals2.addonsTotal, 114);
  assert.equal(totals2.totalItem, 534, "12 × 35 + 114 = R$ 534,00");

  const stock2 = expandAddonStockRequirements([s2.item], catalogItems);
  assert.equal(stock2.find((r) => r.insumoId === "ins_bopp")?.quantity, 12, "BOPP deve baixar 12");
  assert.equal(stock2.find((r) => r.insumoId === "ins_elastico")?.quantity, 5, "Elástico deve baixar 5");
  assert.equal(stock2.find((r) => r.insumoId === "ins_tassel")?.quantity, 5, "Tassel deve baixar 5");
  assert.equal(
    stock2.find((r) => r.insumoId === "srv_ajuste_arte"),
    undefined,
    "Adicional de serviço nunca deve baixar estoque"
  );

  const formatted2 = formatMultiPersonalizationLines(s2.item);
  assert.ok(formatted2.some((l) => l.includes("5/12 un.") && l.includes("Elástico Dourado")));
  assert.ok(formatted2.some((l) => l.includes("5/12 un.") && l.includes("Tassel")));
  assert.ok(formatted2.some((l) => l.includes("4/12 un.") && l.includes("Fixo")));

  console.log("✅ Cenário 2 (grupos mistos + sobreposição + per_unit/per_item + estoque exato) OK");

  // 3) Alerta de preenchimento incompleto
  const incompleteDefs = s1.defs.map((d) => {
    if (d.id === "pers_nome") {
      const next = { ...(d.unitValues || {}) };
      delete next[s1.units[11].id];
      return { ...d, unitValues: next };
    }
    return d;
  });
  const incSum = computeMultiPersonalizationSummary(incompleteDefs, s1.units);
  assert.equal(incSum.isComplete, false, "Deve sinalizar incompleto quando faltar 1 nome");
  assert.equal(incSum.incompleteColumnCount, 1);
  assert.deepEqual(incSum.incompleteLabels, ["Nome individual"]);
  console.log("✅ Detecção de personalização incompleta OK");

  // 4) Compatibilidade com pedidos legados (sem appliedUnitCount / sem multiPersonalizations)
  const legacyItem: Partial<CartItem> = {
    id: "prod_legado",
    product_name: "Caneca Legada",
    quantity: 10,
    baseUnitPrice: 20,
    personalizationList: ["Maria", "Maria", "João"],
    selectedAddons: [
      {
        addonId: "stock_ins_bopp",
        name: "BOPP",
        unitPrice: 2,
        quantity: 1,
        chargeMode: "per_unit",
        sourceType: "stock",
        sourceInsumoId: "ins_bopp",
        totalPrice: 20,
      },
    ],
  };
  const legacyTotals = computeOrderItemTotals(legacyItem);
  assert.equal(legacyTotals.addonsTotal, 20, "Pedido legado continua multiplicando por item.quantity");
  assert.equal(legacyTotals.totalItem, 220);
  const legacyChecklist = extractOrderChecklistUnits({ items: [legacyItem] });
  assert.equal(legacyChecklist.length, 3);
  console.log("✅ Compatibilidade 100% com pedidos legados OK");

  // 5) Persistência relacional real em modo PostgreSQL (PGlite) — criar, editar, reabrir!
  const pglite = new PGlite();
  const db = drizzle(pglite, { schema });
  await migrate(db, {
    migrationsFolder: path.resolve(process.cwd(), "drizzle"),
  });

  const store = createPostgresRelationalStore(db as any);
  const orderRef = store.collection("orders").doc("order_etapa09_test");
  await orderRef.set({
    id: "order_etapa09_test",
    code: "MP-0009",
    companyId: "madrinha",
    customerName: "Escola Horizonte",
    status: "novo pedido",
    subtotal: totals2.totalItem,
    total: totals2.totalItem,
    items: [s2.item],
    deliveryDate: "2026-12-30",
    createdAt: new Date().toISOString(),
  });

  // Conferir tabelas relacionais preenchidas!
  const dbOrders = await db.select().from(schema.orders);
  assert.equal(dbOrders.length, 1);
  const dbOrderItems = await db
    .select()
    .from(schema.orderItems)
    .where(eq(schema.orderItems.orderId, dbOrders[0].id));
  assert.equal(dbOrderItems.length, 1, "order_items deve ter 1 linha");

  const dbUnits = await db
    .select()
    .from(schema.orderItemUnits)
    .where(eq(schema.orderItemUnits.orderId, dbOrders[0].id));
  assert.equal(dbUnits.length, 12, "order_item_units deve ter exatamente 12 unidades");

  const dbPers = await db
    .select()
    .from(schema.orderItemPersonalizations)
    .where(eq(schema.orderItemPersonalizations.orderId, dbOrders[0].id));
  assert.equal(dbPers.length, 7, "order_item_personalizations deve ter as 7 definições (4 base + 3 adicionais)");

  const scopes = dbPers.map((p) => p.applicationScope);
  assert.ok(scopes.includes("individual"), "Deve gravar escopo 'individual'");
  assert.ok(scopes.includes("collective"), "Deve gravar escopo 'collective'");
  assert.ok(scopes.includes("selected_units"), "Deve gravar escopo 'selected_units'");

  const dbLinks = await db.select().from(schema.orderPersonalizationUnitLinks);
  // Nome ind (12) + Mascote ind (12) + Logo col (12) + BOPP col (12) + Elástico (5) + Tassel (5) + Ajuste (4) = 62
  assert.equal(dbLinks.length, 62, "order_personalization_unit_links deve ter exatamente 62 vínculos");

  // Reabrir pedido
  const reopenedSnap = await orderRef.get();
  assert.equal(reopenedSnap.exists, true);
  const reopenedData = reopenedSnap.data() as any;
  assert.equal(reopenedData.items[0].multiPersonalizations.length, 7);
  assert.equal(reopenedData.items[0].personalizationUnits.length, 12);
  assert.equal(computeOrderItemTotals(reopenedData.items[0]).totalItem, 534);

  // Editar pedido (trocar BOPP para selected_units em apenas 6 unidades) e validar recálculo + vínculos relacionais
  const editedDefs = s2.defs.map((d) =>
    d.id === "add_bopp"
      ? {
          ...d,
          applicationMode: "selected_units" as const,
          selectedUnitIds: s2.units.slice(0, 6).map((u) => u.id),
        }
      : d
  );
  const editedAddons = syncSelectedAddonsFromMultiPersonalizations([], editedDefs, s2.units, 12);
  const editedItem = { ...s2.item, multiPersonalizations: editedDefs, selectedAddons: editedAddons };
  const editedTotals = computeOrderItemTotals(editedItem);
  assert.equal(editedTotals.addonsTotal, 87, "6×4,50 + 5×3 + 5×6 + 15 = 27+15+30+15 = R$ 87,00");
  assert.equal(editedTotals.totalItem, 507);

  await orderRef.update({
    items: [editedItem],
    subtotal: editedTotals.totalItem,
    total: editedTotals.totalItem,
  });

  const dbLinksAfterEdit = await db.select().from(schema.orderPersonalizationUnitLinks);
  // 62 - 6 (BOPP passou de 12 para 6 unidades) = 56
  assert.equal(dbLinksAfterEdit.length, 56, "Edição deve atualizar vínculos relacionais atomicamente (56)");

  await pglite.close();
  console.log("✅ Persistência relacional PostgreSQL (criar → editar → reabrir, 62 → 56 vínculos) OK");

  // 6) Simulação modo Firebase (documento plano + preservação integral de dados)
  const firebaseDocs = new Map<string, any>();
  firebaseDocs.set("order_etapa09_fb", JSON.parse(JSON.stringify({
    id: "order_etapa09_fb",
    code: "MP-0009-FB",
    items: [s2.item],
    total: totals2.totalItem,
  })));
  const fbReopened = firebaseDocs.get("order_etapa09_fb");
  assert.equal(computeOrderItemTotals(fbReopened.items[0]).totalItem, 534);
  assert.equal(extractOrderChecklistUnits(fbReopened).length, 12);
  console.log("✅ Compatibilidade modo Firebase (documento + reabertura + checklist) OK");

  console.log("🎉 [ETAPA 09] TODOS OS TESTES PASSARAM COM SUCESSO!");
}

runTests().catch((err) => {
  console.error("❌ [ETAPA 09] Falha nos testes:", err);
  process.exit(1);
});
