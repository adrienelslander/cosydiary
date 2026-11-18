/**
 * Cosy Diary - Migrations automatiques et idempotentes
 *
 * - Peut être exécuté plusieurs fois sans risque (chaque étape vérifie l'état actuel).
 * - N'efface jamais de données : uniquement des ajouts de tables / colonnes / index
 *   et des réparations de cohérence (couple_id manquants ou désynchronisés).
 *
 * Utilisation : lancé automatiquement au démarrage du serveur,
 * ou manuellement avec `npm run migrate`.
 */
require('dotenv').config();
const { v4: uuidv4 } = require('uuid');
const { promisePool } = require('../config/db');

const TABLE_OPTS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

async function tableExists(conn, table) {
    const [rows] = await conn.query(
        'SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?',
        [table]
    );
    return rows.length > 0;
}

async function columnExists(conn, table, column) {
    const [rows] = await conn.query(
        'SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
        [table, column]
    );
    return rows.length > 0;
}

async function indexExists(conn, table, index) {
    const [rows] = await conn.query(
        'SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?',
        [table, index]
    );
    return rows.length > 0;
}

async function addColumn(conn, table, column, definition, log) {
    if (!(await columnExists(conn, table, column))) {
        await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        log(`+ colonne ${table}.${column}`);
    }
}

async function addIndex(conn, table, index, columns, log) {
    if (!(await indexExists(conn, table, index))) {
        await conn.query(`CREATE INDEX \`${index}\` ON \`${table}\` (${columns})`);
        log(`+ index ${table}.${index}`);
    }
}

async function createTables(conn, log) {
    const tables = {
        couples: `
            CREATE TABLE couples (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_code VARCHAR(20) NOT NULL UNIQUE,
                couple_start_date DATE DEFAULT NULL,
                yearly_goal INT NOT NULL DEFAULT 150,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ${TABLE_OPTS}`,
        users: `
            CREATE TABLE users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL UNIQUE,
                username VARCHAR(100) NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                couple_id INT DEFAULT NULL,
                partner_id INT DEFAULT NULL,
                couple_code VARCHAR(20) UNIQUE,
                avatar_url VARCHAR(500) DEFAULT NULL,
                birthday DATE DEFAULT NULL,
                bio TEXT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE SET NULL,
                FOREIGN KEY (partner_id) REFERENCES users(id) ON DELETE SET NULL
            ) ${TABLE_OPTS}`,
        activities: `
            CREATE TABLE activities (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT,
                activite VARCHAR(255) NOT NULL,
                ressenti TEXT,
                date DATE NOT NULL,
                heure TIME,
                lieu VARCHAR(255),
                mood TINYINT DEFAULT NULL,
                category VARCHAR(40) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            ) ${TABLE_OPTS}`,
        messages: `
            CREATE TABLE messages (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                sender_id INT NOT NULL,
                receiver_id INT NOT NULL,
                content TEXT NOT NULL,
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE,
                FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        photos: `
            CREATE TABLE photos (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT NOT NULL,
                filename VARCHAR(255) NOT NULL,
                original_name VARCHAR(255) NOT NULL,
                mime_type VARCHAR(100) NOT NULL,
                size INT NOT NULL,
                caption TEXT DEFAULT NULL,
                taken_at DATE DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        special_dates: `
            CREATE TABLE special_dates (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT NOT NULL,
                title VARCHAR(255) NOT NULL,
                date DATE NOT NULL,
                type ENUM('birthday', 'anniversary', 'custom') NOT NULL,
                recurring BOOLEAN DEFAULT TRUE,
                notes TEXT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        wishes: `
            CREATE TABLE wishes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT DEFAULT NULL,
                title VARCHAR(255) NOT NULL,
                notes TEXT DEFAULT NULL,
                category VARCHAR(40) DEFAULT NULL,
                done BOOLEAN NOT NULL DEFAULT FALSE,
                done_at DATE DEFAULT NULL,
                activity_id INT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            ) ${TABLE_OPTS}`,
        push_subscriptions: `
            CREATE TABLE push_subscriptions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                endpoint_hash CHAR(64) NOT NULL UNIQUE,
                endpoint TEXT NOT NULL,
                p256dh VARCHAR(255) NOT NULL,
                auth VARCHAR(255) NOT NULL,
                user_agent VARCHAR(255) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        app_settings: `
            CREATE TABLE app_settings (
                name VARCHAR(64) PRIMARY KEY,
                value TEXT
            ) ${TABLE_OPTS}`,
        notification_log: `
            CREATE TABLE notification_log (
                \`key\` VARCHAR(191) PRIMARY KEY,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ${TABLE_OPTS}`
    };

    for (const [name, ddl] of Object.entries(tables)) {
        if (!(await tableExists(conn, name))) {
            await conn.query(ddl);
            log(`+ table ${name}`);
        }
    }
}

