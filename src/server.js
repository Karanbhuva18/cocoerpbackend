const express = require('express');
const cors = require('cors');
require('dotenv').config();

const { initDatabase } = require('./config/db');
const categoriesRouter = require('./routes/categories');
const itemsRouter = require('./routes/items');
const vendorsRouter = require('./routes/vendors');
const customersRouter = require('./routes/customers');
const grnsRouter = require('./routes/grns');
const salesRouter = require('./routes/sales');
const reportsRouter = require('./routes/reports');
const seedRouter = require('./routes/seed');

const app = express();
const PORT = Number(process.env.PORT) || 5000;

app.use(cors());
app.use(express.json());

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: 'CocoERP API', database: process.env.DB_NAME || 'cocoerp' });
});

// Entity & Report Routes
app.use('/api/categories', categoriesRouter);
app.use('/api/items', itemsRouter);
app.use('/api/vendors', vendorsRouter);
app.use('/api/customers', customersRouter);
app.use('/api/grns', grnsRouter);
app.use('/api/sales', salesRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/seed', seedRouter);

// Global error handler
app.use((err, req, res, next) => {
  console.error('API Error:', err);
  res.status(err.status || 500).json({
    message: err.message || 'Internal server error',
  });
});

async function start() {
  try {
    await initDatabase();
    app.listen(PORT, () => {
      console.log(`CocoERP Backend Server running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to initialize MySQL database:', err.message);
    console.error(
      'Make sure MySQL is running locally on localhost:3306 with user "root" and empty password (or update backend/.env).'
    );
    process.exit(1);
  }
}

start();
