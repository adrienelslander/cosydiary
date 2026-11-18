-- =====================================================
-- CORRECTION IMMÉDIATE - Synchronisation des photos
-- =====================================================

USE CosyDiary;

-- Diagnostic
SELECT '=== DIAGNOSTIC ===' AS '';
SELECT
    u.id,
    u.username,
    u.couple_id as mon_couple_id,
    u.partner_id,
    p.username as nom_partenaire,
    p.couple_id as couple_id_partenaire,
    CASE
        WHEN u.couple_id = p.couple_id THEN '✅ MÊME COUPLE'
        WHEN u.couple_id IS NULL THEN '⚠️ PAS DE COUPLE_ID'
        WHEN p.couple_id IS NULL THEN '⚠️ PARTENAIRE SANS COUPLE_ID'
        ELSE '❌ COUPLE_ID DIFFÉRENTS!'
    END as statut
FROM users u
LEFT JOIN users p ON u.partner_id = p.id;

-- Correction : S'assurer que les deux partenaires ont le même couple_id
UPDATE users u1
JOIN users u2 ON u1.partner_id = u2.id AND u2.partner_id = u1.id
SET u2.couple_id = u1.couple_id
WHERE u1.couple_id IS NOT NULL
  AND (u2.couple_id IS NULL OR u2.couple_id != u1.couple_id);

-- Correction : Mettre à jour les photos pour qu'elles utilisent le couple_id correct
UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL
  AND (p.couple_id IS NULL OR p.couple_id != u.couple_id);

-- Vérification finale
SELECT '=== APRÈS CORRECTION ===' AS '';
SELECT
    u.id,
    u.username,
    u.couple_id,
    COUNT(p.id) as mes_photos
FROM users u
LEFT JOIN photos p ON p.couple_id = u.couple_id
GROUP BY u.id, u.username, u.couple_id;

SELECT '=== PHOTOS PAR COUPLE ===' AS '';
SELECT
    couple_id,
    COUNT(*) as total_photos,
    GROUP_CONCAT(DISTINCT u.username SEPARATOR ' + ') as utilisateurs
FROM photos p
JOIN users u ON p.user_id = u.id
GROUP BY couple_id;

SELECT '✅ Correction terminée !' AS '';
SELECT 'Maintenant : Videz le localStorage et reconnectez-vous' AS 'Action suivante';

