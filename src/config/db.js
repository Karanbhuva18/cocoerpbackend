const mysql = require('mysql2/promise');
const fs = require('fs');
require('dotenv').config();

const DB_HOST = process.env.DB_HOST || 'localhost';
const USE_SSL =
  process.env.DB_SSL === 'true' ||
  DB_HOST.includes('tidbcloud.com');

function buildSslConfig() {
  if (!USE_SSL) return undefined;
  const ssl = {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
  };
  if (process.env.DB_CA_PATH && fs.existsSync(process.env.DB_CA_PATH)) {
    ssl.ca = fs.readFileSync(process.env.DB_CA_PATH, 'utf8');
  }
  return ssl;
}

const DB_CONFIG = {
  host: DB_HOST,
  port: Number(process.env.DB_PORT) || (USE_SSL ? 4000 : 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : '',
  database: process.env.DB_NAME || 'cocoerp',
  ssl: buildSslConfig(),
};

let pool;

async function initDatabase() {
  // 1. Connect without database first to ensure `cocoerp` database exists
  const bootstrapConn = await mysql.createConnection({
    host: DB_CONFIG.host,
    port: DB_CONFIG.port,
    user: DB_CONFIG.user,
    password: DB_CONFIG.password,
    ssl: DB_CONFIG.ssl,
  });

  await bootstrapConn.query(
    `CREATE DATABASE IF NOT EXISTS \`${DB_CONFIG.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await bootstrapConn.end();

  // 2. Create connection pool to `cocoerp`
  pool = mysql.createPool({
    ...DB_CONFIG,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    decimalNumbers: true,
  });

  // 3. Ensure all tables exist
  const statements = [
    `CREATE TABLE IF NOT EXISTS item_categories (
      id INT AUTO_INCREMENT PRIMARY KEY,
      category_name VARCHAR(150) NOT NULL UNIQUE,
      category_code VARCHAR(50) NOT NULL UNIQUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      item_name VARCHAR(200) NOT NULL,
      category_id INT NOT NULL,
      item_code VARCHAR(60) NOT NULL UNIQUE,
      print_name VARCHAR(200) NOT NULL,
      uom VARCHAR(50) NOT NULL,
      sales_price DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
      current_stock DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
      avg_cost DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_items_category FOREIGN KEY (category_id) REFERENCES item_categories(id) ON DELETE RESTRICT
    )`,
    `CREATE TABLE IF NOT EXISTS vendors (
      id INT AUTO_INCREMENT PRIMARY KEY,
      vendor_name VARCHAR(200) NOT NULL,
      address TEXT,
      number VARCHAR(30) NOT NULL,
      contact_person_name VARCHAR(150),
      gst_number VARCHAR(30),
      alternate_name VARCHAR(150),
      alternate_number VARCHAR(30),
      bank_details TEXT,
      payment_terms VARCHAR(150),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS customers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      customer_name VARCHAR(200) NOT NULL,
      address TEXT,
      number VARCHAR(30) NOT NULL,
      contact_person_name VARCHAR(150),
      gst_number VARCHAR(30),
      alternate_name VARCHAR(150),
      alternate_number VARCHAR(30),
      bank_details TEXT,
      payment_terms VARCHAR(150),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS grns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      grn_no VARCHAR(60) NOT NULL UNIQUE,
      grn_date DATE NOT NULL,
      vendor_id INT NOT NULL,
      vendor_bill_no VARCHAR(100) NOT NULL,
      vendor_bill_date DATE NOT NULL,
      notes TEXT,
      total_value DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_grns_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE RESTRICT
    )`,
    `CREATE TABLE IF NOT EXISTS grn_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      grn_id INT NOT NULL,
      item_id INT NOT NULL,
      item_quantity DECIMAL(12, 3) NOT NULL,
      uom VARCHAR(50) NOT NULL,
      item_value DECIMAL(12, 2) NOT NULL,
      total_value DECIMAL(14, 2) NOT NULL,
      CONSTRAINT fk_grn_items_grn FOREIGN KEY (grn_id) REFERENCES grns(id) ON DELETE CASCADE,
      CONSTRAINT fk_grn_items_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE RESTRICT
    )`,
    `CREATE TABLE IF NOT EXISTS sales (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sale_no VARCHAR(60) NOT NULL UNIQUE,
      sale_date DATE NOT NULL,
      customer_id INT NOT NULL,
      payment_status ENUM('Paid', 'Pending', 'Partial') DEFAULT 'Paid',
      notes TEXT,
      total_value DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_sales_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
    )`,
    `CREATE TABLE IF NOT EXISTS sale_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sale_id INT NOT NULL,
      item_id INT NOT NULL,
      item_qty DECIMAL(12, 3) NOT NULL,
      item_price DECIMAL(12, 2) NOT NULL,
      uom VARCHAR(50) NOT NULL,
      total_value DECIMAL(14, 2) NOT NULL,
      CONSTRAINT fk_sale_items_sale FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      CONSTRAINT fk_sale_items_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE RESTRICT
    )`,
    `CREATE TABLE IF NOT EXISTS stock_ledger (
      id INT AUTO_INCREMENT PRIMARY KEY,
      item_id INT NOT NULL,
      movement_type ENUM('IN', 'OUT') NOT NULL,
      ref_type ENUM('GRN', 'SALE') NOT NULL,
      ref_id INT NOT NULL,
      ref_no VARCHAR(60) NOT NULL,
      party_name VARCHAR(200),
      qty_change DECIMAL(12, 3) NOT NULL,
      unit_value DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
      total_value DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      balance_qty DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
      movement_date DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_ledger_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
    )`,
  ];

  for (const sql of statements) {
    await pool.query(sql);
  }

  console.log(`MySQL connected & database "${DB_CONFIG.database}" initialized.`);
  return pool;
}

function getPool() {
  if (!pool) {
    throw new Error('Database pool not initialized yet.');
  }
  return pool;
}

module.exports = { initDatabase, getPool };
