const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// Helper to generate next Sale / Invoice number
async function generateNextSaleNo(pool) {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  const [rows] = await pool.query(
    `SELECT sale_no FROM sales WHERE sale_no LIKE ? ORDER BY id DESC LIMIT 1`,
    [`${prefix}%`]
  );
  if (rows.length === 0) {
    return `${prefix}0001`;
  }
  const lastNo = rows[0].sale_no;
  const numPart = parseInt(lastNo.replace(prefix, ''), 10);
  const nextNum = Number.isNaN(numPart) ? 1 : numPart + 1;
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

// GET next auto-generated Sale No
router.get('/next-number', async (req, res, next) => {
  try {
    const pool = getPool();
    const sale_no = await generateNextSaleNo(pool);
    res.json({ sale_no });
  } catch (err) {
    next(err);
  }
});

// GET Item Sales flat list (matches "Item Sales" entity: Item Name, Customer Name, Item Qty, Total Value)
router.get('/item-sales', async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT
        si.id,
        si.sale_id,
        s.sale_no,
        s.sale_date,
        s.payment_status,
        c.id AS customer_id,
        c.customer_name,
        i.id AS item_id,
        i.item_name,
        i.item_code,
        si.item_qty,
        si.item_price,
        si.uom,
        si.total_value
      FROM sale_items si
      INNER JOIN sales s ON s.id = si.sale_id
      INNER JOIN customers c ON c.id = s.customer_id
      INNER JOIN items i ON i.id = si.item_id
      ORDER BY s.sale_date DESC, si.id DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET all Sales with customer details and line items
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [sales] = await pool.query(`
      SELECT
        s.*,
        c.customer_name,
        c.address AS customer_address,
        c.number AS customer_number,
        c.contact_person_name AS customer_contact_person,
        c.gst_number AS customer_gst,
        c.payment_terms AS customer_payment_terms
      FROM sales s
      INNER JOIN customers c ON c.id = s.customer_id
      ORDER BY s.sale_date DESC, s.id DESC
    `);

    if (sales.length === 0) {
      return res.json([]);
    }

    const saleIds = sales.map((s) => s.id);
    const [items] = await pool.query(
      `SELECT
         si.*,
         i.item_name,
         i.item_code,
         i.print_name
       FROM sale_items si
       INNER JOIN items i ON i.id = si.item_id
       WHERE si.sale_id IN (?)
       ORDER BY si.id ASC`,
      [saleIds]
    );

    const itemsBySale = {};
    for (const item of items) {
      if (!itemsBySale[item.sale_id]) itemsBySale[item.sale_id] = [];
      itemsBySale[item.sale_id].push(item);
    }

    const enriched = sales.map((s) => ({
      ...s,
      items: itemsBySale[s.id] || [],
    }));

    res.json(enriched);
  } catch (err) {
    next(err);
  }
});

// GET single Sale by ID
router.get('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [sales] = await pool.query(
      `SELECT
         s.*,
         c.customer_name,
         c.address AS customer_address,
         c.number AS customer_number,
         c.contact_person_name AS customer_contact_person,
         c.gst_number AS customer_gst,
         c.payment_terms AS customer_payment_terms
       FROM sales s
       INNER JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ?`,
      [req.params.id]
    );
    if (sales.length === 0) {
      return res.status(404).json({ message: 'Sale not found.' });
    }
    const [items] = await pool.query(
      `SELECT
         si.*,
         i.item_name,
         i.item_code,
         i.print_name
       FROM sale_items si
       INNER JOIN items i ON i.id = si.item_id
       WHERE si.sale_id = ?
       ORDER BY si.id ASC`,
      [req.params.id]
    );
    res.json({ ...sales[0], items });
  } catch (err) {
    next(err);
  }
});

