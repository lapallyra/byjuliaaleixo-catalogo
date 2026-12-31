import assert from "node:assert/strict";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  ALL_88_TABLES_RLS_CATALOG,
  SUPABASE_STORAGE_BUCKETS,
} from "../../apps/api/src/db/rlsCatalog.js";
import {
  confirmSignedUploadIntent,
  createSignedDownloadUrl,
  createSignedUploadIntent,
  inspectBinaryMagicBytes,
  sanitizeStorageRelativePath,
  StorageSecurityError,
  validateUploadPayload,
} from "../../apps/api/src/services/supabaseStorageService.js";

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createRealRgbaPng(width = 32, height = 32): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(6, 9); // color type 6 = RGBA (transparent alpha channel)
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  // Scanline de pixel RGBA transparente (alpha = 128)
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const idx = y * stride + 1 + x * 4;
      raw[idx] = 15; // R
      raw[idx + 1] = 44; // G
      raw[idx + 2] = 89; // B (#0F2C59)
      raw[idx + 3] = 128; // A (semi-transparente)
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function runAsContext<T>(
  pglite: PGlite,
  ctx: {
    pgRole: "anon" | "authenticated" | "service_role";
    claims?: { sub?: string; email?: string; role: string; email_verified?: boolean };
  },
  fn: () => Promise<T>
): Promise<T> {
  await pglite.exec("BEGIN;");
  try {
    await pglite.exec(`SET LOCAL ROLE ${ctx.pgRole};`);
    if (ctx.claims) {
      const claimsJson = JSON.stringify(ctx.claims).replace(/'/g, "''");
      await pglite.exec(`SET LOCAL request.jwt.claims = '${claimsJson}';`);
      await pglite.exec(`SET LOCAL request.jwt.claim.role = '${ctx.claims.role}';`);
      if (ctx.claims.sub) {
        const subSafe = ctx.claims.sub.replace(/'/g, "''");
        await pglite.exec(`SET LOCAL request.jwt.claim.sub = '${subSafe}';`);
      }
      if (ctx.claims.email) {
        const emailSafe = ctx.claims.email.replace(/'/g, "''");
        await pglite.exec(`SET LOCAL request.jwt.claim.email = '${emailSafe}';`);
      }
    }
    const result = await fn();
    await pglite.exec("COMMIT;");
    return result;
  } catch (err) {
    await pglite.exec("ROLLBACK;");
    throw err;
  }
}

async function expectPolicyReject(
  pglite: PGlite,
  sqlCommand: string,
  pattern: RegExp
): Promise<void> {
  await pglite.exec("SAVEPOINT sp_reject_check;");
  try {
    await assert.rejects(() => pglite.exec(sqlCommand), pattern);
  } finally {
    await pglite.exec("ROLLBACK TO SAVEPOINT sp_reject_check; RELEASE SAVEPOINT sp_reject_check;");
  }
}

async function main() {
  console.log("=== LA PALLYRA — Validação Isolada Etapa 05B (RLS 88 Tabelas + Supabase Storage) ===");
  let passed = 0;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${label}`);
  };

  const pglite = new PGlite();
  const db = drizzle(pglite, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });

  // ---------------------------------------------------------------------------
  // 1. Cobertura integral das 88 tabelas em RLS e pg_policies
  // ---------------------------------------------------------------------------
  assert.equal(ALL_88_TABLES_RLS_CATALOG.length, 88, "Catálogo RLS deve conter exatamente 88 tabelas");

  const pgTablesRes = await pglite.query<{ tablename: string; rowsecurity: boolean }>(
    `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;`
  );
  assert.equal(pgTablesRes.rows.length, 88, "Banco migrado deve conter exatamente 88 tabelas");

  const uncoveredRls = pgTablesRes.rows.filter((r) => !r.rowsecurity);
  assert.equal(uncoveredRls.length, 0, `Tabelas sem RLS ativo: ${uncoveredRls.map((r) => r.tablename).join(", ")}`);

  const policiesRes = await pglite.query<{ tablename: string; cnt: string }>(
    `SELECT t.tablename, COUNT(p.policyname)::text AS cnt
     FROM pg_tables t
     LEFT JOIN pg_policies p ON p.schemaname = t.schemaname AND p.tablename = t.tablename
     WHERE t.schemaname = 'public'
     GROUP BY t.tablename
     ORDER BY t.tablename;`
  );
  const missingPolicies = policiesRes.rows.filter((r) => Number(r.cnt) === 0);
  assert.equal(
    missingPolicies.length,
    0,
    `Tabelas sem política explícita: ${missingPolicies.map((r) => r.tablename).join(", ")}`
  );

  const dbTableSet = new Set(pgTablesRes.rows.map((r) => r.tablename));
  const catalogTableSet = new Set(ALL_88_TABLES_RLS_CATALOG.map((r) => r.table));
  assert.equal(catalogTableSet.size, 88, "Catálogo não pode ter tabelas duplicadas");
  for (const tbl of dbTableSet) {
    assert.ok(catalogTableSet.has(tbl), `Tabela ${tbl} ausente no catálogo rlsCatalog.ts`);
  }
  pass("Cobertura 100% verificada: todas as 88 tabelas com RLS habilitado e políticas explícitas em pg_policies");

  // ---------------------------------------------------------------------------
  // 2. Preparação de papéis PostgreSQL simulando Supabase (anon, authenticated, service_role)
  // ---------------------------------------------------------------------------
  await pglite.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA app_security TO anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
  `);

  // Massa de dados isolada (executada como owner/backend)
  const categoryId = "11111111-1111-4111-8111-111111111111";
  const publicProductId = "22222222-2222-4222-8222-222222222221";
  const hiddenProductId = "22222222-2222-4222-8222-222222222222";
  const custAId = "33333333-3333-4333-8333-333333333331";
  const custBId = "33333333-3333-4333-8333-333333333332";
  const pjRhId = "33333333-3333-4333-8333-333333333333";
  const pjComprasId = "33333333-3333-4333-8333-333333333334";
  const orderAId = "44444444-4444-4444-8444-444444444441";
  const orderBId = "44444444-4444-4444-8444-444444444442";
  const orderPjRhId = "44444444-4444-4444-8444-444444444443";
  const orderPjComprasId = "44444444-4444-4444-8444-444444444444";

  await pglite.exec(`
    INSERT INTO product_categories (id, company_id, name, normalized_name, active)
    VALUES ('${categoryId}', 'madrinha', 'Canecas', 'canecas', true);

    INSERT INTO products (id, code, company_id, product_name, slug, category_id, retail_price, current_price, is_visible, active_in_catalog)
    VALUES
      ('${publicProductId}', 'PRD-001', 'madrinha', 'Caneca Real La Pallyra', 'caneca-real', '${categoryId}', 49.90, 49.90, true, true),
      ('${hiddenProductId}', 'PRD-002', 'madrinha', 'Produto Rascunho Interno', 'rascunho', '${categoryId}', 99.90, 99.90, false, false);

    INSERT INTO institutional_settings (id, setting_scope, company_id, store_name, official_palette, settings_payload)
    VALUES
      ('55555555-5555-4555-8555-555555555551', 'public_settings', 'madrinha', 'LA PALLYRA', '{"royal":"#0F2C59"}'::jsonb, '{"whatsapp":"11999999999"}'::jsonb),
      ('55555555-5555-4555-8555-555555555552', 'system_settings', 'madrinha', 'LA PALLYRA', '{"royal":"#0F2C59"}'::jsonb, '{"internalMargin":0.35}'::jsonb);

    -- Clientes PF distintos + 2 Departamentos PJ distintos compartilhando o MESMO CNPJ (12.345.678/0001-95)
    INSERT INTO customers (id, code, company_id, auth_uid, name, person_type, cpf_cnpj, department, department_key, total_spent, orders_count, pending_balance)
    VALUES
      ('${custAId}', 'CLI-A', 'madrinha', 'fb_legacy_cust_a', 'Cliente Ana', 'PF', '111.111.111-11', NULL, NULL, 250.00, 1, 50.00),
      ('${custBId}', 'CLI-B', 'madrinha', 'supa_cust_b', 'Cliente Bruno', 'PF', '222.222.222-22', NULL, NULL, 400.00, 1, 0.00),
      ('${pjRhId}', 'CLI-PJ-RH', 'madrinha', 'uid_pj_rh', 'Empresa Horizonte - RH', 'PJ', '12.345.678/0001-95', 'Recursos Humanos', 'rh', 1200.00, 2, 100.00),
      ('${pjComprasId}', 'CLI-PJ-CP', 'madrinha', 'uid_pj_compras', 'Empresa Horizonte - Compras', 'PJ', '12.345.678/0001-95', 'Compras Corporativas', 'compras', 3400.00, 4, 0.00);

    INSERT INTO customer_addresses (customer_id, alias, zip_code, street, number, neighborhood, city, state, is_main)
    VALUES
      ('${custAId}', 'Casa Ana', '01001-000', 'Rua das Flores', '10', 'Centro', 'São Paulo', 'SP', true),
      ('${custBId}', 'Casa Bruno', '01310-100', 'Av Paulista', '200', 'Bela Vista', 'São Paulo', 'SP', true),
      ('${pjRhId}', 'Sede RH', '06454-000', 'Av Empresarial', '500', 'Alphaville', 'Barueri', 'SP', true),
      ('${pjComprasId}', 'Sede Compras', '06454-000', 'Av Empresarial', '500', 'Alphaville', 'Barueri', 'SP', true);

    INSERT INTO customer_notes (customer_id, author_name, content)
    VALUES ('${custAId}', 'Consultor', 'Nota comercial privada interna da equipe');

    INSERT INTO orders (id, order_code, company_id, customer_id, customer_snapshot, subtotal, total, paid_amount, remaining_amount)
    VALUES
      ('${orderAId}', 'MD90001', 'madrinha', '${custAId}', '{"name":"Cliente Ana"}'::jsonb, 250.00, 250.00, 200.00, 50.00),
      ('${orderBId}', 'MD90002', 'madrinha', '${custBId}', '{"name":"Cliente Bruno"}'::jsonb, 400.00, 400.00, 400.00, 0.00),
      ('${orderPjRhId}', 'MD90003', 'madrinha', '${pjRhId}', '{"name":"Empresa Horizonte - RH"}'::jsonb, 1200.00, 1200.00, 1100.00, 100.00),
      ('${orderPjComprasId}', 'MD90004', 'madrinha', '${pjComprasId}', '{"name":"Empresa Horizonte - Compras"}'::jsonb, 3400.00, 3400.00, 3400.00, 0.00);

    INSERT INTO order_items (order_id, product_id, product_name_snapshot, product_snapshot, quantity, base_unit_price, total_item)
    VALUES
      ('${orderAId}', '${publicProductId}', 'Caneca Real La Pallyra', '{}'::jsonb, 5, 50.00, 250.00),
      ('${orderPjRhId}', '${publicProductId}', 'Caneca Real La Pallyra', '{}'::jsonb, 20, 60.00, 1200.00),
      ('${orderPjComprasId}', '${publicProductId}', 'Caneca Real La Pallyra', '{}'::jsonb, 50, 68.00, 3400.00);

    -- Vínculo legacy_identity_map para Cliente Ana (Supabase UID <-> Firebase UID legado)
    INSERT INTO legacy_identity_map (firebase_uid, supabase_uid, source_email, role, is_active)
    VALUES ('fb_legacy_cust_a', 'supa_cust_a', 'ana@cliente.test', 'CUSTOMER', true);

    -- Equipe administrativa (4 papéis + 1 inativo)
    INSERT INTO admin_users (auth_uid, name, email, role, active)
    VALUES
      ('uid_staff_admin', 'Julia Admin', 'juualleixo@gmail.com', 'ADMINISTRADOR', true),
      ('uid_staff_atend', 'Carla Atendimento', 'carla@lapallyra.test', 'ATENDIMENTO', true),
      ('uid_staff_prod', 'Pedro Produção', 'pedro@lapallyra.test', 'PRODUCAO', true),
      ('uid_staff_fin', 'Mariana Financeiro', 'mariana@lapallyra.test', 'FINANCEIRO', true),
      ('uid_staff_disabled', 'Ex Colaborador', 'inativo@lapallyra.test', 'ADMINISTRADOR', false);

    INSERT INTO finance_entries (company_id, entry_type, category, description, amount, entry_date)
    VALUES ('madrinha', 'revenue', 'Venda', 'Recebimento MD90001', 200.00, CURRENT_DATE);

    INSERT INTO payment_settlements (settlement_key, mp_payment_id, order_id, company_id, status, amount, expected_amount)
    VALUES ('mp_mp_pay_90001', 'mp_pay_90001', '${orderAId}', 'madrinha', 'settled', 200.00, 200.00);

    INSERT INTO audit_logs (correlation_id, actor_uid, actor_email, actor_role, module, action, resource_id, resource_name)
    VALUES ('corr_init_001', 'uid_staff_admin', 'juualleixo@gmail.com', 'ADMINISTRADOR', 'orders', 'INIT_TEST', '${orderAId}', 'MD90001');
  `);

  // ---------------------------------------------------------------------------
  // 3. Testes com Usuário Anônimo (anon)
  // ---------------------------------------------------------------------------
  await runAsContext(
    pglite,
    { pgRole: "anon", claims: { role: "anon" } },
    async () => {
      const visibleProducts = await pglite.query(`SELECT id FROM products;`);
      assert.equal(visibleProducts.rows.length, 1, "Anônimo deve enxergar apenas produto ativo/visível");
      assert.equal((visibleProducts.rows[0] as { id: string }).id, publicProductId);

      const visibleSettings = await pglite.query(`SELECT setting_scope FROM institutional_settings;`);
      assert.equal(visibleSettings.rows.length, 1);
      assert.equal((visibleSettings.rows[0] as { setting_scope: string }).setting_scope, "public_settings");

      for (const secretTable of [
        "companies",
        "customers",
        "customer_notes",
        "orders",
        "finance_entries",
        "payment_settlements",
        "audit_logs",
        "admin_users",
        "coupons",
      ]) {
        const res = await pglite.query(`SELECT * FROM ${secretTable};`);
        assert.equal(res.rows.length, 0, `Anônimo não pode ler tabela protegida: ${secretTable}`);
      }

      await expectPolicyReject(
        pglite,
        `INSERT INTO products (code, company_id, product_name, retail_price) VALUES ('PRD-HACK', 'madrinha', 'Hack', 0.01);`,
        /row-level security policy|42501/i
      );
    }
  );
  pass("Usuário anônimo: catálogo público filtrado corretamente; tabelas privadas, admin e backend bloqueadas");

  // ---------------------------------------------------------------------------
  // 4. Testes entre Clientes Distintos + Vínculo Legado + Bloqueio de Adulteração Financeira
  // ---------------------------------------------------------------------------
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "supa_cust_a", email: "ana@cliente.test", role: "authenticated" },
    },
    async () => {
      const custRows = await pglite.query<{ id: string; code: string }>(`SELECT id, code FROM customers;`);
      assert.equal(custRows.rows.length, 1, "Cliente Ana via Supabase UID vinculado só vê seu registro");
      assert.equal(custRows.rows[0].id, custAId);

      const addrRows = await pglite.query<{ customer_id: string }>(`SELECT customer_id FROM customer_addresses;`);
      assert.equal(addrRows.rows.length, 1);
      assert.equal(addrRows.rows[0].customer_id, custAId);

      const orderRows = await pglite.query<{ id: string }>(`SELECT id FROM orders;`);
      assert.equal(orderRows.rows.length, 1);
      assert.equal(orderRows.rows[0].id, orderAId);

      const notesRows = await pglite.query(`SELECT id FROM customer_notes;`);
      assert.equal(notesRows.rows.length, 0, "Cliente não pode visualizar anotações internas (customer_notes)");

      // Pode atualizar seu nome/telefone normalmente
      await pglite.exec(`UPDATE customers SET phone = '11988887777' WHERE id = '${custAId}';`);

      // Adulteração de campos financeiros / identidade DEVE falhar
      await expectPolicyReject(
        pglite,
        `UPDATE customers SET pending_balance = 0.00 WHERE id = '${custAId}';`,
        /Violação de segurança|42501/i
      );
      await expectPolicyReject(
        pglite,
        `UPDATE customers SET total_spent = 999999.00 WHERE id = '${custAId}';`,
        /Violação de segurança|42501/i
      );
      const orderUpdateAttempt = await pglite.query(
        `UPDATE orders SET total = 0.01 WHERE id = '${orderAId}' RETURNING id;`
      );
      assert.equal(orderUpdateAttempt.rows.length, 0, "Cliente não pode alterar pedido via UPDATE direto");
      const orderCheck = await pglite.query<{ total: string }>(`SELECT total FROM orders WHERE id = '${orderAId}';`);
      assert.equal(orderCheck.rows[0].total, "250.00");
      await expectPolicyReject(
        pglite,
        `UPDATE customers SET auth_uid = 'supa_cust_b' WHERE id = '${custAId}';`,
        /Violação de segurança|42501/i
      );
    }
  );
  pass("Clientes distintos & vínculo legado: titularidade estrita + bloqueio de adulteração financeira/identidade");

  // ---------------------------------------------------------------------------
  // 5. Isolamento entre Departamentos PJ compartilhando o MESMO CNPJ
  // ---------------------------------------------------------------------------
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_pj_rh", email: "rh@horizonte.test", role: "authenticated" },
    },
    async () => {
      const custRows = await pglite.query<{ id: string; department_key: string }>(
        `SELECT id, department_key FROM customers;`
      );
      assert.equal(custRows.rows.length, 1, "Departamento RH não pode ver Departamento Compras do mesmo CNPJ");
      assert.equal(custRows.rows[0].id, pjRhId);
      assert.equal(custRows.rows[0].department_key, "rh");

      const orderRows = await pglite.query<{ id: string }>(`SELECT id FROM orders;`);
      assert.equal(orderRows.rows.length, 1);
      assert.equal(orderRows.rows[0].id, orderPjRhId);

      // Tentativa de inserir endereço para o departamento Compras deve ser bloqueada pela política
      await expectPolicyReject(
        pglite,
        `INSERT INTO customer_addresses (customer_id, zip_code, street, number, neighborhood, city, state) VALUES ('${pjComprasId}', '00000-000', 'Rua X', '1', 'Centro', 'SP', 'SP');`,
        /row-level security|42501/i
      );
    }
  );
  pass("Isolamento PJ multi-departamento: departamentos com mesmo CNPJ totalmente isolados entre si");

  // ---------------------------------------------------------------------------
  // 6. Matriz RBAC Administrativa e Bloqueio de Escalação / Desativados
  // ---------------------------------------------------------------------------
  // 6a. ATENDIMENTO: lê pedidos/clientes, atualiza status do pedido, NÃO altera valores financeiros, NÃO acessa financeiro/produção
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_staff_atend", email: "carla@lapallyra.test", role: "authenticated" },
    },
    async () => {
      const orders = await pglite.query(`SELECT id FROM orders;`);
      assert.equal(orders.rows.length, 4);

      await pglite.exec(`UPDATE orders SET status = 'em producao' WHERE id = '${orderAId}';`);
      await expectPolicyReject(
        pglite,
        `UPDATE orders SET total = 1.00 WHERE id = '${orderAId}';`,
        /Violação de segurança|42501/i
      );

      const fin = await pglite.query(`SELECT id FROM finance_entries;`);
      assert.equal(fin.rows.length, 0, "ATENDIMENTO não lê finance_entries");

      await expectPolicyReject(
        pglite,
        `INSERT INTO production_batches (code, company_id, notes) VALUES ('LOTE-HACK', 'madrinha', 'Lote Indevido');`,
        /row-level security|42501/i
      );
      const adminEscalation = await pglite.query(
        `UPDATE admin_users SET role = 'ADMINISTRADOR' WHERE auth_uid = 'uid_staff_atend' RETURNING id;`
      );
      assert.equal(adminEscalation.rows.length, 0, "ATENDIMENTO não pode escalar privilégio em admin_users");
    }
  );

  // 6b. PRODUCAO: cria lotes de produção, NÃO lê finance_entries, NÃO exclui clientes
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_staff_prod", email: "pedro@lapallyra.test", role: "authenticated" },
    },
    async () => {
      await pglite.exec(
        `INSERT INTO production_batches (code, company_id, notes) VALUES ('LOTE-001', 'madrinha', 'Lote Teste Produção');`
      );
      const fin = await pglite.query(`SELECT id FROM finance_entries;`);
      assert.equal(fin.rows.length, 0, "PRODUCAO não lê finance_entries");
      const delCust = await pglite.query(
        `DELETE FROM customers WHERE id = '${custAId}' RETURNING id;`
      );
      assert.equal(delCust.rows.length, 0, "PRODUCAO não pode excluir clientes");
    }
  );

  // 6c. FINANCEIRO: lê/cria finance_entries e atualiza saldo do pedido, NÃO altera lotes de produção
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_staff_fin", email: "mariana@lapallyra.test", role: "authenticated" },
    },
    async () => {
      const fin = await pglite.query(`SELECT id FROM finance_entries;`);
      assert.equal(fin.rows.length, 1);
      await pglite.exec(
        `INSERT INTO finance_entries (company_id, entry_type, category, description, amount, entry_date) VALUES ('madrinha', 'expense', 'Insumo', 'Compra Papel', 55.00, CURRENT_DATE);`
      );
      await expectPolicyReject(
        pglite,
        `INSERT INTO production_batches (code, company_id, notes) VALUES ('LOTE-FIN', 'madrinha', 'Lote Fin Bloqueado');`,
        /row-level security|42501/i
      );
    }
  );

  // 6d. Staff desativado (active = false): zero privilégios
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_staff_disabled", email: "inativo@lapallyra.test", role: "authenticated" },
    },
    async () => {
      const orders = await pglite.query(`SELECT id FROM orders;`);
      assert.equal(orders.rows.length, 0, "Usuário admin desativado não pode ler pedidos");
      const companies = await pglite.query(`SELECT id FROM companies;`);
      assert.equal(companies.rows.length, 0);
    }
  );
  pass("RBAC PostgreSQL validado para ATENDIMENTO, PRODUCAO, FINANCEIRO, ADMINISTRADOR e usuário desativado");

  // ---------------------------------------------------------------------------
  // 7. Tabelas Exclusivas do Backend (service_role only vs ADMINISTRADOR JWT)
  // ---------------------------------------------------------------------------
  await runAsContext(
    pglite,
    {
      pgRole: "authenticated",
      claims: { sub: "uid_staff_admin", email: "juualleixo@gmail.com", role: "authenticated" },
    },
    async () => {
      for (const backendTable of [
        "payment_settlements",
        "order_payments",
        "payment_reconciliation_pending",
        "audit_logs",
        "pending_ownership_challenges",
        "customer_completion_tokens",
        "sku_counters",
        "telegram_dedup",
        "legacy_identity_map",
      ]) {
        const res = await pglite.query(`SELECT * FROM ${backendTable};`);
        assert.equal(
          res.rows.length,
          0,
          `Mesmo ADMINISTRADOR via cliente direto não acessa tabela exclusiva do backend (${backendTable})`
        );
      }
      // ADMINISTRADOR autenticado gerencia admin_users normalmente
      const admins = await pglite.query(`SELECT email FROM admin_users;`);
      assert.equal(admins.rows.length, 5);
    }
  );

  await runAsContext(
    pglite,
    {
      pgRole: "service_role",
      claims: { role: "service_role" },
    },
    async () => {
      const settlements = await pglite.query(`SELECT mp_payment_id FROM payment_settlements;`);
      assert.equal(settlements.rows.length, 1);
      const audits = await pglite.query(`SELECT action FROM audit_logs;`);
      assert.equal(audits.rows.length, 1);
      await pglite.exec(
        `INSERT INTO audit_logs (correlation_id, actor_uid, actor_email, actor_role, module, action, resource_id, resource_name) VALUES ('corr_svc_002', 'service_role', 'backend@system', 'ADMINISTRADOR', 'finance', 'SERVICE_VERIFIED', 'mp_pay_90001', 'settlement');`
      );
    }
  );
  pass("Tabelas exclusivas do backend: isoladas contra qualquer JWT cliente e liberadas apenas para service_role");

  // ---------------------------------------------------------------------------
  // 8. Supabase Storage: 4 Buckets, Magic Bytes, Path Traversal, Signed Upload & Alpha PNG
  // ---------------------------------------------------------------------------
  assert.deepEqual(Object.keys(SUPABASE_STORAGE_BUCKETS).sort(), [
    "private-documents",
    "private-personalization",
    "public-catalog",
    "public-media",
  ]);
  assert.equal(SUPABASE_STORAGE_BUCKETS["public-catalog"].publicRead, true);
  assert.equal(SUPABASE_STORAGE_BUCKETS["public-media"].publicRead, true);
  assert.equal(SUPABASE_STORAGE_BUCKETS["private-personalization"].publicRead, false);
  assert.equal(SUPABASE_STORAGE_BUCKETS["private-documents"].publicRead, false);

  // Path traversal & prefix confinement
  for (const badPath of [
    "../../etc/passwd",
    "customers/uid_a/../../uid_b/art.png",
    "customers\\uid_a\\art.png",
    "customers/%2e%2e/art.png",
    "wrong-prefix/art.png",
  ]) {
    assert.throws(
      () => sanitizeStorageRelativePath("private-personalization", badPath),
      StorageSecurityError
    );
  }

  // Magic bytes & MIME spoofing
  const fakeSvgAsPng = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(inspectBinaryMagicBytes(fakeSvgAsPng), null, "SVG com script deve ser bloqueado");
  assert.throws(
    () =>
      validateUploadPayload({
        bucketId: "public-catalog",
        objectPath: "products/fake.png",
        declaredMime: "image/png",
        buffer: fakeSvgAsPng,
      }),
    /Assinatura binária inválida|INVALID_MAGIC_BYTES/
  );

  const realPdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
  // PDF disfarçado de PNG em bucket de imagem -> bloqueado
  assert.throws(
    () =>
      validateUploadPayload({
        bucketId: "private-personalization",
        objectPath: "customers/cust1/fake.png",
        declaredMime: "image/png",
        buffer: realPdf,
      }),
    (err: unknown) => err instanceof StorageSecurityError && err.code === "DISALLOWED_MIME_TYPE"
  );
  // PDF legítimo em private-documents -> aceito
  const validPdf = validateUploadPayload({
    bucketId: "private-documents",
    objectPath: "receipts/comprovante.pdf",
    declaredMime: "application/pdf",
    buffer: realPdf,
  });
  assert.equal(validPdf.inspected.mime, "application/pdf");

  // Preservação de PNG RGBA com transparência e dimensões
  const transparentPng = createRealRgbaPng(64, 48);
  const inspectedPng = inspectBinaryMagicBytes(transparentPng);
  assert.ok(inspectedPng);
  assert.equal(inspectedPng.mime, "image/png");
  assert.equal(inspectedPng.width, 64);
  assert.equal(inspectedPng.height, 48);
  assert.equal(inspectedPng.hasAlpha, true, "Canal alfa RGBA do PNG deve ser detectado");
  assert.equal(inspectedPng.preservesAlpha, true, "Transparência PNG deve ser preservada sem achatamento");

  // Signed Direct Upload (>4.5MB suportado até 25MB) + autorização + confirmação
  const custACaller = { kind: "customer" as const, uid: "supa_cust_a", linkedUids: ["fb_legacy_cust_a"] };
  const custBCaller = { kind: "customer" as const, uid: "supa_cust_b" };

  const expectStorageError = (code: string) => (err: unknown) =>
    err instanceof StorageSecurityError && err.code === code;

  // Cliente A não pode gerar Signed Upload para pasta do Cliente B nem para catálogo público
  await assert.rejects(
    () =>
      createSignedUploadIntent(
        {
          bucketId: "private-personalization",
          objectPath: "customers/supa_cust_b/invasao.png",
          declaredMime: "image/png",
          expectedSizeBytes: 8 * 1024 * 1024,
        },
        custACaller
      ),
    expectStorageError("FORBIDDEN_PERSONALIZATION_PATH")
  );
  await assert.rejects(
    () =>
      createSignedUploadIntent(
        {
          bucketId: "public-catalog",
          objectPath: "products/hack.png",
          declaredMime: "image/png",
          expectedSizeBytes: 1024,
        },
        custACaller
      ),
    expectStorageError("FORBIDDEN_CATALOG_UPLOAD")
  );

  const intent = await createSignedUploadIntent(
    {
      bucketId: "private-personalization",
      objectPath: "customers/fb_legacy_cust_a/arte_transparente.png",
      declaredMime: "image/png",
      expectedSizeBytes: 4 * 1024 * 1024, // Limite padronizado Etapa 08C: 5 MB
    },
    custACaller
  );
  assert.equal(intent.mode, "isolated-local");
  assert.equal(intent.maxBytes, 5 * 1024 * 1024);

  // Confirmação rejeita se outro cliente tentar confirmar o token
  await assert.rejects(
    () =>
      confirmSignedUploadIntent({
        confirmToken: intent.confirmToken,
        buffer: transparentPng,
        caller: custBCaller,
      }),
    expectStorageError("UPLOAD_OWNER_MISMATCH")
  );

  // Confirmação rejeita arquivo adulterado (magic bytes SVG) enviado na Signed URL
  await assert.rejects(
    () =>
      confirmSignedUploadIntent({
        confirmToken: intent.confirmToken,
        buffer: fakeSvgAsPng,
        caller: custACaller,
      }),
    expectStorageError("INVALID_MAGIC_BYTES")
  );

  // Confirmação válida pelo titular preserva transparência PNG e não expõe URL pública
  const confirmed = await confirmSignedUploadIntent({
    confirmToken: intent.confirmToken,
    buffer: transparentPng,
    caller: custACaller,
  });
  assert.equal(confirmed.publicUrl, null);
  assert.equal(confirmed.requiresSignedUrl, true);
  assert.equal(confirmed.metadata.hasAlpha, true);
  assert.equal(confirmed.metadata.sha256, inspectedPng.sha256);

  // Token consumido não pode ser reutilizado (replay protection)
  await assert.rejects(
    () =>
      confirmSignedUploadIntent({
        confirmToken: intent.confirmToken,
        buffer: transparentPng,
        caller: custACaller,
      }),
    expectStorageError("UPLOAD_ALREADY_CONFIRMED")
  );

  // Signed Download URL para arquivo privado: bloqueado para anônimo, Cliente B e PRODUCAO em documentos
  await assert.rejects(
    () =>
      createSignedDownloadUrl({
        bucketId: "private-personalization",
        objectPath: "customers/fb_legacy_cust_a/arte_transparente.png",
        caller: { kind: "anonymous" },
      }),
    expectStorageError("PRIVATE_OBJECT_AUTH_REQUIRED")
  );
  await assert.rejects(
    () =>
      createSignedDownloadUrl({
        bucketId: "private-personalization",
        objectPath: "customers/fb_legacy_cust_a/arte_transparente.png",
        caller: custBCaller,
      }),
    expectStorageError("FORBIDDEN_PERSONALIZATION_READ")
  );
  await assert.rejects(
    () =>
      createSignedDownloadUrl({
        bucketId: "private-documents",
        objectPath: "receipts/comprovante.pdf",
        caller: { kind: "staff", uid: "uid_staff_prod", staffRole: "PRODUCAO" },
      }),
    expectStorageError("FORBIDDEN_DOCUMENT_READ")
  );

  const ownerSignedUrl = await createSignedDownloadUrl({
    bucketId: "private-personalization",
    objectPath: "customers/fb_legacy_cust_a/arte_transparente.png",
    caller: custACaller,
  });
  assert.equal(ownerSignedUrl.isPublicBucket, false);
  assert.ok(ownerSignedUrl.signedUrl.includes("/api/storage/private-object?token="));

  const financeDocUrl = await createSignedDownloadUrl({
    bucketId: "private-documents",
    objectPath: "receipts/comprovante.pdf",
    caller: { kind: "staff", uid: "uid_staff_fin", staffRole: "FINANCEIRO" },
  });
  assert.equal(financeDocUrl.isPublicBucket, false);

  pass("Supabase Storage: 4 buckets, traversal, magic bytes, PNG alpha preservado e Signed URLs validados");

  await pglite.close();
  console.log(`\nSUCESSO: ${passed}/${passed} verificações da Etapa 05B concluídas no ambiente isolado.`);
}

main().catch((err) => {
  console.error("FALHA NA SUÍTE DE TESTES ETAPA 05B:", err);
  process.exit(1);
});
