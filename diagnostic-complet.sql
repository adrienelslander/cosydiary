-- =====================================================
-- Diagnostic complet de l'état du couple
-- =====================================================

USE CosyDiary;

SELECT '=== UTILISATEURS ===' AS info;
SELECT
    id,
    username,
    email,
    couple_code as 'mon_code_personnel',
    couple_id,
    partner_id
FROM users;

SELECT '=== COUPLES DANS LA TABLE ===' AS info;
SELECT * FROM couples;

SELECT '=== ANALYSE ===' AS info;
SELECT
    u1.id as user1_id,
    u1.username as user1_name,
    u1.couple_code as user1_code,
    u1.couple_id as user1_couple_id,
    u1.partner_id as user1_partner,
    u2.id as user2_id,
    u2.username as user2_name,
    u2.couple_code as user2_code,
    u2.couple_id as user2_couple_id,
    CASE
        WHEN u1.couple_id = u2.couple_id THEN '✅ Même couple_id'
        WHEN u1.couple_id != u2.couple_id THEN '❌ couple_id différents!'
        WHEN u1.couple_id IS NULL OR u2.couple_id IS NULL THEN '⚠️ couple_id NULL'
    END as status_couple,
    CASE
        WHEN u1.couple_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM couples c WHERE c.id = u1.couple_id) THEN '❌ Couple inexistant!'
        WHEN u2.couple_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM couples c WHERE c.id = u2.couple_id) THEN '❌ Couple inexistant!'
        ELSE '✅ Couple existe'
    END as status_table_couples
FROM users u1
JOIN users u2 ON u1.partner_id = u2.id
WHERE u1.id < u2.id;

SELECT '=== PHOTOS ===' AS info;
SELECT
    p.id,
    p.user_id,
    u.username,
    p.couple_id as photo_couple_id,
    u.couple_id as user_couple_id,
    CASE
        WHEN p.couple_id = u.couple_id THEN '✅ OK'
        WHEN p.couple_id != u.couple_id THEN '❌ Incohérent'
        ELSE '⚠️ NULL'
    END as status
FROM photos p
JOIN users u ON p.user_id = u.id;

SELECT '=== ACTIVITÉS ===' AS info;
SELECT
    COUNT(*) as total,
    COUNT(CASE WHEN couple_id IS NOT NULL THEN 1 END) as with_couple_id,
    COUNT(CASE WHEN couple_id IS NULL THEN 1 END) as without_couple_id
FROM activities;

SELECT '=== MESSAGES ===' AS info;
SELECT
    COUNT(*) as total,
    COUNT(CASE WHEN couple_id IS NOT NULL THEN 1 END) as with_couple_id,
    COUNT(CASE WHEN couple_id IS NULL THEN 1 END) as without_couple_id
FROM messages;

