require('dotenv').config();
const express = require('express');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

const MINUTE_STATUSES = [
  '10 min', '15 min', '20 min', '25 min', '30 min',
  '35 min', '40 min', '45 min', '50 min', '55 min', '60 min'
];
const ALLOWED_ORDER_STATUSES = [
  'New', 'Confirmed', 'Delivering', 'Completed', 'Cancelled',
  ...MINUTE_STATUSES
];

if (!process.env.DATABASE_URL) {
  console.error('❌ Missing DATABASE_URL environment variable (Neon PostgreSQL).');
  process.exit(1);
}

const isLocalDb =
  process.env.DATABASE_URL.includes('localhost') ||
  process.env.DATABASE_URL.includes('127.0.0.1');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocalDb ? false : { rejectUnauthorized: false }
});

pool.on('error', (err) => {
  console.error('Unexpected Neon PG pool error:', err);
});

async function processPendingSchedules() {
  try {
    const result = await pool.query(
      `SELECT * FROM scheduled_messages WHERE status = 'Pending' AND schedule_time <= NOW()`
    );

    const pendingTasks = result.rows;
    if (pendingTasks.length === 0) return { count: 0, success: 0 };

    let successCount = 0;
    for (const item of pendingTasks) {
      try {
        await pool.query("UPDATE scheduled_messages SET status = 'Sent' WHERE id = $1", [item.id]);
        successCount++;
      } catch (err) {
        console.error(`❌ [Schedule Error ID ${item.id}]:`, err.message);
        await pool.query("UPDATE scheduled_messages SET status = $1 WHERE id = $2", [
          `Failed: ${err.message}`,
          item.id
        ]);
      }
    }
    return { count: pendingTasks.length, success: successCount };
  } catch (err) {
    console.error('❌ [processPendingSchedules Error]:', err.message);
    return { count: 0, success: 0, error: err.message };
  }
}

