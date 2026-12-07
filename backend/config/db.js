const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306', 10),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'eduvance_spms',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
});

// Helper for transaction queries
async function query(sql, params) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

// Test database connection
async function testConnection() {
  try {
    const connection = await pool.getConnection();
    console.log('✓ Successfully connected to MySQL database:', process.env.DB_NAME || 'eduvance_spms');
    connection.release();
    return true;
  } catch (error) {
    console.error('✗ MySQL Connection Error:', error.message);
    return false;
  }
}

module.exports = {
  pool,
  query,
  testConnection
};
