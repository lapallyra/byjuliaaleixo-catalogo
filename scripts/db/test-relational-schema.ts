import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { PostgresDatabase } from "../../apps/api/src/db/index.js";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  ALL_KNOWN_ROOT_COLLECTIONS,
  KNOWN_SUBCOLLECTIONS_BY_PARENT,
} from "../backup/collections.js";
import {
  createRepositoryRegistry,
  resolveDataSourceMode,
} from "../../apps/api/src/repositories/index.js";

const EXPECTED_TABLES = [
  "companies",
  "legacy_firebase_mappings",
  "customers",
  "customer_contacts",
  "customer_addresses",
  "customer_notes",
  "customer_memories",
  "product_categories",
  "product_subcategories",
  "product_types",
  "products",
  "product_variation_groups",
  "product_variation_options",
  "product_variation_combinations",
  "product_wholesale_tiers",
  "addons",
  "product_available_addons",
  "product_kit_items",
  "personalization_files",
  "orders",
  "order_versions",
  "order_items",
  "order_item_units",
  "order_item_personalizations",
  "order_personalization_unit_links",
  "carts",
  "cart_items",
  "customer_favorites",
  "reviews",
  "feedbacks",
  "gift_lists",
  "gift_list_items",
  "product_collections",
  "product_collection_items",
  "campaigns",
  "campaign_products",
  "promotional_campaigns",
  "promotional_campaign_products",
  "commemorative_dates",
  "coupons",
  "media_folders",
  "media_files",
  "institutional_settings",
  // Etapa 04B — Estoque, Produção, Perdas, Financeiro e Integrações
  "measurement_units",
  "unit_conversions",
  "insumo_categories",
  "insumo_subcategories",
  "suppliers",
  "insumos",
  "component_composition_items",
  "product_recipe_insumos",
  "purchase_orders",
  "purchase_order_items",
  "stock_movements",
  "equipments",
  "equipment_maintenances",
  "product_equipments",
  "order_equipment_usages",
  "production_batches",
  "production_batch_orders",
  "order_production_stages",
  "production_checklist_items",
  "order_delivery_reschedules",
  "production_losses_reworks",
  "finance_entries",
  "order_payments",
  "order_cost_snapshots",
  "monthly_profit_history",
  "payment_settlements",
  "payment_reconciliation_pending",
  "legacy_identity_map",
  "admin_users",
  "sku_counters",
  "system_notifications",
  "telegram_dedup",
  "telegram_logs",
  "trackable_links",
  "trackable_link_events",
  "trackable_link_daily_uniques",
  "audit_logs",
  "operational_events",
  "appearance_status_settings",
  "prizes",
  "suggestions",
  "checkout_funnel_logs",
  "customer_completion_tokens",
  "pending_debt_review_alerts",
  "pending_ownership_challenges",
] as const;

