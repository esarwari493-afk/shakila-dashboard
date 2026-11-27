// تنظیمات پروژه - از متغیرهای محیطی یا مقادیر پیش‌فرض استفاده می‌کند

module.exports = {
    DB_HOST: process.env.DB_HOST || 'localhost',
    DB_USER: process.env.DB_USER || 'root',
    DB_PASSWORD: process.env.DB_PASSWORD || '',
    DB_NAME: process.env.DB_NAME || 'shakila_db',
    DB_PORT: parseInt(process.env.DB_PORT) || 3306,
    PORT: parseInt(process.env.PORT) || 3000
};