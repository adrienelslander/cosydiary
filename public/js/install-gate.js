/* ============================================================
   Cosy Diary — sur téléphone, l'application s'utilise installée.
   Ouvert dans le navigateur (Safari, Chrome…), le site affiche
   seulement « Installez l'application » avec les instructions
   adaptées au téléphone. Chargé dans <head>, avant tout le reste.
   Ordinateurs et tablettes : rien ne change.
   ============================================================ */
(function () {
    'use strict';
    var ua = navigator.userAgent || '';
    var standalone = window.navigator.standalone === true ||
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches;
    var isIOS = /iPhone|iPod/i.test(ua);
    var isAndroidPhone = /Android/i.test(ua) && (/Mobile/i.test(ua) || Math.min(screen.width, screen.height) < 600);
    var phone = isIOS || isAndroidPhone || /Windows Phone|Mobile.+Firefox/i.test(ua);

    // Accès dépannage dans le navigateur : ajouter ?web=1 à l'adresse (retenu sur l'appareil)
    var bypass = false;
    try {
        if (/[?&]web=1(&|$)/.test(location.search)) localStorage.setItem('cosy-web', '1');
        if (/[?&]web=0(&|$)/.test(location.search)) localStorage.removeItem('cosy-web');
        bypass = localStorage.getItem('cosy-web') === '1';
    } catch (e) { /* stockage indisponible */ }

    if (!phone || standalone || bypass) return;

    window.COSY_GATE = true;
    document.documentElement.classList.add('install-gate');

    var inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|LinkedInApp|Twitter|TikTok|musical_ly|GSA\//i.test(ua);
    var iosOtherBrowser = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
    var invite = (function () { try { return new URLSearchParams(location.search).get('invite') || ''; } catch (e) { return ''; } })();
    var inviteLink = invite ? location.origin + '/register.html?invite=' + encodeURIComponent(invite) : '';
    var deferred = null;

    var ic = function (path, cls) {
        return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>';
    };
    var HEART = '<path fill="currentColor" stroke="none" d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>';
    var SHARE = '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4M12 2v13"/>';
    var PLUS = '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>';
    // iPhone : « … » horizontal (Safari) ; Android : « ⋮ » vertical (Chrome)
    var DOTS = isIOS ? '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'
        : '<circle cx="12" cy="5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="19" r="1.3"/>';
    var CHECK = '<path d="M20 6 9 17l-5-5"/>';
    var COPY = '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';
    var COMPASS = '<circle cx="12" cy="12" r="10"/><path d="m16.2 7.8-2.1 6.3-6.3 2.1 2.1-6.3z"/>';
    var BELL = '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>';
    var EXPAND = '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>';

    function step(n, html) { return '<li><span class="ig-n">' + n + '</span><span>' + html + '</span></li>'; }

    function steps() {
        if (inApp) {
            return '<p class="ig-lead">Ce lien s\'est ouvert dans une autre application. Ouvrez-le dans ' + (isIOS ? '<strong>Safari</strong>' : '<strong>Chrome</strong>') + ' pour pouvoir installer Cosy Diary.</p>' +
                '<ol class="ig-steps">' +
                step(1, 'Touchez ' + ic(DOTS, 'ig-inline') + ' ou ' + ic(COMPASS, 'ig-inline') + ' puis <strong>« Ouvrir dans ' + (isIOS ? 'Safari' : 'le navigateur') + ' »</strong>') +
                step(2, 'Ou copiez le lien et collez-le dans ' + (isIOS ? 'Safari' : 'Chrome')) +
                '</ol><button class="btn btn-secondary btn-block" type="button" data-ig-copy="page">' + ic(COPY, 'ic-sm') + 'Copier le lien</button>';
        }
        if (isIOS) {
            return '<ol class="ig-steps">' +
                step(1, 'Touchez <strong>Partager</strong> ' + ic(SHARE, 'ig-inline') + (iosOtherBrowser ? ' dans la barre d\'adresse' : ' dans la barre de Safari') + ' <span class="ig-sub">(si vous ne le voyez pas, touchez d\'abord ' + ic(DOTS, 'ig-inline') + ')</span>') +
                step(2, 'Faites défiler puis choisissez <strong>« Sur l\'écran d\'accueil »</strong> ' + ic(PLUS, 'ig-inline')) +
                step(3, 'Touchez <strong>Ajouter</strong>, puis ouvrez <strong>Cosy Diary</strong> depuis votre écran d\'accueil') +
                '</ol>';
        }
        return '<button class="btn btn-primary btn-lg btn-block hidden" type="button" id="igInstall">' + ic(PLUS, 'ic-sm') + 'Installer l\'application</button>' +
            '<ol class="ig-steps" id="igManual">' +
            step(1, 'Touchez le menu ' + ic(DOTS, 'ig-inline') + ' en haut à droite de Chrome') +
            step(2, 'Choisissez <strong>« Installer l\'application »</strong> ou <strong>« Ajouter à l\'écran d\'accueil »</strong>') +
            step(3, 'Ouvrez <strong>Cosy Diary</strong> depuis votre écran d\'accueil') +
            '</ol>';
    }

    function render() {
        var gate = document.createElement('main');
        gate.id = 'installGate';
        gate.className = 'ig';
        gate.innerHTML =
            '<div class="ig-brand"><span class="brand-mark">' + ic(HEART) + '</span><span class="brand-name">Cosy <em>Diary</em></span></div>' +
            '<div class="ig-icon"><img src="/icons/icon-192.png" alt="" width="88" height="88"></div>' +
            '<h1>Installez l\'application</h1>' +
            '<p class="ig-intro">Sur téléphone, Cosy Diary s\'utilise comme une vraie application, installée sur votre écran d\'accueil.</p>' +
            (invite ? '<div class="ig-invite" id="igInvite"><strong>Vous avez reçu une invitation</strong><span>Copiez d\'abord ce lien : après l\'installation, ouvrez l\'app, touchez « Créer un compte » et collez-le.</span><button class="btn btn-primary btn-block" type="button" data-ig-copy="invite">' + ic(COPY, 'ic-sm') + 'Copier le lien d\'invitation</button></div>' : '') +
            '<section class="ig-card">' + steps() + '</section>' +
            '<ul class="ig-perks">' +
            '<li>' + ic(EXPAND, 'ic-sm') + 'Plein écran, sans barre de navigateur</li>' +
            '<li>' + ic(BELL, 'ic-sm') + 'Notifications pour les messages et les dates</li>' +
            '<li>' + ic(CHECK, 'ic-sm') + 'Mises à jour automatiques</li>' +
            '</ul>' +
            '<p class="ig-foot">Déjà installée ? Ouvrez Cosy Diary depuis votre écran d\'accueil.</p>';
        document.body.appendChild(gate);

        gate.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-ig-copy]');
            if (!btn) return;
            var text = btn.getAttribute('data-ig-copy') === 'invite' ? inviteLink : location.href;
            var done = function () {
                btn.innerHTML = ic(CHECK, 'ic-sm') + 'Lien copié';
                btn.classList.add('is-done');
            };
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { window.prompt('Copiez ce lien :', text); });
            else window.prompt('Copiez ce lien :', text);
        });

        var installBtn = document.getElementById('igInstall');
        var showInstall = function () {
            if (!installBtn || !deferred) return;
            installBtn.classList.remove('hidden');
            document.getElementById('igManual').classList.add('ig-alt');
        };
        if (installBtn) {
            showInstall();
            installBtn.addEventListener('click', function () {
                if (!deferred) return;
                deferred.prompt();
                deferred.userChoice.then(function () { deferred = null; installBtn.classList.add('hidden'); });
            });
        }
        window.addEventListener('beforeinstallprompt', function () { setTimeout(showInstall); });
        window.addEventListener('appinstalled', function () {
            gate.querySelector('.ig-card').innerHTML = '<p class="ig-lead">' + ic(CHECK, 'ic-sm') + ' <strong>C\'est installé !</strong> Ouvrez Cosy Diary depuis votre écran d\'accueil.</p>';
        });

        // Invitation : afficher qui invite
        if (invite) {
            fetch('/api/auth/invitations/' + encodeURIComponent(invite)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
                if (d && d.inviterName) {
                    document.querySelector('#igInvite strong').textContent = d.inviterName + ' vous invite sur Cosy Diary';
                }
            }).catch(function () {});
        }
    }

    // Android : garder l'invitation à installer pour le bouton
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; });

    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render);
})();