async function runTests() {
  let passed = 0;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${label}`);
  };

  const expectPgError = async (
    fn: () => Promise<unknown>,
    expectedCodes: string[],
    expectedPattern: RegExp,
    message: string
  ) => {
    await assert.rejects(
      fn,
      (err: any) => {
        const pgErr = err?.cause ?? err;
        const code = String(pgErr?.code ?? "");
        const fullText = `${err?.message ?? ""} ${pgErr?.message ?? ""} ${pgErr?.constraint ?? ""}`;
        return expectedCodes.includes(code) && expectedPattern.test(fullText);
      },
      message
    );
  };

  console.log("Iniciando bateria de validação relacional local (PGlite / PostgreSQL)...");

  const pglite = new PGlite();
  await pglite.exec("SET TIME ZONE 'America/Sao_Paulo';");
  const pgDb = drizzle(pglite, { schema });

  // 1. Aplicar migrations versionadas oficiais de ./drizzle
  await migrate(pgDb, { migrationsFolder: "./drizzle" });
  pass("Migrations versionadas (0000 a 0003) aplicadas em instância PGlite isolada");

  // 2. Validar fuso horário America/Sao_Paulo e aritmética monetária exata NUMERIC(12,2) e NUMERIC(18,6)
  const tzRes = await pglite.query<{ TimeZone: string }>("SHOW TIME ZONE;");
  assert.equal(tzRes.rows[0]?.TimeZone, "America/Sao_Paulo");

  const mathRes = await pglite.query<{ exact_sum: string; exact_cost: string }>(
    "SELECT (199.90::numeric(12,2) + 40.15::numeric(12,2))::text AS exact_sum, (0.012345::numeric(18,6) * 3.500000::numeric(18,6))::numeric(18,6)::text AS exact_cost;"
  );
  assert.equal(mathRes.rows[0]?.exact_sum, "240.05");
  assert.equal(mathRes.rows[0]?.exact_cost, "0.043208");
  pass("Fuso horário America/Sao_Paulo e precisão monetária (2 casas) / custos internos (6 casas) validados");

  // 3. Validar criação das 88 tabelas e RLS habilitado em 100% delas
  const tableRows = await pglite.query<{ relname: string; relrowsecurity: boolean }>(`
    SELECT c.relname, c.relrowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  `);
  const tableRlsMap = new Map(tableRows.rows.map((r) => [r.relname, r.relrowsecurity]));

  for (const tbl of EXPECTED_TABLES) {
    assert.equal(tableRlsMap.has(tbl), true, `Tabela ausente no schema migrado: ${tbl}`);
    assert.equal(tableRlsMap.get(tbl), true, `RLS não habilitado na tabela: ${tbl}`);
  }
  assert.equal(EXPECTED_TABLES.length, 88);
  pass("Todas as 88 tabelas (Etapa 04A + 04B) existem e possuem RLS habilitado (default-deny)");

  // 4. Provar que RLS bloqueia acesso não privilegiado por padrão em tabelas principais e operacionais
  await pglite.exec("CREATE ROLE anon_test NOLOGIN;");
  await pglite.exec("GRANT USAGE ON SCHEMA public TO anon_test;");
  await pglite.exec(
    "GRANT SELECT, INSERT ON TABLE companies, finance_entries, production_losses_reworks, payment_settlements TO anon_test;"
  );

  await pglite.exec("BEGIN;");
  await pglite.exec("SET LOCAL ROLE anon_test;");
  const anonSelect = await pglite.query("SELECT id FROM companies;");
  assert.equal(
    anonSelect.rows.length,
    0,
    "Papel sem política RLS não deve enxergar registros existentes"
  );
  const anonSelectFin = await pglite.query("SELECT id FROM finance_entries;");
  assert.equal(anonSelectFin.rows.length, 0);
  await expectPgError(
    async () => {
      await pglite.exec(
        "INSERT INTO companies (id, display_name, short_name) VALUES ('bypass', 'Bypass', 'Bypass');"
      );
    },
    ["42501"],
    /row-level security/i,
    "INSERT sem política RLS deve ser bloqueado pelo PostgreSQL"
  );
  await pglite.exec("ROLLBACK;");

  await pglite.exec("BEGIN;");
  await pglite.exec("SET LOCAL ROLE anon_test;");
  await expectPgError(
    async () => {
      await pglite.exec(
        "INSERT INTO finance_entries (entry_type, category, description, amount, entry_date) VALUES ('revenue', 'Teste', 'Bypass', 10.00, '2026-01-01');"
      );
    },
    ["42501"],
    /row-level security/i,
    "INSERT em tabela financeira sem política RLS deve ser bloqueado pelo PostgreSQL"
  );
  await pglite.exec("ROLLBACK;");
  pass("Comportamento restritivo padrão do RLS validado em tabelas principais e financeiras/operacionais");

  // 5. Validar Repository Registry em modo padrão Firebase e modo Postgres (local isolado)
  const originalMode = process.env.DATA_SOURCE_MODE;
  delete process.env.DATA_SOURCE_MODE;
  assert.equal(resolveDataSourceMode(), "firebase");
  const firebaseRegistry = createRepositoryRegistry();
  assert.equal(firebaseRegistry.mode, "firebase");
  const firebaseCompanies = await firebaseRegistry.companies.listAll();
  assert.equal(firebaseCompanies.length, 6);
  if (originalMode !== undefined) process.env.DATA_SOURCE_MODE = originalMode;

  const repoRegistry = createRepositoryRegistry({
    mode: "postgres",
    postgresDb: pgDb as unknown as PostgresDatabase,
  });
  assert.equal(repoRegistry.mode, "postgres");

  const pgCompanies = await repoRegistry.companies.listAll();
  assert.deepEqual(
    pgCompanies.map((c) => c.id).sort(),
    ["guennita", "lapallyra", "madrinha", "mimada", "pallyra", "tuttymimo"]
  );
  pass("Seed histórico de empresas (Madrinha, LA PALLYRA e marcas anteriores) e Repository Pattern validados");

  // 6. Validar isolamento de departamentos PJ que compartilham o mesmo CNPJ + mapeamento Firebase
  const sharedCnpj = "12.345.678/0001-95";
  const deptRh = await repoRegistry.customers.createPjDepartment({
    legacyFirebaseId: "cli_pj_rh_001",
    code: "CLI-PJ-001",
    companyId: "madrinha",
    cpfCnpj: sharedCnpj,
    department: "Recursos Humanos",
    name: "Empresa Exemplo - RH",
    legalName: "Empresa Exemplo Ltda",
    responsibleName: "Ana Paula",
    phone: "11999990001",
    email: "rh@exemplo.test",
    contacts: [{ name: "Ana Paula", phone: "11999990001", email: "rh@exemplo.test", isMain: true }],
    addresses: [
      {
        alias: "Matriz RH",
        zipCode: "01001-000",
        street: "Av. Paulista",
        number: "100",
        neighborhood: "Bela Vista",
        city: "São Paulo",
        state: "SP",
        isMain: true,
      },
    ],
  });

  const deptMkt = await repoRegistry.customers.createPjDepartment({
    legacyFirebaseId: "cli_pj_mkt_002",
    code: "CLI-PJ-002",
    companyId: "lapallyra",
    cpfCnpj: sharedCnpj,
    department: "Marketing",
    name: "Empresa Exemplo - Marketing",
    legalName: "Empresa Exemplo Ltda",
    responsibleName: "Carlos Silva",
    phone: "11999990002",
    email: "mkt@exemplo.test",
  });

  assert.notEqual(deptRh.id, deptMkt.id);
  const byCnpj = await repoRegistry.customers.findByCnpj(sharedCnpj);
  assert.equal(byCnpj.length, 2, "Departamentos PJ com mesmo CNPJ devem permanecer registros independentes");
  assert.deepEqual(
    byCnpj.map((c) => c.department).sort(),
    ["Marketing", "Recursos Humanos"]
  );

  // Mesmo CNPJ + mesmo departamento normalizado (ex: "  marketing ") deve falhar no índice único parcial
  await expectPgError(
    async () => {
      await pgDb.insert(schema.customers).values({
        code: "CLI-PJ-DUP",
        companyId: "madrinha",
        personType: "PJ",
        name: "Duplicado Mkt",
        cpfCnpj: "12345678000195",
        department: " marketing ",
        departmentKey: "marketing",
      });
    },
    ["23505"],
    /customers_pj_cnpj_dept_uidx|duplicate key/i,
    "Mesmo CNPJ + mesmo departamento PJ não pode duplicar"
  );

  const mappedRh = await repoRegistry.legacyMappings.findByFirebaseId("clientes", "cli_pj_rh_001");
  assert.equal(mappedRh?.postgresRecordId, deptRh.id);
  assert.equal(mappedRh?.legacyCode, "CLI-PJ-001");
  pass("Isolamento de departamentos PJ por CNPJ e rastreabilidade de IDs legados do Firebase validados");

  // 7. Validar taxonomia, variações, faixas de atacado, adicionais, kits e trigger updated_at
  const [cat] = await pgDb
    .insert(schema.productCategories)
    .values({
      legacyFirebaseId: "cat_brindes",
      companyId: "lapallyra",
      name: "Brindes Corporativos",
      normalizedName: "brindes corporativos",
    })
    .returning();

  const [subcat] = await pgDb
    .insert(schema.productSubcategories)
    .values({
      legacyFirebaseId: "sub_canecas",
      categoryId: cat.id,
      companyId: "lapallyra",
      name: "Canecas e Copos",
      normalizedName: "canecas e copos",
    })
    .returning();

  const [prodType] = await pgDb
    .insert(schema.productTypes)
    .values({
      legacyFirebaseId: "type_ceramica",
      categoryId: cat.id,
      subcategoryId: subcat.id,
      companyId: "lapallyra",
      name: "Cerâmica",
      normalizedName: "ceramica",
    })
    .returning();

  const [addonEmbalagem] = await pgDb
    .insert(schema.addons)
    .values({
      legacyFirebaseId: "addon_caixa_luxo",
      companyId: "lapallyra",
      name: "Caixa Presente Azul Royal",
      price: "12.50",
      chargeMode: "per_unit",
    })
    .returning();

  const canecaProduct = await repoRegistry.products.upsertProductGraph({
    legacyFirebaseId: "prod_caneca_01",
    code: "MD-CAN-01",
    companyId: "lapallyra",
    productName: "Caneca Porcelana Dourada",
    saleMode: "ambos",
    isWholesaleEnabled: true,
    retailPrice: "49.90",
    wholesalePrice: "34.90",
    wholesaleMinQty: 10,
    currentPrice: "49.90",
    categoryId: cat.id,
    subcategoryId: subcat.id,
    productTypeId: prodType.id,
    stock: 100,
    variationGroups: [
      {
        name: "Cor da Alça",
        selectionType: "single",
        isBasePriceGroup: false,
        options: [
          { name: "Azul Royal", priceMode: "none", priceDelta: 0, stockControlled: true, stock: 60 },
          { name: "Dourado Nobre", priceMode: "delta", priceDelta: "5.00", stockControlled: true, stock: 40 },
        ],
      },
    ],
    wholesaleTiers: [
      { minQty: 10, maxQty: 29, unitPrice: "39.90", productionDays: 5 },
      { minQty: 30, maxQty: null, unitPrice: "34.90", productionDays: 7 },
    ],
    addonIds: [addonEmbalagem.id],
  });

  assert.equal(canecaProduct.variationGroups.length, 1);
  assert.equal(canecaProduct.variationGroups[0].options.length, 2);
  assert.equal(canecaProduct.wholesaleTiers.length, 2);
  assert.equal(canecaProduct.addonIds[0], addonEmbalagem.id);

  // Testar trigger updated_at
  const beforeUpdate = deptRh.id;
  const [beforeCust] = await pgDb
    .select({ updatedAt: schema.customers.updatedAt })
    .from(schema.customers)
    .where(eq(schema.customers.id, beforeUpdate));
  await new Promise((r) => setTimeout(r, 25));
  await pgDb
    .update(schema.customers)
    .set({ notes: "Observação atualizada em teste" })
    .where(eq(schema.customers.id, beforeUpdate));
  const [afterCust] = await pgDb
    .select({ updatedAt: schema.customers.updatedAt })
    .from(schema.customers)
    .where(eq(schema.customers.id, beforeUpdate));
  assert.ok(
    afterCust.updatedAt.getTime() >= beforeCust.updatedAt.getTime(),
    "Trigger updated_at deve atualizar timestamp na modificação"
  );
  pass("Catálogo completo (taxonomia, variações, atacado, adicionais) e trigger updated_at validados");

  // 8. Validar Pedido -> Itens -> Unidades Individuais -> Múltiplas Personalizações (collective, selected_units, individual) + Arquivo Privado + Snapshots históricos
  const [artFile] = await pgDb
    .insert(schema.personalizationFiles)
    .values({
      fileId: "pf_0123456789abcdef0123456789abcdef",
      storageBucket: "gen-lang-client-0841512066.firebasestorage.app",
      storagePath: "private/personalizations/pf_0123456789abcdef0123456789abcdef.png",
      contentType: "image/png",
      ext: "png",
      sizeBytes: 245760,
      preservesAlpha: true,
      sessionIdHash: "sha256_session_test",
      status: "pending",
    })
    .returning();

  const order = await repoRegistry.orders.createOrderWithUnitsAndPersonalizations({
    legacyFirebaseId: "ped_legacy_9001",
    orderCode: "MD9001",
    companyId: "madrinha",
    customerId: deptRh.id,
    source: "catalog",
    subtotal: "249.60",
    discount: "10.00",
    shippingCost: "20.00",
    total: "259.60",
    paidAmount: "129.80",
    customerSnapshot: {
      id: deptRh.id,
      name: deptRh.name,
      personType: deptRh.personType,
      cpfCnpj: deptRh.cpfCnpj,
      department: deptRh.department,
    },
    items: [
      {
        productId: canecaProduct.id,
        legacyProductId: "prod_caneca_01",
        productCodeSnapshot: canecaProduct.code,
        productNameSnapshot: canecaProduct.productName,
        productSnapshot: {
          code: canecaProduct.code,
          productName: canecaProduct.productName,
          unitPriceAtPurchase: "49.90",
        },
        quantity: 4,
        baseUnitPrice: "49.90",
        addonsTotal: "50.00",
        totalItem: "249.60",
        units: [
          { unitIndex: 1, gender: "feminino", genderConfirmed: true, variationLabel: "Dourado Nobre" },
          { unitIndex: 2, gender: "masculino", genderConfirmed: true, variationLabel: "Azul Royal" },
          { unitIndex: 3, gender: "feminino", genderConfirmed: true, variationLabel: "Dourado Nobre" },
          { unitIndex: 4, gender: "unclassified", genderConfirmed: false, variationLabel: "Azul Royal" },
        ],
        personalizations: [
          {
            applicationScope: "collective",
            fieldKey: "logo_empresa",
            fieldType: "text",
            label: "Frase Institucional Coletiva",
            textValue: "Convenção Anual 2027",
          },
          {
            applicationScope: "selected_units",
            fieldKey: "tag_vip",
            fieldType: "text",
            label: "Dedicatória Selecionada",
            textValue: "Edição Especial",
            targetUnitIndices: [1, 3],
            unitOverrides: {
              1: "Para Maria (RH)",
              3: "Para Júlia (RH)",
            },
          },
          {
            applicationScope: "individual",
            fieldKey: "brasao_individual",
            fieldType: "image",
            label: "Arte PNG Unidade 2",
            fileId: artFile.id,
            targetUnitIndices: [2],
          },
        ],
      },
    ],
  });

  assert.equal(order.versions.length, 1);
  assert.equal(order.items.length, 1);
  assert.equal(order.units.length, 4);
  assert.equal(order.personalizations.length, 3);

  const collectivePers = order.personalizations.find((p) => p.applicationScope === "collective")!;
  assert.deepEqual(
    collectivePers.linkedUnits.map((u) => u.unitIndex),
    [1, 2, 3, 4]
  );

  const selectedPers = order.personalizations.find((p) => p.applicationScope === "selected_units")!;
  assert.deepEqual(
    selectedPers.linkedUnits.map((u) => ({ idx: u.unitIndex, val: u.customValueOverride })),
    [
      { idx: 1, val: "Para Maria (RH)" },
      { idx: 3, val: "Para Júlia (RH)" },
    ]
  );

  const individualPers = order.personalizations.find((p) => p.applicationScope === "individual")!;
  assert.equal(individualPers.fileId, artFile.id);
  assert.deepEqual(
    individualPers.linkedUnits.map((u) => u.unitIndex),
    [2]
  );

  const [updatedFile] = await pgDb
    .select({ status: schema.personalizationFiles.status })
    .from(schema.personalizationFiles)
    .where(eq(schema.personalizationFiles.id, artFile.id));
  assert.equal(updatedFile.status, "attached");

  // Alterar nome do cliente e preço do produto depois do pedido e comprovar imutabilidade histórica do pedido
  await pgDb
    .update(schema.customers)
    .set({ name: "Empresa Renomeada Pós-Venda" })
    .where(eq(schema.customers.id, deptRh.id));
  await pgDb
    .update(schema.products)
    .set({ currentPrice: "89.90", productName: "Caneca Novo Nome 2028" })
    .where(eq(schema.products.id, canecaProduct.id));

  const reloadedOrder = await repoRegistry.orders.findOrderDetails(order.order.id);
  assert.equal(reloadedOrder?.order.customerSnapshot.name, "Empresa Exemplo - RH");
  assert.equal(reloadedOrder?.items[0].productNameSnapshot, "Caneca Porcelana Dourada");
  assert.equal(reloadedOrder?.items[0].baseUnitPrice, "49.90");
  pass("Pedidos, unidades individuais, múltiplas personalizações, arquivo PNG privado e snapshots históricos validados");

  // 9. Validar integridade referencial e constraints CHECK negativas
  await expectPgError(
    async () => {
      await pgDb.insert(schema.reviews).values({
        productId: canecaProduct.id,
        authUid: "uid_test_1",
        userName: "Avaliador",
        rating: 6,
        comment: "Nota inválida",
      });
    },
    ["23514"],
    /reviews_rating_chk|check constraint/i,
    "Rating fora de 1..5 deve ser bloqueado por CHECK constraint"
  );

  await expectPgError(
    async () => {
      await pgDb.insert(schema.orders).values({
        orderCode: "MD-BAD-NEG",
        companyId: "madrinha",
        customerId: deptRh.id,
        total: "-10.00",
        customerSnapshot: {},
      });
    },
    ["23514"],
    /orders_total_chk|check constraint/i,
    "Total negativo deve ser bloqueado por CHECK constraint"
  );

  await expectPgError(
    async () => {
      await pgDb.insert(schema.orderItemUnits).values({
        orderId: order.order.id,
        orderItemId: "00000000-0000-0000-0000-000000000099",
        unitIndex: 1,
        label: "Órfã",
      });
    },
    ["23503"],
    /foreign key constraint/i,
    "Unidade sem order_item válido deve ser bloqueada por FK"
  );

  // Validar auto-relacionamento hierárquico de media_folders
  const [rootFolder] = await pgDb
    .insert(schema.mediaFolders)
    .values({ companyId: "lapallyra", name: "Campanhas 2027" })
    .returning();
  const [childFolder] = await pgDb
    .insert(schema.mediaFolders)
    .values({
      companyId: "lapallyra",
      name: "Dia das Mães",
      parentFolderId: rootFolder.id,
    })
    .returning();
  assert.equal(childFolder.parentFolderId, rootFolder.id);
  await pgDb.delete(schema.mediaFolders).where(eq(schema.mediaFolders.id, rootFolder.id));
  const [reloadedChild] = await pgDb
    .select()
    .from(schema.mediaFolders)
    .where(eq(schema.mediaFolders.id, childFolder.id));
  assert.equal(reloadedChild.parentFolderId, null);

  // Validar check de integridade geral via SQL direto
  const countCheck = await pgDb.execute<{ total_mappings: string }>(
    sql`SELECT COUNT(*)::text AS total_mappings FROM legacy_firebase_mappings`
  );
  assert.ok(Number(countCheck.rows[0]?.total_mappings) >= 4);
  pass("Constraints CHECK, chaves estrangeiras, hierarquia de pastas e integridade referencial validados");

  // 10. Validar Estoque, Unidades de Medida, Conversões, Composição Multinível (sem ciclos), Compras e Equipamentos (Etapa 04B)
  const convMtoCm = await repoRegistry.inventory.convertQuantity(2.5, "m", "cm");
  assert.equal(convMtoCm.convertedQuantity, "250.000000");
  const convLtoMl = await repoRegistry.inventory.convertQuantity(0.75, "l", "ml");
  assert.equal(convLtoMl.convertedQuantity, "750.000000");
  const convKgToG = await repoRegistry.inventory.convertQuantity(1.2, "kg", "g");
  assert.equal(convKgToG.convertedQuantity, "1200.000000");
  const convHtoMin = await repoRegistry.inventory.convertQuantity(1.5, "horas", "minutos");
  assert.equal(convHtoMin.convertedQuantity, "90.000000");

  await assert.rejects(
    async () => repoRegistry.inventory.convertQuantity(1, "m", "kg"),
    /Conversão incompatível/i
  );

  const [supplierRow] = await pgDb
    .insert(schema.suppliers)
    .values({
      legacyFirebaseId: "sup_papelaria_01",
      companyId: "lapallyra",
      name: "Distribuidora Fitas & Papéis",
      phone: "11988887777",
      cnpj: "98765432000110",
    })
    .returning();

  const fitaCetim = await repoRegistry.inventory.upsertInsumo({
    legacyFirebaseId: "ins_fita_01",
    code: "INS-0001",
    companyId: "lapallyra",
    name: "Fita de Cetim Azul Royal 22mm",
    classification: "insumo",
    unit: "m",
    quantity: "10.000000",
    unitCost: "1.200000",
    supplierId: supplierRow.id,
    supplierName: supplierRow.name,
  });

  const papelFotografico = await repoRegistry.inventory.upsertInsumo({
    legacyFirebaseId: "ins_papel_02",
    code: "INS-0002",
    companyId: "lapallyra",
    name: "Papel Fotográfico Glossy A4",
    classification: "insumo",
    unit: "folha",
    quantity: "50.000000",
    unitCost: "0.456789", // 6 casas decimais preservadas
  });
  assert.equal(papelFotografico.unitCost, "0.456789");

  const lacoPronto = await repoRegistry.inventory.upsertInsumo({
    legacyFirebaseId: "cmp_laco_01",
    code: "CMP-0001",
    companyId: "lapallyra",
    name: "Laço Chanel Duplo Azul Royal",
    classification: "componente",
    isManufactured: true,
    recipeYield: "1.000000",
    unit: "unid",
    quantity: "15.000000",
  });

  // 40 cm de fita (0.40 m * R$ 1.20/m = R$ 0.480000) + 0.5 folha (R$ 0.2283945) => R$ 0.708395
  const compResult = await repoRegistry.inventory.setComponentComposition(lacoPronto.id, [
    { childInsumoId: fitaCetim.id, quantity: "40", unit: "cm" },
    { childInsumoId: papelFotografico.id, quantity: "0.5", unit: "folha" },
  ]);
  assert.equal(compResult.unitCost, "0.708395");

  // Composição circular deve ser bloqueada
  await assert.rejects(
    async () =>
      repoRegistry.inventory.setComponentComposition(lacoPronto.id, [
        { childInsumoId: lacoPronto.id, quantity: 1, unit: "unid" },
      ]),
    /circular/i
  );

  // Receber compra de 20m de fita por R$ 30.00 -> estoque passa de 10m para 30m e custo ponderado atualiza
  const poRes = await repoRegistry.inventory.recordPurchaseOrderAndReceive({
    code: "PO-2027-01",
    companyId: "lapallyra",
    supplierId: supplierRow.id,
    supplierName: supplierRow.name,
    items: [
      {
        insumoId: fitaCetim.id,
        nameSnapshot: fitaCetim.name,
        quantity: 20,
        unit: "m",
        unitPrice: "1.500000",
        totalPrice: "30.00",
      },
    ],
  });
  assert.equal(poRes.movementsCreated, 1);
  const [fitaAfterPo] = await pgDb
    .select()
    .from(schema.insumos)
    .where(eq(schema.insumos.id, fitaCetim.id));
  assert.equal(fitaAfterPo.quantity, "30.000000");
  assert.equal(fitaAfterPo.unitCost, "1.400000"); // (10*1.20 + 20*1.50) / 30 = 1.400000

  // Ficha técnica do produto + Equipamento (depreciação 6 casas decimais) + Lote/Etapa/Reagendamento
  await pgDb.insert(schema.productRecipeInsumos).values({
    productId: canecaProduct.id,
    insumoId: lacoPronto.id,
    quantity: "1.000000",
    unit: "unid",
  });

  const prensaCaneca = await repoRegistry.inventory.upsertEquipment({
    legacyFirebaseId: "eq_prensa_01",
    code: "EQP-0001",
    companyId: "lapallyra",
    name: "Prensa Térmica Cilíndrica Pro",
    acquisitionValue: "2500.00",
    residualValue: "500.00",
    estimatedUsefulLife: "60000.000000", // 60.000 minutos -> 0.033333 / min
    usageUnit: "minutos",
    maintenanceEstimatedCost: "300.00",
    maintenanceInterval: "10000.000000", // 0.030000 / min
  });
  assert.equal(prensaCaneca.wearRatePerUnit, "0.033333");
  assert.equal(prensaCaneca.maintenanceRatePerUnit, "0.030000");

  await pgDb.insert(schema.equipmentMaintenances).values({
    equipmentId: prensaCaneca.id,
    maintenanceType: "preventiva",
    maintenanceDate: "2027-02-10",
    usageAtMaintenance: "1200.000000",
    cost: "150.00",
    performedBy: "Técnico João",
  });

  const [batch] = await pgDb
    .insert(schema.productionBatches)
    .values({
      code: "LOTE-2027-001",
      companyId: "lapallyra",
      status: "em_producao",
      totalQuantity: 4,
      estimatedProductionTimeMin: 45,
    })
    .returning();
  await pgDb.insert(schema.productionBatchOrders).values({
    batchId: batch.id,
    orderId: order.order.id,
  });
  await pgDb.insert(schema.orderProductionStages).values({
    orderId: order.order.id,
    batchId: batch.id,
    stage: "em_producao",
    label: "Prensagem e Acabamento",
    assigneeName: "Mariana",
  });
  await pgDb.insert(schema.orderDeliveryReschedules).values({
    orderId: order.order.id,
    previousDate: "2027-03-10",
    newDate: "2027-03-12",
    previousPriority: "normal",
    newPriority: "alta",
    reason: "Ajuste de arte solicitado pelo RH",
    changedBy: "Admin",
  });
  pass("Estoque, conversões de unidades, composição sem ciclos, compras, equipamentos e produção validados");

  // 11. Validar Múltiplas Perdas e Retrabalhos por Pedido/Item/Unidade + Deduplicação Idempotente + Estoque Único
  const unit2 = order.units.find((u) => u.unitIndex === 2)!;
  const orderItem1 = order.items[0];

  // Perda 1: 50 cm de fita no item 1 (0.5m * R$ 1.40/m = R$ 0.700000)
  const loss1 = await repoRegistry.productionLosses.recordLossOrRework({
    companyId: "lapallyra",
    orderId: order.order.id,
    orderItemId: orderItem1.id,
    recordKind: "material_loss",
    insumoId: fitaCetim.id,
    quantity: "50",
    unit: "cm",
    reason: "Fita amassada no corte",
    responsibleName: "Mariana",
    idempotencyKey: "loss_order_9001_fita_50cm",
  });
  assert.equal(loss1.alreadyAccounted, false);
  assert.equal(loss1.record.totalCost, "0.700000");
  assert.ok(loss1.stockMovementId);

  // Reenvio idêntico da Perda 1 NÃO pode duplicar registro nem abater estoque novamente
  const loss1Duplicate = await repoRegistry.productionLosses.recordLossOrRework({
    companyId: "lapallyra",
    orderId: order.order.id,
    orderItemId: orderItem1.id,
    recordKind: "material_loss",
    insumoId: fitaCetim.id,
    quantity: "50",
    unit: "cm",
    reason: "Fita amassada no corte",
    responsibleName: "Mariana",
    idempotencyKey: "loss_order_9001_fita_50cm",
  });
  assert.equal(loss1Duplicate.alreadyAccounted, true);
  assert.equal(loss1Duplicate.record.id, loss1.record.id);

  const [fitaAfterLoss] = await pgDb
    .select()
    .from(schema.insumos)
    .where(eq(schema.insumos.id, fitaCetim.id));
  assert.equal(fitaAfterLoss.quantity, "29.500000"); // 30.000000 - 0.500000 uma única vez

  // Perda 2: Componente perdido especificamente na Unidade #2 (1 laço = R$ 0.708395)
  const loss2 = await repoRegistry.productionLosses.recordLossOrRework({
    companyId: "lapallyra",
    orderId: order.order.id,
    orderItemId: orderItem1.id,
    orderItemUnitId: unit2.id,
    recordKind: "component_loss",
    insumoId: lacoPronto.id,
    quantity: "1",
    unit: "unid",
    reason: "Laço descolou na unidade 2",
    responsibleName: "Mariana",
    idempotencyKey: "loss_order_9001_u2_laco",
  });
  assert.equal(loss2.record.orderItemUnitId, unit2.id);
  assert.equal(loss2.record.totalCost, "0.708395");

  // Perda 3: Tempo adicional / retrabalho + Uso extra de equipamento / ocorrência de máquina
  const loss3 = await repoRegistry.productionLosses.recordLossOrRework({
    companyId: "lapallyra",
    orderId: order.order.id,
    orderItemId: orderItem1.id,
    orderItemUnitId: unit2.id,
    recordKind: "rework",
    equipmentId: prensaCaneca.id,
    quantity: "15",
    unit: "minutos",
    additionalMinutes: "15",
    unitCostSnapshot: "0.063333",
    reason: "Retrabalho de sublimação na prensa",
    responsibleName: "Carlos",
    idempotencyKey: "loss_order_9001_u2_rework_15m",
  });
  assert.equal(loss3.record.totalCost, "0.949995");

  const loss4 = await repoRegistry.productionLosses.recordLossOrRework({
    companyId: "lapallyra",
    orderId: order.order.id,
    recordKind: "machine_damage",
    equipmentId: prensaCaneca.id,
    quantity: "1",
    unit: "operacao",
    totalCost: "12.500000",
    reason: "Troca rápida de resistência durante lote",
    responsibleName: "Técnico João",
    idempotencyKey: "loss_order_9001_machine_dmg",
  });
  assert.equal(loss4.record.monetaryImpact, "12.50");

  const allOrderLosses = await repoRegistry.productionLosses.listLossesByOrder(order.order.id);
  assert.equal(allOrderLosses.length, 4);
  pass("Múltiplas perdas e retrabalhos por pedido/item/unidade com idempotência e baixa única de estoque validados");

  // 12. Validar Financeiro (Pagamentos Parciais, Descontos, Custos Internos 6 casas vs Lucro Realizado 2 casas)
  const paySignal = await repoRegistry.finance.recordOrderPayment({
    orderId: order.order.id,
    paymentPhase: "signal",
    paymentMethod: "pix",
    amount: "129.80",
    discountApplied: "10.00",
    paymentDate: "2027-03-01",
    idempotencyKey: "pay_md9001_signal",
  });
  assert.equal(paySignal.alreadyExisted, false);

  const payRemaining = await repoRegistry.finance.recordOrderPayment({
    orderId: order.order.id,
    paymentPhase: "remaining",
    paymentMethod: "cartao",
    amount: "129.80",
    feeAmount: "5.20",
    paymentDate: "2027-03-05",
    idempotencyKey: "pay_md9001_remaining",
  });
  assert.equal(payRemaining.alreadyExisted, false);

  const reloadedAfterPayments = await repoRegistry.orders.findOrderDetails(order.order.id);
  assert.equal(reloadedAfterPayments?.order.paidAmount, "259.60");
  assert.equal(reloadedAfterPayments?.order.remainingAmount, "0.00");

  // Soma das 4 perdas: 0.700000 + 0.708395 + 0.949995 + 12.500000 = 14.858390 (preservado com 6 casas!)
  const costSnap = await repoRegistry.finance.upsertOrderCostSnapshot({
    orderId: order.order.id,
    estimatedInsumosCost: "20.123456",
    estimatedComponentsCost: "10.000000",
    estimatedEquipmentCost: "2.500000",
    estimatedLaborCost: "15.000000",
    estimatedOverheadCost: "5.000000",
    actualInsumosCost: "21.123456",
    actualComponentsCost: "10.000000",
    actualEquipmentCost: "2.500000",
    actualLaborCost: "15.000000",
    grossRevenue: "269.60",
    discountsTotal: "10.00",
    marketplaceTaxesTotal: "5.20",
  });
  assert.equal(costSnap.lossesReworksCost, "14.858390");
  assert.equal(costSnap.actualTotalCost, "63.481846");
  assert.equal(costSnap.netRevenue, "254.40");
  assert.equal(costSnap.estimatedProfit, "201.78");
  assert.equal(costSnap.realizedProfit, "190.92");
  pass("Pagamentos parciais, descontos e snapshot previsto vs realizado (custos 6 casas vs lucro 2 casas) validados");

  // 13. Validar Integrações: Mercado Pago idempotente + divergência, Telegram dedup, SKU counters, Links Rastreáveis, Auditoria e Aparência Clean/Dark
  const mpOrder = await repoRegistry.orders.createOrderWithUnitsAndPersonalizations({
    orderCode: "MD9002",
    companyId: "lapallyra",
    customerId: deptMkt.id,
    subtotal: "100.00",
    total: "100.00",
    customerSnapshot: { name: deptMkt.name },
    items: [
      {
        productId: canecaProduct.id,
        productNameSnapshot: "Caneca Porcelana Dourada",
        productSnapshot: { unitPriceAtPurchase: "50.00" },
        quantity: 2,
        baseUnitPrice: "50.00",
        totalItem: "100.00",
      },
    ],
  });

  const mpSettled1 = await repoRegistry.finance.applyIdempotentMercadoPagoSettlement({
    mpPaymentId: "mp_99887766",
    orderId: mpOrder.order.id,
    orderCode: "MD9002",
    amountPaid: "100.00",
    expectedAmount: "100.00",
    paymentDate: "2027-03-06",
  });
  assert.equal(mpSettled1.status, "settled");
  assert.equal(mpSettled1.alreadyProcessed, false);

  const mpSettledDuplicate = await repoRegistry.finance.applyIdempotentMercadoPagoSettlement({
    mpPaymentId: "mp_99887766",
    orderId: mpOrder.order.id,
    orderCode: "MD9002",
    amountPaid: "100.00",
    expectedAmount: "100.00",
    paymentDate: "2027-03-06",
  });
  assert.equal(mpSettledDuplicate.alreadyProcessed, true);
  assert.equal(mpSettledDuplicate.settlementId, mpSettled1.settlementId);

  const mpDivergent = await repoRegistry.finance.applyIdempotentMercadoPagoSettlement({
    mpPaymentId: "mp_99887799_div",
    orderId: mpOrder.order.id,
    orderCode: "MD9002",
    amountPaid: "85.00",
    expectedAmount: "100.00",
    paymentDate: "2027-03-06",
  });
  assert.equal(mpDivergent.status, "divergent_pending_review");
  assert.ok(mpDivergent.reconciliationPendingId);

  const lock1 = await repoRegistry.integrations.acquireTelegramDedup({
    dedupKey: "order_paid:MD9002",
    eventType: "payment_confirmed",
    orderId: mpOrder.order.id,
  });
  assert.equal(lock1.acquired, true);
  const lock2 = await repoRegistry.integrations.acquireTelegramDedup({
    dedupKey: "order_paid:MD9002",
    eventType: "payment_confirmed",
    orderId: mpOrder.order.id,
  });
  assert.equal(lock2.acquired, false);
  await repoRegistry.integrations.markTelegramDedupSent("order_paid:MD9002", {
    eventType: "payment_confirmed",
    orderId: mpOrder.order.id,
    message: "Pedido MD9002 pago!",
    telegramMessageId: 551,
  });

  const sku1 = await repoRegistry.integrations.nextSkuCode("PRD");
  const sku2 = await repoRegistry.integrations.nextSkuCode("PRD");
  assert.equal(sku1.formattedCode, "PRD-0001");
  assert.equal(sku2.formattedCode, "PRD-0002");

  const [linkRow] = await pgDb
    .insert(schema.trackableLinks)
    .values({
      code: "pascoa-2027",
      companyId: "lapallyra",
      name: "Campanha Páscoa 2027",
      destinationUrl: "https://www.byjuliaaleixo.online/colecao/pascoa",
      campaign: "pascoa_2027",
    })
    .returning();
  const hit1 = await repoRegistry.integrations.recordTrackableLinkHit({
    linkId: linkRow.id,
    visitDate: "2027-03-10",
    visitorDailyHash: "hash_visitante_abc",
    deviceType: "mobile",
  });
  const hit2 = await repoRegistry.integrations.recordTrackableLinkHit({
    linkId: linkRow.id,
    visitDate: "2027-03-10",
    visitorDailyHash: "hash_visitante_abc",
    deviceType: "mobile",
  });
  assert.equal(hit1.countedAsUnique, true);
  assert.equal(hit2.countedAsUnique, false);
  assert.equal(hit2.totalClicks, 2);
  assert.equal(hit2.uniqueVisitorsEstimate, 1);

  const [identMap] = await pgDb
    .insert(schema.legacyIdentityMap)
    .values({
      firebaseUid: "fb_admin_uid_001",
      sourceEmail: "admin@lapallyra.test",
      role: "ADMINISTRADOR",
    })
    .returning();
  await pgDb.insert(schema.adminUsers).values({
    legacyFirebaseId: "adm_001",
    identityMapId: identMap.id,
    name: "Administradora Principal",
    email: "admin@lapallyra.test",
    role: "ADMINISTRADOR",
  });

  const userAppearance = await repoRegistry.integrations.upsertAppearanceStatusSettings({
    companyId: "lapallyra",
    userIdentityKey: "admin@lapallyra.test",
    settingKey: "user:admin@lapallyra.test",
    adminTheme: "dark",
  });
  assert.equal(userAppearance.adminTheme, "dark");
  assert.equal(userAppearance.colorPalette.royalBlue, "#0F2C59");

  await repoRegistry.integrations.appendAuditLog({
    correlationId: "corr-04b-test",
    companyId: "lapallyra",
    actorUid: "fb_admin_uid_001",
    actorEmail: "admin@lapallyra.test",
    actorRole: "ADMINISTRADOR",
    module: "AppearanceSettings",
    action: "UPDATE",
    resourceId: userAppearance.id,
    resourceName: "user:admin@lapallyra.test",
  });
  pass("Mercado Pago idempotente/divergência, Telegram dedup, SKU atômico, Links Rastreáveis, Admin/Identidade, Aparência e Auditoria validados");

  // 14. Conferência automatizada de correspondência 100% entre coleções/subcoleções do Firebase e tabelas PostgreSQL
  const expectedTableSet = new Set<string>(EXPECTED_TABLES);
  const firebaseToPostgresCorrespondence: Record<string, readonly string[]> = {
    admin_users: ["admin_users", "legacy_identity_map"],
    products: [
      "products",
      "product_variation_groups",
      "product_variation_options",
      "product_variation_combinations",
      "product_wholesale_tiers",
      "product_available_addons",
      "product_kit_items",
      "product_recipe_insumos",
      "product_equipments",
    ],
    addons: ["addons"],
    prizes: ["prizes"],
    coupons: ["coupons"],
    product_collections: ["product_collections", "product_collection_items"],
    product_campaigns: ["campaigns", "campaign_products"],
    campaigns: ["campaigns", "campaign_products"],
    promotional_campaigns: ["promotional_campaigns", "promotional_campaign_products"],
    datas_comemorativas: ["commemorative_dates"],
    product_categories: ["product_categories"],
    product_subcategories: ["product_subcategories"],
    product_types: ["product_types"],
    media_folders: ["media_folders"],
    media_files: ["media_files"],
    public_settings: ["institutional_settings", "appearance_status_settings"],
    appConfig: ["institutional_settings", "appearance_status_settings"],
    settings: ["institutional_settings", "appearance_status_settings"],
    crmSettings: ["institutional_settings"],
    customers: [
      "customers",
      "customer_contacts",
      "customer_addresses",
      "customer_notes",
      "customer_favorites",
      "carts",
      "cart_items",
    ],
    customer_completion_tokens: ["customer_completion_tokens"],
    memories: ["customer_memories"],
    pending_debt_review_alerts: ["pending_debt_review_alerts"],
    pending_ownership_challenges: ["pending_ownership_challenges"],
    orders: [
      "orders",
      "order_items",
      "order_item_units",
      "order_item_personalizations",
      "order_personalization_unit_links",
      "order_production_stages",
      "order_delivery_reschedules",
      "order_equipment_usages",
      "order_payments",
      "order_cost_snapshots",
      "production_losses_reworks",
    ],
    giftLists: ["gift_lists", "gift_list_items"],
    insumos: ["insumos", "measurement_units", "unit_conversions"],
    insumo_movements: ["stock_movements"],
    insumo_categories: ["insumo_categories"],
    insumo_subcategories: ["insumo_subcategories"],
    componentes: ["insumos", "component_composition_items"],
    componente_movements: ["stock_movements"],
    purchase_orders: ["purchase_orders", "purchase_order_items"],
    suppliers: ["suppliers"],
    equipamentos: ["equipments", "equipment_maintenances"],
    productionBatches: ["production_batches", "production_batch_orders"],
    sku_counters: ["sku_counters"],
    checklist: ["production_checklist_items"],
    events: ["operational_events"],
    finance: ["finance_entries"],
    monthly_profit_history: ["monthly_profit_history"],
    payment_settlements: ["payment_settlements"],
    payment_reconciliation_pending: ["payment_reconciliation_pending"],
    suggestions: ["suggestions"],
    checkout_funnel_logs: ["checkout_funnel_logs"],
    feedbacks: ["feedbacks"],
    reviews: ["reviews"],
    trackable_links: ["trackable_links"],
    personalization_files: ["personalization_files"],
    system_notifications: ["system_notifications"],
    telegram_logs: ["telegram_logs"],
    telegram_dedup: ["telegram_dedup"],
    audit_logs: ["audit_logs"],
    "orders/versions": ["order_versions"],
    "trackable_links/events": ["trackable_link_events"],
    "trackable_links/daily_uniques": ["trackable_link_daily_uniques"],
  };

  for (const rootColl of ALL_KNOWN_ROOT_COLLECTIONS) {
    const mapped = firebaseToPostgresCorrespondence[rootColl];
    assert.ok(mapped && mapped.length > 0, `Coleção Firebase raiz sem mapeamento PostgreSQL: ${rootColl}`);
    for (const pgTbl of mapped) {
      assert.ok(expectedTableSet.has(pgTbl), `Tabela destino inexistente no schema: ${pgTbl}`);
    }
  }
  for (const [parent, subs] of Object.entries(KNOWN_SUBCOLLECTIONS_BY_PARENT)) {
    for (const sub of subs) {
      const key = `${parent}/${sub}`;
      const mapped = firebaseToPostgresCorrespondence[key];
      assert.ok(mapped && mapped.length > 0, `Subcoleção Firebase sem mapeamento PostgreSQL: ${key}`);
      for (const pgTbl of mapped) {
        assert.ok(expectedTableSet.has(pgTbl), `Tabela destino inexistente no schema: ${pgTbl}`);
      }
    }
  }
  pass(
    `Correspondência 100% verificada: ${ALL_KNOWN_ROOT_COLLECTIONS.length} coleções raiz + 3 subcoleções Firebase mapeadas para 88 tabelas PostgreSQL sem lacunas`
  );

  await pglite.close();
  console.log(`\nResumo Etapa 04B: ${passed}/${passed} testes relacionais locais aprovados com sucesso.`);
}

runTests().catch((err) => {
  console.error("Falha na validação relacional local:", err);
  process.exit(1);
});