async function addMissingColumns(conn, log) {
    await addColumn(conn, 'couples', 'couple_start_date', 'DATE DEFAULT NULL', log);
    await addColumn(conn, 'couples', 'yearly_goal', 'INT NOT NULL DEFAULT 150', log);

    await addColumn(conn, 'users', 'couple_id', 'INT DEFAULT NULL', log);
    await addColumn(conn, 'users', 'avatar_url', 'VARCHAR(500) DEFAULT NULL', log);
    await addColumn(conn, 'users', 'birthday', 'DATE DEFAULT NULL', log);
    await addColumn(conn, 'users', 'bio', 'TEXT DEFAULT NULL', log);

    // Colonnes couple_id : ajoutées en NULL autorisé sur les bases anciennes
    // (le remplissage est fait juste après, sans jamais supprimer de lignes).
    await addColumn(conn, 'activities', 'couple_id', 'INT DEFAULT NULL', log);
    await addColumn(conn, 'activities', 'mood', 'TINYINT DEFAULT NULL', log);
    await addColumn(conn, 'activities', 'category', 'VARCHAR(40) DEFAULT NULL', log);

    await addColumn(conn, 'messages', 'couple_id', 'INT DEFAULT NULL', log);

    await addColumn(conn, 'photos', 'couple_id', 'INT DEFAULT NULL', log);
    await addColumn(conn, 'photos', 'caption', 'TEXT DEFAULT NULL', log);
    // Nouvelle fonctionnalité : date (facultative) de la photo
    await addColumn(conn, 'photos', 'taken_at', 'DATE DEFAULT NULL', log);

    await addColumn(conn, 'special_dates', 'couple_id', 'INT DEFAULT NULL', log);

    // v4.1 : miniatures, favoris, photos rattachées à un souvenir
    await addColumn(conn, 'photos', 'thumb_filename', 'VARCHAR(255) DEFAULT NULL', log);
    await addColumn(conn, 'photos', 'width', 'INT DEFAULT NULL', log);
    await addColumn(conn, 'photos', 'height', 'INT DEFAULT NULL', log);
    await addColumn(conn, 'photos', 'is_favorite', 'BOOLEAN NOT NULL DEFAULT FALSE', log);
    await addColumn(conn, 'photos', 'activity_id', 'INT DEFAULT NULL', log);
}

