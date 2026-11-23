/**
 * Vidéos de l'album.
 *  - Signature : MP4 / MOV (boîte « ftyp ») ou WebM (en-tête EBML).
 *  - Vie privée : les vidéos de téléphone contiennent souvent la position GPS
 *    (norme ISO 6709, ex. « +48.8566+002.3522+035.000/ ») dans la boîte « moov ».
 *    Les chiffres sont remplacés par des zéros, à longueur égale : la vidéo
 *    n'est pas réencodée et reste lisible partout.
 */
const fs = require('fs');

function hasVideoSignature(filePath) {
    try {
        const fd = fs.openSync(filePath, 'r');
        const b = Buffer.alloc(12);
        fs.readSync(fd, b, 0, 12, 0);
        fs.closeSync(fd);
        if (b.slice(4, 8).toString('latin1') === 'ftyp') return true;
        if (b.readUInt32BE(0) === 0x1A45DFA3) return true; // WebM / Matroska
        return false;
    } catch (e) {
        return false;
    }
}

/** Position et taille de la boîte « moov » (MP4/MOV), en ne lisant que les en-têtes */
function findMoov(fd, fileSize) {
    let pos = 0;
    const head = Buffer.alloc(16);
    while (pos + 8 <= fileSize) {
        fs.readSync(fd, head, 0, 16, pos);
        let size = head.readUInt32BE(0);
        const type = head.slice(4, 8).toString('latin1');
        let header = 8;
        if (size === 1) { size = Number(head.readBigUInt64BE(8)); header = 16; } else if (size === 0) size = fileSize - pos;
        if (size < header) return null;
        if (type === 'moov') return { start: pos, size };
        pos += size;
    }
    return null;
}

const ISO6709 = /[+-]\d{1,2}\.\d{2,}[+-]\d{1,3}\.\d{2,}(?:[+-]\d+(?:\.\d+)?)?(?:CRS[^/]*)?\//g;

function stripVideoLocation(filePath) {
    const fd = fs.openSync(filePath, 'r+');
    try {
        const { size } = fs.fstatSync(fd);
        const moov = findMoov(fd, size);
        if (!moov || moov.size > 64 * 1024 * 1024) return false;
        const buf = Buffer.alloc(moov.size);
        fs.readSync(fd, buf, 0, moov.size, moov.start);
        const text = buf.toString('latin1');
        let changed = false;
        for (const m of text.matchAll(ISO6709)) {
            const neutral = m[0].replace(/\d/g, '0');
            buf.write(neutral, m.index, 'latin1');
            changed = true;
        }
        if (changed) fs.writeSync(fd, buf, 0, moov.size, moov.start);
        return changed;
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = { hasVideoSignature, stripVideoLocation };
