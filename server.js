require('dotenv').config();
const express = require('express');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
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
                await pool.query("UPDATE scheduled_messages SET status = $1 WHERE id = $2", [`Failed: ${err.message}`, item.id]);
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
    price: 18.00,
    image_url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=500&q=80'
  },
  {
    name: 'នាឡិកាដៃ Smart Watch',
    category: 'អេឡិចត្រូនិក (Electronics)',
    price: 32.00,
    image_url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=500&q=80'
  },
  {
    name: 'កាបូបស្ពាយ Travel Bag',
    category: 'សម្លៀកបំពាក់ & កាបូប (Fashion & Bags)',
    price: 24.50,
    image_url: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=500&q=80'
  },
  {
    name: 'កែវទឹករក្សាកម្ដៅ Tumbler',
    category: 'ប្រើប្រាស់ប្រចាំថ្ងៃ (Lifestyle)',
    price: 12.00,
    image_url: 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=500&q=80'
  }
];

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_products (
      id SERIAL PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(120) NOT NULL DEFAULT 'ប្រើប្រាស់ប្រចាំថ្ងៃ (Lifestyle)',
      price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      image_url TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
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
      items_json JSONB NOT NULL,
      total_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'New',
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE shop_orders
    ADD COLUMN IF NOT EXISTS customer_photo_url TEXT DEFAULT '';
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_expenses (
      id SERIAL PRIMARY KEY,
      expense_date VARCHAR(20) NOT NULL,
      title VARCHAR(180) NOT NULL,
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      currency VARCHAR(10) NOT NULL DEFAULT 'USD',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM shop_products');
  if (countRes.rows[0].cnt === 0) {
    for (const p of SEED_PRODUCTS) {
      await pool.query(
        'INSERT INTO shop_products (name, category, price, image_url) VALUES ($1, $2, $3, $4)',
        [p.name, p.category, p.price, p.image_url]
      );
    }
  }

  console.log('✅ Connected to Neon PostgreSQL & ensured tables exist.');
}

function formatOrderCode(id) {
  return `ORD-${String(id).padStart(5, '0')}`;
}

app.get('/api/health', async (req, res) => {
  try {
    const r = await pool.query('SELECT NOW() AS now');
    res.json({ ok: true, db: 'neon-postgres', serverTime: r.rows[0].now });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- PRODUCTS API ---
app.get('/api/products', async (req, res) => {
  try {
    const category = String(req.query.category || 'ALL').trim();
    const search = String(req.query.search || '').trim().toLowerCase();

    const result = await pool.query(
      'SELECT * FROM shop_products ORDER BY id DESC'
    );

    let rows = result.rows.map((r) => ({
      ...r,
      price: Number(r.price)
    }));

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
    const price = Number(req.body.price);
    const imageUrl = String(req.body.image_url || '').trim();

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះទំនិញ' });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃទំនិញមិនត្រឹមត្រូវ' });
    }

    const inserted = await pool.query(
      `INSERT INTO shop_products (name, category, price, image_url)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [name, category, Number(price.toFixed(2)), imageUrl]
    );

    const row = { ...inserted.rows[0], price: Number(inserted.rows[0].price) };
    res.status(201).json({ success: true, data: row });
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
    const price =
      req.body.price !== undefined ? Number(req.body.price) : Number(existing.price);
    const imageUrl =
      req.body.image_url !== undefined
        ? String(req.body.image_url || '').trim()
        : String(existing.image_url || '');

    if (!name) {
      return res.status(400).json({ success: false, error: 'សូមបញ្ចូលឈ្មោះទំនិញ' });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ success: false, error: 'តម្លៃទំនិញមិនត្រឹមត្រូវ' });
    }

    const updated = await pool.query(
      `UPDATE shop_products
       SET name = $1, category = $2, price = $3, image_url = $4
       WHERE id = $5
       RETURNING *`,
      [name, category, Number(price.toFixed(2)), imageUrl, id]
    );

    const row = { ...updated.rows[0], price: Number(updated.rows[0].price) };
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('PATCH /api/products/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចកែសម្រួលទំនិញបានទេ' });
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
    const row = { ...updated.rows[0], price: Number(updated.rows[0].price) };
    res.json({ success: true, data: row });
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

// --- ORDERS API ---
app.get('/api/orders', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || 'ALL').trim();

    const result = await pool.query(
      'SELECT * FROM shop_orders ORDER BY created_at DESC, id DESC LIMIT 200'
    );

    const prodRes = await pool.query('SELECT id, image_url FROM shop_products');
    const prodImageById = new Map(
      prodRes.rows.map((p) => [Number(p.id), String(p.image_url || '')])
    );

    let rows = result.rows.map((r) => {
      const items = Array.isArray(r.items_json)
        ? r.items_json.map((it) => ({
            ...it,
            image_url: it.image_url !== undefined ? it.image_url : (prodImageById.get(Number(it.id)) || '')
          }))
        : [];
      return {
        ...r,
        items_json: items
      };
    });

    if (status && status !== 'ALL') {
      rows = rows.filter((r) => String(r.status).toLowerCase() === status.toLowerCase());
    }
    if (search) {
      rows = rows.filter((r) => {
        const hay = `${r.order_code} ${r.customer_name} ${r.phone} ${r.address_text} ${r.notes}`.toLowerCase();
        return hay.includes(search);
      });
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/orders error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជី Order បានទេ' });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const customerName = String(req.body.customer_name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const addressText = String(req.body.address_text || '').trim();
    const notes = String(req.body.notes || '').trim();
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

    const prodRes = await pool.query('SELECT id, image_url FROM shop_products');
    const prodImageById = new Map(
      prodRes.rows.map((p) => [Number(p.id), String(p.image_url || '')])
    );

    const cleanItems = items.map((it) => {
      const qty = Math.max(1, parseInt(it.qty, 10) || 1);
      const price = Math.max(0, Number(it.price) || 0);
      const imageUrl =
        it.image_url !== undefined
          ? String(it.image_url || '').trim()
          : (prodImageById.get(Number(it.id)) || '');
      return {
        id: it.id,
        name: String(it.name || 'ទំនិញ'),
        category: String(it.category || ''),
        image_url: imageUrl,
        price,
        qty,
        lineTotal: Number((qty * price).toFixed(2))
      };
    });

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
        customer_photo_url, items_json, total_usd, status, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, 'New', $12)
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
        JSON.stringify(cleanItems),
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
    const allowed = ['New', 'Confirmed', 'Delivering', 'Completed', 'Cancelled'];
    if (!Number.isInteger(id) || !allowed.includes(status)) {
      return res.status(400).json({ success: false, error: 'ទិន្នន័យមិនត្រឹមត្រូវ' });
    }

    const updated = await pool.query(
      'UPDATE shop_orders SET status = $1 WHERE id = $2 RETURNING *',
      [status, id]
    );
    if (updated.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Order' });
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
    const deleted = await pool.query('DELETE FROM shop_orders WHERE id = $1 RETURNING id', [id]);
    if (deleted.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'រកមិនឃើញ Order' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/orders/:id error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចលុប Order បានទេ' });
  }
});

// --- EXPENSES API ---
app.get('/api/expenses', async (req, res) => {
  try {
    const dateStr = String(req.query.date || '').trim();
    const result = dateStr
      ? await pool.query(
          'SELECT * FROM shop_expenses WHERE expense_date = $1 ORDER BY id DESC',
          [dateStr]
        )
      : await pool.query(
          'SELECT * FROM shop_expenses ORDER BY expense_date DESC, id DESC LIMIT 300'
        );

    const rows = result.rows.map((r) => ({
      id: r.id,
      date: r.expense_date,
      title: r.title,
      amount: Number(r.amount),
      currency: r.currency || 'USD',
      created_at: r.created_at
    }));

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('GET /api/expenses error:', err);
    res.status(500).json({ success: false, error: 'មិនអាចទាញបញ្ជីចំណាយបានទេ' });
  }
});

app.post('/api/expenses', async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const amount = Number(req.body.amount);
    const currency = String(req.body.currency || 'USD').trim().toUpperCase() === 'KHR' ? 'KHR' : 'USD';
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
      `INSERT INTO shop_expenses (expense_date, title, amount, currency)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [expenseDate, title, Number(amount.toFixed(2)), currency]
    );

    const r = inserted.rows[0];
    res.status(201).json({
      success: true,
      data: {
        id: r.id,
        date: r.expense_date,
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
