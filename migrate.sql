-- =====================================================
-- Script de migration de la v3 à la v4
-- Ajoute l'isolation par couple avec la table couples
-- =====================================================

USE CosyDiary;

-- 1. Créer la table couples si elle n'existe pas
CREATE TABLE IF NOT EXISTS couples (
    id INT AUTO_INCREMENT PRIMARY KEY,
    couple_code VARCHAR(20) NOT NULL UNIQUE,
    couple_start_date DATE DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Ajouter couple_id aux tables existantes (temporairement nullable)
ALTER TABLE users ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;
ALTER TABLE special_dates ADD COLUMN IF NOT EXISTS couple_id INT DEFAULT NULL;

-- 3. Migrer les données existantes
-- Créer un couple pour chaque code unique
INSERT INTO couples (couple_code, couple_start_date)
SELECT DISTINCT
    u.couple_code,
    u.couple_start_date
FROM users u
WHERE u.couple_code IS NOT NULL
ON DUPLICATE KEY UPDATE couple_code = couple_code;

-- Associer les utilisateurs à leurs couples
UPDATE users u
JOIN couples c ON u.couple_code = c.couple_code
SET u.couple_id = c.id
WHERE u.couple_code IS NOT NULL;

-- Migrer les activités (associer au couple via l'utilisateur)
UPDATE activities a
JOIN users u ON a.user_id = u.id
SET a.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

-- Migrer les messages (associer au couple via l'expéditeur)
UPDATE messages m
JOIN users u ON m.sender_id = u.id
SET m.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

-- Migrer les photos (associer au couple via l'utilisateur)
UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

-- Migrer les dates spéciales (associer au couple via l'utilisateur)
UPDATE special_dates sd
JOIN users u ON sd.user_id = u.id
SET sd.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL;

-- 4. Ajouter les contraintes et index
-- Pour users (couple_id peut rester NULL pour les utilisateurs non liés)
ALTER TABLE users
    ADD CONSTRAINT fk_users_couple
    FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE SET NULL;

-- Pour activities (rendre NOT NULL et ajouter contrainte)
ALTER TABLE activities
    MODIFY couple_id INT NOT NULL,
    ADD CONSTRAINT fk_activities_couple
    FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;

-- Pour messages (rendre NOT NULL et ajouter contrainte)
ALTER TABLE messages
    MODIFY couple_id INT NOT NULL,
    ADD CONSTRAINT fk_messages_couple
    FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;

-- Pour photos (rendre NOT NULL et ajouter contrainte)
ALTER TABLE photos
    MODIFY couple_id INT NOT NULL,
    ADD CONSTRAINT fk_photos_couple
    FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;

-- Pour special_dates (rendre NOT NULL et ajouter contrainte)
ALTER TABLE special_dates
    MODIFY couple_id INT NOT NULL,
    ADD CONSTRAINT fk_special_dates_couple
    FOREIGN KEY (couple_id) REFERENCES couples(id) ON DELETE CASCADE;

-- 5. Créer les index pour les performances
CREATE INDEX IF NOT EXISTS idx_couples_code ON couples(couple_code);
CREATE INDEX IF NOT EXISTS idx_users_couple_id ON users(couple_id);
CREATE INDEX IF NOT EXISTS idx_activities_couple ON activities(couple_id);
CREATE INDEX IF NOT EXISTS idx_messages_couple ON messages(couple_id);
CREATE INDEX IF NOT EXISTS idx_photos_couple ON photos(couple_id);
CREATE INDEX IF NOT EXISTS idx_special_dates_couple ON special_dates(couple_id);

-- 6. Supprimer la colonne couple_start_date de users (maintenant dans couples)
-- Note: Garder cette ligne commentée jusqu'à validation que tout fonctionne
-- ALTER TABLE users DROP COLUMN IF EXISTS couple_start_date;

-- Afficher un résumé
SELECT
    'Migration terminée' AS status,
    (SELECT COUNT(*) FROM couples) AS total_couples,
    (SELECT COUNT(*) FROM users WHERE couple_id IS NOT NULL) AS users_linked,
    (SELECT COUNT(*) FROM activities) AS total_activities,
    (SELECT COUNT(*) FROM messages) AS total_messages,
    (SELECT COUNT(*) FROM photos) AS total_photos;

