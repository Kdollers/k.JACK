'use strict';
/**
 * Versioned, transactional schema migrations.
 *
 * Each migration runs once, inside a transaction, and is recorded in
 * schema_migrations. Migrations must only ADD structure or make safe, documented
 * data changes; they never delete business records.
 */
const { legacyHash } = require('./passwords');

function columnExists(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function addColumn(db, table, column, definition) {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Migrations are listed in ascending version order. The runner records each
 * applied version in `schema_migrations` and skips the ones already present, so
 * a database that skipped a version is still brought up to date; ordering only
 * affects the sequence in which pending migrations run. Every migration must
 * remain ADDITIVE (new tables/columns/indexes or documented data backfills):
 * accounting data is never dropped or rewritten in place.
 */
const MIGRATIONS = [
  {
    version: 1,
    name: 'authentication: sessions, password metadata, lockout',
    up(db) {
      addColumn(db, 'users', 'password_algo', "TEXT NOT NULL DEFAULT 'sha256-legacy'");
      addColumn(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'users', 'failed_login_count', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'users', 'locked_until', 'TEXT');
      addColumn(db, 'users', 'last_login_at', 'TEXT');
      db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,               -- SHA-256 of the bearer token; the token itself is never stored
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          company_id TEXT,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          idle_expires_at TEXT NOT NULL,
          absolute_expires_at TEXT NOT NULL,
          revoked_at TEXT,
          ip TEXT,
          user_agent TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      `);
      // Accounts still using the legacy hash must choose a new password at next login.
      // Their existing hashes remain valid for that one login so nobody is locked out.
      db.prepare(`UPDATE users SET must_change_password = 1 WHERE password_hash NOT LIKE 'scrypt$%'`).run();
    }
  },
  {
    version: 2,
    name: 'operations: stores, transfers, goods receipts, cash sessions, multi-currency, count workflow, FIFO layers',
    up(db) {
      // ---------------- new tables (idempotent, additive only) ----------------
      db.exec(`
        CREATE TABLE IF NOT EXISTS warehouses (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          address TEXT,
          is_default INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, code)
        );

        CREATE TABLE IF NOT EXISTS stock_levels (
          product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
          quantity REAL NOT NULL DEFAULT 0,
          updated_at TEXT DEFAULT (datetime('now')),
          PRIMARY KEY (product_id, warehouse_id)
        );

        CREATE TABLE IF NOT EXISTS stock_transfers (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          transfer_number TEXT NOT NULL,
          date TEXT NOT NULL,
          from_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
          to_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
          status TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT, DISPATCHED, COMPLETED, CANCELLED
          total_quantity REAL NOT NULL DEFAULT 0,
          received_quantity REAL NOT NULL DEFAULT 0,
          notes TEXT,
          dispatched_by TEXT,
          dispatched_at TEXT,
          completed_by TEXT,
          completed_at TEXT,
          created_by TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, transfer_number)
        );

        CREATE TABLE IF NOT EXISTS stock_transfer_lines (
          id TEXT PRIMARY KEY,
          transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          quantity REAL NOT NULL,
          received_quantity REAL NOT NULL DEFAULT 0,
          unit_cost REAL NOT NULL DEFAULT 0,
          notes TEXT
        );

        CREATE TABLE IF NOT EXISTS goods_receipts (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          receipt_number TEXT NOT NULL,
          purchase_order_id TEXT REFERENCES purchase_orders(id),
          supplier_id TEXT NOT NULL REFERENCES suppliers(id),
          warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
          date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT, POSTED
          total_quantity REAL NOT NULL DEFAULT 0,
          total_value REAL NOT NULL DEFAULT 0,
          notes TEXT,
          journal_entry_id TEXT REFERENCES journal_entries(id),
          created_by TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, receipt_number)
        );

        CREATE TABLE IF NOT EXISTS goods_receipt_lines (
          id TEXT PRIMARY KEY,
          receipt_id TEXT NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
          po_line_id TEXT REFERENCES purchase_order_lines(id),
          product_id TEXT NOT NULL REFERENCES products(id),
          quantity_received REAL NOT NULL,
          unit_cost REAL NOT NULL DEFAULT 0,
          line_total REAL NOT NULL DEFAULT 0,
          notes TEXT
        );

        CREATE TABLE IF NOT EXISTS currencies (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          symbol TEXT NOT NULL DEFAULT '',
          decimals INTEGER NOT NULL DEFAULT 2,
          is_base INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, code)
        );

        CREATE TABLE IF NOT EXISTS exchange_rates (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          from_code TEXT NOT NULL,
          to_code TEXT NOT NULL,
          rate REAL NOT NULL,
          effective_date TEXT NOT NULL,
          notes TEXT,
          created_by TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, from_code, to_code, effective_date)
        );

        CREATE TABLE IF NOT EXISTS cash_sessions (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          session_number TEXT NOT NULL,
          bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
          opened_by TEXT,
          opened_at TEXT,
          opening_amount REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN, CLOSED, APPROVED
          closed_by TEXT,
          closed_at TEXT,
          expected_amount REAL,
          counted_amount REAL,
          variance_amount REAL,
          explanation TEXT,
          approved_by TEXT,
          approved_at TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, session_number)
        );

        CREATE TABLE IF NOT EXISTS cash_count_lines (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES cash_sessions(id) ON DELETE CASCADE,
          count_phase TEXT NOT NULL DEFAULT 'OPENING', -- OPENING, CLOSING
          denomination TEXT NOT NULL,
          unit_value REAL NOT NULL,
          quantity INTEGER NOT NULL DEFAULT 0,
          subtotal REAL NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS fifo_stock_layers (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          warehouse_id TEXT REFERENCES warehouses(id),
          quantity_remaining REAL NOT NULL DEFAULT 0,
          unit_cost REAL NOT NULL DEFAULT 0,
          received_date TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'OPENING', -- OPENING, PURCHASE_INVOICE, GOODS_RECEIPT, SALES_RETURN, COUNT_VARIANCE
          source_id TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_fifo_layers_product ON fifo_stock_layers(company_id, product_id, received_date);
        CREATE INDEX IF NOT EXISTS idx_stock_levels_wh ON stock_levels(warehouse_id);
        CREATE INDEX IF NOT EXISTS idx_transfers_company ON stock_transfers(company_id, status);
        CREATE INDEX IF NOT EXISTS idx_cash_sessions_company ON cash_sessions(company_id, status);
      `);

      // ---------------- additive columns on existing tables ----------------
      addColumn(db, 'companies', 'require_goods_receipt', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'customers', 'is_walk_in', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'physical_inventory_counts', 'warehouse_id', 'TEXT REFERENCES warehouses(id)');
      addColumn(db, 'physical_inventory_counts', 'submitted_by', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'submitted_at', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'reviewed_by', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'reviewed_at', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'approved_by', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'approved_at', 'TEXT');
      addColumn(db, 'physical_inventory_counts', 'rejection_reason', 'TEXT');
      addColumn(db, 'physical_inventory_lines', 'variance_reason', 'TEXT');
      addColumn(db, 'inventory_movements', 'warehouse_id', 'TEXT REFERENCES warehouses(id)');
      addColumn(db, 'sales_invoices', 'walk_in', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'sales_invoices', 'warehouse_id', 'TEXT REFERENCES warehouses(id)');
      addColumn(db, 'sales_invoices', 'currency_code', 'TEXT');
      addColumn(db, 'sales_invoices', 'exchange_rate', 'REAL NOT NULL DEFAULT 1');
      addColumn(db, 'sales_invoices', 'foreign_total', 'REAL');
      addColumn(db, 'purchase_invoices', 'goods_receipt_id', 'TEXT REFERENCES goods_receipts(id)');
      addColumn(db, 'purchase_invoices', 'currency_code', 'TEXT');
      addColumn(db, 'purchase_invoices', 'exchange_rate', 'REAL NOT NULL DEFAULT 1');
      addColumn(db, 'purchase_invoices', 'foreign_total', 'REAL');
      addColumn(db, 'purchase_order_lines', 'received_qty', 'REAL NOT NULL DEFAULT 0');
      addColumn(db, 'payments', 'currency_code', 'TEXT');
      addColumn(db, 'payments', 'exchange_rate', 'REAL NOT NULL DEFAULT 1');
      addColumn(db, 'payments', 'foreign_amount', 'REAL');
      addColumn(db, 'payments', 'status', "TEXT NOT NULL DEFAULT 'POSTED'");
      addColumn(db, 'payments', 'reversal_of_payment_id', 'TEXT');
      addColumn(db, 'payments', 'reversed_by_payment_id', 'TEXT');
      addColumn(db, 'payments', 'credit_note_id', 'TEXT REFERENCES credit_notes(id)');

      // ---------------- safe backfill (never deletes or rewrites business data) ----------------
      const companies = db.prepare('SELECT id, currency_code, currency_symbol, currency_decimals FROM companies').all();
      const insertWarehouse = db.prepare(`
        INSERT OR IGNORE INTO warehouses (id, company_id, code, name, is_default, active, created_at)
        VALUES (?, ?, 'WH-MAIN', 'Main Store', 1, 1, datetime('now'))
      `);
      const insertCurrency = db.prepare(`
        INSERT OR IGNORE INTO currencies (id, company_id, code, name, symbol, decimals, is_base, active)
        VALUES (?, ?, ?, ?, ?, ?, 1, 1)
      `);
      const insertGrni = db.prepare(`
        INSERT OR IGNORE INTO accounts (id, company_id, code, name, type, subtype, normal_balance, is_system, active)
        VALUES (?, ?, '2120', 'Goods Received Not Invoiced (GRNI)', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', 1, 1)
      `);
      const insertWalkIn = db.prepare(`
        INSERT OR IGNORE INTO customers (id, company_id, code, name, is_walk_in, credit_limit, payment_terms, opening_balance, current_balance, active, created_at)
        VALUES (?, ?, 'WALK-IN', 'Walk-in Customer', 1, 0, 'IMMEDIATE', 0, 0, 1, datetime('now'))
      `);
      for (const c of companies) {
        const whId = `wh-main-${c.id}`;
        insertWarehouse.run(whId, c.id);
        insertCurrency.run(
          `cur-${c.id}-${c.currency_code || 'USD'}`, c.id,
          c.currency_code || 'USD', c.currency_code || 'USD',
          c.currency_symbol || '$', c.currency_decimals == null ? 2 : c.currency_decimals
        );
        insertGrni.run(`acc-2120-${c.id}`, c.id);
        insertWalkIn.run(`cust-walkin-${c.id}`, c.id);

        // Per-store stock starts as a mirror of the existing company-wide stock.
        db.prepare(`
          INSERT OR IGNORE INTO stock_levels (product_id, warehouse_id, quantity, updated_at)
          SELECT id, ?, COALESCE(current_stock, 0), datetime('now')
          FROM products WHERE company_id = ?
        `).run(whId, c.id);

        // Existing documents get the default warehouse / base currency where the new
        // columns are still NULL. Historic amounts are never recalculated.
        db.prepare(`UPDATE physical_inventory_counts SET warehouse_id = ? WHERE company_id = ? AND warehouse_id IS NULL`).run(whId, c.id);
        db.prepare(`UPDATE sales_invoices SET warehouse_id = ?, currency_code = ?, exchange_rate = 1 WHERE company_id = ? AND warehouse_id IS NULL`).run(whId, c.currency_code || 'USD', c.id);
        db.prepare(`UPDATE purchase_invoices SET currency_code = ?, exchange_rate = 1 WHERE company_id = ? AND currency_code IS NULL`).run(c.currency_code || 'USD', c.id);
        db.prepare(`UPDATE payments SET currency_code = ?, exchange_rate = 1 WHERE company_id = ? AND currency_code IS NULL`).run(c.currency_code || 'USD', c.id);

        // One opening FIFO layer per product so FIFO costing starts from the current state.
        db.prepare(`
          INSERT OR IGNORE INTO fifo_stock_layers (id, company_id, product_id, warehouse_id, quantity_remaining, unit_cost, received_date, source_type, source_id, created_at)
          SELECT 'fifo-open-' || p.id, p.company_id, p.id, ?, MAX(0, COALESCE(p.current_stock, 0)), COALESCE(p.cost_price, 0), date('now'), 'OPENING', p.id, datetime('now')
          FROM products p WHERE p.company_id = ? AND p.type = 'GOODS'
        `).run(whId, c.id);
      }
    }
  },
  {
    version: 3,
    name: 'fx: settlement gain/loss accounts (4800/5900)',
    up(db) {
      const companies = db.prepare('SELECT id FROM companies').all();
      const insert = db.prepare(`
        INSERT INTO accounts (id, company_id, code, name, type, subtype, normal_balance, is_system, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)
      `);
      const has = db.prepare('SELECT id FROM accounts WHERE company_id = ? AND code = ?');
      for (const c of companies) {
        if (!has.get(c.id, '4800')) insert.run(`acc-4800-${c.id}`, c.id, '4800', 'Foreign Exchange Gain', 'REVENUE', 'OTHER_REVENUE', 'CREDIT');
        if (!has.get(c.id, '5900')) insert.run(`acc-5900-${c.id}`, c.id, '5900', 'Foreign Exchange Loss', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT');
      }
    }
  },
  {
    version: 4,
    name: 'fx: period-end revaluation (accounts 4810/5910, booked rates, history)',
    up(db) {
      // Unrealized gain/loss accounts for period-end revaluation.
      const companies = db.prepare('SELECT id FROM companies').all();
      const insert = db.prepare(`
        INSERT INTO accounts (id, company_id, code, name, type, subtype, normal_balance, is_system, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)
      `);
      const has = db.prepare('SELECT id FROM accounts WHERE company_id = ? AND code = ?');
      for (const c of companies) {
        if (!has.get(c.id, '4810')) insert.run(`acc-4810-${c.id}`, c.id, '4810', 'Unrealized FX Gain', 'REVENUE', 'OTHER_REVENUE', 'CREDIT');
        if (!has.get(c.id, '5910')) insert.run(`acc-5910-${c.id}`, c.id, '5910', 'Unrealized FX Loss', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT');
      }

      // Original booking rate is preserved forever; exchange_rate becomes the
      // current book rate and is advanced by each revaluation.
      addColumn(db, 'sales_invoices', 'booked_exchange_rate', 'REAL');
      addColumn(db, 'purchase_invoices', 'booked_exchange_rate', 'REAL');
      db.exec(`UPDATE sales_invoices SET booked_exchange_rate = exchange_rate WHERE booked_exchange_rate IS NULL AND exchange_rate IS NOT NULL`);
      db.exec(`UPDATE purchase_invoices SET booked_exchange_rate = exchange_rate WHERE booked_exchange_rate IS NULL AND exchange_rate IS NOT NULL`);

      db.exec(`
        CREATE TABLE IF NOT EXISTS fx_revaluations (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          revaluation_number TEXT NOT NULL,
          revaluation_date TEXT NOT NULL,
          documents_count INTEGER NOT NULL DEFAULT 0,
          total_gain REAL NOT NULL DEFAULT 0,
          total_loss REAL NOT NULL DEFAULT 0,
          notes TEXT,
          journal_entry_id TEXT REFERENCES journal_entries(id),
          created_by TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          UNIQUE(company_id, revaluation_date)
        );

        CREATE TABLE IF NOT EXISTS fx_revaluation_lines (
          id TEXT PRIMARY KEY,
          revaluation_id TEXT NOT NULL REFERENCES fx_revaluations(id) ON DELETE CASCADE,
          document_type TEXT NOT NULL,
          document_id TEXT NOT NULL,
          document_number TEXT,
          currency_code TEXT NOT NULL,
          previous_rate REAL NOT NULL,
          new_rate REAL NOT NULL,
          previous_base_balance REAL NOT NULL,
          new_base_balance REAL NOT NULL,
          difference REAL NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_fx_revaluation_lines_reval ON fx_revaluation_lines(revaluation_id);
      `);
    }
  },
  {
    version: 5,
    name: 'messenger: internal conversations, delivery and read receipts',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          sender_id TEXT NOT NULL REFERENCES users(id),
          recipient_id TEXT NOT NULL REFERENCES users(id),
          body TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          delivered_at TEXT,
          read_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_messages_company_sender ON messages(company_id, sender_id);
        CREATE INDEX IF NOT EXISTS idx_messages_company_recipient ON messages(company_id, recipient_id);
        CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(company_id, sender_id, recipient_id, created_at);
      `);
    }
  },
  {
    version: 6,
    name: 'access point: per-user application access, permission grants and revocations, configuration events',
    up(db) {
      // JENESIS Settings & Access Point decides, per user, which of the four
      // applications they may open and which permissions they hold beyond
      // their role. Both are stored here — in the shared database — so there
      // is exactly one copy of the truth and no application keeps its own.
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_app_access (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          app_id TEXT NOT NULL,
          allowed INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT,
          updated_by TEXT,
          UNIQUE(company_id, user_id, app_id)
        );

        CREATE TABLE IF NOT EXISTS user_permissions (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id),
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          permission TEXT NOT NULL,
          effect TEXT NOT NULL,           -- 'grant' adds to the role, 'revoke' takes away
          updated_at TEXT,
          updated_by TEXT,
          UNIQUE(company_id, user_id, permission)
        );

        -- Every configuration change gets a number. A window that is already
        -- open compares the number it last saw with this one and re-reads what
        -- it needs, so a permission changed in Settings & Access Point takes
        -- effect in a Seller window that is already signed in.
        CREATE TABLE IF NOT EXISTS config_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          changed_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_user_app_access_user ON user_app_access(company_id, user_id);
        CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions(company_id, user_id);
        CREATE INDEX IF NOT EXISTS idx_config_events_company ON config_events(company_id, id);
      `);
    }
  },
  {
    version: 7,
    name: 'printing profiles: independent Seller and Accounting & Business printing configurations',
    up(db) {
      // Independent printing profiles configured in JENESIS Settings & Access
      // Point. Seller ('seller') and Accounting & Business ('admin') each own
      // their own row, so editing one profile can never overwrite the other
      // and saved layouts/printers survive application and service restarts.
      db.exec(`
        CREATE TABLE IF NOT EXISTS printing_profiles (
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL,
          layout_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT,
          PRIMARY KEY (company_id, profile_id)
        );

        CREATE INDEX IF NOT EXISTS idx_printing_profiles_company ON printing_profiles(company_id);
      `);
    }
  },
  {
    version: 8,
    name: 'advanced printing: independent company logos and customizable document templates',
    up(db) {
      // Independent company logos and customizable document templates for
      // JENESIS Seller (sales_receipt, sales_invoice, payment_receipt) and
      // JENESIS Accounting & Business (purchase_bill, accounting_report,
      // financial_statement). Purely additive DDL: never alters existing
      // accounting, inventory, or printing_profiles records.
      db.exec(`
        CREATE TABLE IF NOT EXISTS printing_logos (
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          filename TEXT NOT NULL DEFAULT '',
          data_url TEXT NOT NULL,
          byte_size INTEGER NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT,
          PRIMARY KEY (company_id, profile_id)
        );

        CREATE INDEX IF NOT EXISTS idx_printing_logos_company ON printing_logos(company_id);

        CREATE TABLE IF NOT EXISTS document_templates (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL,
          document_type TEXT NOT NULL,
          name TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          is_builtin INTEGER NOT NULL DEFAULT 0,
          config_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_document_templates_lookup
          ON document_templates(company_id, profile_id, document_type);
      `);
    }
  },
  {
    version: 9,
    name: 'company management: lifecycle status, registration metadata, archiving and deactivation audit columns',
    up(db) {
      // Purely additive columns on companies so existing company records and
      // historical accounting data remain untouched. Every pre-existing
      // company defaults to status = 'ACTIVE'.
      addColumn(db, 'companies', 'registration_number', 'TEXT');
      addColumn(db, 'companies', 'country', 'TEXT');
      addColumn(db, 'companies', 'status', "TEXT NOT NULL DEFAULT 'ACTIVE'");
      addColumn(db, 'companies', 'deactivated_at', 'TEXT');
      addColumn(db, 'companies', 'deactivated_by', 'TEXT');
      addColumn(db, 'companies', 'archived_at', 'TEXT');
      addColumn(db, 'companies', 'archived_by', 'TEXT');
      db.exec(`
        UPDATE companies SET status = 'ACTIVE' WHERE status IS NULL OR TRIM(status) = '';
        CREATE INDEX IF NOT EXISTS idx_companies_status ON companies(status);
      `);
    }
  },
  {
    version: 10,
    name: 'currency management: formatting options, exchange-rate source/lifecycle, foreign-currency journals',
    up(db) {
      // Purely additive columns — never rewrites historical transactions,
      // balances, posted journal entries, or existing company records.
      addColumn(db, 'currencies', 'symbol_placement', "TEXT DEFAULT 'AUTO'");
      addColumn(db, 'currencies', 'thousands_separator', "TEXT DEFAULT ','");
      addColumn(db, 'currencies', 'decimal_separator', "TEXT DEFAULT '.'");

      addColumn(db, 'exchange_rates', 'source', 'TEXT');
      addColumn(db, 'exchange_rates', 'active', 'INTEGER DEFAULT 1');
      addColumn(db, 'exchange_rates', 'deactivated_at', 'TEXT');
      addColumn(db, 'exchange_rates', 'deactivated_by', 'TEXT');
      addColumn(db, 'exchange_rates', 'updated_at', 'TEXT');

      addColumn(db, 'journal_entries', 'currency_code', 'TEXT');
      addColumn(db, 'journal_entries', 'exchange_rate', 'REAL DEFAULT 1');
      addColumn(db, 'journal_entries', 'foreign_total', 'REAL');

      addColumn(db, 'journal_entry_lines', 'foreign_debit', 'REAL DEFAULT 0');
      addColumn(db, 'journal_entry_lines', 'foreign_credit', 'REAL DEFAULT 0');

      db.exec(`
        UPDATE exchange_rates SET active = 1 WHERE active IS NULL;
        CREATE INDEX IF NOT EXISTS idx_exchange_rates_lookup
          ON exchange_rates(company_id, from_code, to_code, active, effective_date DESC);
      `);
    }
  }
];

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  const appliedNow = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(m.version, m.name, new Date().toISOString());
    })();
    appliedNow.push(m.version);
  }
  return appliedNow;
}

module.exports = { runMigrations, MIGRATIONS, legacyHash };
