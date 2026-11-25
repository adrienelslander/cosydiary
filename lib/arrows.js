/**
 * Flèches dessinées à la main dans la conversation : d'un message à un autre.
 *
 * Le tracé n'est pas enregistré en pixels (l'écran de l'autre n'a pas la même
 * largeur, ni les mêmes réactions sous les messages) mais relativement aux deux
 * messages reliés :
 *   a, b : point de départ / d'arrivée, en fraction de la bulle (0..1) ;
 *   w    : largeur de la conversation au moment du dessin ;
 *   dy   : écart vertical entre a et b au moment du dessin (px) ;
 *   p    : points du tracé simplifié : [x / w, y - a.y] (y en px depuis le départ).
 * À l'affichage, la forme est étirée pour que ses deux bouts retombent sur les messages.
 */

const MAX_POINTS = 400;
const MAX_JSON = 24000;

const num = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** Forme valide et nettoyée, ou null */
function cleanShape(raw) {
    const s = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch (e) { return null; } })() : raw;
    if (!s || typeof s !== 'object') return null;
    const pair = (v) => Array.isArray(v) && v.length === 2 && num(v[0], -0.5, 1.5) && num(v[1], -0.5, 1.5);
    if (!pair(s.a) || !pair(s.b)) return null;
    if (!num(s.w, 100, 4000) || !num(s.dy, -100000, 100000)) return null;
    if (!Array.isArray(s.p) || s.p.length < 2 || s.p.length > MAX_POINTS) return null;
    if (!s.p.every(q => Array.isArray(q) && q.length === 2 && num(q[0], -1, 2) && num(q[1], -100000, 100000))) return null;
    const shape = {
        a: s.a.map(v => round(v, 4)),
        b: s.b.map(v => round(v, 4)),
        w: Math.round(s.w),
        dy: round(s.dy, 1),
        p: s.p.map(([x, y]) => [round(x, 4), round(y, 1)])
    };
    return JSON.stringify(shape).length <= MAX_JSON ? shape : null;
}

module.exports = { cleanShape, MAX_POINTS };
