/* Cosy Diary — pages publiques (accueil, connexion, inscription, mot de passe)
 * La session est un cookie httpOnly : aucun jeton n'est stocké dans le navigateur. */
'use strict';

(function () {
    if (window.COSY_GATE) return; // téléphone, navigateur : écran « Installez l'application »
    const $ = (s) => document.querySelector(s);
    const params = new URLSearchParams(location.search);

    const destination = (user) => (user && user.partnerId ? '/app' : '/app#nous');
    const remember = (user) => { try { localStorage.setItem('user', JSON.stringify(user)); } catch (e) { /* ignore */ } };

    // Déjà connecté → direction l'application
    if (!params.has('expired') && !$('#resetForm')) {
        fetch('/api/auth/me', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (d && d.user) { remember(d.user); location.replace(destination(d.user)); } })
            .catch(() => {});
    }
    // Nettoyage d'un ancien jeton éventuel
    try { if (params.has('expired')) localStorage.removeItem('token'); } catch (e) { /* ignore */ }

    // Configuration publique : inscriptions ouvertes / sur invitation, e-mails
    const configPromise = fetch('/api/auth/config').then(r => r.json()).catch(() => ({ registration: 'invite' }));

    // Afficher / masquer le mot de passe
    document.querySelectorAll('[data-pw-toggle]').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = btn.parentElement.querySelector('input');
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
            btn.innerHTML = show
                ? '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22"/></svg>'
                : '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
        });
    });

    async function post(url, body) {
        const res = await fetch(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Une erreur est survenue.');
        return data;
    }

    async function submit(form, url, body, button, onDone) {
        const err = form.querySelector('.form-error');
        err.textContent = '';
        const label = button.textContent;
        button.disabled = true;
        button.textContent = 'Un instant…';
        try {
            const data = await post(url, body);
            if (onDone) return onDone(data, button, label);
            if (data.step === 'code') {
                button.disabled = false;
                button.textContent = label;
                return showCodeStep(form, data);
            }
            remember(data.user);
            button.textContent = 'Bienvenue';
            location.href = destination(data.user);
        } catch (e) {
            err.textContent = e.message === 'Failed to fetch' ? 'Connexion impossible. Vérifiez votre réseau.' : e.message;
            button.disabled = false;
            button.textContent = label;
        }
    }

    // ---------- Code reçu par email (inscription, nouvel appareil) ----------
    let codeChallenge = null;
    let codeFrom = null;
    function showCodeStep(form, data) {
        const codeForm = $('#codeForm');
        if (!codeForm) return;
        codeChallenge = data.challenge;
        codeFrom = form;
        form.classList.add('hidden');
        document.querySelectorAll('.auth-card > .alt, .auth-card > .auth-note').forEach(el => el.classList.add('code-hidden'));
        $('#codeText').textContent = data.kind === 'login'
            ? `Nouvel appareil : pour votre sécurité, saisissez le code envoyé à ${data.email}.`
            : `Pour confirmer votre adresse, saisissez le code envoyé à ${data.email}.`;
        codeForm.querySelector('.form-error').textContent = '';
        codeForm.querySelector('.code-info').textContent = '';
        $('#code').value = '';
        codeForm.classList.remove('hidden');
        setTimeout(() => $('#code').focus(), 50);
    }
    const codeForm = $('#codeForm');
    if (codeForm) {
        const send = () => submit(codeForm, '/api/auth/verify', {
            challenge: codeChallenge, code: $('#code').value, trust: $('#trustDevice').checked
        }, codeForm.querySelector('button[type=submit]'));
        codeForm.addEventListener('submit', (e) => { e.preventDefault(); send(); });
        $('#code').addEventListener('input', () => {
            const v = $('#code').value.replace(/\D/g, '').slice(0, 6);
            $('#code').value = v;
            if (v.length === 6) send();
        });
        $('#codeResend').addEventListener('click', async () => {
            const info = codeForm.querySelector('.code-info');
            codeForm.querySelector('.form-error').textContent = '';
            try {
                const d = await post('/api/auth/resend', { challenge: codeChallenge });
                info.textContent = d.message;
            } catch (e) {
                codeForm.querySelector('.form-error').textContent = e.message;
            }
        });
        $('#codeBack').addEventListener('click', () => {
            codeForm.classList.add('hidden');
            document.querySelectorAll('.code-hidden').forEach(el => el.classList.remove('code-hidden'));
            codeFrom?.classList.remove('hidden');
        });
    }

    // ---------- Accueil : inscription visible seulement si elle est ouverte ----------
    if ($('[data-register-link]')) {
        configPromise.then(cfg => {
            const open = cfg.registration === 'open';
            document.querySelectorAll('[data-register-link]').forEach(el => el.classList.toggle('hidden', !open));
            document.querySelectorAll('[data-invite-only]').forEach(el => el.classList.toggle('hidden', open));
        });
    }

    // ---------- Connexion ----------
    const login = $('#loginForm');
    if (login) {
        if (params.has('expired')) login.querySelector('.form-error').textContent = 'Votre session a expiré, reconnectez-vous.';
        login.addEventListener('submit', (e) => {
            e.preventDefault();
            submit(login, '/api/auth/login', { email: $('#email').value.trim(), password: $('#password').value }, login.querySelector('button[type=submit]'));
        });
        configPromise.then(cfg => {
            if (cfg.registration !== 'open') $('#registerAlt')?.classList.add('hidden');
            if (cfg.registration === 'invite') $('#inviteAlt')?.classList.remove('hidden');
        });
    }

    // ---------- Inscription (sur invitation) ----------
    const register = $('#registerForm');
    if (register) {
        const invite = params.get('invite') || '';
        const note = $('#inviteNote');
        Promise.all([configPromise, invite ? fetch(`/api/auth/invitations/${encodeURIComponent(invite)}`).then(r => r.json().then(d => ({ ok: r.ok, ...d }))) : null])
            .then(([cfg, inv]) => {
                if (inv && inv.ok) {
                    note.textContent = `${inv.inviterName} vous invite à partager votre journal à deux. Votre compte sera relié au sien dès l'inscription.`;
                    note.classList.remove('hidden');
                } else if (inv && !inv.ok) {
                    note.textContent = 'Ce lien d\'invitation est invalide ou a expiré. Demandez-en un nouveau.';
                    note.classList.add('warn');
                    note.classList.remove('hidden');
                    if (cfg.registration !== 'open') register.classList.add('hidden');
                } else if (cfg.registration !== 'open') {
                    note.textContent = cfg.registration === 'closed'
                        ? 'Les inscriptions sont fermées sur ce site.'
                        : 'Cosy Diary est un espace privé : on s\'y inscrit grâce au lien d\'invitation envoyé par sa moitié. Collez-le ci-dessous.';
                    note.classList.add('warn');
                    note.classList.remove('hidden');
                    register.classList.add('hidden');
                    if (cfg.registration !== 'closed') $('#inviteForm').classList.remove('hidden');
                } else if (cfg.firstUser) {
                    note.textContent = 'Bienvenue ! Vous créez le tout premier compte de ce site.';
                    note.classList.remove('hidden');
                }
            });

        // Lien d'invitation collé (appli installée : le lien s'est ouvert dans le navigateur)
        $('#inviteForm')?.addEventListener('submit', (e) => {
            e.preventDefault();
            const raw = $('#inviteInput').value.trim();
            let token = '';
            try { token = new URL(raw).searchParams.get('invite') || ''; } catch (err) { token = raw; }
            token = token.replace(/[^a-f0-9]/gi, '');
            if (!token) { $('#inviteForm .form-error').textContent = 'Collez le lien d\'invitation complet.'; return; }
            location.href = `/register.html?invite=${encodeURIComponent(token)}`;
        });

        const pw = $('#password');
        const meter = $('#pwMeter');
        pw.addEventListener('input', () => {
            const v = pw.value;
            let score = 0;
            if (v.length >= 8) score++;
            if (v.length >= 12) score++;
            if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
            if (/\d/.test(v)) score++;
            if (/[^A-Za-z0-9]/.test(v)) score++;
            const colors = ['#C2412D', '#C2412D', '#C98F22', '#C98F22', '#4F8A5B', '#4F8A5B'];
            meter.style.width = `${(score / 5) * 100}%`;
            meter.style.background = colors[score];
        });

        register.addEventListener('submit', (e) => {
            e.preventDefault();
            const err = register.querySelector('.form-error');
            if (pw.value.length < 8) { err.textContent = 'Le mot de passe doit contenir au moins 8 caractères.'; return; }
            if (pw.value !== $('#confirmPassword').value) { err.textContent = 'Les mots de passe ne correspondent pas.'; return; }
            submit(register, '/api/auth/register', {
                username: $('#username').value.trim(),
                email: $('#email').value.trim(),
                password: pw.value,
                confirmPassword: $('#confirmPassword').value,
                invite
            }, register.querySelector('button[type=submit]'));
        });
    }

    // ---------- Mot de passe oublié ----------
    const forgot = $('#forgotForm');
    if (forgot) {
        configPromise.then(cfg => {
            if (!cfg.passwordResetByEmail) {
                forgot.classList.add('hidden');
                $('#forgotManual').classList.remove('hidden');
            }
        });
        forgot.addEventListener('submit', (e) => {
            e.preventDefault();
            submit(forgot, '/api/auth/forgot', { email: $('#email').value.trim() }, forgot.querySelector('button[type=submit]'), (data, button) => {
                forgot.innerHTML = `<p class="auth-note">${data.message}</p>`;
                button.disabled = false;
            });
        });
    }

    // ---------- Réinitialisation ----------
    const reset = $('#resetForm');
    if (reset) {
        reset.addEventListener('submit', (e) => {
            e.preventDefault();
            const err = reset.querySelector('.form-error');
            const pw = $('#password').value;
            if (pw.length < 8) { err.textContent = '8 caractères minimum.'; return; }
            if (pw !== $('#confirmPassword').value) { err.textContent = 'Les mots de passe ne correspondent pas.'; return; }
            submit(reset, '/api/auth/reset', { token: params.get('token') || '', password: pw }, reset.querySelector('button[type=submit]'));
        });
    }
})();
