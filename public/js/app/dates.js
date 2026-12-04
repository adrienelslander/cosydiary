/* Cosy Diary — dates importantes et rappels */
'use strict';

// ==========================================================
// Dates importantes / événements
// ==========================================================
async function ensureDates(force = false) {
    if (!state.dates || force) state.dates = await api('/api/dates');
    return state.dates;
}

/** Toutes les dates (automatiques + personnalisées) avec leur prochaine occurrence */
function allEvents() {
    const u = state.user || {};
    const list = [];
    const t = today();

    // Dates du serveur : toujours ramenées au jour (« AAAA-MM-JJ »), quel que soit leur format
    const start = dateOnly(u.coupleStartDate);
    const birth = dateOnly(u.birthday);
    if (start) {
        const next = nextOccurrence(start);
        const years = next.getFullYear() - parseDate(start).getFullYear();
        list.push({ auto: true, past: false, icon: 'heart', title: years > 0 ? `Nos ${plural(years, 'an')} ensemble` : 'Le début de notre histoire', date: start, next });
    }
    if (birth) {
        const next = nextOccurrence(birth);
        list.push({ auto: true, past: false, icon: 'cake', title: `Anniversaire de ${u.username}`, date: birth, next, age: next.getFullYear() - parseDate(birth).getFullYear() });
    }
    if (u.partner?.birthday) {
        const next = nextOccurrence(dateOnly(u.partner.birthday));
        list.push({ auto: true, past: false, icon: 'cake', title: `Anniversaire de ${u.partner.username}`, date: dateOnly(u.partner.birthday), next, age: next.getFullYear() - parseDate(dateOnly(u.partner.birthday)).getFullYear() });
    }
    const autoDays = new Set(list.filter(e => e.icon === 'cake').map(e => dateOnly(e.date).slice(5)));
    for (const d of state.dates || []) {
        // Une date « anniversaire » identique à celle d'un profil ferait doublon
        if (d.type === 'birthday' && autoDays.has(dateOnly(d.date).slice(5))) continue;
        const ic = d.type === 'birthday' ? 'cake' : d.type === 'anniversary' ? 'heart' : 'calendar';
        const next = d.recurring ? nextOccurrence(d.date) : parseDate(d.date);
        list.push({ ...d, icon: ic, next, past: next < t });
    }
    return list.sort((a, b) => (a.past - b.past) || (a.past ? b.next - a.next : a.next - b.next));
}

function upcomingEvents() {
    return allEvents().filter(e => !e.past);
}

function eventRow(e, withActions = false) {
    const days = daysBetween(today(), e.next);
    let count;
    if (e.past) count = `<div class="event-count"><span class="u">passé</span></div>`;
    else if (days === 0) count = `<div class="event-count today"><span class="n">Aujourd'hui</span></div>`;
    else count = `<div class="event-count"><span class="n">${days}</span><span class="u">jour${days > 1 ? 's' : ''}</span></div>`;

    const sub = e.recurring === false || e.past
        ? fmtDate(e.date)
        : `${fmtDate(e.next, { weekday: 'short', day: 'numeric', month: 'long' })}${e.age ? ` · ${e.age} ans` : ''}`;
    let actions = '';
    if (withActions && e.auto) {
        // Date tirée du profil : on la modifie… dans le profil
        actions = `<a class="icon-btn" href="#profile" data-nav="profile" title="Modifier dans le profil" aria-label="Modifier dans le profil">${icon('edit', 'ic-sm')}</a>`;
    } else if (withActions) {
        actions = `<div class="menu-wrap"><button class="icon-btn" data-action="toggle-menu" aria-label="Options">${icon('more')}</button>
            <div class="menu"><button data-action="edit-date" data-id="${e.id}">${icon('edit', 'ic-sm')}Modifier</button><button class="danger" data-action="delete-date" data-id="${e.id}">${icon('trash', 'ic-sm')}Mettre à la corbeille</button></div></div>`;
    }
    return `<div class="event">
        <div class="event-ic ic-${e.icon}">${icon(e.icon)}</div>
        <div class="event-body"><div class="event-title">${esc(e.title)}</div><div class="event-date">${sub}</div></div>
        ${count}${actions}
    </div>`;
}

function openDateModal(id) {
    const d = id ? state.dates.find(x => x.id === id) : null;
    $('#dateModalTitle').textContent = d ? 'Modifier la date' : 'Nouvelle date';
    $('#dtId').value = d?.id || '';
    $('#dtTitle').value = d?.title || '';
    $('#dtDate').value = d ? dateOnly(d.date) : '';
    $('#dtType').value = d?.type || 'anniversary';
    $('#dtRecurring').checked = d ? !!d.recurring : true;
    openModal('dateModal');
}

async function saveDate(e) {
    e.preventDefault();
    const id = $('#dtId').value;
    const body = { title: $('#dtTitle').value.trim(), date: $('#dtDate').value, type: $('#dtType').value, recurring: $('#dtRecurring').checked };
    if (!body.title || !body.date) return toast('Intitulé et date requis', 'error');
    try {
        await api(id ? `/api/dates/${id}` : '/api/dates', { method: id ? 'PUT' : 'POST', body });
        closeModal('dateModal');
        toast(id ? 'Date modifiée' : 'Date ajoutée');
        await ensureDates(true);
        renderDates();
    } catch (err) { toast(err.message, 'error'); }
}

async function deleteDate(id) {
    try {
        await api(`/api/dates/${id}`, { method: 'DELETE' });
        await ensureDates(true);
        renderDates();
        trashedToast('Date supprimée', 'date', id, async () => { await ensureDates(true); renderDates(); });
    } catch (err) { toast(err.message, 'error'); }
}

const DATES_SHOWN = 5;
function renderDates() {
    const events = allEvents();
    if (!events.length) {
        $('#allDates').innerHTML = emptyBlock('calendar', 'Aucune date', 'Anniversaires, premier rendez-vous, voyages prévus…', '', true);
        return;
    }
    const upcoming = events.filter(e => !e.past);
    const past = events.filter(e => e.past);
    const shown = state.datesExpanded ? upcoming : upcoming.slice(0, DATES_SHOWN);
    const hidden = upcoming.length - shown.length;
    $('#allDates').innerHTML = shown.map(e => eventRow(e, true)).join('')
        + (upcoming.length > DATES_SHOWN
            ? `<button class="btn btn-ghost btn-sm more-btn" data-action="more-dates">${state.datesExpanded ? 'Afficher moins' : `Voir les ${hidden} autre${hidden > 1 ? 's' : ''} date${hidden > 1 ? 's' : ''}`}</button>`
            : '')
        + (past.length
            ? `<details class="fold-inline"><summary>Dates passées (${past.length})</summary><div class="event-list">${past.map(e => eventRow(e, true)).join('')}</div></details>`
            : '');
}
