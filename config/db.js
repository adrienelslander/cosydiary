require('dotenv').config();
const mysql = require('mysql2');

// Fuseau horaire de l'application (dates affichées, rappels, statistiques).
// Défini avant toute manipulation de date.
if (!process.env.TZ) process.env.TZ = process.env.APP_TIMEZONE || 'Europe/Paris';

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
    // Les colonnes DATE sont renvoyées telles quelles ("2026-02-14") : aucun décalage d'un jour.
    dateStrings: ['DATE'],
    // Les horodatages sont échangés en UTC avec la base : l'heure exacte est conservée
    // quel que soit le fuseau du serveur MySQL ou de Node.
    timezone: 'Z'
});

pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
});

const promisePool = pool.promise();

/** Date locale (fuseau de l'application) au format AAAA-MM-JJ */
function localDate(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d)) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

module.exports = { pool, promisePool, localDate };
