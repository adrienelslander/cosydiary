-- =====================================================
-- Cosy Diary - Schéma de base de données
-- Version: 4.1
-- NB : le serveur applique automatiquement les migrations au démarrage
-- (db/migrate.js). Ce fichier ne sert que pour une installation manuelle.
-- =====================================================

-- Création de la base de données (à exécuter en tant que root)
-- CREATE DATABASE IF NOT EXISTS CosyDiary CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- USE CosyDiary;

-- =====================================================
-- Table des couples
-- =====================================================
CREATE TABLE IF NOT EXISTS couples (
    id INT AUTO_INCREMENT PRIMARY KEY,
    couple_code VARCHAR(20) NOT NULL UNIQUE,
    couple_start_date DATE DEFAULT NULL,
    yearly_goal INT NOT NULL DEFAULT 150,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Table des utilisateurs
-- =====================================================
CREATE TABLE IF NOT EXISTS users (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Table des activités
-- =====================================================
CREATE TABLE IF NOT EXISTS activities (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Table des messages du chat
-- =====================================================
CREATE TABLE IF NOT EXISTS messages (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Table des photos partagées
-- =====================================================
CREATE TABLE IF NOT EXISTS photos (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Table des anniversaires et événements spéciaux
-- =====================================================
CREATE TABLE IF NOT EXISTS special_dates (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- Index pour les performances
-- =====================================================
CREATE INDEX idx_couples_code ON couples(couple_code);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_couple_code ON users(couple_code);
CREATE INDEX idx_users_couple_id ON users(couple_id);
CREATE INDEX idx_activities_couple ON activities(couple_id);
CREATE INDEX idx_activities_user ON activities(user_id);
CREATE INDEX idx_activities_date ON activities(date);
CREATE INDEX idx_messages_couple ON messages(couple_id);
CREATE INDEX idx_messages_sender ON messages(sender_id);
CREATE INDEX idx_messages_receiver ON messages(receiver_id);
CREATE INDEX idx_messages_created ON messages(created_at);
CREATE INDEX idx_photos_couple ON photos(couple_id);
CREATE INDEX idx_photos_user ON photos(user_id);
CREATE INDEX idx_photos_couple_taken ON photos(couple_id, taken_at);
CREATE INDEX idx_special_dates_couple ON special_dates(couple_id);
CREATE INDEX idx_special_dates_user ON special_dates(user_id);
CREATE INDEX idx_special_dates_date ON special_dates(date);

-- =====================================================
-- Migrations pour bases existantes
-- =====================================================
-- Pour migrer une base existante, décommenter et exécuter :
--
-- -- 1. Créer la table couples
-- CREATE TABLE IF NOT EXISTS couples (
--     id INT AUTO_INCREMENT PRIMARY KEY,
--     couple_code VARCHAR(20) NOT NULL UNIQUE,
--     couple_start_date DATE DEFAULT NULL,
--     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
--     updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--
-- -- 2. Ajouter couple_id aux tables
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
-- ALTER TABLE users ADD CONSTRAINT fk_users_couple FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE SET NULL;
-- ALTER TABLE activities ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
-- ALTER TABLE messages ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
-- ALTER TABLE photos ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
-- ALTER TABLE special_dates ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
--
-- -- 3. Migrer les données existantes
-- -- Pour chaque paire d'utilisateurs liés :
-- INSERT INTO couples (couple_code, couple_start_date)
-- SELECT DISTINCT u1.couple_code, u1.couple_start_date
-- FROM users u1
-- WHERE u1.partner_id IS NOT NULL
-- GROUP BY u1.couple_code;
--
-- -- Associer les utilisateurs à leurs couples
-- UPDATE users u
-- JOIN couples c ON u.couple_code = c.couple_code
-- SET u.couple_id = c.id
-- WHERE u.partner_id IS NOT NULL;
--
-- -- Migrer les activités
-- UPDATE activities a
-- JOIN users u ON a.user_id = u.id
-- SET a.couple_id = u.couple_id
-- WHERE u.couple_id IS NOT NULL;
--
-- -- Migrer les messages
-- UPDATE messages m
-- JOIN users u ON m.sender_id = u.id
-- SET m.couple_id = u.couple_id
-- WHERE u.couple_id IS NOT NULL;
--
-- -- Migrer les photos
-- UPDATE photos p
-- JOIN users u ON p.user_id = u.id
-- SET p.couple_id = u.couple_id
-- WHERE u.couple_id IS NOT NULL;
--
-- -- Migrer les dates spéciales
-- UPDATE special_dates sd
-- JOIN users u ON sd.user_id = u.id
-- SET sd.couple_id = u.couple_id
-- WHERE u.couple_id IS NOT NULL;
--
-- -- 4. Ajouter les contraintes NOT NULL et clés étrangères
-- ALTER TABLE activities MODIFY couple_id INT NOT NULL;
-- ALTER TABLE activities ADD CONSTRAINT fk_activities_couple FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;
-- ALTER TABLE messages MODIFY couple_id INT NOT NULL;
-- ALTER TABLE messages ADD CONSTRAINT fk_messages_couple FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;
-- ALTER TABLE photos MODIFY couple_id INT NOT NULL;
-- ALTER TABLE photos ADD CONSTRAINT fk_photos_couple FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;
-- ALTER TABLE special_dates MODIFY couple_id INT NOT NULL;
-- ALTER TABLE special_dates ADD CONSTRAINT fk_special_dates_couple FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;

