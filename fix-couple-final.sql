-- =====================================================
-- Correction VRAIE du problème de couple
-- Le couple_code est PERSONNEL, pas partagé
-- Le problème : couple_id pointe vers un couple inexistant
-- =====================================================

USE CosyDiary;

SELECT '=== ÉTAT AVANT CORRECTION ===' AS info;

-- Afficher les utilisateurs et leurs couple_id
SELECT
    u.id,
    u.username,
    u.couple_code as 'code_personnel (pour être rejoint)',
    u.couple_id as 'couple_id_actuel',
    u.partner_id,
    c.id as 'couple_existe?'
FROM users u
LEFT JOIN couples c ON u.couple_id = c.id;

-- Identifier le problème
SELECT
    CASE
        WHEN EXISTS (SELECT 1 FROM users WHERE couple_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM couples WHERE id = users.couple_id))
        THEN '❌ Des utilisateurs ont un couple_id qui pointe vers un couple inexistant'
        ELSE '✅ Tous les couple_id sont valides'
    END as diagnostic;

-- CORRECTION 1 : Pour chaque paire de partenaires, s'assurer qu'un couple existe
SELECT '=== CRÉATION DES COUPLES MANQUANTS ===' AS info;

-- Créer un couple pour chaque paire de partenaires liés qui n'en ont pas
INSERT INTO couples (couple_code, couple_start_date)
SELECT
    CONCAT('COUPLE-', u1.id, '-', u2.id) as couple_code,
    GREATEST(u1.created_at, u2.created_at) as couple_start_date
FROM users u1
JOIN users u2 ON u1.partner_id = u2.id AND u2.partner_id = u1.id
WHERE u1.id < u2.id  -- Éviter les doublons
AND (
    u1.couple_id IS NULL
    OR u2.couple_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM couples WHERE id = u1.couple_id)
    OR NOT EXISTS (SELECT 1 FROM couples WHERE id = u2.couple_id)
    OR u1.couple_id != u2.couple_id
);

-- CORRECTION 2 : Associer les partenaires au même couple
SELECT '=== ASSOCIATION DES PARTENAIRES ===' AS info;

-- Pour chaque paire de partenaires, utiliser le couple existant ou le nouveau
UPDATE users u1
JOIN users u2 ON u1.partner_id = u2.id AND u2.partner_id = u1.id
SET
    u1.couple_id = (
        SELECT id FROM couples
        WHERE couple_code = CONCAT('COUPLE-', LEAST(u1.id, u2.id), '-', GREATEST(u1.id, u2.id))
        LIMIT 1
    )
WHERE u1.couple_id IS NULL
   OR NOT EXISTS (SELECT 1 FROM couples WHERE id = u1.couple_id)
   OR u1.couple_id != u2.couple_id;

-- S'assurer que les deux partenaires ont le même couple_id
UPDATE users u1
JOIN users u2 ON u1.partner_id = u2.id
SET u2.couple_id = u1.couple_id
WHERE u1.couple_id IS NOT NULL
  AND (u2.couple_id IS NULL OR u2.couple_id != u1.couple_id);

-- CORRECTION 3 : Mettre à jour toutes les données pour utiliser le bon couple_id
SELECT '=== CORRECTION DES DONNÉES ===' AS info;

-- Activités
UPDATE activities a
JOIN users u ON a.user_id = u.id
SET a.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL
  AND (a.couple_id IS NULL OR a.couple_id != u.couple_id);

-- Messages
UPDATE messages m
JOIN users u ON m.sender_id = u.id
SET m.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL
  AND (m.couple_id IS NULL OR m.couple_id != u.couple_id);

-- Photos
UPDATE photos p
JOIN users u ON p.user_id = u.id
SET p.couple_id = u.couple_id
WHERE u.couple_id IS NOT NULL
  AND (p.couple_id IS NULL OR p.couple_id != u.couple_id);

-- CORRECTION 4 : Supprimer les couples orphelins (non utilisés)
DELETE FROM couples
WHERE id NOT IN (SELECT DISTINCT couple_id FROM users WHERE couple_id IS NOT NULL);

SELECT '=== ÉTAT APRÈS CORRECTION ===' AS info;

-- Vérification finale
SELECT
    u.id,
    u.username,
    u.couple_code as 'code_personnel',
    u.couple_id,
    u.partner_id,
    p.username as 'partenaire',
    p.couple_id as 'couple_id_partenaire',
    c.id as 'couple_existe',
    CASE
        WHEN u.couple_id = p.couple_id THEN '✅ Même couple'
        WHEN u.couple_id IS NULL THEN '⚠️ Pas de couple'
        ELSE '❌ couple_id différent'
    END as status
FROM users u
LEFT JOIN users p ON u.partner_id = p.id
LEFT JOIN couples c ON u.couple_id = c.id;

SELECT '=== RÉSUMÉ ===' AS info;
SELECT
    (SELECT COUNT(*) FROM couples) as couples_actifs,
    (SELECT COUNT(*) FROM users WHERE couple_id IS NOT NULL) as users_en_couple,
    (SELECT COUNT(*) FROM activities WHERE couple_id IS NOT NULL) as activites_ok,
    (SELECT COUNT(*) FROM messages WHERE couple_id IS NOT NULL) as messages_ok,
    (SELECT COUNT(*) FROM photos WHERE couple_id IS NOT NULL) as photos_ok;

SELECT '✅ CORRECTION TERMINÉE !' AS resultat;
SELECT 'Redémarrez le serveur : npm start' AS action_suivante;