async function repairCouples(conn, log) {
    // 1. Utilisateurs sans couple (ou pointant vers un couple inexistant) → on leur crée un couple
    const [orphans] = await conn.query(`
        SELECT u.id, u.couple_code, u.partner_id
        FROM users u
        LEFT JOIN couples c ON c.id = u.couple_id
        WHERE c.id IS NULL
    `);
    for (const u of orphans) {
        // Si le partenaire a déjà un couple valide, on rejoint celui-ci
        if (u.partner_id) {
            const [p] = await conn.query(
                'SELECT c.id FROM users p JOIN couples c ON c.id = p.couple_id WHERE p.id = ?',
                [u.partner_id]
            );
            if (p.length) {
                await conn.query('UPDATE users SET couple_id = ? WHERE id = ?', [p[0].id, u.id]);
                log(`~ utilisateur ${u.id} rattaché au couple ${p[0].id} de son partenaire`);
                continue;
            }
        }
        let code = u.couple_code;
        if (code) {
            const [taken] = await conn.query('SELECT id FROM couples WHERE couple_code = ?', [code]);
            if (taken.length) code = null;
        }
        if (!code) code = uuidv4().substring(0, 8).toUpperCase();
        const [r] = await conn.query('INSERT INTO couples (couple_code) VALUES (?)', [code]);
        await conn.query('UPDATE users SET couple_id = ? WHERE id = ?', [r.insertId, u.id]);
        if (!u.couple_code) {
            await conn.query('UPDATE users SET couple_code = ? WHERE id = ? AND couple_code IS NULL', [code, u.id]);
        }
        log(`~ couple ${r.insertId} créé pour l'utilisateur ${u.id}`);
    }

    // 2. Partenaires liés mais avec des couple_id différents → on fusionne dans le plus ancien
    const [pairs] = await conn.query(`
        SELECT u1.id AS a, u2.id AS b, u1.couple_id AS ca, u2.couple_id AS cb
        FROM users u1
        JOIN users u2 ON u1.partner_id = u2.id AND u2.partner_id = u1.id
        WHERE u1.id < u2.id AND u1.couple_id <> u2.couple_id
    `);
    for (const p of pairs) {
        const target = Math.min(p.ca, p.cb);
        const source = Math.max(p.ca, p.cb);
        for (const t of ['activities', 'messages', 'photos', 'special_dates', 'wishes']) {
            await conn.query(`UPDATE \`${t}\` SET couple_id = ? WHERE couple_id = ?`, [target, source]);
        }
        await conn.query('UPDATE users SET couple_id = ? WHERE id IN (?, ?)', [target, p.a, p.b]);
        log(`~ couples ${source} → ${target} fusionnés (utilisateurs ${p.a} & ${p.b})`);
    }

    // 3. Lignes sans couple_id → couple de leur auteur
    const backfills = [
        ['activities', 'user_id'],
        ['messages', 'sender_id'],
        ['photos', 'user_id'],
        ['special_dates', 'user_id']
    ];
    for (const [table, userCol] of backfills) {
        const [r] = await conn.query(`
            UPDATE \`${table}\` t
            JOIN users u ON u.id = t.\`${userCol}\`
            SET t.couple_id = u.couple_id
            WHERE t.couple_id IS NULL AND u.couple_id IS NOT NULL
        `);
        if (r.affectedRows) log(`~ ${r.affectedRows} ligne(s) ${table} rattachée(s) à leur couple`);
    }
}

async function addIndexes(conn, log) {
    await addIndex(conn, 'users', 'idx_users_couple_id', 'couple_id', log);
    await addIndex(conn, 'activities', 'idx_activities_couple_date', 'couple_id, date', log);
    await addIndex(conn, 'messages', 'idx_messages_couple_created', 'couple_id, created_at', log);
    await addIndex(conn, 'messages', 'idx_messages_receiver_read', 'receiver_id, is_read', log);
    await addIndex(conn, 'photos', 'idx_photos_couple_taken', 'couple_id, taken_at', log);
    await addIndex(conn, 'special_dates', 'idx_special_dates_couple', 'couple_id', log);
    await addIndex(conn, 'photos', 'idx_photos_activity', 'activity_id', log);
    await addIndex(conn, 'wishes', 'idx_wishes_couple', 'couple_id, done', log);
}

async function migrate({ quiet = false } = {}) {
    const changes = [];
    const log = (msg) => {
        changes.push(msg);
        if (!quiet) console.log(`   ${msg}`);
    };

    const conn = await promisePool.getConnection();
    try {
        await createTables(conn, log);
        await addMissingColumns(conn, log);
        await repairCouples(conn, log);
        await addIndexes(conn, log);
    } finally {
        conn.release();
    }
    return changes;
}

module.exports = { migrate };

if (require.main === module) {
    console.log('🛠  Migration de la base Cosy Diary...');
    migrate()
        .then((changes) => {
            console.log(changes.length ? `✅ ${changes.length} modification(s) appliquée(s).` : '✅ Base déjà à jour.');
            process.exit(0);
        })
        .catch((err) => {
            console.error('❌ Échec de la migration :', err.message);
            process.exit(1);
        });
}
