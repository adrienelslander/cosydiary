/**
 * Question du jour : la même pour les deux membres du couple, différente
 * d'un couple à l'autre (ordre propre à chaque couple), une par jour.
 */
const QUESTIONS = [
    'Quel est ton plus beau souvenir de nous deux cette année ?',
    'Qu\'est-ce qui t\'a fait sourire aujourd\'hui ?',
    'Où aimerais-tu qu\'on parte en voyage, si tout était possible ?',
    'Quel petit geste de ma part te fait le plus plaisir ?',
    'Quelle chanson te fait penser à nous ?',
    'Te souviens-tu de notre premier rendez-vous ? Qu\'as-tu pensé ce jour-là ?',
    'Qu\'est-ce que tu aimerais qu\'on fasse ensemble ce week-end ?',
    'Quel plat aimerais-tu qu\'on cuisine ensemble ?',
    'Quelle est la chose la plus drôle qui nous soit arrivée ?',
    'Qu\'est-ce que tu admires le plus chez moi ?',
    'Quel film pourrait-on regarder à nouveau ensemble ?',
    'Quelle habitude de couple aimerais-tu qu\'on prenne ?',
    'Si on avait une journée entière sans aucune obligation, que ferait-on ?',
    'Quel moment de notre histoire aimerais-tu revivre ?',
    'Qu\'est-ce qui te rend fier ou fière de nous ?',
    'Quelle est ta saison préférée pour être avec moi, et pourquoi ?',
    'Quel surnom aimerais-tu que je te donne ?',
    'Quel rêve aimerais-tu réaliser dans les cinq prochaines années ?',
    'Quelle est la plus belle chose que je t\'aie dite ?',
    'Qu\'est-ce qui te détend le plus après une longue journée ?',
    'Quelle petite attention te ferait plaisir cette semaine ?',
    'Quelle est ta plus grande peur, que tu ne m\'as jamais vraiment dite ?',
    'Quel endroit associes-tu le plus à nous deux ?',
    'Qu\'as-tu appris sur toi depuis qu\'on est ensemble ?',
    'Si notre histoire était un film, quel en serait le titre ?',
    'Quelle est ta façon préférée de passer un dimanche avec moi ?',
    'Quel cadeau t\'a le plus touché, venant de moi ?',
    'Quelle tradition aimerais-tu qu\'on crée ensemble ?',
    'Quel pays aimerais-tu découvrir avec moi en premier ?',
    'Qu\'est-ce qui t\'a fait craquer pour moi ?',
    'Quel est ton souvenir d\'enfance préféré ?',
    'Si on adoptait un animal, lequel et comment s\'appellerait-il ?',
    'Quelle activité aimerais-tu qu\'on essaie pour la première fois ?',
    'De quoi as-tu besoin quand tu passes une mauvaise journée ?',
    'Quelle est la qualité que tu aimerais que je développe ?',
    'Quel est le meilleur repas qu\'on ait partagé ?',
    'Comment imagines-tu notre maison idéale ?',
    'Quelle est la dernière fois où tu t\'es senti(e) vraiment aimé(e) ?',
    'Quel livre ou quelle série aimerais-tu que je découvre ?',
    'Qu\'est-ce qui te manque le plus quand on est loin l\'un de l\'autre ?',
    'Quelle est la décision dont tu es le plus fier ou fière ?',
    'Si tu pouvais me faire une surprise sans limite de budget, que ferais-tu ?',
    'Quel est ton moment préféré de la journée avec moi ?',
    'Quelle est la chose que tu voudrais qu\'on fasse plus souvent ?',
    'Quelle dispute nous a finalement rapprochés ?',
    'Quel âge aimerais-tu avoir pour toujours, et pourquoi ?',
    'Quelle petite manie chez moi trouves-tu adorable ?',
    'Quelle serait notre journée parfaite, du réveil au coucher ?',
    'Qu\'est-ce que tu n\'oses pas encore me demander ?',
    'Quel est ton plus beau souvenir de vacances avec moi ?',
    'Quelle odeur te fait penser à moi ?',
    'Si on écrivait un livre à deux, de quoi parlerait-il ?',
    'Quel défi aimerais-tu qu\'on relève ensemble ?',
    'Qu\'est-ce qui te fait te sentir en sécurité avec moi ?',
    'Quel talent caché aimerais-tu avoir ?',
    'Quelle est la plus belle photo de nous, selon toi ?',
    'Quel conseil donnerais-tu au « nous » du tout début ?',
    'Quelle est ta façon préférée de recevoir de l\'amour ?',
    'Quelle fête préfères-tu passer avec moi ?',
    'Que voudrais-tu qu\'on se dise plus souvent ?',
    'Quel est l\'endroit le plus insolite où l\'on soit allés ?',
    'Qu\'est-ce qui t\'inspire chez les couples que tu admires ?',
    'Quelle musique mettrais-tu pour une soirée rien qu\'à nous ?',
    'Quel est le compliment qui t\'a le plus marqué(e) ?',
    'Quelle est la prochaine petite aventure qu\'on pourrait vivre ?',
    'Qu\'as-tu ressenti la première fois qu\'on s\'est dit « je t\'aime » ?',
    'Quel objet de notre quotidien a une valeur sentimentale pour toi ?',
    'Si on partait demain, quelle valise ferais-tu ?',
    'Quelle est ta plus grande fierté cette année ?',
    'Qu\'est-ce qui te fait rire à coup sûr ?',
    'Quel moment simple avec moi te rend heureux ou heureuse ?',
    'Comment aimerais-tu qu\'on fête notre prochain anniversaire ?',
    'Quelle promesse aimerais-tu qu\'on se fasse ?',
    'Quel est le meilleur conseil qu\'on t\'ait donné sur l\'amour ?',
    'Qu\'aimerais-tu apprendre à faire avec moi ?',
    'Quel est ton dessert préféré pour une soirée en amoureux ?',
    'Qu\'est-ce qui a changé en toi depuis notre rencontre ?',
    'Quelle chose banale devient spéciale quand on la fait ensemble ?',
    'Si tu devais résumer notre couple en trois mots ?',
    'Quel souvenir de nous voudrais-tu raconter à nos petits-enfants ?',
    'De quoi rêvais-tu à 15 ans ?',
    'Quel geste te rassure quand tu doutes ?',
    'Quelle est la plus belle surprise que je t\'aie faite ?',
    'Quelle ville pourrait être « la nôtre » ?',
    'Qu\'est-ce qui te donne de l\'énergie en ce moment ?',
    'Quelle petite victoire veux-tu fêter cette semaine ?',
    'Quel jeu aimerais-tu qu\'on fasse ensemble ?',
    'Qu\'aimerais-tu qu\'on change dans notre quotidien ?',
    'Quel est ton rituel du matin idéal ?',
    'Qu\'est-ce qui te rend nostalgique ?',
    'Quelle sortie culturelle te tenterait ?',
    'Quel est le message de moi que tu as gardé en mémoire ?',
    'Si on avait une chanson de mariage, laquelle serait-ce ?',
    'Quelle est ta plus grande qualité, selon toi ?',
    'Quelle chose t\'a surpris(e) chez moi au début ?',
    'Quel week-end improvisé te ferait plaisir ?',
    'Qu\'est-ce que je fais qui te fait te sentir spécial(e) ?',
    'Quelle est la meilleure décision qu\'on ait prise ensemble ?',
    'Si on pouvait se téléporter ce soir, où irait-on dîner ?',
    'Pour quoi es-tu reconnaissant(e) aujourd\'hui ?'
];

