const mysql = require('mysql2/promise');
const crypto = require('crypto');

let connection;

// اتصال به دیتابیس
async function getDB() {
    if (!connection) {
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || 'shakila_db',
            port: process.env.DB_PORT || 3306,
            waitForConnections: true,
            connectionLimit: 10,
            queueLimit: 0
        });
    }
    return connection;
}

// ساخت جداول
async function initDB() {
    const db = await getDB();

    console.log('♡ در حال ساخت جداول دیتابیس...');

    // جدول حساب‌ها
    await db.execute(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(50) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      role ENUM('admin', 'viewer') DEFAULT 'viewer',
      avatar VARCHAR(255) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_username (username)
    )
  `);

    // جدول آیتم‌ها (خاطرات، پروژه‌ها، نوشته‌ها، عکس‌ها)
    await db.execute(`
    CREATE TABLE IF NOT EXISTS items (
      id VARCHAR(50) PRIMARY KEY,
      type ENUM('memories', 'projects', 'writings', 'photos') NOT NULL,
      title VARCHAR(255) DEFAULT '',
      content TEXT,
      description TEXT,
      image VARCHAR(255) DEFAULT '',
      date VARCHAR(50),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_type (type),
      INDEX idx_created (created_at)
    )
  `);

    // جدول تنظیمات
    await db.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key_name VARCHAR(50) PRIMARY KEY,
      value TEXT,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

    // جدول Session ها
    await db.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      token VARCHAR(255) PRIMARY KEY,
      username VARCHAR(50) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_username (username)
    )
  `);

    // اضافه کردن حساب‌های پیش‌فرض
    const [rows] = await db.execute('SELECT COUNT(*) as count FROM accounts');
    if (rows[0].count === 0) {
        await db.execute(
            'INSERT INTO accounts (username, password, role) VALUES (?, ?, ?)',
            ['admin', 'shakila', 'admin']
        );
        await db.execute(
            'INSERT INTO accounts (username, password, role) VALUES (?, ?, ?)',
            ['shakila', 'shakila', 'viewer']
        );
        console.log('✓ حساب‌های پیش‌فرض ساخته شدند');
    }

    // اضافه کردن تنظیمات پیش‌فرض
    const [settingsRows] = await db.execute('SELECT COUNT(*) as count FROM settings');
    if (settingsRows[0].count === 0) {
        await db.execute(
            'INSERT INTO settings (key_name, value) VALUES (?, ?)',
            ['theme', 'default']
        );
        await db.execute(
            'INSERT INTO settings (key_name, value) VALUES (?, ?)',
            ['quote', '']
        );
        console.log('✓ تنظیمات پیش‌فرض ساخته شدند');
    }

    console.log('✓ دیتابیس آماده است');
}

// توابع کمکی
async function getSetting(key) {
    const db = await getDB();
    const [rows] = await db.execute('SELECT value FROM settings WHERE key_name = ?', [key]);
    return rows.length > 0 ? rows[0].value : null;
}

async function setSetting(key, value) {
    const db = await getDB();
    await db.execute(
        'INSERT INTO settings (key_name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?',
        [key, value, value]
    );
}

async function getAccount(username) {
    const db = await getDB();
    const [rows] = await db.execute('SELECT * FROM accounts WHERE username = ?', [username]);
    return rows.length > 0 ? rows[0] : null;
}

async function updateAccount(username, updates) {
    const db = await getDB();
    const fields = [];
    const values = [];

    Object.keys(updates).forEach(key => {
        fields.push(`${key} = ?`);
        values.push(updates[key]);
    });

    values.push(username);
    await db.execute(
        `UPDATE accounts SET ${fields.join(', ')} WHERE username = ?`,
        values
    );
}

async function createSession(token, username) {
    const db = await getDB();
    await db.execute(
        'INSERT INTO sessions (token, username) VALUES (?, ?)',
        [token, username]
    );
}

async function getSession(token) {
    const db = await getDB();
    const [rows] = await db.execute('SELECT username FROM sessions WHERE token = ?', [token]);
    return rows.length > 0 ? rows[0].username : null;
}

async function deleteSession(token) {
    const db = await getDB();
    await db.execute('DELETE FROM sessions WHERE token = ?', [token]);
}

module.exports = {
    getDB,
    initDB,
    getSetting,
    setSetting,
    getAccount,
    updateAccount,
    createSession,
    getSession,
    deleteSession
};