-- =====================================================
-- Migration rapide vers v4.0
-- Ajoute la table couples et couple_id
-- =====================================================

USE CosyDiary;

-- 1. Créer la table couples
CREATE TABLE IF NOT EXISTS couples (
    id INT AUTO_INCREMENT PRIMARY KEY,
    couple_code VARCHAR(20) NOT NULL UNIQUE,
    couple_start_date DATE DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Ajouter couple_id à users (nullable pour commencer)
ALTER TABLE users ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;

-- 3. Migrer les données : créer un couple pour chaque code unique
INSERT IGNORE INTO couples (couple_code, couple_start_date)
SELECT DISTINCT
    u.couple_code,
    u.couple_start_date
FROM users u
WHERE u.couple_code IS NOT NULL;

-- 4. Associer les utilisateurs à leurs couples
UPDATE users u
JOIN couples c ON u.couple_code = c.couple_code
SET u.couple_id = c.id
WHERE u.couple_code IS NOT NULL;

-- 5. Ajouter couple_id aux autres tables (nullable)
ALTER TABLE activities ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;

-- 6. Migrer les données des autres tables
UPDATE activities a
JOIN users u ON a.user_id = u.id
SET a.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

UPDATE messages m
JOIN users u ON m.sender_id = u.id
SET m.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

-- 7. Ajouter les index pour les performances
CREATE INDEX IF NOT EXISTS idx_couples_code ON couples(couple_code);
CREATE INDEX IF NOT EXISTS idx_users_couple_id ON users(couple_id);
CREATE INDEX IF NOT EXISTS idx_activities_couple ON activities(couple_id);
CREATE INDEX IF NOT EXISTS idx_messages_couple ON messages(couple_id);
CREATE INDEX IF NOT EXISTS idx_photos_couple ON photos(couple_id);

-- 8. Afficher un résumé
SELECT
    'Migration terminée' AS status,
    (SELECT COUNT(*) FROM couples) AS total_couples,
    (SELECT COUNT(*) FROM users WHERE couple_id IS NOT NULL) AS users_linked,
    (SELECT COUNT(*) FROM users WHERE couple_id IS NULL) AS users_without_couple;

