require('dotenv').config();
const express = require('express');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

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

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

async function initDatabase() {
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
      items_json JSONB NOT NULL,
      total_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'New',
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  console.log('✅ Connected to Neon PostgreSQL & ensured shop_orders table exists.');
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

app.get('/api/orders', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || 'ALL').trim();

    const result = await pool.query(
      'SELECT * FROM shop_orders ORDER BY created_at DESC, id DESC LIMIT 200'
    );

    let rows = result.rows;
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

    const cleanItems = items.map((it) => {
      const qty = Math.max(1, parseInt(it.qty, 10) || 1);
      const price = Math.max(0, Number(it.price) || 0);
      return {
        id: it.id,
        name: String(it.name || 'ទំនិញ'),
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
        items_json, total_usd, status, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, 'New', $11)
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

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Online Shop running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('❌ Database initialization failed:', err);
    process.exit(1);
  });