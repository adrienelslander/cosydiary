require('dotenv').config();
const mysql = require('mysql2');

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'cosyuser',
    password: process.env.DB_PASSWORD || 'password',
    database: process.env.DB_NAME || 'CosyDiary',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

const promisePool = pool.promise();

// Test de connexion
pool.getConnection((err, connection) => {
    if (err) {
        console.error('❌ Erreur de connexion à MariaDB:', err);
        return;
    }
    console.log('✅ Connecté à MariaDB');
    connection.release();
});

module.exports = { pool, promisePool };

