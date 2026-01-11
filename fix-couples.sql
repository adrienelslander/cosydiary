-- =====================================================
-- Script de correction pour les couples manquants
-- Crée les couples pour les utilisateurs existants
-- =====================================================

USE CosyDiary;

-- 1. Afficher l'état actuel
SELECT 'État actuel :' AS info;
SELECT
    u.id,
    u.username,
    u.email,
    u.couple_code,
    u.couple_id,
    u.partner_id
FROM users u;

SELECT 'Couples existants :' AS info;
SELECT * FROM couples;

-- 2. Créer les couples manquants pour chaque utilisateur qui a un couple_code
INSERT INTO couples (couple_code, couple_start_date)
SELECT DISTINCT
    u.couple_code,
    u.couple_start_date
FROM users u
WHERE u.couple_code IS NOT NULL
AND NOT EXISTS (
    SELECT 1 FROM couples c WHERE c.couple_code = u.couple_code
);

-- 3. Mettre à jour les utilisateurs pour les associer à leurs couples
UPDATE users u
JOIN couples c ON u.couple_code = c.couple_code
SET u.couple_id = c.id
WHERE u.couple_id IS NULL OR u.couple_id != c.id;

-- 4. Mettre à jour les activités orphelines
UPDATE activities a
JOIN users u ON a.user_id = u.id
SET a.couple_id = u.couple_id
WHERE a.couple_id IS NULL AND u.couple_id IS NOT NULL;

-- 5. Mettre à jour les messages orphelins
UPDATE messages m
JOIN users u ON m.sender_id = u.id
SET m.couple_id = u.couple_id
WHERE m.couple_id IS NULL AND u.couple_id IS NOT NULL;

-- 6. Mettre à jour les photos orphelines
UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE p.couple_id IS NULL AND u.couple_id IS NOT NULL;

-- 7. Afficher le résultat final
SELECT 'Après correction :' AS info;
SELECT
    u.id,
    u.username,
    u.email,
    u.couple_code,
    u.couple_id,
    u.partner_id,
    c.id as couple_exists
FROM users u
LEFT JOIN couples c ON u.couple_id = c.id;

SELECT 'Résumé :' AS info;
SELECT
    'Couples créés' AS action,
    COUNT(*) as count
FROM couples;

SELECT
    'Utilisateurs liés' AS action,
    COUNT(*) as count
FROM users
WHERE couple_id IS NOT NULL;

SELECT
    'Photos corrigées' AS action,
    COUNT(*) as count
FROM photos
WHERE couple_id IS NOT NULL;

