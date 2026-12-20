const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// GET all vendors with GRN count and total purchase value
router.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT
        v.*,
        COUNT(g.id) AS grn_count,
        COALESCE(SUM(g.total_value), 0) AS total_purchased
      FROM vendors v
      LEFT JOIN grns g ON g.vendor_id = v.id
      GROUP BY v.id
      ORDER BY v.created_at DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST create vendor
router.post('/', async (req, res, next) => {
  try {
    const {
      vendor_name,
      address,
      number,
      contact_person_name,
      gst_number,
      alternate_name,
      alternate_number,
      bank_details,
      payment_terms,
    } = req.body;

    if (!vendor_name?.trim() || !number?.trim()) {
      return res.status(400).json({ message: 'Vendor Name and Phone Number are required.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `INSERT INTO vendors
        (vendor_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        vendor_name.trim(),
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
    const [created] = await pool.query('SELECT * FROM vendors WHERE id = ?', [result.insertId]);
    res.status(201).json(created[0]);
  } catch (err) {
    next(err);
  }
});

// PUT update vendor
router.put('/:id', async (req, res, next) => {
  try {
    const {
      vendor_name,
      address,
      number,
      contact_person_name,
      gst_number,
      alternate_name,
      alternate_number,
      bank_details,
      payment_terms,
    } = req.body;

    if (!vendor_name?.trim() || !number?.trim()) {
      return res.status(400).json({ message: 'Vendor Name and Phone Number are required.' });
    }

    const pool = getPool();
    const [result] = await pool.query(
      `UPDATE vendors
       SET vendor_name = ?, address = ?, number = ?, contact_person_name = ?, gst_number = ?,
           alternate_name = ?, alternate_number = ?, bank_details = ?, payment_terms = ?
       WHERE id = ?`,
      [
        vendor_name.trim(),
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
      return res.status(404).json({ message: 'Vendor not found.' });
    }
    const [updated] = await pool.query('SELECT * FROM vendors WHERE id = ?', [req.params.id]);
    res.json(updated[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE vendor
router.delete('/:id', async (req, res, next) => {
  try {
    const pool = getPool();
    const [grns] = await pool.query('SELECT COUNT(*) AS cnt FROM grns WHERE vendor_id = ?', [req.params.id]);
    if (grns[0].cnt > 0) {
      return res.status(400).json({ message: 'Cannot delete vendor with existing GRN records.' });
    }
    const [result] = await pool.query('DELETE FROM vendors WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Vendor not found.' });
    }
    res.json({ message: 'Vendor deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
