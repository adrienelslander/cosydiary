/**
 * Lecture minimale de la date de prise de vue (EXIF) d'une photo JPEG.
 * CosyExif.readDate(file) → Promise<"YYYY-MM-DD" | null>
 */
(function () {
    function readAscii(view, offset, length) {
        var s = '';
        for (var i = 0; i < length && offset + i < view.byteLength; i++) {
            var c = view.getUint8(offset + i);
            if (c === 0) break;
            s += String.fromCharCode(c);
        }
        return s;
    }

    function readIfd(view, tiff, ifdOffset, little, wanted) {
        var found = {};
        if (tiff + ifdOffset + 2 > view.byteLength) return found;
        var count = view.getUint16(tiff + ifdOffset, little);
        for (var i = 0; i < count; i++) {
            var entry = tiff + ifdOffset + 2 + i * 12;
            if (entry + 12 > view.byteLength) break;
            var tag = view.getUint16(entry, little);
            if (wanted.indexOf(tag) === -1) continue;
            var type = view.getUint16(entry + 2, little);
            var num = view.getUint32(entry + 4, little);
            if (type === 2) {
                var valueOffset = num > 4 ? tiff + view.getUint32(entry + 8, little) : entry + 8;
                found[tag] = readAscii(view, valueOffset, num);
            } else if (type === 4 || type === 3) {
                found[tag] = type === 4 ? view.getUint32(entry + 8, little) : view.getUint16(entry + 8, little);
            }
        }
        return found;
    }

    function toIsoDate(exifDate) {
        var m = /^(\d{4}):(\d{2}):(\d{2})/.exec(exifDate || '');
        if (!m) return null;
        var y = +m[1], mo = +m[2], d = +m[3];
        if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
        return m[1] + '-' + m[2] + '-' + m[3];
    }

    function parse(buffer) {
        var view = new DataView(buffer);
        if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return null;
        var offset = 2;
        while (offset + 4 < view.byteLength) {
            if (view.getUint8(offset) !== 0xFF) return null;
            var marker = view.getUint8(offset + 1);
            var size = view.getUint16(offset + 2);
            if (marker === 0xE1 && readAscii(view, offset + 4, 4) === 'Exif') {
                var tiff = offset + 10;
                var little = view.getUint16(tiff) === 0x4949;
                var ifd0 = view.getUint32(tiff + 4, little);
                var main = readIfd(view, tiff, ifd0, little, [0x8769, 0x0132]);
                var date = null;
                if (main[0x8769]) {
                    var exif = readIfd(view, tiff, main[0x8769], little, [0x9003, 0x9004]);
                    date = toIsoDate(exif[0x9003]) || toIsoDate(exif[0x9004]);
                }
                return date || toIsoDate(main[0x0132]);
            }
            if (marker === 0xDA) return null; // début des données image
            offset += 2 + size;
        }
        return null;
    }

    window.CosyExif = {
        readDate: function (file) {
            return new Promise(function (resolve) {
                if (!file || !/jpe?g$/i.test(file.type.split('/')[1] || '')) return resolve(null);
                var reader = new FileReader();
                reader.onload = function () {
                    try { resolve(parse(reader.result)); } catch (e) { resolve(null); }
                };
                reader.onerror = function () { resolve(null); };
                reader.readAsArrayBuffer(file.slice(0, 256 * 1024));
            });
        }
    };
})();
