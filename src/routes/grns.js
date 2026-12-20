const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// Helper to generate next GRN number
async function generateNextGrnNo(pool) {
  const year = new Date().getFullYear();
  const prefix = `GRN-${year}-`;
  const [rows] = await pool.query(
    `SELECT grn_no FROM grns WHERE grn_no LIKE ? ORDER BY id DESC LIMIT 1`,
    [`${prefix}%`]
  );
  if (rows.length === 0) {
    return `${prefix}0001`;
  }
  const lastNo = rows[0].grn_no;
  const numPart = parseInt(lastNo.replace(prefix, ''), 10);
  const nextNum = Number.isNaN(numPart) ? 1 : numPart + 1;
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

// GET next auto-generated GRN no
router.get('/next-number', async (req, res, next) => {
  try {
    const pool = getPool();
    const grn_no = await generateNextGrnNo(pool);
    res.json({ grn_no });
  } catch (err) {
    next(err);
  }
});

// GET all GRNs with vendor and line items
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [grns] = await pool.query(`
      SELECT
        g.*,
        v.vendor_name,
        v.address AS vendor_address,
        v.number AS vendor_number,
        v.contact_person_name AS vendor_contact_person,
        v.gst_number AS vendor_gst,
        v.payment_terms AS vendor_payment_terms
      FROM grns g
      INNER JOIN vendors v ON v.id = g.vendor_id
      ORDER BY g.grn_date DESC, g.id DESC
    `);

    if (grns.length === 0) {
      return res.json([]);
    }

    const grnIds = grns.map((g) => g.id);
    const [items] = await pool.query(
      `SELECT
         gi.*,
         i.item_name,
         i.item_code,
         i.print_name
       FROM grn_items gi
       INNER JOIN items i ON i.id = gi.item_id
       WHERE gi.grn_id IN (?)
       ORDER BY gi.id ASC`,
      [grnIds]
    );

    const itemsByGrn = {};
    for (const item of items) {
      if (!itemsByGrn[item.grn_id]) itemsByGrn[item.grn_id] = [];
      itemsByGrn[item.grn_id].push(item);
    }

    const enriched = grns.map((g) => ({
      ...g,
      items: itemsByGrn[g.id] || [],
    }));

    res.json(enriched);
  } catch (err) {
    next(err);
  }
});

// GET single GRN by ID (for Own Record & Vendor Copy print)
router.get('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [grns] = await pool.query(
      `SELECT
         g.*,
         v.vendor_name,
         v.address AS vendor_address,
         v.number AS vendor_number,
         v.contact_person_name AS vendor_contact_person,
         v.gst_number AS vendor_gst,
         v.bank_details AS vendor_bank_details,
         v.payment_terms AS vendor_payment_terms
       FROM grns g
       INNER JOIN vendors v ON v.id = g.vendor_id
       WHERE g.id = ?`,
      [req.params.id]
    );
    if (grns.length === 0) {
      return res.status(404).json({ message: 'GRN not found.' });
    }
    const [items] = await pool.query(
      `SELECT
         gi.*,
         i.item_name,
         i.item_code,
         i.print_name
       FROM grn_items gi
       INNER JOIN items i ON i.id = gi.item_id
       WHERE gi.grn_id = ?
       ORDER BY gi.id ASC`,
      [req.params.id]
    );
    res.json({ ...grns[0], items });
  } catch (err) {
    next(err);
  }
});

