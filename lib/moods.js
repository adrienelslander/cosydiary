/**
 * Humeurs du moment. Le « score » (1 à 5) servira aux statistiques et moyennes.
 * Les libellés et visages sont dessinés côté application (public/js/app/mood.js).
 */
const MOODS = {
    joy: { label: 'Joie', score: 5 },
    love: { label: 'Amour', score: 5 },
    calm: { label: 'Zen', score: 4 },
    tired: { label: 'Fatigue', score: 2 },
    stress: { label: 'Stress', score: 2 },
    sad: { label: 'Tristesse', score: 1 },
    annoyed: { label: 'À cran', score: 1 },
    sick: { label: 'Malade', score: 1 }
};

module.exports = { MOODS };
