require('dotenv').config();
const mysql = require('mysql2');

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
    user: process.env.DB_USER || 'cosyuser',
    password: process.env.DB_PASSWORD || 'password',
    database: process.env.DB_NAME || 'CosyDiary',
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    // Les colonnes DATE sont renvoyées telles quelles ("2026-02-14") pour éviter
    // tout décalage d'un jour lié aux fuseaux horaires.
    dateStrings: ['DATE']
});

const promisePool = pool.promise();

module.exports = { pool, promisePool };
