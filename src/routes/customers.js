const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// GET all customers with sales count and total revenue
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT
        c.*,
        COUNT(s.id) AS sales_count,
        COALESCE(SUM(s.total_value), 0) AS total_spent
      FROM customers c
      LEFT JOIN sales s ON s.customer_id = c.id
      GROUP BY c.id
      ORDER BY c.created_at DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST create customer
router.post('/', async (req, res, next) => {
  try {
    const {
      customer_name,
      address,
      number,
      contact_person_name,
      gst_number,
      alternate_name,
      alternate_number,
      bank_details,
      payment_terms,
    } = req.body;

    if (!customer_name?.trim() || !number?.trim()) {
      return res.status(400).json({ message: 'Customer Name and Phone Number are required.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `INSERT INTO customers
        (customer_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        customer_name.trim(),
        address?.trim() || null,
        number.trim(),
        contact_person_name?.trim() || null,
        gst_number?.trim()?.toUpperCase() || null,
        alternate_name?.trim() || null,
        alternate_number?.trim() || null,
        bank_details?.trim() || null,
        payment_terms?.trim() || null,
      ]
    );
    const [created] = await pool.query('SELECT * FROM customers WHERE id = ?', [result.insertId]);
    res.status(201).json(created[0]);
  } catch (err) {
    next(err);
  }
});

// PUT update customer
router.put('/:id', async (req, res, next) => {
  try {
    const {
      customer_name,
      address,
      number,
      contact_person_name,
      gst_number,
      alternate_name,
      alternate_number,
      bank_details,
      payment_terms,
    } = req.body;

    if (!customer_name?.trim() || !number?.trim()) {
      return res.status(400).json({ message: 'Customer Name and Phone Number are required.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `UPDATE customers
       SET customer_name = ?, address = ?, number = ?, contact_person_name = ?, gst_number = ?,
           alternate_name = ?, alternate_number = ?, bank_details = ?, payment_terms = ?
       WHERE id = ?`,
      [
        customer_name.trim(),
        address?.trim() || null,
        number.trim(),
        contact_person_name?.trim() || null,
        gst_number?.trim()?.toUpperCase() || null,
        alternate_name?.trim() || null,
        alternate_number?.trim() || null,
        bank_details?.trim() || null,
        payment_terms?.trim() || null,
        req.params.id,
      ]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Customer not found.' });
    }
    const [updated] = await pool.query('SELECT * FROM customers WHERE id = ?', [req.params.id]);
    res.json(updated[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE customer
router.delete('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [sales] = await pool.query('SELECT COUNT(*) AS cnt FROM sales WHERE customer_id = ?', [req.params.id]);
    if (sales[0].cnt > 0) {
      return res.status(400).json({ message: 'Cannot delete customer with existing Sales records.' });
    }
    const [result] = await pool.query('DELETE FROM customers WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Customer not found.' });
    }
    res.json({ message: 'Customer deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