app.get('/api/run-cron', async (req, res) => {
  try {
    const nowUTC = new Date();
    const localTimeStr = nowUTC.toLocaleString('en-GB', { timeZone: 'Asia/Phnom_Penh' });

    console.log(`⏰ [Cron Triggered] Server UTC Time: ${nowUTC.toISOString()}`);
    console.log(`🇰🇭 [Cron Triggered] Local (Phnom Penh) Time: ${localTimeStr}`);

    const result = await processPendingSchedules();

    res.json({
      success: true,
      processedCount: result ? result.count : 0,
      successCount: result ? result.success : 0
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.use(express.json({ limit: '12mb' }));

app.get('/sw.js', (req, res) => {
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  return res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

app.get('/mobile', (req, res) => {
  return res.sendFile(path.join(__dirname, 'public', 'mobile.html'));
});

app.get('/', (req, res) => {
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  const isMobile = /android|iphone|ipad|ipod|mobile|opera mini|iemobile/i.test(ua);
  if (isMobile) {
    return res.sendFile(path.join(__dirname, 'public', 'mobile.html'));
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

const SEED_PRODUCTS = [
  {
    name: 'កាសស្តាប់ត្រចៀក Bluetooth',
    category: 'អេឡិចត្រូនិក (Electronics)',
    cost_price: 11.00,
    price: 18.00,
    wholesale_price: 15.00,
    wholesale_min_qty: 5,
    stock_qty: 25,
    low_stock_alert: 5,
    image_url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=500&q=80'
  },
  {
    name: 'នាឡិកាដៃ Smart Watch',
    category: 'អេឡិចត្រូនិក (Electronics)',
    cost_price: 20.00,
    price: 32.00,
    wholesale_price: 27.00,
    wholesale_min_qty: 5,
    stock_qty: 20,
    low_stock_alert: 5,
    image_url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=500&q=80'
  },
  {
    name: 'កាបូបស្ពាយ Travel Bag',
    category: 'សម្លៀកបំពាក់ & កាបូប (Fashion & Bags)',
    cost_price: 15.00,
    price: 24.50,
    wholesale_price: 20.00,
    wholesale_min_qty: 5,
    stock_qty: 18,
    low_stock_alert: 5,
    image_url: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=500&q=80'
  },
  {
    name: 'កែវទឹករក្សាកម្ដៅ Tumbler',
    category: 'ប្រើប្រាស់ប្រចាំថ្ងៃ (Lifestyle)',
    cost_price: 7.00,
    price: 12.00,
    wholesale_price: 9.50,
    wholesale_min_qty: 6,
    stock_qty: 30,
    low_stock_alert: 6,
    image_url: 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=500&q=80'
  }
];

function normalizeProductRow(r) {
  const retail = Number(r.price || 0);
  const cost =
    r.cost_price !== null && r.cost_price !== undefined && Number.isFinite(Number(r.cost_price))
      ? Number(r.cost_price)
      : 0;
  const wholesale =
    r.wholesale_price !== null && r.wholesale_price !== undefined
      ? Number(r.wholesale_price)
      : Number((retail * 0.85).toFixed(2));
  const wholesaleMinQty =
    r.wholesale_min_qty !== null && r.wholesale_min_qty !== undefined
      ? Math.max(1, parseInt(r.wholesale_min_qty, 10) || 5)
      : 5;
  const stockQty =
    r.stock_qty !== null && r.stock_qty !== undefined
      ? Math.max(0, parseInt(r.stock_qty, 10) || 0)
      : 20;
  const lowStockAlert =
    r.low_stock_alert !== null && r.low_stock_alert !== undefined
      ? Math.max(0, parseInt(r.low_stock_alert, 10) || 5)
      : 5;

  return {
    ...r,
    cost_price: cost,
    price: retail,
    wholesale_price: wholesale,
    wholesale_min_qty: wholesaleMinQty,
    stock_qty: stockQty,
    low_stock_alert: lowStockAlert
  };
}

async function ensureCategoryRecord(name, imageUrl = '') {
  const cleanName = String(name || '').trim();
  if (!cleanName) return null;
  const cleanImg = String(imageUrl || '').trim();

  await pool.query(
    `INSERT INTO shop_categories (name, image_url)
     VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE
       SET image_url = CASE
         WHEN (shop_categories.image_url IS NULL OR shop_categories.image_url = '') AND EXCLUDED.image_url <> ''
         THEN EXCLUDED.image_url
         ELSE shop_categories.image_url
       END`,
    [cleanName, cleanImg]
  );

  const res = await pool.query('SELECT * FROM shop_categories WHERE name = $1 LIMIT 1', [cleanName]);
  return res.rows[0] || null;
}

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(120) UNIQUE NOT NULL,
      image_url TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE shop_categories
      ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_products (
      id SERIAL PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(120) NOT NULL DEFAULT 'ប្រើប្រាស់ប្រចាំថ្ងៃ (Lifestyle)',
      cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      wholesale_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      wholesale_min_qty INTEGER NOT NULL DEFAULT 5,
      stock_qty INTEGER NOT NULL DEFAULT 20,
      low_stock_alert INTEGER NOT NULL DEFAULT 5,
      image_url TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE shop_products
      ADD COLUMN IF NOT EXISTS cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS wholesale_min_qty INTEGER NOT NULL DEFAULT 5,
      ADD COLUMN IF NOT EXISTS stock_qty INTEGER NOT NULL DEFAULT 20,
      ADD COLUMN IF NOT EXISTS low_stock_alert INTEGER NOT NULL DEFAULT 5;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_orders (
      id SERIAL PRIMARY KEY,
      order_code VARCHAR(30) UNIQUE NOT NULL,
      customer_name VARCHAR(120) NOT NULL,
      phone VARCHAR(40) NOT NULL,
      address_text TEXT DEFAULT '',
      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,
      accuracy_m DOUBLE PRECISION,
      google_maps_url TEXT DEFAULT '',
      customer_photo_url TEXT DEFAULT '',
      account_name VARCHAR(60) NOT NULL DEFAULT 'Cash',
      items_json JSONB NOT NULL,
      total_cost_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
      total_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'New',
      status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE shop_orders
      ADD COLUMN IF NOT EXISTS customer_photo_url TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS account_name VARCHAR(60) NOT NULL DEFAULT 'Cash',
      ADD COLUMN IF NOT EXISTS total_cost_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_expenses (
      id SERIAL PRIMARY KEY,
      expense_date VARCHAR(20) NOT NULL,
      category VARCHAR(100) NOT NULL DEFAULT 'ផ្សេងៗ / Other',
      account_name VARCHAR(60) NOT NULL DEFAULT 'Cash',
      title VARCHAR(180) NOT NULL,
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      currency VARCHAR(10) NOT NULL DEFAULT 'USD',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE shop_expenses
      ADD COLUMN IF NOT EXISTS category VARCHAR(100) NOT NULL DEFAULT 'ផ្សេងៗ / Other',
      ADD COLUMN IF NOT EXISTS account_name VARCHAR(60) NOT NULL DEFAULT 'Cash';
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_stock_movements (
      id SERIAL PRIMARY KEY,
      product_id INTEGER,
      product_name VARCHAR(160) NOT NULL,
      movement_type VARCHAR(20) NOT NULL DEFAULT 'IN',
      qty INTEGER NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      remaining_stock INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM shop_products');
  if (countRes.rows[0].cnt === 0) {
    for (const p of SEED_PRODUCTS) {
      await pool.query(
        `INSERT INTO shop_products
          (name, category, cost_price, price, wholesale_price, wholesale_min_qty, stock_qty, low_stock_alert, image_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          p.name,
          p.category,
          p.cost_price,
          p.price,
          p.wholesale_price,
          p.wholesale_min_qty,
          p.stock_qty,
          p.low_stock_alert,
          p.image_url
        ]
      );
    }
  }

  // Seed categories from existing products / SEED_PRODUCTS so images persist across refreshes
  for (const p of SEED_PRODUCTS) {
    await ensureCategoryRecord(p.category, p.image_url);
  }
  const existingCatsRes = await pool.query(`
    SELECT DISTINCT category, (ARRAY_AGG(image_url ORDER BY id DESC))[1] AS image_url
    FROM shop_products
    WHERE category IS NOT NULL AND category <> ''
    GROUP BY category
  `);
  for (const row of existingCatsRes.rows) {
    await ensureCategoryRecord(row.category, row.image_url || '');
  }

  console.log('✅ Connected to Neon PostgreSQL & ensured tables exist.');
}

function formatOrderCode(id) {
  return `ORD-${String(id).padStart(5, '0')}`;
}

async function applyStockChangeInDb({ productId, productName, movementType, qty, reason }) {
  const cleanQty = Math.max(0, parseInt(qty, 10) || 0);
  if (cleanQty <= 0) return null;

  let prodRow = null;
  if (productId) {
    const res = await pool.query('SELECT * FROM shop_products WHERE id = $1', [parseInt(productId, 10)]);
    if (res.rowCount > 0) prodRow = res.rows[0];
  }
  if (!prodRow && productName) {
    const resByName = await pool.query('SELECT * FROM shop_products WHERE name = $1 LIMIT 1', [productName]);
    if (resByName.rowCount > 0) prodRow = resByName.rows[0];
  }

  const currentStock = prodRow ? Math.max(0, parseInt(prodRow.stock_qty, 10) || 0) : 0;
  const isAdd = movementType === 'IN' || movementType === 'RETURN';
  const nextStock = isAdd ? currentStock + cleanQty : Math.max(0, currentStock - cleanQty);

  if (prodRow) {
    await pool.query('UPDATE shop_products SET stock_qty = $1 WHERE id = $2', [nextStock, prodRow.id]);
  }

  const movRes = await pool.query(
    `INSERT INTO shop_stock_movements
      (product_id, product_name, movement_type, qty, reason, remaining_stock)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      prodRow ? prodRow.id : (productId ? parseInt(productId, 10) : null),
      prodRow ? prodRow.name : (productName || 'ទំនិញ'),
      movementType,
      cleanQty,
      reason || '',
      nextStock
    ]
  );

  return movRes.rows[0];
}

app.get('/api/health', async (req, res) => {
  try {
    const r = await pool.query('SELECT NOW() AS now');
    res.json({ ok: true, db: 'neon-postgres', serverTime: r.rows[0].now });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- CATEGORIES API (PERSISTED IN NEON POSTGRESQL) ---
app.get('/api/categories', async (req, res) => {
  try {
    const catsRes = await pool.query(
      'SELECT * FROM shop_categories ORDER BY sort_order ASC, id ASC'
    );
    const prodImgRes = await pool.query(`
      SELECT category, (ARRAY_AGG(image_url ORDER BY id DESC))[1] AS fallback_image_url
      FROM shop_products
      WHERE image_url IS NOT NULL AND image_url <> ''
      GROUP BY category
    `);
    const fallbackMap = new Map(
      prodImgRes.rows.map((r) => [String(r.category), String(r.fallback_image_url || '')])
    );

    const rows = catsRes.rows.map((c) => ({
      ...c,
      image_url: String(c.image_url || '').trim() || fallbackMap.get(String(c.name)) || ''
    }));

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/categories error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជី Category បានទេ' });
  }
});

app.post('/api/categories', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const imageUrl = String(req.body.image_url || '').trim();
    const sortOrder =
      req.body.sort_order !== undefined ? parseInt(req.body.sort_order, 10) || 0 : 0;

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះ Category' });
    }

    const upserted = await pool.query(
      `INSERT INTO shop_categories (name, image_url, sort_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE
         SET image_url = CASE
           WHEN EXCLUDED.image_url <> '' THEN EXCLUDED.image_url
           ELSE shop_categories.image_url
         END,
         sort_order = EXCLUDED.sort_order
       RETURNING *`,
      [name, imageUrl, sortOrder]
    );

    res.status(201).json({ success: true, data: upserted.rows[0] });
  } catch (err) {
    console.error('POST /api/categories error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចរក្សាទុក Category បានទេ' });
  }
});

app.patch('/api/categories/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }

    const existingRes = await pool.query('SELECT * FROM shop_categories WHERE id = $1', [id]);
    if (existingRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Category' });
    }
    const existing = existingRes.rows[0];

    const name =
      req.body.name !== undefined ? String(req.body.name || '').trim() : String(existing.name || '');
    const imageUrl =
      req.body.image_url !== undefined
        ? String(req.body.image_url || '').trim()
        : String(existing.image_url || '');
    const sortOrder =
      req.body.sort_order !== undefined
        ? parseInt(req.body.sort_order, 10) || 0
        : Number(existing.sort_order || 0);

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះ Category' });
    }

    const updated = await pool.query(
      `UPDATE shop_categories
       SET name = $1, image_url = $2, sort_order = $3
       WHERE id = $4
       RETURNING *`,
      [name, imageUrl, sortOrder, id]
    );

    res.json({ success: true, data: updated.rows[0] });
  } catch (err) {
    console.error('PATCH /api/categories/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែសម្រួល Category បានទេ' });
  }
});

app.patch('/api/categories/:id/image', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    const imageUrl = String(req.body.image_url || '').trim();
    const updated = await pool.query(
      'UPDATE shop_categories SET image_url = $1 WHERE id = $2 RETURNING *',
      [imageUrl, id]
    );
    if (updated.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Category' });
    }
    res.json({ success: true, data: updated.rows[0] });
  } catch (err) {
    console.error('PATCH /api/categories/:id/image error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែរូបភាព Category បានទេ' });
  }
});

app.delete('/api/categories/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    await pool.query('DELETE FROM shop_categories WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/categories/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចលុប Category បានទេ' });
  }
});

// --- PRODUCTS API ---
app.get('/api/products', async (req, res) => {
  try {
    const category = String(req.query.category || 'ALL').trim();
    const search = String(req.query.search || '').trim().toLowerCase();

    const result = await pool.query('SELECT * FROM shop_products ORDER BY id DESC');
    let rows = result.rows.map(normalizeProductRow);

    if (category && category !== 'ALL') {
      rows = rows.filter((r) => String(r.category) === category);
    }
    if (search) {
      rows = rows.filter(
        (r) =>
          String(r.name).toLowerCase().includes(search) ||
          String(r.category).toLowerCase().includes(search)
      );
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/products error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជីទំនិញបានទេ' });
  }
});

app.post('/api/products', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const category = String(req.body.category || '').trim() || 'ប្រើប្រាស់ប្រចាំថ្ងៃ (Lifestyle)';
    const costPrice =
      req.body.cost_price !== undefined && req.body.cost_price !== ''
        ? Number(req.body.cost_price)
        : 0;
    const price = Number(req.body.price);
    const wholesalePrice =
      req.body.wholesale_price !== undefined && req.body.wholesale_price !== ''
        ? Number(req.body.wholesale_price)
        : Number((price * 0.85).toFixed(2));
    const wholesaleMinQty =
      req.body.wholesale_min_qty !== undefined
        ? Math.max(1, parseInt(req.body.wholesale_min_qty, 10) || 5)
        : 5;
    const stockQty =
      req.body.stock_qty !== undefined
        ? Math.max(0, parseInt(req.body.stock_qty, 10) || 0)
        : 20;
    const lowStockAlert =
      req.body.low_stock_alert !== undefined
        ? Math.max(0, parseInt(req.body.low_stock_alert, 10) || 5)
        : 5;
    const imageUrl = String(req.body.image_url || '').trim();

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះទំនិញ' });
    }
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃដើមមិនត្រឹមត្រូវ' });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃទំនិញមិនត្រឹមត្រូវ' });
    }
    if (!Number.isFinite(wholesalePrice) || wholesalePrice < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃលក់ដុំមិនត្រឹមត្រូវ' });
    }

    const inserted = await pool.query(
      `INSERT INTO shop_products
        (name, category, cost_price, price, wholesale_price, wholesale_min_qty, stock_qty, low_stock_alert, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        name,
        category,
        Number(costPrice.toFixed(2)),
        Number(price.toFixed(2)),
        Number(wholesalePrice.toFixed(2)),
        wholesaleMinQty,
        stockQty,
        lowStockAlert,
        imageUrl
      ]
    );

    const created = normalizeProductRow(inserted.rows[0]);
    await ensureCategoryRecord(created.category, created.image_url);

    if (stockQty > 0) {
      await pool.query(
        `INSERT INTO shop_stock_movements
          (product_id, product_name, movement_type, qty, reason, remaining_stock)
         VALUES ($1, $2, 'IN', $3, $4, $5)`,
        [created.id, created.name, stockQty, 'ស្តុកដើមពេលបញ្ចូលទំនិញ', stockQty]
      );
    }

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    console.error('POST /api/products error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចបញ្ចូលទំនិញទៅ Neon បានទេ' });
  }
});

app.patch('/api/products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }

    const existingRes = await pool.query('SELECT * FROM shop_products WHERE id = $1', [id]);
    if (existingRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញទំនិញ' });
    }
    const existing = existingRes.rows[0];

    const name =
      req.body.name !== undefined ? String(req.body.name || '').trim() : String(existing.name || '');
    const category =
      req.body.category !== undefined
        ? (String(req.body.category || '').trim() || String(existing.category || ''))
        : String(existing.category || '');
    const costPrice =
      req.body.cost_price !== undefined && req.body.cost_price !== ''
        ? Number(req.body.cost_price)
        : Number(existing.cost_price ?? 0);
    const price =
      req.body.price !== undefined ? Number(req.body.price) : Number(existing.price);
    const wholesalePrice =
      req.body.wholesale_price !== undefined
        ? Number(req.body.wholesale_price)
        : Number(existing.wholesale_price ?? existing.price);
    const wholesaleMinQty =
      req.body.wholesale_min_qty !== undefined
        ? Math.max(1, parseInt(req.body.wholesale_min_qty, 10) || 5)
        : Math.max(1, parseInt(existing.wholesale_min_qty, 10) || 5);
    const stockQty =
      req.body.stock_qty !== undefined
        ? Math.max(0, parseInt(req.body.stock_qty, 10) || 0)
        : Math.max(0, parseInt(existing.stock_qty, 10) || 0);
    const lowStockAlert =
      req.body.low_stock_alert !== undefined
        ? Math.max(0, parseInt(req.body.low_stock_alert, 10) || 5)
        : Math.max(0, parseInt(existing.low_stock_alert, 10) || 5);
    const imageUrl =
      req.body.image_url !== undefined
        ? String(req.body.image_url || '').trim()
        : String(existing.image_url || '');

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះទំនិញ' });
    }
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃដើមមិនត្រឹមត្រូវ' });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃទំនិញមិនត្រឹមត្រូវ' });
    }
    if (!Number.isFinite(wholesalePrice) || wholesalePrice < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃលក់ដុំមិនត្រឹមត្រូវ' });
    }

    const updated = await pool.query(
      `UPDATE shop_products
       SET name = $1,
           category = $2,
           cost_price = $3,
           price = $4,
           wholesale_price = $5,
           wholesale_min_qty = $6,
           stock_qty = $7,
           low_stock_alert = $8,
           image_url = $9
       WHERE id = $10
       RETURNING *`,
      [
        name,
        category,
        Number(costPrice.toFixed(2)),
        Number(price.toFixed(2)),
        Number(wholesalePrice.toFixed(2)),
        wholesaleMinQty,
        stockQty,
        lowStockAlert,
        imageUrl,
        id
      ]
    );

    const normalized = normalizeProductRow(updated.rows[0]);
    await ensureCategoryRecord(normalized.category, normalized.image_url);

    res.json({ success: true, data: normalized });
  } catch (err) {
    console.error('PATCH /api/products/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែសម្រួលទំនិញបានទេ' });
  }
});

app.patch('/api/products/:id/stock', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }

    const existingRes = await pool.query('SELECT * FROM shop_products WHERE id = $1', [id]);
    if (existingRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញទំនិញ' });
    }
    const existing = existingRes.rows[0];
    const prevStock = Math.max(0, parseInt(existing.stock_qty, 10) || 0);

    const type = String(req.body.movement_type || 'IN').trim().toUpperCase();
    const deltaQty = Math.abs(parseInt(req.body.qty, 10) || 0);
    const reason = String(req.body.reason || '').trim();

    let nextStock;
    let movType = type;
    let movQty = deltaQty;

    if (req.body.stock_qty !== undefined && req.body.qty === undefined) {
      nextStock = Math.max(0, parseInt(req.body.stock_qty, 10) || 0);
      movQty = Math.abs(nextStock - prevStock);
      movType = nextStock >= prevStock ? 'IN' : 'OUT';
    } else {
      if (deltaQty <= 0) {
        return res.status(400).json({ success: false, error: 'ចំនួនស្តុកមិនត្រឹមត្រូវ' });
      }
      const isAdd = type === 'IN' || type === 'RETURN';
      if (!isAdd && prevStock < deltaQty) {
        return res.status(400).json({ success: false, error: `ស្តុកមានត្រឹមតែ ${prevStock} ឯកតា` });
      }
      nextStock = isAdd ? prevStock + deltaQty : Math.max(0, prevStock - deltaQty);
    }

    const updated = await pool.query(
      'UPDATE shop_products SET stock_qty = $1 WHERE id = $2 RETURNING *',
      [nextStock, id]
    );

    if (movQty > 0) {
      await pool.query(
        `INSERT INTO shop_stock_movements
          (product_id, product_name, movement_type, qty, reason, remaining_stock)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          existing.name,
          movType,
          movQty,
          reason || (movType === 'IN' ? 'បញ្ចូលស្តុកចូល' : 'កាត់ស្តុកចេញ'),
          nextStock
        ]
      );
    }

    res.json({ success: true, data: normalizeProductRow(updated.rows[0]) });
  } catch (err) {
    console.error('PATCH /api/products/:id/stock error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែប្រែស្តុកទំនិញបានទេ' });
  }
});

