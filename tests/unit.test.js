// Tests unitaires (sans base de données) : node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { stripLocation } = require('../lib/privacy');
const { rateLimit } = require('../lib/ratelimit');

/** Construit un JPEG minimal avec un EXIF contenant une position GPS */
function jpegWithGps() {
    // TIFF little-endian : IFD0 avec 1 entrée (GPS → offset 26), IFD GPS avec 2 entrées
    const tiff = Buffer.alloc(80);
    tiff.write('II', 0, 'latin1');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);                 // IFD0 à l'offset 8
    tiff.writeUInt16LE(1, 8);                 // 1 entrée
    tiff.writeUInt16LE(0x8825, 10);           // GPSInfo
    tiff.writeUInt16LE(4, 12);                // LONG
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt32LE(26, 18);               // IFD GPS à l'offset 26
    tiff.writeUInt32LE(0, 22);                // pas d'IFD suivant
    tiff.writeUInt16LE(2, 26);                // 2 entrées GPS
    tiff.writeUInt16LE(1, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(2, 32); tiff.write('N\0', 36, 'latin1'); // GPSLatitudeRef
    tiff.writeUInt16LE(2, 40); tiff.writeUInt16LE(5, 42); tiff.writeUInt32LE(1, 44); tiff.writeUInt32LE(56, 48);      // GPSLatitude (RATIONAL à 56)
    tiff.writeUInt32LE(48, 56); tiff.writeUInt32LE(1, 60);                                                            // 48/1
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const app1 = Buffer.alloc(4);
    app1.writeUInt16BE(0xFFE1, 0);
    app1.writeUInt16BE(exif.length + 2, 2);
    return Buffer.concat([Buffer.from([0xFF, 0xD8]), app1, exif, Buffer.from([0xFF, 0xDA, 0x00, 0x02, 0x11, 0x22, 0xFF, 0xD9])]);
}

test('la position GPS est effacée d\'un JPEG, sans toucher aux données image', () => {
    const input = jpegWithGps();
    const { buffer, changed } = stripLocation(input);
    assert.strictEqual(changed, true);
    assert.strictEqual(buffer.length, input.length, 'même taille : seules des métadonnées sont mises à zéro');
    assert.ok(!buffer.includes(Buffer.from('N\0', 'latin1')) || buffer.indexOf('N\0') < 0);
    // Les données après le marqueur SOS (l'image) sont strictement identiques
    const sos = input.indexOf(Buffer.from([0xFF, 0xDA]));
    assert.deepStrictEqual(buffer.subarray(sos), input.subarray(sos));
    // Le nombre d'entrées de l'IFD GPS est à 0
    const tiffStart = 2 + 4 + 6;
    assert.strictEqual(buffer.readUInt16LE(tiffStart + 26), 0);
});

test('un fichier sans GPS ou non image est laissé intact', () => {
    const plain = Buffer.from([0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02, 0x01, 0xFF, 0xD9]);
    assert.strictEqual(stripLocation(plain).changed, false);
    const notImage = Buffer.from('<html>bonjour</html>');
    assert.strictEqual(stripLocation(notImage).changed, false);
});

test('la limitation de débit bloque au-delà du maximum', () => {
    const limiter = rateLimit({ windowMs: 60000, max: 2 });
    assert.strictEqual(limiter.check('a'), true);
    assert.strictEqual(limiter.check('a'), true);
    assert.strictEqual(limiter.check('a'), false);
    assert.strictEqual(limiter.check('b'), true, 'chaque clé a son propre compteur');
});

test('questions du jour : plus de 400, sans doublon, aucune répétition sur un cycle complet', () => {
    const { QUESTIONS, questionFor } = require('../lib/questions');
    assert.ok(QUESTIONS.length >= 400, `seulement ${QUESTIONS.length} questions`);
    assert.strictEqual(new Set(QUESTIONS.map(q => q.toLowerCase())).size, QUESTIONS.length, 'questions en double');
    for (const couple of [1, 2, 17, 123]) {
        const seen = new Set();
        for (let d = 0; d < QUESTIONS.length; d++) {
            seen.add(questionFor(couple, new Date(Date.UTC(2026, 0, 1) + d * 86400000).toISOString().slice(0, 10)).text);
        }
        assert.strictEqual(seen.size, QUESTIONS.length, `répétition avant la fin du cycle (couple ${couple})`);
    }
});