// POST create GRN (updates stock & weighted avg cost atomically)
router.post('/', async (req, res, next) => {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    const { grn_no, grn_date, vendor_id, vendor_bill_no, vendor_bill_date, notes, items } = req.body;

    if (!grn_date || !vendor_id || !vendor_bill_no?.trim() || !vendor_bill_date) {
      return res.status(400).json({
        message: 'GRN Date, Vendor, Vendor Bill No., and Vendor Bill Date are required.',
      });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'At least one item is required for GRN.' });
    }

    for (const row of items) {
      if (!row.item_id || Number(row.item_quantity) <= 0 || Number(row.item_value) < 0) {
        return res.status(400).json({
          message: 'Each GRN line must have an item, quantity > 0, and valid item value.',
        });
      }
    }

    await conn.beginTransaction();

    const finalGrnNo = grn_no?.trim() || (await generateNextGrnNo(conn));

    // Fetch vendor name for stock ledger
    const [vendorRows] = await conn.query('SELECT vendor_name FROM vendors WHERE id = ?', [vendor_id]);
    if (vendorRows.length === 0) {
      await conn.rollback();
      return res.status(400).json({ message: 'Selected vendor does not exist.' });
    }
    const vendorName = vendorRows[0].vendor_name;

    let grandTotal = 0;
    const processedLines = [];
    for (const row of items) {
      const qty = Number(row.item_quantity);
      const val = Number(row.item_value);
      const lineTotal = Number((qty * val).toFixed(2));
      grandTotal += lineTotal;
      processedLines.push({
        item_id: Number(row.item_id),
        item_quantity: qty,
        uom: row.uom?.trim(),
        item_value: val,
        total_value: lineTotal,
      });
    }
    grandTotal = Number(grandTotal.toFixed(2));

    const [grnResult] = await conn.query(
      `INSERT INTO grns (grn_no, grn_date, vendor_id, vendor_bill_no, vendor_bill_date, notes, total_value)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [finalGrnNo, grn_date, vendor_id, vendor_bill_no.trim(), vendor_bill_date, notes?.trim() || null, grandTotal]
    );
    const grnId = grnResult.insertId;

    for (const line of processedLines) {
      const [itemRows] = await conn.query(
        'SELECT id, uom, current_stock, avg_cost FROM items WHERE id = ? FOR UPDATE',
        [line.item_id]
      );
      if (itemRows.length === 0) {
        await conn.rollback();
        return res.status(400).json({ message: `Item ID ${line.item_id} not found.` });
      }
      const itemRecord = itemRows[0];
      const uom = line.uom || itemRecord.uom;

      await conn.query(
        `INSERT INTO grn_items (grn_id, item_id, item_quantity, uom, item_value, total_value)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [grnId, line.item_id, line.item_quantity, uom, line.item_value, line.total_value]
      );

      const oldStock = Number(itemRecord.current_stock) || 0;
      const oldCost = Number(itemRecord.avg_cost) || 0;
      const newStock = Number((oldStock + line.item_quantity).toFixed(3));
      const newAvgCost =
        newStock > 0
          ? Number((((Math.max(oldStock, 0) * oldCost) + line.total_value) / (Math.max(oldStock, 0) + line.item_quantity)).toFixed(2))
          : line.item_value;

      await conn.query(
        'UPDATE items SET current_stock = ?, avg_cost = ? WHERE id = ?',
        [newStock, newAvgCost, line.item_id]
      );

      await conn.query(
        `INSERT INTO stock_ledger
          (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'IN', 'GRN', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          line.item_id,
          grnId,
          finalGrnNo,
          vendorName,
          line.item_quantity,
          line.item_value,
          line.total_value,
          newStock,
          grn_date,
        ]
      );
    }

    await conn.commit();

    const [created] = await pool.query(
      `SELECT g.*, v.vendor_name FROM grns g INNER JOIN vendors v ON v.id = g.vendor_id WHERE g.id = ?`,
      [grnId]
    );
    res.status(201).json(created[0]);
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'GRN No. already exists. Please use a unique GRN No.' });
    }
    next(err);
  } finally {
    conn.release();
  }
});

// DELETE GRN (reverses stock safely)
router.delete('/:id', async (req, res, next) => {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [grns] = await conn.query('SELECT * FROM grns WHERE id = ?', [req.params.id]);
    if (grns.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: 'GRN not found.' });
    }

    const [lines] = await conn.query('SELECT * FROM grn_items WHERE grn_id = ?', [req.params.id]);
    for (const line of lines) {
      const [itemRows] = await conn.query(
        'SELECT item_name, current_stock FROM items WHERE id = ? FOR UPDATE',
        [line.item_id]
      );
      if (itemRows.length > 0) {
        const currentStock = Number(itemRows[0].current_stock);
        if (currentStock < Number(line.item_quantity)) {
          await conn.rollback();
          return res.status(400).json({
            message: `Cannot delete GRN because "${itemRows[0].item_name}" stock (${currentStock}) is lower than GRN quantity (${line.item_quantity}) due to subsequent sales.`,
          });
        }
        const updatedStock = Number((currentStock - Number(line.item_quantity)).toFixed(3));
        await conn.query('UPDATE items SET current_stock = ? WHERE id = ?', [updatedStock, line.item_id]);
      }
    }

    await conn.query(`DELETE FROM stock_ledger WHERE ref_type = 'GRN' AND ref_id = ?`, [req.params.id]);
    await conn.query('DELETE FROM grns WHERE id = ?', [req.params.id]);

    await conn.commit();
    res.json({ message: 'GRN deleted and stock reversed successfully.' });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