app.patch('/api/products/:id/image', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    const imageUrl = String(req.body.image_url || '').trim();
    const updated = await pool.query(
      'UPDATE shop_products SET image_url = $1 WHERE id = $2 RETURNING *',
      [imageUrl, id]
    );
    if (updated.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញទំនិញ' });
    }
    res.json({ success: true, data: normalizeProductRow(updated.rows[0]) });
  } catch (err) {
    console.error('PATCH /api/products/:id/image error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែរូបភាពទំនិញបានទេ' });
  }
});

app.delete('/api/products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    await pool.query('DELETE FROM shop_products WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/products/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចលុបទំនិញបានទេ' });
  }
});

// --- STOCK MOVEMENTS API (WITH FROM DATE - TO DATE FILTER) ---
app.get('/api/stock-movements', async (req, res) => {
  try {
    const fromDate = String(req.query.from || req.query.fromDate || '').trim();
    const toDate = String(req.query.to || req.query.toDate || '').trim();
    const isDateValid = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);

    const conditions = [];
    const params = [];

    if (isDateValid(fromDate)) {
      params.push(`${fromDate}T00:00:00+07:00`);
      conditions.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (isDateValid(toDate)) {
      params.push(`${toDate}T23:59:59.999+07:00`);
      conditions.push(`created_at <= $${params.length}::timestamptz`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM shop_stock_movements ${whereSql} ORDER BY created_at DESC, id DESC LIMIT 300`;
    const result = await pool.query(sql, params);

    const rows = result.rows.map((r) => ({
      ...r,
      type: r.movement_type || r.type || 'IN'
    }));

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/stock-movements error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញប្រវត្តិចលនាស្តុកបានទេ' });
  }
});

app.post('/api/stock-movements', async (req, res) => {
  try {
    const productId = req.body.product_id ? parseInt(req.body.product_id, 10) : null;
    const productName = String(req.body.product_name || '').trim();
    const movementType = String(req.body.movement_type || req.body.type || 'IN').trim().toUpperCase();
    const qty = Math.abs(parseInt(req.body.qty, 10) || 0);
    const reason = String(req.body.reason || '').trim();

    if (qty <= 0 || !['IN', 'OUT', 'RETURN'].includes(movementType)) {
      return res.status(400).json({ success: false, error: 'ទិន្នន័យចលនាស្តុកមិនត្រឹមត្រូវ' });
    }

    const row = await applyStockChangeInDb({
      productId,
      productName,
      movementType,
      qty,
      reason
    });

    res.status(201).json({
      success: true,
      data: row ? { ...row, type: row.movement_type } : null
    });
  } catch (err) {
    console.error('POST /api/stock-movements error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចរក្សាទុកចលនាស្តុកបានទេ' });
  }
});

// --- ORDERS & LINKED INVOICE API ---
app.get('/api/orders/latest-summary', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT COALESCE(MAX(id), 0)::int AS max_id, COUNT(*)::int AS total_count FROM shop_orders'
    );
    const row = result.rows[0] || { max_id: 0, total_count: 0 };
    res.json({
      success: true,
      max_id: Number(row.max_id || 0),
      count: Number(row.total_count || 0),
      server_now: new Date().toISOString()
    });
  } catch (err) {
    console.error('GET /api/orders/latest-summary error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញសង្ខេប Order បានទេ' });
  }
});

async function handleGetOrdersList(req, res) {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || 'ALL').trim();
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(200, parsedLimit)
      : 200;

    const result = await pool.query(
      'SELECT * FROM shop_orders ORDER BY created_at DESC, id DESC LIMIT $1',
      [limit]
    );

    const prodRes = await pool.query('SELECT id, image_url, cost_price FROM shop_products');
    const prodById = new Map(
      prodRes.rows.map((p) => [
        Number(p.id),
        { image_url: String(p.image_url || ''), cost_price: Number(p.cost_price || 0) }
      ])
    );

    let rows = result.rows.map((r) => {
      const items = Array.isArray(r.items_json)
        ? r.items_json.map((it) => {
            const dbInfo = prodById.get(Number(it.id));
            const resolvedCost =
              it.cost_price !== undefined && it.cost_price !== null && Number.isFinite(Number(it.cost_price))
                ? Number(it.cost_price)
                : (dbInfo ? Number(dbInfo.cost_price || 0) : 0);
            return {
              ...it,
              cost_price: resolvedCost,
              image_url:
                it.image_url !== undefined
                  ? it.image_url
                  : (dbInfo ? dbInfo.image_url : '')
            };
          })
        : [];
      const computedCost = items.reduce(
        (s, it) => s + Number(it.cost_price || 0) * Math.max(1, parseInt(it.qty, 10) || 1),
        0
      );
      const rawCost = Number(r.total_cost_usd);
      const baseCost = Number.isFinite(rawCost) && rawCost > 0 ? rawCost : computedCost;
      const baseSell = Number(r.total_usd || 0);

      return {
        ...r,
        account_name: r.account_name || 'Cash',
        status_updated_at: r.status_updated_at || r.created_at,
        server_now: new Date().toISOString(),
        total_cost_usd: Number(baseCost.toFixed(2)),
        total_usd: Number(baseSell.toFixed(2)),
        items_json: items
      };
    });

    if (status && status !== 'ALL') {
      rows = rows.filter((r) => String(r.status).toLowerCase() === status.toLowerCase());
    }
    if (search) {
      rows = rows.filter((r) => {
        const hay = `${r.order_code} ${r.customer_name} ${r.phone} ${r.address_text} ${r.notes} ${r.account_name}`.toLowerCase();
        return hay.includes(search);
      });
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/orders error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជី Order បានទេ' });
  }
}

app.get('/api/orders', handleGetOrdersList);
app.get('/api/orders/search', handleGetOrdersList);

// GET /api/orders/track?q=ORD-123 ឬ 012345678 (ទាញស្ថានភាព Order ផ្ទាល់ពី shop_orders)
app.get('/api/orders/track', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) {
      return res.json({ success: true, data: [] });
    }

    const cleanQ = q.replace(/\s+/g, '');
    const likePattern = `%${q}%`;
    const cleanLikePattern = `%${cleanQ}%`;
    const serverNowIso = new Date().toISOString();

    const result = await pool.query(
      `SELECT id, order_code, customer_name, phone, status, status_updated_at, total_usd, account_name, items_json, created_at
       FROM shop_orders
       WHERE LOWER(order_code) = LOWER($1)
          OR LOWER(order_code) LIKE LOWER($2)
          OR REPLACE(phone, ' ', '') LIKE $3
       ORDER BY id DESC
       LIMIT 10`,
      [q, likePattern, cleanLikePattern]
    );

    const rows = result.rows.map((r) => {
      let parsedItems = r.items_json;
      if (typeof parsedItems === 'string') {
        try {
          parsedItems = JSON.parse(parsedItems);
        } catch {
          parsedItems = [];
        }
      }
      return {
        ...r,
        status_updated_at: r.status_updated_at || r.created_at,
        server_now: serverNowIso,
        items_json: Array.isArray(parsedItems) ? parsedItems : []
      };
    });

    return res.json({ success: true, server_now: serverNowIso, data: rows });
  } catch (err) {
    console.error('GET /api/orders/track error:', err);
    return res.status(500).json({ success: false, error: 'Database error' });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const customerName = String(req.body.customer_name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const addressText = String(req.body.address_text || '').trim();
    const notes = String(req.body.notes || '').trim();
    const accountName = String(req.body.account_name || 'Cash').trim() || 'Cash';
    const customerPhotoUrl = String(req.body.customer_photo_url || '').trim();
    const items = Array.isArray(req.body.items) ? req.body.items : [];

    const lat =
      req.body.latitude !== null && req.body.latitude !== undefined && req.body.latitude !== ''
        ? Number(req.body.latitude)
        : null;
    const lng =
      req.body.longitude !== null && req.body.longitude !== undefined && req.body.longitude !== ''
        ? Number(req.body.longitude)
        : null;
    const accuracyM =
      req.body.accuracy_m !== null && req.body.accuracy_m !== undefined && req.body.accuracy_m !== ''
        ? Number(req.body.accuracy_m)
        : null;

    if (!customerName || !phone) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះ និងលេខទូរស័ព្ទ' });
    }
    if (items.length === 0) {
      return res.status(400).json({ success: false, error: 'សូមជ្រើសរើសទំនិញយ៉ាងហោចណាស់ ១ មុខ' });
    }

    const prodRes = await pool.query('SELECT * FROM shop_products');
    const prodById = new Map(prodRes.rows.map((p) => [Number(p.id), p]));

    const cleanItems = items.map((it) => {
      const qty = Math.max(1, parseInt(it.qty, 10) || 1);
      const dbProd = prodById.get(Number(it.id));
      const costPrice =
        dbProd && dbProd.cost_price !== undefined && dbProd.cost_price !== null
          ? Number(dbProd.cost_price)
          : Math.max(0, Number(it.cost_price) || 0);
      const retail = dbProd ? Number(dbProd.price) : Math.max(0, Number(it.price) || 0);
      const wholesale = dbProd && Number(dbProd.wholesale_price) > 0
        ? Number(dbProd.wholesale_price)
        : Number(it.wholesale_price || retail);
      const minQty = dbProd ? Math.max(1, parseInt(dbProd.wholesale_min_qty, 10) || 5) : 5;

      let unitPrice = Math.max(0, Number(it.price) || retail);
      let priceType = it.price_type || 'RETAIL';
      if (!it.price && qty >= minQty && wholesale < retail) {
        unitPrice = wholesale;
        priceType = 'WHOLESALE';
      }

      const imageUrl =
        it.image_url !== undefined
          ? String(it.image_url || '').trim()
          : (dbProd ? String(dbProd.image_url || '') : '');

      return {
        id: it.id,
        name: String(it.name || (dbProd ? dbProd.name : 'ទំនិញ')),
        category: String(it.category || (dbProd ? dbProd.category : '')),
        image_url: imageUrl,
        cost_price: Number(costPrice.toFixed(2)),
        price: Number(unitPrice.toFixed(2)),
        price_type: priceType,
        qty,
        lineTotal: Number((qty * unitPrice).toFixed(2))
      };
    });

    const totalCostUsd = Number(
      cleanItems.reduce((sum, it) => sum + Number(it.cost_price || 0) * it.qty, 0).toFixed(2)
    );
    const totalUsd = Number(
      cleanItems.reduce((sum, it) => sum + it.lineTotal, 0).toFixed(2)
    );

    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
    const googleMapsUrl = hasCoords
      ? `https://www.google.com/maps?q=${lat},${lng}`
      : '';

    const tempCode = `TEMP-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const inserted = await pool.query(
      `INSERT INTO shop_orders (
        order_code, customer_name, phone, address_text,
        latitude, longitude, accuracy_m, google_maps_url,
        customer_photo_url, account_name, items_json, total_cost_usd, total_usd, status, status_updated_at, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, 'New', NOW(), $14)
      RETURNING *`,
      [
        tempCode,
        customerName,
        phone,
        addressText,
        hasCoords ? lat : null,
        hasCoords ? lng : null,
        hasCoords && Number.isFinite(accuracyM) ? accuracyM : null,
        googleMapsUrl,
        customerPhotoUrl,
        accountName,
        JSON.stringify(cleanItems),
        totalCostUsd,
        totalUsd,
        notes
      ]
    );

    const createdRow = inserted.rows[0];
    const finalCode = formatOrderCode(createdRow.id);

    const updated = await pool.query(
      'UPDATE shop_orders SET order_code = $1 WHERE id = $2 RETURNING *',
      [finalCode, createdRow.id]
    );

    // Deduct stock automatically upon Invoice/Order creation
    for (const item of cleanItems) {
      await applyStockChangeInDb({
        productId: item.id,
        productName: item.name,
        movementType: 'OUT',
        qty: item.qty,
        reason: `Invoice ${finalCode} (${customerName})`
      });
    }

    res.status(201).json({ success: true, data: updated.rows[0] });
  } catch (err) {
    console.error('POST /api/orders error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចរក្សាទុក Order ទៅ Neon បានទេ' });
  }
});

app.patch('/api/orders/:id/status', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const status = String(req.body.status || '').trim();
    const isAllowed = ALLOWED_ORDER_STATUSES.some(
      (st) => st.toLowerCase() === status.toLowerCase()
    );
    if (!Number.isInteger(id) || !status || !isAllowed) {
      return res.status(400).json({ success: false, error: 'ទិន្នន័យមិនត្រឹមត្រូវ' });
    }

    const existingRes = await pool.query('SELECT * FROM shop_orders WHERE id = $1', [id]);
    if (existingRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Order' });
    }
    const prevOrder = existingRes.rows[0];
    const prevStatus = String(prevOrder.status || '').toLowerCase();
    const nextStatus = status.toLowerCase();

    const updated = await pool.query(
      'UPDATE shop_orders SET status = $1, status_updated_at = NOW() WHERE id = $2 RETURNING *',
      [status, id]
    );

    const items = Array.isArray(prevOrder.items_json) ? prevOrder.items_json : [];
    if (prevStatus !== 'cancelled' && nextStatus === 'cancelled') {
      for (const it of items) {
        await applyStockChangeInDb({
          productId: it.id,
          productName: it.name,
          movementType: 'RETURN',
          qty: it.qty,
          reason: `បង្វិលស្តុក (Cancelled ${prevOrder.order_code})`
        });
      }
    } else if (prevStatus === 'cancelled' && nextStatus !== 'cancelled') {
      for (const it of items) {
        await applyStockChangeInDb({
          productId: it.id,
          productName: it.name,
          movementType: 'OUT',
          qty: it.qty,
          reason: `កាត់ស្តុកឡើងវិញ (${prevOrder.order_code})`
        });
      }
    }

    res.json({ success: true, data: updated.rows[0] });
  } catch (err) {
    console.error('PATCH /api/orders/:id/status error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែស្ថានភាពបានទេ' });
  }
});

app.delete('/api/orders/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    const existingRes = await pool.query('SELECT * FROM shop_orders WHERE id = $1', [id]);
    if (existingRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Order' });
    }
    const targetOrder = existingRes.rows[0];

    await pool.query('DELETE FROM shop_orders WHERE id = $1', [id]);

    if (String(targetOrder.status || '').toLowerCase() !== 'cancelled') {
      const items = Array.isArray(targetOrder.items_json) ? targetOrder.items_json : [];
      for (const it of items) {
        await applyStockChangeInDb({
          productId: it.id,
          productName: it.name,
          movementType: 'RETURN',
          qty: it.qty,
          reason: `បង្វិលស្តុក (Deleted ${targetOrder.order_code})`
        });
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/orders/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចលុប Order បានទេ' });
  }
});

// --- EXPENSES BY CATEGORY & ACCOUNT LEDGER API ---
app.get('/api/expenses', async (req, res) => {
  try {
    const dateStr = String(req.query.date || '').trim();
    const category = String(req.query.category || 'ALL').trim();

    const result = dateStr
      ? await pool.query(
          'SELECT * FROM shop_expenses WHERE expense_date = $1 ORDER BY id DESC',
          [dateStr]
        )
      : await pool.query(
          'SELECT * FROM shop_expenses ORDER BY expense_date DESC, id DESC LIMIT 300'
        );

    let rows = result.rows.map((r) => ({
      id: r.id,
      date: r.expense_date,
      category: r.category || 'ផ្សេងៗ / Other',
      account: r.account_name || 'Cash',
      title: r.title,
      amount: Number(r.amount),
      currency: r.currency || 'USD',
      created_at: r.created_at
    }));

    if (category && category !== 'ALL') {
      rows = rows.filter((r) => String(r.category) === category);
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/expenses error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជីចំណាយបានទេ' });
  }
});

app.post('/api/expenses', async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const category = String(req.body.category || 'ផ្សេងៗ / Other').trim() || 'ផ្សេងៗ / Other';
    const accountName = String(req.body.account || req.body.account_name || 'Cash').trim() || 'Cash';
    const amount = Number(req.body.amount);
    const currency =
      String(req.body.currency || 'USD').trim().toUpperCase() === 'KHR' ? 'KHR' : 'USD';
    const expenseDate = String(req.body.date || '').trim();

    if (!title) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលមូលហេតុចំណាយ' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ success: false, error: 'ចំនួនទឹកប្រាក់ចំណាយមិនត្រឹមត្រូវ' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) {
      return res.status(400).json({ success: false, error: 'កាលបរិច្ឆេទមិនត្រឹមត្រូវ' });
    }

    const inserted = await pool.query(
      `INSERT INTO shop_expenses (expense_date, category, account_name, title, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [expenseDate, category, accountName, title, Number(amount.toFixed(2)), currency]
    );

    const r = inserted.rows[0];
    res.status(201).json({
      success: true,
      data: {
        id: r.id,
        date: r.expense_date,
        category: r.category,
        account: r.account_name,
        title: r.title,
        amount: Number(r.amount),
        currency: r.currency,
        created_at: r.created_at
      }
    });
  } catch (err) {
    console.error('POST /api/expenses error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចរក្សាទុកចំណាយទៅ Neon បានទេ' });
  }
});

app.delete('/api/expenses/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ success: false, error: 'ID មិនត្រឹមត្រូវ' });
    }
    const deleted = await pool.query('DELETE FROM shop_expenses WHERE id = $1 RETURNING id', [id]);
    if (deleted.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញធាតុចំណាយ' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/expenses/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចលុបធាតុចំណាយបានទេ' });
  }
});

