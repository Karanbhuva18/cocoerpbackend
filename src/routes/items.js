const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// GET all items with category details
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT
        i.*,
        c.category_name,
        c.category_code
      FROM items i
      INNER JOIN item_categories c ON c.id = i.category_id
      ORDER BY i.created_at DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST create item
router.post('/', async (req, res, next) => {
  try {
    const { item_name, category_id, item_code, print_name, uom, sales_price } = req.body;
    if (!item_name?.trim() || !category_id || !item_code?.trim() || !print_name?.trim() || !uom?.trim()) {
      return res.status(400).json({
        message: 'Item Name, Category, Item Code, Print Name, and Unit of Measure are required.',
      });
    }
    const price = Number(sales_price) || 0;
    if (price < 0) {
      return res.status(400).json({ message: 'Sales Price cannot be negative.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `INSERT INTO items (item_name, category_id, item_code, print_name, uom, sales_price)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [item_name.trim(), category_id, item_code.trim().toUpperCase(), print_name.trim(), uom.trim(), price]
    );
    const [created] = await pool.query(
      `SELECT i.*, c.category_name, c.category_code
       FROM items i INNER JOIN item_categories c ON c.id = i.category_id
       WHERE i.id = ?`,
      [result.insertId]
    );
    res.status(201).json(created[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Item Code already exists.' });
    }
    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ message: 'Selected Item Category does not exist.' });
    }
    next(err);
  }
});

// PUT update item
router.put('/:id', async (req, res, next) => {
  try {
    const { item_name, category_id, item_code, print_name, uom, sales_price } = req.body;
    if (!item_name?.trim() || !category_id || !item_code?.trim() || !print_name?.trim() || !uom?.trim()) {
      return res.status(400).json({
        message: 'Item Name, Category, Item Code, Print Name, and Unit of Measure are required.',
      });
    }
    const price = Number(sales_price) || 0;
    if (price < 0) {
      return res.status(400).json({ message: 'Sales Price cannot be negative.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `UPDATE items
       SET item_name = ?, category_id = ?, item_code = ?, print_name = ?, uom = ?, sales_price = ?
       WHERE id = ?`,
      [item_name.trim(), category_id, item_code.trim().toUpperCase(), print_name.trim(), uom.trim(), price, req.params.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }
    const [updated] = await pool.query(
      `SELECT i.*, c.category_name, c.category_code
       FROM items i INNER JOIN item_categories c ON c.id = i.category_id
       WHERE i.id = ?`,
      [req.params.id]
    );
    res.json(updated[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Item Code already exists.' });
    }
    next(err);
  }
});

// DELETE item
router.delete('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [grnRefs] = await pool.query('SELECT COUNT(*) AS cnt FROM grn_items WHERE item_id = ?', [req.params.id]);
    const [saleRefs] = await pool.query('SELECT COUNT(*) AS cnt FROM sale_items WHERE item_id = ?', [req.params.id]);
    if (grnRefs[0].cnt > 0 || saleRefs[0].cnt > 0) {
      return res.status(400).json({
        message: 'Cannot delete item because it has existing GRN or Sales transactions.',
      });
    }
    const [result] = await pool.query('DELETE FROM items WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }
    res.json({ message: 'Item deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