// POST create Sale (validates stock & deducts stock atomically)
router.post('/', async (req, res, next) => {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    const { sale_no, sale_date, customer_id, payment_status, notes, items } = req.body;

    if (!sale_date || !customer_id) {
      return res.status(400).json({ message: 'Sale Date and Customer are required.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'At least one item is required for Sale.' });
    }

    for (const row of items) {
      if (!row.item_id || Number(row.item_qty) <= 0 || Number(row.item_price) < 0) {
        return res.status(400).json({
          message: 'Each sale line must have an item, quantity > 0, and valid item price.',
        });
      }
    }

    await conn.beginTransaction();

    const finalSaleNo = sale_no?.trim() || (await generateNextSaleNo(conn));

    const [customerRows] = await conn.query('SELECT customer_name FROM customers WHERE id = ?', [customer_id]);
    if (customerRows.length === 0) {
      await conn.rollback();
      return res.status(400).json({ message: 'Selected customer does not exist.' });
    }
    const customerName = customerRows[0].customer_name;

    let grandTotal = 0;
    const processedLines = [];
    for (const row of items) {
      const qty = Number(row.item_qty);
      const price = Number(row.item_price);
      const lineTotal = Number((qty * price).toFixed(2));
      grandTotal += lineTotal;
      processedLines.push({
        item_id: Number(row.item_id),
        item_qty: qty,
        item_price: price,
        uom: row.uom?.trim(),
        total_value: lineTotal,
      });
    }
    grandTotal = Number(grandTotal.toFixed(2));

    const [saleResult] = await conn.query(
      `INSERT INTO sales (sale_no, sale_date, customer_id, payment_status, notes, total_value)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [finalSaleNo, sale_date, customer_id, payment_status || 'Paid', notes?.trim() || null, grandTotal]
    );
    const saleId = saleResult.insertId;

    // Aggregate quantities per item_id first to verify stock accurately if same item appears twice
    for (const line of processedLines) {
      const [itemRows] = await conn.query(
        'SELECT id, item_name, uom, current_stock FROM items WHERE id = ? FOR UPDATE',
        [line.item_id]
      );
      if (itemRows.length === 0) {
        await conn.rollback();
        return res.status(400).json({ message: `Item ID ${line.item_id} not found.` });
      }
      const itemRecord = itemRows[0];
      const availableStock = Number(itemRecord.current_stock);
      if (availableStock < line.item_qty) {
        await conn.rollback();
        return res.status(400).json({
          message: `Insufficient stock for "${itemRecord.item_name}". Available: ${availableStock} ${itemRecord.uom}, Requested: ${line.item_qty} ${line.uom || itemRecord.uom}. Create a GRN first to add stock.`,
        });
      }

      const uom = line.uom || itemRecord.uom;
      await conn.query(
        `INSERT INTO sale_items (sale_id, item_id, item_qty, item_price, uom, total_value)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [saleId, line.item_id, line.item_qty, line.item_price, uom, line.total_value]
      );

      const newStock = Number((availableStock - line.item_qty).toFixed(3));
      await conn.query('UPDATE items SET current_stock = ? WHERE id = ?', [newStock, line.item_id]);

      await conn.query(
        `INSERT INTO stock_ledger
          (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'OUT', 'SALE', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          line.item_id,
          saleId,
          finalSaleNo,
          customerName,
          -line.item_qty,
          line.item_price,
          line.total_value,
          newStock,
          sale_date,
        ]
      );
    }

    await conn.commit();

    const [created] = await pool.query(
      `SELECT s.*, c.customer_name FROM sales s INNER JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
      [saleId]
    );
    res.status(201).json(created[0]);
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Invoice / Sale No. already exists.' });
    }
    next(err);
  } finally {
    conn.release();
  }
});

// PATCH update payment status
router.patch('/:id/payment-status', async (req, res, next) => {
  try {
    const { payment_status } = req.body;
    if (!['Paid', 'Pending', 'Partial'].includes(payment_status)) {
      return res.status(400).json({ message: 'Invalid payment status.' });
    }
    const pool = getPool();
    const [result] = await pool.query('UPDATE sales SET payment_status = ? WHERE id = ?', [
      payment_status,
      req.params.id,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Sale not found.' });
    }
    res.json({ message: 'Payment status updated.' });
  } catch (err) {
    next(err);
  }
});

// DELETE Sale (restores stock atomically)
router.delete('/:id', async (req, res, next) => {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [sales] = await conn.query('SELECT * FROM sales WHERE id = ?', [req.params.id]);
    if (sales.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: 'Sale not found.' });
    }

    const [lines] = await conn.query('SELECT * FROM sale_items WHERE sale_id = ?', [req.params.id]);
    for (const line of lines) {
      const [itemRows] = await conn.query('SELECT current_stock FROM items WHERE id = ? FOR UPDATE', [line.item_id]);
      if (itemRows.length > 0) {
        const updatedStock = Number((Number(itemRows[0].current_stock) + Number(line.item_qty)).toFixed(3));
        await conn.query('UPDATE items SET current_stock = ? WHERE id = ?', [updatedStock, line.item_id]);
      }
    }

    await conn.query(`DELETE FROM stock_ledger WHERE ref_type = 'SALE' AND ref_id = ?`, [req.params.id]);
    await conn.query('DELETE FROM sales WHERE id = ?', [req.params.id]);

    await conn.commit();
    res.json({ message: 'Sale deleted and stock restored successfully.' });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
