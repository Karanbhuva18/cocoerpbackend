const express = require('express');
const { getPool } = require('../config/db');

const router = express.Router();

// GET Dashboard overview metrics
router.get('/dashboard', async (req, res, next) => {
  try {
    const pool = getPool();

    const [[counts]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM item_categories) AS total_categories,
        (SELECT COUNT(*) FROM items) AS total_items,
        (SELECT COUNT(*) FROM vendors) AS total_vendors,
        (SELECT COUNT(*) FROM customers) AS total_customers,
        (SELECT COUNT(*) FROM grns) AS total_grns,
        (SELECT COUNT(*) FROM sales) AS total_sales,
        (SELECT COALESCE(SUM(total_value), 0) FROM grns) AS total_purchase_value,
        (SELECT COALESCE(SUM(total_value), 0) FROM sales) AS total_sales_value,
        (SELECT COALESCE(SUM(current_stock * avg_cost), 0) FROM items) AS total_stock_value,
        (SELECT COALESCE(SUM(current_stock), 0) FROM items) AS total_stock_qty
    `);

    const [lowStockItems] = await pool.query(`
      SELECT i.id, i.item_name, i.item_code, i.uom, i.current_stock, i.avg_cost, c.category_name
      FROM items i
      INNER JOIN item_categories c ON c.id = i.category_id
      WHERE i.current_stock <= 10
      ORDER BY i.current_stock ASC
      LIMIT 8
    `);

    const [recentGrns] = await pool.query(`
      SELECT g.id, g.grn_no, g.grn_date, g.vendor_bill_no, g.total_value, v.vendor_name
      FROM grns g
      INNER JOIN vendors v ON v.id = g.vendor_id
      ORDER BY g.grn_date DESC, g.id DESC
      LIMIT 5
    `);

    const [recentSales] = await pool.query(`
      SELECT s.id, s.sale_no, s.sale_date, s.payment_status, s.total_value, c.customer_name
      FROM sales s
      INNER JOIN customers c ON c.id = s.customer_id
      ORDER BY s.sale_date DESC, s.id DESC
      LIMIT 5
    `);

    const [topCustomers] = await pool.query(`
      SELECT
        c.id,
        c.customer_name,
        COUNT(DISTINCT s.id) AS orders_count,
        COALESCE(SUM(s.total_value), 0) AS total_revenue
      FROM customers c
      INNER JOIN sales s ON s.customer_id = c.id
      GROUP BY c.id, c.customer_name
      ORDER BY total_revenue DESC
      LIMIT 5
    `);

    const [topItems] = await pool.query(`
      SELECT
        i.id,
        i.item_name,
        i.uom,
        COALESCE(SUM(si.item_qty), 0) AS total_qty_sold,
        COALESCE(SUM(si.total_value), 0) AS total_sales_value
      FROM items i
      INNER JOIN sale_items si ON si.item_id = i.id
      GROUP BY i.id, i.item_name, i.uom
      ORDER BY total_sales_value DESC
      LIMIT 5
    `);

    res.json({
      counts,
      lowStockItems,
      recentGrns,
      recentSales,
      topCustomers,
      topItems,
    });
  } catch (err) {
    next(err);
  }
});

// GET Stock Report (Item Name, Item QTY, Item Value, Stock Value)
router.get('/stock', async (req, res, next) => {
  try {
    const { categoryId, search, stockStatus } = req.query;
    const pool = getPool();

    let sql = `
      SELECT
        i.id,
        i.item_name,
        i.item_code,
        i.print_name,
        i.uom,
        i.sales_price,
        c.id AS category_id,
        c.category_name,
        c.category_code,
        i.current_stock AS item_qty,
        i.avg_cost AS item_value,
        ROUND(i.current_stock * i.avg_cost, 2) AS stock_value,
        ROUND(i.current_stock * i.sales_price, 2) AS potential_sales_value
      FROM items i
      INNER JOIN item_categories c ON c.id = i.category_id
      WHERE 1=1
    `;
    const params = [];

    if (categoryId) {
      sql += ' AND i.category_id = ?';
      params.push(categoryId);
    }
    if (search?.trim()) {
      sql += ' AND (i.item_name LIKE ? OR i.item_code LIKE ? OR c.category_name LIKE ?)';
      const term = `%${search.trim()}%`;
      params.push(term, term, term);
    }
    if (stockStatus === 'out') {
      sql += ' AND i.current_stock <= 0';
    } else if (stockStatus === 'low') {
      sql += ' AND i.current_stock > 0 AND i.current_stock <= 10';
    } else if (stockStatus === 'in') {
      sql += ' AND i.current_stock > 10';
    }

    sql += ' ORDER BY i.item_name ASC';

    const [rows] = await pool.query(sql, params);
    const summary = rows.reduce(
      (acc, r) => {
        acc.total_items += 1;
        acc.total_qty += Number(r.item_qty || 0);
        acc.total_stock_value += Number(r.stock_value || 0);
        acc.total_potential_sales_value += Number(r.potential_sales_value || 0);
        if (Number(r.item_qty) <= 0) acc.out_of_stock_count += 1;
        else if (Number(r.item_qty) <= 10) acc.low_stock_count += 1;
        return acc;
      },
      {
        total_items: 0,
        total_qty: 0,
        total_stock_value: 0,
        total_potential_sales_value: 0,
        out_of_stock_count: 0,
        low_stock_count: 0,
      }
    );

    res.json({ rows, summary });
  } catch (err) {
    next(err);
  }
});

// GET Stock Ledger for a specific item
router.get('/stock/:itemId/ledger', async (req, res, next) => {
  try {
    const pool = getPool();
    const [itemRows] = await pool.query(
      `SELECT i.*, c.category_name FROM items i INNER JOIN item_categories c ON c.id = i.category_id WHERE i.id = ?`,
      [req.params.itemId]
    );
    if (itemRows.length === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }
    const [ledger] = await pool.query(
      `SELECT * FROM stock_ledger WHERE item_id = ? ORDER BY movement_date DESC, id DESC`,
      [req.params.itemId]
    );
    res.json({ item: itemRows[0], ledger });
  } catch (err) {
    next(err);
  }
});

// GET Sales Report Customer (Item Name, Item QTY, Item Value, Total Value, Customer Name)
router.get('/sales-customer', async (req, res, next) => {
  try {
    const { customerId, itemId, fromDate, toDate, search } = req.query;
    const pool = getPool();

    let whereSql = 'WHERE 1=1';
    const params = [];

    if (customerId) {
      whereSql += ' AND s.customer_id = ?';
      params.push(customerId);
    }
    if (itemId) {
      whereSql += ' AND si.item_id = ?';
      params.push(itemId);
    }
    if (fromDate) {
      whereSql += ' AND s.sale_date >= ?';
      params.push(fromDate);
    }
    if (toDate) {
      whereSql += ' AND s.sale_date <= ?';
      params.push(toDate);
    }
    if (search?.trim()) {
      whereSql += ' AND (c.customer_name LIKE ? OR i.item_name LIKE ? OR s.sale_no LIKE ?)';
      const term = `%${search.trim()}%`;
      params.push(term, term, term);
    }

    const [rows] = await pool.query(
      `SELECT
         si.id,
         s.id AS sale_id,
         s.sale_no,
         s.sale_date,
         s.payment_status,
         c.id AS customer_id,
         c.customer_name,
         c.number AS customer_number,
         i.id AS item_id,
         i.item_name,
         i.item_code,
         si.uom,
         si.item_qty,
         si.item_price AS item_value,
         si.total_value
       FROM sale_items si
       INNER JOIN sales s ON s.id = si.sale_id
       INNER JOIN customers c ON c.id = s.customer_id
       INNER JOIN items i ON i.id = si.item_id
       ${whereSql}
       ORDER BY s.sale_date DESC, si.id DESC`,
      params
    );

    const [customerSummary] = await pool.query(
      `SELECT
         c.id AS customer_id,
         c.customer_name,
         c.number AS customer_number,
         COUNT(DISTINCT s.id) AS total_invoices,
         COALESCE(SUM(si.item_qty), 0) AS total_qty,
         COALESCE(SUM(si.total_value), 0) AS total_sales_value,
         MAX(s.sale_date) AS last_sale_date
       FROM sale_items si
       INNER JOIN sales s ON s.id = si.sale_id
       INNER JOIN customers c ON c.id = s.customer_id
       INNER JOIN items i ON i.id = si.item_id
       ${whereSql}
       GROUP BY c.id, c.customer_name, c.number
       ORDER BY total_sales_value DESC`,
      params
    );

    const summary = rows.reduce(
      (acc, r) => {
        acc.total_lines += 1;
        acc.total_qty += Number(r.item_qty || 0);
        acc.total_value += Number(r.total_value || 0);
        return acc;
      },
      { total_lines: 0, total_qty: 0, total_value: 0, unique_customers: customerSummary.length }
    );

    res.json({ rows, customerSummary, summary });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