app.get('/api/ledger', async (req, res) => {
  try {
    const rate = Math.max(1, Number(req.query.rate) || 4100);
    const accountFilter = String(req.query.account || 'ALL').trim();

    const ordersRes = await pool.query(
      "SELECT id, order_code, customer_name, account_name, total_cost_usd, total_usd, status, created_at FROM shop_orders WHERE LOWER(status) <> 'cancelled'"
    );
    const expRes = await pool.query('SELECT * FROM shop_expenses');

    const entries = [];

    for (const o of ordersRes.rows) {
      const sellUsd = Number(o.total_usd || 0);
      const costUsd = Number(o.total_cost_usd || 0);
      const profitUsd = sellUsd - costUsd;
      entries.push({
        ts: o.created_at ? new Date(o.created_at).getTime() : 0,
        dateText: o.created_at ? new Date(o.created_at).toISOString() : '',
        account: o.account_name || 'Cash',
        ref: `Invoice ${o.order_code}`,
        desc: `លក់ $${sellUsd.toFixed(2)} • ដើម $${costUsd.toFixed(2)} • ចំណេញ $${profitUsd.toFixed(2)} (${o.customer_name || ''})`,
        inUsd: sellUsd,
        outUsd: 0
      });
    }

    for (const e of expRes.rows) {
      const amt = Number(e.amount || 0);
      const usdVal = e.currency === 'KHR' ? amt / rate : amt;
      const ts = e.expense_date ? new Date(`${e.expense_date}T12:00:00Z`).getTime() : 0;
      entries.push({
        ts,
        dateText: e.expense_date,
        account: e.account_name || 'Cash',
        ref: `ចំណាយ • ${e.category || 'ផ្សេងៗ'}`,
        desc: e.title || '',
        inUsd: 0,
        outUsd: Number(usdVal.toFixed(2))
      });
    }

    const filtered = entries
      .filter((en) => accountFilter === 'ALL' || en.account === accountFilter)
      .sort((a, b) => a.ts - b.ts);

    let balanceUsd = 0;
    const rows = filtered.map((en) => {
      balanceUsd = Number((balanceUsd + en.inUsd - en.outUsd).toFixed(2));
      return { ...en, balanceUsd };
    });

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/ledger error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជីអែកកត្តាបានទេ' });
  }
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Online Shop running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('❌ Database initialization failed:', err);
    process.exit(1);
  });
