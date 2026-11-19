/* ============================================================
   Champ date stylisé
   Chaque <input type="date"> est habillé d'un champ maison (icône,
   date en toutes lettres, bouton pour effacer). Le sélecteur natif
   reste utilisé : il est posé, transparent, par-dessus le champ, si
   bien qu'un appui ouvre la roue iOS / le calendrier du système,
   sans le rendu natif disgracieux (retours à la ligne, styles iOS).
   ============================================================ */
(function () {
    const NATIVE_VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const FMT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const FMT_SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

    function format(value, short, type) {
        if (type === 'time') return /^\d{2}:\d{2}/.test(value || '') ? value.slice(0, 5).replace(':', ' h ') : '';
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
        if (!m) return '';
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return (short ? FMT_SHORT : FMT).format(d);
    }

    function enhance(input) {
        if (input.dataset.dateField) return;
        const type = input.type;
        input.dataset.dateField = '1';
        const wrap = document.createElement('div');
        wrap.className = 'date-field';
        if (input.classList.contains('input-sm')) wrap.classList.add('date-field-sm');
        if (input.dataset.dateStyle) wrap.classList.add(`date-field-${input.dataset.dateStyle}`);
        input.parentNode.insertBefore(wrap, input);
        const short = wrap.classList.contains('date-field-sm');
        wrap.innerHTML = `<svg class="ic ic-sm date-field-ic" aria-hidden="true"><use href="#i-${type === 'time' ? 'clock' : 'calendar'}"/></svg><span class="date-field-text" aria-hidden="true"></span>${input.required ? '' : '<button type="button" class="date-field-clear" aria-label="Effacer" tabindex="-1"><svg class="ic ic-xs" aria-hidden="true"><use href="#i-x"/></svg></button>'}`;
        wrap.appendChild(input);
        input.classList.remove('input');
        const text = wrap.querySelector('.date-field-text');
        const placeholder = input.dataset.placeholder || (type === 'time' ? 'Choisir une heure' : 'Choisir une date');

        const refresh = () => {
            const v = NATIVE_VALUE.get.call(input);
            text.textContent = v ? format(v, short, type) : placeholder;
            wrap.classList.toggle('is-empty', !v);
            wrap.classList.toggle('is-disabled', input.disabled);
        };
        // Les valeurs posées par le code (input.value = …) mettent aussi l'affichage à jour
        Object.defineProperty(input, 'value', {
            configurable: true,
            get() { return NATIVE_VALUE.get.call(this); },
            set(v) { NATIVE_VALUE.set.call(this, v); refresh(); }
        });
        input.addEventListener('input', refresh);
        input.addEventListener('change', refresh);
        input.form?.addEventListener('reset', () => setTimeout(refresh));
        // Ordinateur : un clic n'importe où sur le champ ouvre le calendrier
        input.addEventListener('click', () => { try { input.showPicker?.(); } catch { /* déjà ouvert ou non permis */ } });
        wrap.querySelector('.date-field-clear')?.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        refresh();
    }

    function scan(root) {
        if (root.matches?.('input[type="date"], input[type="time"]')) enhance(root);
        root.querySelectorAll?.('input[type="date"], input[type="time"]').forEach(enhance);
    }

    window.enhanceDateFields = scan;
    scan(document);
    // Champs ajoutés dynamiquement (liste des photos à envoyer…)
    new MutationObserver(records => {
        for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) scan(n);
    }).observe(document.body, { childList: true, subtree: true });
})();
