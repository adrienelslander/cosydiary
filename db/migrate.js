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
const { randomUUID: uuidv4 } = require('crypto');
const { promisePool } = require('../config/db');
const { copyCoupleData, COUPLE_TABLES } = require('../lib/couple');

// Version du schéma (enregistrée dans app_settings) — augmentée à chaque évolution
const SCHEMA_VERSION = 14;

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
        link_requests: `
            CREATE TABLE link_requests (
                id INT AUTO_INCREMENT PRIMARY KEY,
                from_user_id INT NOT NULL,
                to_user_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_link_request (from_user_id, to_user_id),
                FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        invitations: `
            CREATE TABLE invitations (
                token CHAR(32) PRIMARY KEY,
                user_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at DATETIME NOT NULL,
                used_at DATETIME DEFAULT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        password_resets: `
            CREATE TABLE password_resets (
                token_hash CHAR(64) PRIMARY KEY,
                user_id INT NOT NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        question_answers: `
            CREATE TABLE question_answers (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                day DATE NOT NULL,
                user_id INT NOT NULL,
                question VARCHAR(500) NOT NULL,
                answer TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_answer (couple_id, day, user_id),
                KEY idx_answers_couple_day (couple_id, day),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        films: `
            CREATE TABLE films (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT DEFAULT NULL,
                title VARCHAR(255) NOT NULL,
                year SMALLINT DEFAULT NULL,
                tmdb_id INT DEFAULT NULL,
                poster VARCHAR(255) DEFAULT NULL,
                overview TEXT DEFAULT NULL,
                genres VARCHAR(255) DEFAULT NULL,
                watched TINYINT(1) NOT NULL DEFAULT 0,
                watched_at DATE DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                deleted_at DATETIME DEFAULT NULL,
                deleted_by INT DEFAULT NULL,
                KEY idx_films_couple (couple_id, deleted_at),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            ) ${TABLE_OPTS}`,
        film_ratings: `
            CREATE TABLE film_ratings (
                film_id INT NOT NULL,
                user_id INT NOT NULL,
                rating TINYINT NOT NULL,
                comment TEXT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (film_id, user_id),
                FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        // Réactions (une par personne) sur un message, un souvenir ou une photo
        reactions: `
            CREATE TABLE reactions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                target_type VARCHAR(10) NOT NULL,
                target_id INT NOT NULL,
                user_id INT NOT NULL,
                reaction VARCHAR(16) NOT NULL,
                count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_reaction (target_type, target_id, user_id),
                KEY idx_reactions_couple (couple_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        // Humeurs successives de chacun (pour l'humeur du moment, et des statistiques plus tard)
        moods: `
            CREATE TABLE moods (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT NOT NULL,
                mood VARCHAR(16) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                KEY idx_moods_couple (couple_id, created_at),
                KEY idx_moods_user (user_id, created_at),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        places: `
            CREATE TABLE places (
                name_key VARCHAR(191) PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                lat DECIMAL(9,6) DEFAULT NULL,
                lng DECIMAL(9,6) DEFAULT NULL,
                label VARCHAR(255) DEFAULT NULL,
                found TINYINT(1) NOT NULL DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ${TABLE_OPTS}`,
        // Flèches dessinées à la main dans la conversation, d'un message à un autre
        chat_arrows: `
            CREATE TABLE chat_arrows (
                id INT AUTO_INCREMENT PRIMARY KEY,
                couple_id INT NOT NULL,
                user_id INT NOT NULL,
                from_id INT NOT NULL,
                to_id INT NOT NULL,
                shape MEDIUMTEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                KEY idx_arrows_couple (couple_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (from_id) REFERENCES messages(id) ON DELETE CASCADE,
                FOREIGN KEY (to_id) REFERENCES messages(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        // Codes envoyés par email (vérification de l'adresse, connexion sur un nouvel appareil)
        auth_challenges: `
            CREATE TABLE auth_challenges (
                id CHAR(32) PRIMARY KEY,
                user_id INT NOT NULL,
                kind VARCHAR(10) NOT NULL,
                email VARCHAR(255) NOT NULL,
                payload VARCHAR(255) DEFAULT NULL,
                code_hash CHAR(64) NOT NULL,
                attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
                sends TINYINT UNSIGNED NOT NULL DEFAULT 1,
                expires_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                used_at TIMESTAMP NULL DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                KEY idx_challenges_user (user_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ${TABLE_OPTS}`,
        // Appareils retenus 30 jours après une connexion avec code
        trusted_devices: `
            CREATE TABLE trusted_devices (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                token_hash CHAR(64) NOT NULL UNIQUE,
                user_agent VARCHAR(255) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_used_at TIMESTAMP NULL DEFAULT NULL,
                expires_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                KEY idx_trusted_user (user_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
    // Combo de cœurs : un seul message « cœur » dont le compteur augmente
    await addColumn(conn, 'messages', 'hearts', 'SMALLINT UNSIGNED NOT NULL DEFAULT 1', log);
    // Messages vocaux : type, fichier audio, durée (secondes)
    await addColumn(conn, 'messages', 'kind', "VARCHAR(10) NOT NULL DEFAULT 'text'", log);
    await addColumn(conn, 'messages', 'attachment', 'VARCHAR(255) DEFAULT NULL', log);
    await addColumn(conn, 'messages', 'duration', 'SMALLINT UNSIGNED DEFAULT NULL', log);
    await addColumn(conn, 'messages', 'attachment_size', 'INT UNSIGNED DEFAULT NULL', log);
    await addColumn(conn, 'users', 'email_verified_at', 'TIMESTAMP NULL DEFAULT NULL', log);
    // Réponse à un message précis
    await addColumn(conn, 'messages', 'reply_to', 'INT DEFAULT NULL', log);
    // Préférences de notifications : souvenirs du jour, question du jour
    await addColumn(conn, 'users', 'notify_memories', 'TINYINT(1) NOT NULL DEFAULT 1', log);
    await addColumn(conn, 'users', 'notify_question', 'TINYINT(1) NOT NULL DEFAULT 1', log);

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

    // v4.2 : sessions révocables, corbeille (suppression réversible pendant 30 jours)
    await addColumn(conn, 'users', 'token_version', 'INT NOT NULL DEFAULT 0', log);
    for (const t of ['activities', 'photos', 'wishes', 'special_dates']) {
        await addColumn(conn, t, 'deleted_at', 'DATETIME DEFAULT NULL', log);
        await addColumn(conn, t, 'deleted_by', 'INT DEFAULT NULL', log);
    }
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
        for (const t of COUPLE_TABLES) {
            await conn.query(`UPDATE \`${t}\` SET couple_id = ? WHERE couple_id = ?`, [target, source]);
        }
        await conn.query('UPDATE users SET couple_id = ? WHERE id IN (?, ?)', [target, p.a, p.b]);
        log(`~ couples ${source} → ${target} fusionnés (utilisateurs ${p.a} & ${p.b})`);
    }

    // 2 bis. Source de vérité unique = couple_id.
    // Des membres d'un même couple qui ne sont PAS liés entre eux (anciennes déliaisons qui
    // laissaient tout le monde dans le même couple) → chacun repart avec SA COPIE des souvenirs.
    const [groups] = await conn.query(`
        SELECT couple_id, GROUP_CONCAT(id ORDER BY id) AS ids, COUNT(*) AS n
        FROM users WHERE couple_id IS NOT NULL GROUP BY couple_id HAVING n > 1
    `);
    for (const g of groups) {
        const ids = g.ids.split(',').map(Number);
        const [members] = await conn.query('SELECT id, partner_id, couple_code FROM users WHERE id IN (?)', [ids]);
        const [[couple]] = await conn.query('SELECT couple_code FROM couples WHERE id = ?', [g.couple_id]);
        const linked = members.length === 2 &&
            (members[0].partner_id === members[1].id || members[1].partner_id === members[0].id);
        if (linked) continue;
        // Le « propriétaire » garde le couple ; les autres reçoivent un couple avec une copie
        const owner = members.find(m => m.couple_code === couple?.couple_code) || members[0];
        for (const m of members.filter(x => x.id !== owner.id)) {
            const code = m.couple_code;
            const [taken] = await conn.query('SELECT id FROM couples WHERE couple_code = ?', [code || '']);
            const [r] = await conn.query('INSERT INTO couples (couple_code) VALUES (?)', [!code || taken.length ? uuidv4().substring(0, 8).toUpperCase() : code]);
            await copyCoupleData(conn, g.couple_id, r.insertId);
            await conn.query('UPDATE users SET couple_id = ?, partner_id = NULL WHERE id = ?', [r.insertId, m.id]);
            log(`~ utilisateur ${m.id} séparé du couple ${g.couple_id} (avec une copie des souvenirs)`);
        }
        await conn.query('UPDATE users SET partner_id = NULL WHERE id = ?', [owner.id]);
    }

    // 2 ter. partner_id (compatibilité) aligné sur le couple réel
    await conn.query(`
        UPDATE users u
        LEFT JOIN users p ON p.couple_id = u.couple_id AND p.id <> u.id
        SET u.partner_id = p.id
        WHERE NOT (u.partner_id <=> p.id)
    `);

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
    await addIndex(conn, 'photos', 'idx_photos_filename', 'filename', log);
    await addIndex(conn, 'photos', 'idx_photos_thumb', 'thumb_filename', log);
}

async function recordVersion(conn, log) {
    const [rows] = await conn.query("SELECT value FROM app_settings WHERE name = 'schema_version'");
    const current = Number(rows[0]?.value || 0);
    if (current !== SCHEMA_VERSION) {
        await conn.query(
            "INSERT INTO app_settings (name, value) VALUES ('schema_version', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
            [String(SCHEMA_VERSION)]
        );
        log(`= schéma en version ${SCHEMA_VERSION}`);
    }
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
        await recordVersion(conn, log);
    } finally {
        conn.release();
    }
    return changes;
}

module.exports = { migrate, SCHEMA_VERSION };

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
