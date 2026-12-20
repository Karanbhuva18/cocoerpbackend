const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// GET all item categories with item count
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT c.*, COUNT(i.id) AS item_count
      FROM item_categories c
      LEFT JOIN items i ON i.category_id = c.id
      GROUP BY c.id
      ORDER BY c.created_at DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST create category
router.post('/', async (req, res, next) => {
  try {
    const { category_name, category_code } = req.body;
    if (!category_name?.trim() || !category_code?.trim()) {
      return res.status(400).json({ message: 'Category Name and Category Code are required.' });
    }
    const pool = getPool();
    const [result] = await pool.query(
      'INSERT INTO item_categories (category_name, category_code) VALUES (?, ?)',
      [category_name.trim(), category_code.trim().toUpperCase()]
    );
    const [created] = await pool.query('SELECT * FROM item_categories WHERE id = ?', [result.insertId]);
    res.status(201).json(created[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Category Name or Category Code already exists.' });
    }
    next(err);
  }
});

// PUT update category
router.put('/:id', async (req, res, next) => {
  try {
    const { category_name, category_code } = req.body;
    if (!category_name?.trim() || !category_code?.trim()) {
      return res.status(400).json({ message: 'Category Name and Category Code are required.' });
    }
    const pool = getPool();
    const [result] = await pool.query(
      'UPDATE item_categories SET category_name = ?, category_code = ? WHERE id = ?',
      [category_name.trim(), category_code.trim().toUpperCase(), req.params.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Category not found.' });
    }
    const [updated] = await pool.query('SELECT * FROM item_categories WHERE id = ?', [req.params.id]);
    res.json(updated[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Category Name or Category Code already exists.' });
    }
    next(err);
  }
});

// DELETE category
router.delete('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [items] = await pool.query('SELECT COUNT(*) AS cnt FROM items WHERE category_id = ?', [req.params.id]);
    if (items[0].cnt > 0) {
      return res.status(400).json({ message: 'Cannot delete category because items are linked to it.' });
    }
    const [result] = await pool.query('DELETE FROM item_categories WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Category not found.' });
    }
    res.json({ message: 'Category deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
