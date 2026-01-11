-- =====================================================
-- Script de réparation pour couple incohérent
-- Synchronise les couple_code des partenaires
-- =====================================================

USE CosyDiary;

-- 1. État actuel
SELECT '=== PROBLÈME IDENTIFIÉ ===' AS info;
SELECT
    u.id,
    u.username,
    u.couple_code,
    u.couple_id,
    u.partner_id,
    c.couple_code as couple_table_code,
    CASE
        WHEN u.couple_code != c.couple_code THEN '❌ INCOHÉRENT'
        ELSE '✅ OK'
    END as status
FROM users u
LEFT JOIN couples c ON u.couple_id = c.id;

-- 2. Synchroniser les couple_code des utilisateurs avec celui de la table couples
UPDATE users u
JOIN couples c ON u.couple_id = c.id
SET u.couple_code = c.couple_code
WHERE u.couple_code != c.couple_code;

-- 3. Créer le couple manquant pour le code orphelin (1BA43C1C)
-- Si un utilisateur avait un code différent, créer ce couple aussi
INSERT INTO couples (couple_code)
SELECT DISTINCT u.couple_code
FROM users u
WHERE u.couple_code IS NOT NULL
AND NOT EXISTS (
    SELECT 1 FROM couples c WHERE c.couple_code = u.couple_code
);

-- 4. Corriger les données orphelines
UPDATE activities a
JOIN users u ON a.user_id = u.id
SET a.couple_id = u.couple_id
WHERE (a.couple_id IS NULL OR a.couple_id != u.couple_id)
AND u.couple_id IS NOT NULL;

UPDATE messages m
JOIN users u ON m.sender_id = u.id
SET m.couple_id = u.couple_id
WHERE (m.couple_id IS NULL OR m.couple_id != u.couple_id)
AND u.couple_id IS NOT NULL;

UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE (p.couple_id IS NULL OR p.couple_id != u.couple_id)
AND u.couple_id IS NOT NULL;

-- 5. Résultat final
SELECT '=== APRÈS CORRECTION ===' AS info;
SELECT
    u.id,
    u.username,
    u.couple_code,
    u.couple_id,
    u.partner_id,
    c.couple_code as couple_table_code,
    c.id as couple_exists,
    CASE
        WHEN u.couple_code = c.couple_code THEN '✅ OK'
        ELSE '❌ PROBLÈME'
    END as status
FROM users u
LEFT JOIN couples c ON u.couple_id = c.id;

SELECT '=== RÉSUMÉ ===' AS info;
SELECT
    (SELECT COUNT(*) FROM couples) as total_couples,
    (SELECT COUNT(*) FROM users WHERE couple_id IS NOT NULL) as users_linked,
    (SELECT COUNT(*) FROM activities WHERE couple_id IS NOT NULL) as activities_ok,
    (SELECT COUNT(*) FROM messages WHERE couple_id IS NOT NULL) as messages_ok,
    (SELECT COUNT(*) FROM photos WHERE couple_id IS NOT NULL) as photos_ok;

SELECT '✅ Correction terminée !' AS status;

