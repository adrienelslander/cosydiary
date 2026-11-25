/* Cosy Diary — page d'accueil publique : message après la suppression d'un compte */
'use strict';
(function () {
    var note = document.getElementById('lpNote');
    if (!note) return;
    if (/[?&]compte-supprime\b/.test(location.search)) {
        note.textContent = 'Votre compte a bien été supprimé. Merci d\'avoir partagé un bout de votre histoire avec nous.';
        note.classList.remove('hidden');
        history.replaceState(null, '', '/');
    }
})();

/* Aperçu : une flèche dessinée dans la marge du carnet, d'un message à l'autre (avec une petite boucle) */
(function () {
    var svg = document.querySelector('.lp-arrow');
    var from = document.querySelector('[data-arrow-from]');
    var to = document.querySelector('[data-arrow-to]');
    if (!svg || !from || !to) return;
    function draw() {
        var fx = from.offsetLeft - 7, fy = from.offsetTop + from.offsetHeight / 2;
        var tx = to.offsetLeft - 7, ty = to.offsetTop + to.offsetHeight / 2;
        var gx = 16, m = (fy + ty) / 2;
        var d = 'M' + fx + ' ' + fy +
            ' C' + (gx + 6) + ' ' + fy + ' ' + gx + ' ' + (fy - 6) + ' ' + gx + ' ' + (fy - 26) +
            ' L' + gx + ' ' + (m + 22) +
            ' C' + gx + ' ' + (m + 4) + ' ' + (gx + 20) + ' ' + (m - 6) + ' ' + (gx + 17) + ' ' + (m + 10) +
            ' C' + (gx + 14) + ' ' + (m + 24) + ' ' + (gx - 4) + ' ' + (m + 14) + ' ' + gx + ' ' + (m - 6) +
            ' L' + gx + ' ' + (ty + 26) +
            ' C' + gx + ' ' + (ty + 6) + ' ' + (gx + 6) + ' ' + ty + ' ' + (tx - 12) + ' ' + ty +
            ' L' + tx + ' ' + ty;
        svg.querySelector('.lp-arrow-line').setAttribute('d', d);
        svg.querySelector('.lp-arrow-head').setAttribute('d', 'M' + (tx - 7) + ' ' + (ty - 5) + ' L' + tx + ' ' + ty + ' L' + (tx - 7) + ' ' + (ty + 5));
    }
    draw();
    window.addEventListener('resize', draw);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
})();