// Liste complète, sans doublon (les questions ajoutées viennent de lib/questions-more.js)
const ALL = [...new Set([...QUESTIONS, ...require('./questions-more')].map(q => q.trim()))];

const DAY_MS = 86400000;
const dayNumber = (isoDay) => Math.floor(Date.UTC(...isoDay.split('-').map((v, i) => Number(v) - (i === 1 ? 1 : 0))) / DAY_MS);
function gcd(a, b) { return b ? gcd(b, a % b) : a; }

/** Ordre propre au couple : une permutation complète de la liste (toutes les questions passent avant de revenir) */
function order(coupleId) {
    const n = ALL.length;
    let step = 37 + (Number(coupleId) % 23) * 2;
    while (gcd(step, n) !== 1) step++;
    const offset = (Number(coupleId) * 131) % n;
    return { n, at: (k) => ALL[(((k % n) + n) % n * step + offset) % n] };
}

/** Question « théorique » du jour (sans tenir compte de l'historique) */
function questionFor(coupleId, isoDay) {
    const { at } = order(coupleId);
    return { text: at(dayNumber(isoDay)) };
}

/**
 * Question du jour d'un couple : celle déjà enregistrée pour ce jour s'il y en a une,
 * sinon la suivante dans l'ordre du couple à laquelle vous n'avez JAMAIS répondu.
 * Une question ne revient qu'une fois toutes les autres épuisées.
 */
async function pickQuestion(db, coupleId, isoDay) {
    const [today] = await db.query('SELECT question FROM question_answers WHERE couple_id = ? AND day = ? LIMIT 1', [coupleId, isoDay]);
    if (today[0]) return today[0].question;
    const [rows] = await db.query('SELECT DISTINCT question FROM question_answers WHERE couple_id = ?', [coupleId]);
    const used = new Set(rows.map(r => r.question.trim()));
    const { n, at } = order(coupleId);
    const start = dayNumber(isoDay);
    for (let k = 0; k < n; k++) {
        const q = at(start + k);
        if (!used.has(q)) return q;
    }
    return at(start); // toutes déjà posées : on recommence le cycle
}

module.exports = { QUESTIONS: ALL, questionFor, pickQuestion };
