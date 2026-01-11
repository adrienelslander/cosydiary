-- Script de diagnostic rapide
USE CosyDiary;

SELECT '=== UTILISATEURS ===' AS info;
SELECT id, username, email, couple_code, couple_id, partner_id FROM users;

SELECT '=== COUPLES ===' AS info;
SELECT * FROM couples;

SELECT '=== PROBLÈME IDENTIFIÉ ===' AS info;
SELECT
    u.id as user_id,
    u.username,
    u.couple_id as user_couple_id,
    c.id as couple_exists,
    CASE
        WHEN u.couple_id IS NOT NULL AND c.id IS NULL THEN '❌ COUPLE MANQUANT'
        WHEN u.couple_id IS NULL THEN '⚠️ PAS DE COUPLE_ID'
        ELSE '✅ OK'
    END as status
FROM users u
LEFT JOIN couples c ON u.couple_id = c.id;

