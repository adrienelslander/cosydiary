/**
 * Suppression de la localisation (GPS) des photos — SANS perte de qualité :
 * seules les métadonnées sont modifiées, l'image elle-même n'est jamais réencodée.
 * La date de prise de vue et l'orientation sont conservées.
 *
 *  - JPEG : le bloc GPS de l'EXIF est vidé (mis à zéro), le bloc XMP (qui peut contenir
 *           des coordonnées) est retiré.
 *  - PNG  : le bloc eXIf est retiré.
 *  - WebP : les blocs EXIF et XMP sont retirés.
 */
const fs = require('fs');

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function wipeGpsInExif(buf, start, end) {
    // buf[start..end) = segment APP1 après "Exif\0\0" ; début du TIFF = start
    const tiff = start;
    const little = buf.readUInt16BE(tiff) === 0x4949;
    const u16 = (o) => (little ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
    const u32 = (o) => (little ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
    const w16 = (o, v) => (little ? buf.writeUInt16LE(v, o) : buf.writeUInt16BE(v, o));
    const inRange = (o, len) => o >= tiff && o + len <= end;

    const ifd0 = tiff + u32(tiff + 4);
    if (!inRange(ifd0, 2)) return false;
    const count = u16(ifd0);
    let changed = false;
    for (let i = 0; i < count; i++) {
        const entry = ifd0 + 2 + i * 12;
        if (!inRange(entry, 12)) break;
        if (u16(entry) !== 0x8825) continue; // GPSInfo
        const gps = tiff + u32(entry + 8);
        if (!inRange(gps, 2)) continue;
        const n = u16(gps);
        for (let j = 0; j < n; j++) {
            const e = gps + 2 + j * 12;
            if (!inRange(e, 12)) break;
            const size = (TYPE_SIZE[u16(e + 2)] || 1) * u32(e + 4);
            if (size > 4) {
                const off = tiff + u32(e + 8);
                if (inRange(off, size)) buf.fill(0, off, off + size);
            }
            buf.fill(0, e, e + 12);
        }
        if (n > 0) changed = true;
        w16(gps, 0);
    }
    return changed;
}

function stripJpeg(input) {
    const buf = Buffer.from(input);
    if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return { buffer: input, changed: false };
    const parts = [buf.subarray(0, 2)];
    let offset = 2;
    let changed = false;
    while (offset + 4 <= buf.length) {
        if (buf[offset] !== 0xFF) return { buffer: input, changed: false };
        const marker = buf[offset + 1];
        if (marker === 0xDA || marker === 0xD9) { // début de l'image : on recopie tout le reste
            parts.push(buf.subarray(offset));
            offset = buf.length;
            break;
        }
        if (marker === 0xFF) { offset++; continue; }
        const len = buf.readUInt16BE(offset + 2);
        const segEnd = offset + 2 + len;
        if (len < 2 || segEnd > buf.length) return { buffer: input, changed: false };
        if (marker === 0xE1) {
            const head = buf.toString('latin1', offset + 4, Math.min(offset + 4 + 29, segEnd));
            if (head.startsWith('Exif\0\0')) {
                if (wipeGpsInExif(buf, offset + 10, segEnd)) changed = true;
            } else if (head.startsWith('http://ns.adobe.com/xap/1.0/')) {
                changed = true; // bloc XMP retiré
                offset = segEnd;
                continue;
            }
        }
        parts.push(buf.subarray(offset, segEnd));
        offset = segEnd;
    }
    if (offset < buf.length) parts.push(buf.subarray(offset));
    return changed ? { buffer: Buffer.concat(parts), changed } : { buffer: input, changed: false };
}

function stripPng(input) {
    const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    if (input.length < 8 || !input.subarray(0, 8).equals(sig)) return { buffer: input, changed: false };
    const parts = [input.subarray(0, 8)];
    let o = 8;
    let changed = false;
    while (o + 12 <= input.length) {
        const len = input.readUInt32BE(o);
        const type = input.toString('latin1', o + 4, o + 8);
        const end = o + 12 + len;
        if (end > input.length) return { buffer: input, changed: false };
        if (type === 'eXIf') changed = true;
        else parts.push(input.subarray(o, end));
        o = end;
        if (type === 'IEND') break;
    }
    return changed ? { buffer: Buffer.concat(parts), changed } : { buffer: input, changed: false };
}

function stripWebp(input) {
    if (input.length < 12 || input.toString('latin1', 0, 4) !== 'RIFF' || input.toString('latin1', 8, 12) !== 'WEBP') {
        return { buffer: input, changed: false };
    }
    const chunks = [];
    let o = 12;
    let changed = false;
    while (o + 8 <= input.length) {
        const type = input.toString('latin1', o, o + 4);
        const size = input.readUInt32LE(o + 4);
        const end = o + 8 + size + (size % 2);
        if (end > input.length + 1) return { buffer: input, changed: false };
        if (type === 'EXIF' || type === 'XMP ') changed = true;
        else chunks.push(Buffer.from(input.subarray(o, Math.min(end, input.length))));
        o = end;
    }
    if (!changed) return { buffer: input, changed: false };
    const vp8x = chunks.find(c => c.toString('latin1', 0, 4) === 'VP8X');
    if (vp8x) vp8x[8] &= ~0x0C; // indicateurs EXIF / XMP désactivés
    const body = Buffer.concat(chunks);
    const header = Buffer.alloc(12);
    header.write('RIFF', 0, 'latin1');
    header.writeUInt32LE(4 + body.length, 4);
    header.write('WEBP', 8, 'latin1');
    return { buffer: Buffer.concat([header, body]), changed: true };
}

/** Retire la localisation d'une image en mémoire. Renvoie { buffer, changed }. */
function stripLocation(buffer) {
    try {
        if (buffer[0] === 0xFF && buffer[1] === 0xD8) return stripJpeg(buffer);
        if (buffer[0] === 0x89 && buffer[1] === 0x50) return stripPng(buffer);
        if (buffer.toString('latin1', 0, 4) === 'RIFF') return stripWebp(buffer);
    } catch (e) { /* fichier atypique : laissé intact */ }
    return { buffer, changed: false };
}

/** Variante JPEG seule (avatars) */
const stripJpegLocation = (buffer) => {
    try { return stripJpeg(buffer); } catch (e) { return { buffer, changed: false }; }
};

/** Retire la localisation d'un fichier sur disque (écriture atomique). */
function stripFileLocation(filePath) {
    const original = fs.readFileSync(filePath);
    const { buffer, changed } = stripLocation(original);
    if (!changed) return false;
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, filePath);
    return true;
}

module.exports = { stripLocation, stripJpegLocation, stripFileLocation };
