/* Cosy Diary — pages publiques (accueil, connexion, inscription) */
'use strict';

(function () {
    const $ = (s) => document.querySelector(s);

    function destination(user) {
        return user && user.partnerId ? '/app' : '/app#nous';
    }

    function store(data) {
        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
    }

    // Déjà connecté → direction l'application
    const token = localStorage.getItem('token');
    if (token && !/expired=1/.test(location.search)) {
        fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                if (d && d.user) {
                    store(d);
                    location.replace(destination(d.user));
                }
            })
            .catch(() => {});
    }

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

    async function submit(form, url, body, button) {
        const err = form.querySelector('.form-error');
        err.textContent = '';
        const label = button.textContent;
        button.disabled = true;
        button.textContent = 'Un instant…';
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Une erreur est survenue.');
            store(data);
            button.textContent = 'Bienvenue 💛';
            location.href = destination(data.user);
        } catch (e) {
            err.textContent = e.message === 'Failed to fetch' ? 'Connexion impossible. Vérifiez votre réseau.' : e.message;
            button.disabled = false;
            button.textContent = label;
        }
    }

    const login = $('#loginForm');
    if (login) {
        if (/expired=1/.test(location.search)) {
            login.querySelector('.form-error').textContent = 'Votre session a expiré, reconnectez-vous.';
        }
        login.addEventListener('submit', (e) => {
            e.preventDefault();
            submit(login, '/api/auth/login', {
                email: $('#email').value.trim(),
                password: $('#password').value
            }, login.querySelector('button[type=submit]'));
        });
    }

    const register = $('#registerForm');
    if (register) {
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
                confirmPassword: $('#confirmPassword').value
            }, register.querySelector('button[type=submit]'));
        });
    }
})();
