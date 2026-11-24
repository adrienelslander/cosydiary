/**
 * Synchronisation temps réel entre les deux partenaires (Socket.IO)
 * + notifications push quand l'autre n'a pas l'application ouverte sous les yeux.
 */
const push = require('./push');

let io = null;

const room = (userId) => `user:${userId}`;

function setIo(instance) { io = instance; }

function isOnline(userId) {
    return !!io && (io.sockets.adapter.rooms.get(room(userId))?.size || 0) > 0;
}

/** Vrai si au moins un appareil de l'utilisateur a l'application visible à l'écran */
function isActive(userId) {
    if (!io) return false;
    const ids = io.sockets.adapter.rooms.get(room(userId));
    if (!ids) return false;
    for (const id of ids) {
        const s = io.sockets.sockets.get(id);
        if (s && s.visible !== false) return true;
    }
    return false;
}

function emitTo(userId, event, data) {
    if (io && userId) io.to(room(userId)).emit(event, data);
}

/**
 * Prévenir le couple qu'une donnée a changé (rafraîchissement automatique des écrans),
 * et envoyer une notification push au partenaire s'il n'est pas devant l'application.
 */
function changed(user, type, { pushPayload } = {}) {
    const data = { type, by: user.id, byName: user.username };
    // Les autres appareils de la même personne sont prévenus, mais pas celui qui a fait l'action
    if (io && user.id) {
        const target = io.to(room(user.id));
        (user.socketId ? target.except(user.socketId) : target).emit('data-changed', data);
    }
    if (user.partnerId) {
        emitTo(user.partnerId, 'data-changed', data);
        if (pushPayload && !isActive(user.partnerId)) {
            push.notifyUser(user.partnerId, pushPayload).catch(() => {});
        }
    }
}

/** Événement pour le couple : votre moitié, et vos autres appareils (pas celui qui a fait l'action) */
function broadcast(user, event, data) {
    if (io && user.id) {
        const target = io.to(room(user.id));
        (user.socketId ? target.except(user.socketId) : target).emit(event, data);
    }
    if (user.partnerId) emitTo(user.partnerId, event, data);
}

module.exports = { setIo, room, isOnline, isActive, emitTo, changed, broadcast };
