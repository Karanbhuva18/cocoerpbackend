const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// POST /api/seed/demo - Load sample Cold Coco ERP data (only when empty)
router.post('/demo', async (req, res, next) => {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    const [[existing]] = await conn.query('SELECT COUNT(*) AS cnt FROM item_categories');
    if (existing.cnt > 0) {
      return res.status(400).json({
        message: 'Database already has data. Sample data can only be loaded into an empty database.',
      });
    }

    await conn.beginTransaction();

    // 1. Item Categories
    const categories = [
      ['Cold Coco Beverages', 'CC-BEV'],
      ['Cocoa & Chocolate', 'COCOA'],
      ['Dairy & Cream', 'DAIRY'],
      ['Toppings & Nuts', 'TOPPING'],
      ['Packaging & Cups', 'PACK'],
    ];
    const catIds = [];
    for (const [name, code] of categories) {
      const [r] = await conn.query(
        'INSERT INTO item_categories (category_name, category_code) VALUES (?, ?)',
        [name, code]
      );
      catIds.push(r.insertId);
    }

    // 2. Item Master
    const items = [
      ['Signature Cold Coco 250ml', catIds[0], 'CC-SIG-250', 'Signature Cold Coco (250ml)', 'Bottle', 90.0],
      ['Belgian Dark Cold Coco 300ml', catIds[0], 'CC-BEL-300', 'Belgian Dark Cold Coco (300ml)', 'Bottle', 130.0],
      ['Choco Chip Cold Coco Shake', catIds[0], 'CC-CHP-350', 'Choco Chip Cold Coco', 'Cup', 110.0],
      ['Dutch Processed Cocoa Powder', catIds[1], 'RAW-COCOA-KG', 'Dutch Cocoa Powder', 'Kg', 680.0],
      ['Dark Couverture Chocolate Block', catIds[1], 'RAW-CHOC-KG', 'Dark Chocolate Block', 'Kg', 820.0],
      ['Full Cream Fresh Milk', catIds[2], 'DRY-MILK-L', 'Full Cream Milk', 'Litre', 72.0],
      ['Roasted Cashew & Almond Crumb', catIds[3], 'TOP-NUTS-KG', 'Cashew Almond Crumb', 'Kg', 950.0],
      ['CocoBrand Printed Cup 300ml', catIds[4], 'PKG-CUP-300', 'Printed Cold Coco Cup 300ml', 'Pack', 180.0],
    ];
    const itemIds = [];
    for (const [name, catId, code, printName, uom, price] of items) {
      const [r] = await conn.query(
        `INSERT INTO items (item_name, category_id, item_code, print_name, uom, sales_price)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [name, catId, code, printName, uom, price]
      );
      itemIds.push({ id: r.insertId, name, uom, price });
    }

    // 3. Vendors
    const [v1] = await conn.query(
      `INSERT INTO vendors (vendor_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Velvet Bean Cocoa Traders',
        'Plot 42, GIDC Food Park, Surat, Gujarat 395003',
        '9825011223',
        'Ramesh Patel',
        '24AAACV1234F1Z5',
        'Suresh Patel',
        '9825099887',
        'HDFC Bank | A/C: 50200012345678 | IFSC: HDFC0000421',
        'Net 15 Days',
      ]
    );
    const [v2] = await conn.query(
      `INSERT INTO vendors (vendor_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Saurashtra Dairy Co-op',
        'Dairy Circle, Ring Road, Rajkot, Gujarat 360005',
        '9879044556',
        'Maheshbhai Jadeja',
        '24AABCS9988D1Z2',
        'Kiran Jadeja',
        '9879044557',
        'SBI Bank | A/C: 30987654321 | IFSC: SBIN0001245',
        'Weekly Settlement',
      ]
    );

    // 4. Customers
    const [c1] = await conn.query(
      `INSERT INTO customers (customer_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'ChocoChill Parlour & Cafe',
        'Shop 12, CG Road, Navrangpura, Ahmedabad 380009',
        '9898123456',
        'Aarav Shah',
        '24AAACC4321B1Z8',
        'Meera Shah',
        '9898123457',
        'ICICI Bank | A/C: 002405009911 | IFSC: ICIC0000024',
        'Cash on Delivery',
      ]
    );
    const [c2] = await conn.query(
      `INSERT INTO customers (customer_name, address, number, contact_person_name, gst_number, alternate_name, alternate_number, bank_details, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Surat Cold Coco Junction',
        'Near Chowk Bazaar, Athwa Lines, Surat 395001',
        '9724088776',
        'Devang Desai',
        '24AABCS7766E1Z1',
        'Pratik Desai',
        '9724088775',
        'Axis Bank | A/C: 919020045678 | IFSC: UTIB0000112',
        'Net 7 Days',
      ]
    );

    const today = new Date().toISOString().slice(0, 10);

    // 5. Create sample GRNs & update stock
    const grn1Items = [
      { idx: 0, qty: 120, val: 55 },
      { idx: 1, qty: 80, val: 78 },
      { idx: 3, qty: 25, val: 490 },
      { idx: 4, qty: 20, val: 610 },
    ];
    const grn1Total = grn1Items.reduce((s, x) => s + x.qty * x.val, 0);
    const [g1] = await conn.query(
      `INSERT INTO grns (grn_no, grn_date, vendor_id, vendor_bill_no, vendor_bill_date, notes, total_value)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['GRN-2026-0001', today, v1.insertId, 'VB-8841', today, 'Initial Cold Coco & Cocoa Batch', grn1Total]
    );
    for (const line of grn1Items) {
      const it = itemIds[line.idx];
      const lineTotal = line.qty * line.val;
      await conn.query(
        `INSERT INTO grn_items (grn_id, item_id, item_quantity, uom, item_value, total_value) VALUES (?, ?, ?, ?, ?, ?)`,
        [g1.insertId, it.id, line.qty, it.uom, line.val, lineTotal]
      );
      await conn.query('UPDATE items SET current_stock = current_stock + ?, avg_cost = ? WHERE id = ?', [
        line.qty,
        line.val,
        it.id,
      ]);
      await conn.query(
        `INSERT INTO stock_ledger (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'IN', 'GRN', ?, 'GRN-2026-0001', 'Velvet Bean Cocoa Traders', ?, ?, ?, ?, ?)`,
        [it.id, g1.insertId, line.qty, line.val, lineTotal, line.qty, today]
      );
    }

    const grn2Items = [
      { idx: 2, qty: 90, val: 65 },
      { idx: 5, qty: 100, val: 58 },
      { idx: 7, qty: 30, val: 135 },
    ];
    const grn2Total = grn2Items.reduce((s, x) => s + x.qty * x.val, 0);
    const [g2] = await conn.query(
      `INSERT INTO grns (grn_no, grn_date, vendor_id, vendor_bill_no, vendor_bill_date, notes, total_value)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['GRN-2026-0002', today, v2.insertId, 'SD-4109', today, 'Daily Fresh Milk & Cup Supply', grn2Total]
    );
    for (const line of grn2Items) {
      const it = itemIds[line.idx];
      const lineTotal = line.qty * line.val;
      await conn.query(
        `INSERT INTO grn_items (grn_id, item_id, item_quantity, uom, item_value, total_value) VALUES (?, ?, ?, ?, ?, ?)`,
        [g2.insertId, it.id, line.qty, it.uom, line.val, lineTotal]
      );
      await conn.query('UPDATE items SET current_stock = current_stock + ?, avg_cost = ? WHERE id = ?', [
        line.qty,
        line.val,
        it.id,
      ]);
      await conn.query(
        `INSERT INTO stock_ledger (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'IN', 'GRN', ?, 'GRN-2026-0002', 'Saurashtra Dairy Co-op', ?, ?, ?, ?, ?)`,
        [it.id, g2.insertId, line.qty, line.val, lineTotal, line.qty, today]
      );
    }

    // 6. Create sample Sales & deduct stock
    const sale1Lines = [
      { idx: 0, qty: 40, price: 90 },
      { idx: 1, qty: 25, price: 130 },
    ];
    const sale1Total = sale1Lines.reduce((s, x) => s + x.qty * x.price, 0);
    const [s1] = await conn.query(
      `INSERT INTO sales (sale_no, sale_date, customer_id, payment_status, notes, total_value)
       VALUES (?, ?, ?, 'Paid', ?, ?)`,
      ['INV-2026-0001', today, c1.insertId, 'Morning Cold Coco Dispatch', sale1Total]
    );
    for (const line of sale1Lines) {
      const it = itemIds[line.idx];
      const lineTotal = line.qty * line.price;
      await conn.query(
        `INSERT INTO sale_items (sale_id, item_id, item_qty, item_price, uom, total_value) VALUES (?, ?, ?, ?, ?, ?)`,
        [s1.insertId, it.id, line.qty, line.price, it.uom, lineTotal]
      );
      await conn.query('UPDATE items SET current_stock = current_stock - ? WHERE id = ?', [line.qty, it.id]);
      const [[bal]] = await conn.query('SELECT current_stock FROM items WHERE id = ?', [it.id]);
      await conn.query(
        `INSERT INTO stock_ledger (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'OUT', 'SALE', ?, 'INV-2026-0001', 'ChocoChill Parlour & Cafe', ?, ?, ?, ?, ?)`,
        [it.id, s1.insertId, -line.qty, line.price, lineTotal, bal.current_stock, today]
      );
    }

    const sale2Lines = [
      { idx: 0, qty: 30, price: 90 },
      { idx: 2, qty: 35, price: 110 },
    ];
    const sale2Total = sale2Lines.reduce((s, x) => s + x.qty * x.price, 0);
    const [s2] = await conn.query(
      `INSERT INTO sales (sale_no, sale_date, customer_id, payment_status, notes, total_value)
       VALUES (?, ?, ?, 'Pending', ?, ?)`,
      ['INV-2026-0002', today, c2.insertId, 'Evening Counter Supply', sale2Total]
    );
    for (const line of sale2Lines) {
      const it = itemIds[line.idx];
      const lineTotal = line.qty * line.price;
      await conn.query(
        `INSERT INTO sale_items (sale_id, item_id, item_qty, item_price, uom, total_value) VALUES (?, ?, ?, ?, ?, ?)`,
        [s2.insertId, it.id, line.qty, line.price, it.uom, lineTotal]
      );
      await conn.query('UPDATE items SET current_stock = current_stock - ? WHERE id = ?', [line.qty, it.id]);
      const [[bal]] = await conn.query('SELECT current_stock FROM items WHERE id = ?', [it.id]);
      await conn.query(
        `INSERT INTO stock_ledger (item_id, movement_type, ref_type, ref_id, ref_no, party_name, qty_change, unit_value, total_value, balance_qty, movement_date)
         VALUES (?, 'OUT', 'SALE', ?, 'INV-2026-0002', 'Surat Cold Coco Junction', ?, ?, ?, ?, ?)`,
        [it.id, s2.insertId, -line.qty, line.price, lineTotal, bal.current_stock, today]
      );
    }

    await conn.commit();
    res.status(201).json({ message: 'Cold Coco sample data loaded successfully!' });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
