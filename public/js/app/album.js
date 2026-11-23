/* Cosy Diary — album photo, visionneuse et envoi */
'use strict';

// ==========================================================
// Album photo
// ==========================================================
async function ensurePhotos(force = false) {
    if (!state.photos || force) state.photos = await api('/api/photos');
    return state.photos;
}

async function loadAlbum() {
    if (!state.photos) $('#albumList').innerHTML = '<div class="photo-grid">' + '<div class="skeleton" style="aspect-ratio:1"></div>'.repeat(8) + '</div>';
    try {
        await ensurePhotos(true);
        renderAlbum();
    } catch (e) { toast(e.message, 'error'); }
}

/** Miniature si elle existe (chargement bien plus rapide), sinon la photo originale */
const thumbUrl = (p) => `/uploads/${p.thumb || p.filename}`;

/** Date de classement : la date choisie, sinon la date d'ajout */
const photoDate = (p) => dateOnly(p.display_date || p.taken_at || p.created_at);

function sortedPhotos() {
    const dir = state.album.order === 'asc' ? 1 : -1;
    return [...(state.photos || [])].sort((a, b) => {
        const da = photoDate(a), db = photoDate(b);
        if (da !== db) return da < db ? -dir : dir;
        return (new Date(a.created_at) - new Date(b.created_at)) * dir || (a.id - b.id) * dir;
    });
}

function renderAlbum() {
    const all = state.photos || [];
    const years = [...new Set(all.map(p => photoDate(p).slice(0, 4)))].sort().reverse();
    if (state.album.year && !years.includes(state.album.year)) state.album.year = '';
    $('#albumYear').innerHTML = '<option value="">Toutes les années</option>' + years.map(y => `<option ${y === state.album.year ? 'selected' : ''}>${y}</option>`).join('');
    $('#albumSub').textContent = all.length ? `${plural(all.length, 'photo')} · classées par date` : 'Vos souvenirs en images, dans l\'ordre chronologique';

    if (!all.length) {
        $('#albumList').innerHTML = `<div class="card">${emptyBlock('image', 'Votre album est vide', 'Ajoutez vos photos : elles se rangeront toutes seules par date.', '<button class="btn btn-primary" data-action="upload-photos">Ajouter des photos</button>')}</div>`;
        return;
    }

    const needle = state.album.q.trim().toLowerCase();
    const favCount = all.filter(p => p.is_favorite).length;
    $('#albumFav').classList.toggle('active', state.album.fav);
    $('#albumFav').setAttribute('aria-pressed', state.album.fav);
    $('#albumFav').lastChild.nodeValue = favCount ? `Favorites · ${favCount}` : 'Favorites';

    const undated = all.filter(p => !p.taken_at).length;
    if (!undated) state.album.undated = false;
    $('#albumUndated').classList.toggle('hidden', !undated);
    $('#albumUndated').classList.toggle('active', state.album.undated);
    $('#albumUndated').lastChild.nodeValue = `À dater · ${undated}`;

    const list = sortedPhotos().filter(p =>
        (!state.album.year || photoDate(p).startsWith(state.album.year)) &&
        (!state.album.fav || p.is_favorite) &&
        (!state.album.undated || !p.taken_at) &&
        (!needle || (p.caption || '').toLowerCase().includes(needle)));
    state.lightbox.album = list;

    if (!list.length) {
        $('#albumList').innerHTML = emptyBlock(state.album.fav ? 'heart' : 'search',
            state.album.fav ? 'Aucune photo favorite' : 'Aucune photo trouvée',
            state.album.fav ? 'Touchez le cœur d\'une photo dans la visionneuse pour l\'ajouter ici.' : 'Essayez une autre recherche.');
        return;
    }

    const byYear = new Map();
    for (const p of list) {
        const y = photoDate(p).slice(0, 4);
        const m = photoDate(p).slice(0, 7);
        if (!byYear.has(y)) byYear.set(y, new Map());
        const months = byYear.get(y);
        if (!months.has(m)) months.set(m, []);
        months.get(m).push(p);
    }

    $('#albumList').innerHTML = [...byYear].map(([y, months]) => `
        <section class="album-year">
            <h2>${y}</h2>
            <div class="album-months">${[...months].map(([m, photos]) => `
                <div class="album-month ${photos.length > 5 ? 'many' : ''}" style="--n:${Math.min(photos.length, 5)}">
                    <h3>${fmtDate(`${m}-01`, { month: 'long' })} <span class="count">· ${photos.length}</span></h3>
                    <div class="photo-grid">${photos.map(photoTile).join('')}</div>
                </div>`).join('')}</div>
        </section>`).join('');
}

function photoTile(p) {
    return `<button class="photo" data-action="open-photo" data-id="${p.id}" data-scope="album" aria-label="${esc(p.caption || 'Photo du ' + fmtDate(photoDate(p)))}">
        <img src="${thumbUrl(p)}" alt="" loading="lazy" decoding="async">
        ${p.taken_at ? '' : `<span class="undated" title="Sans date : classée à sa date d'ajout">${icon('calendar')}</span>`}
        ${p.is_favorite ? `<span class="fav">${icon('heart')}</span>` : ''}
        <span class="overlay">${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}<span>${fmtDate(photoDate(p), { day: 'numeric', month: 'long', year: 'numeric' })}</span></span>
    </button>`;
}

// ---------- Visionneuse ----------
async function openLightboxById(id, scope, activityId) {
    let list;
    if (scope === 'album' && state.lightbox.album) {
        list = state.lightbox.album;
    } else if (scope === 'activity') {
        try { await ensurePhotos(); } catch (e) { return toast(e.message, 'error'); }
        list = sortedPhotos().filter(p => p.activity_id === activityId).reverse();
    } else {
        try { await ensurePhotos(); } catch (e) { return toast(e.message, 'error'); }
        list = sortedPhotos();
    }
    const index = list.findIndex(p => p.id === id);
    if (index === -1) return;
    state.lightbox.list = list;
    state.lightbox.index = index;
    showLightboxPhoto();
    $('#lightbox').classList.add('open');
    document.body.style.overflow = 'hidden';
}

function showLightboxPhoto() {
    const { list, index } = state.lightbox;
    const p = list[index];
    if (!p) return closeLightbox();
    $('#lbImg').src = `/uploads/${p.filename}`;
    $('#lbImg').alt = p.caption || '';
    $('#lbCaption').textContent = p.caption || '';
    $('.lb-info').classList.remove('expanded');
    $('#lbMore').classList.toggle('hidden', (p.caption || '').length < 140);
    $('#lbMore').textContent = 'Lire la suite';
    $('#lbDate').textContent = p.taken_at
        ? fmtDate(dateOnly(p.taken_at), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : `Ajoutée le ${fmtDate(photoDate(p))}${p.author_name ? ` par ${p.author_name}` : ''}`;
    $('#lbCount').textContent = `${index + 1} / ${list.length}`;
    $('#lbQuickDate').classList.toggle('hidden', !!p.taken_at);
    if (!p.taken_at) { $('#lbDateInput').value = ''; syncQuickDate(); }
    $('#lbFav').setAttribute('aria-pressed', p.is_favorite ? 'true' : 'false');
    $('#lbFav').setAttribute('aria-label', p.is_favorite ? 'Retirer des favorites' : 'Ajouter aux favorites');
    const act = p.activity_id && state.activities?.find(a => a.id === p.activity_id);
    $('#lbActivity').classList.toggle('hidden', !act);
    if (act) {
        $('#lbActivity').innerHTML = `${icon('book', 'ic-sm')}<span>${esc(act.activite)}</span>`;
        $('#lbActivity').dataset.activity = act.id;
    }
    $('#lbDownload').href = `/uploads/${p.filename}`;
    $('#lbDownload').setAttribute('download', p.original_name || p.filename);
    $('#lbPrev').style.visibility = index > 0 ? 'visible' : 'hidden';
    $('#lbNext').style.visibility = index < list.length - 1 ? 'visible' : 'hidden';
    // Précharger les voisines
    [index - 1, index + 1].forEach(i => { if (list[i]) new Image().src = `/uploads/${list[i].filename}`; });
}

function lightboxStep(delta) {
    const n = state.lightbox.index + delta;
    if (n < 0 || n >= state.lightbox.list.length) return;
    state.lightbox.index = n;
    showLightboxPhoto();
}

function closeLightbox() {
    $('#lightbox').classList.remove('open');
    $('#lbImg').removeAttribute('src');
    if (!$('.modal-backdrop.open')) document.body.style.overflow = '';
    if (state.pendingRefresh) refreshCurrentPage();
}

function bindLightbox() {
    $('#lbClose').addEventListener('click', closeLightbox);
    $('#lbPrev').addEventListener('click', () => lightboxStep(-1));
    $('#lbNext').addEventListener('click', () => lightboxStep(1));
    $('#lbStage').addEventListener('click', (e) => { if (e.target.id === 'lbStage') closeLightbox(); });
    document.addEventListener('keydown', (e) => {
        if (!$('#lightbox.open') || $('.modal-backdrop.open')) return;
        if (e.key === 'ArrowLeft') lightboxStep(-1);
        if (e.key === 'ArrowRight') lightboxStep(1);
        if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey) toggleFavorite();
    });
    let x0 = null;
    $('#lbStage').addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    $('#lbStage').addEventListener('touchend', (e) => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0;
        if (Math.abs(dx) > 50) lightboxStep(dx < 0 ? 1 : -1);
        x0 = null;
    });
    $('#lbEdit').addEventListener('click', async () => {
        const p = state.lightbox.list[state.lightbox.index];
        $('#peId').value = p.id;
        $('#peCaption').value = p.caption || '';
        $('#peDate').value = p.taken_at ? dateOnly(p.taken_at) : '';
        await ensureActivities().catch(() => {});
        fillActivitySelect($('#peActivity'), p.activity_id);
        openModal('photoEditModal');
    });
    $('#lbFav').addEventListener('click', toggleFavorite);
    $('#lbMore').addEventListener('click', () => {
        const open = $('.lb-info').classList.toggle('expanded');
        $('#lbMore').textContent = open ? 'Réduire' : 'Lire la suite';
    });
    $('#lbActivity').addEventListener('click', (e) => {
        e.preventDefault();
        const id = Number($('#lbActivity').dataset.activity);
        closeLightbox();
        navigate('journal');
        setTimeout(() => {
            const el = document.getElementById(`activity-${id}`);
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('highlight');
            setTimeout(() => el.classList.remove('highlight'), 2200);
        }, 450);
    });
    // Partager la photo (applications du téléphone : messages, réseaux…)
    if (navigator.canShare) {
        $('#lbShare').classList.remove('hidden');
        $('#lbShare').addEventListener('click', async () => {
            const p = state.lightbox.list[state.lightbox.index];
            try {
                const blob = await (await fetch(`/uploads/${p.filename}`)).blob();
                const file = new File([blob], p.original_name || p.filename, { type: blob.type });
                if (!navigator.canShare({ files: [file] })) throw new Error('unsupported');
                await navigator.share({ files: [file], title: p.caption || 'Cosy Diary' });
            } catch (err) {
                if (err.name !== 'AbortError') toast('Partage impossible sur cet appareil', 'error');
            }
        });
    }
    $('#lbDelete').addEventListener('click', async () => {
        const p = state.lightbox.list[state.lightbox.index];
        if (!(await confirmDialog({ title: 'Supprimer cette photo ?', text: 'Elle ira dans la corbeille (restaurable 30 jours), pour vous deux.' }))) return;
        try {
            await api(`/api/photos/${p.id}`, { method: 'DELETE' });
            state.photos = (state.photos || []).filter(x => x.id !== p.id);
            state.lightbox.list = state.lightbox.list.filter(x => x.id !== p.id);
            if (state.lightbox.index >= state.lightbox.list.length) state.lightbox.index--;
            state.stats = null;
            trashedToast('Photo supprimée', 'photo', p.id, () => { state.photos = null; state.stats = null; showPage(state.page); });
            if (state.page === 'album') renderAlbum();
            if (state.page === 'home') loadHome();
            showLightboxPhoto();
        } catch (err) { toast(err.message, 'error'); }
    });
}

/** Îlot de datation : bouton « Valider » visible seulement quand une date est choisie */
function syncQuickDate() {
    const has = !!$('#lbDateInput').value;
    $('#lbDateSave').classList.toggle('hidden', !has);
    $('#lbQuickDate').classList.toggle('has-date', has);
}

async function quickDatePhoto(e) {
    e.preventDefault();
    const p = state.lightbox.list[state.lightbox.index];
    const value = $('#lbDateInput').value;
    if (!p || !value) return;
    try {
        const res = await api(`/api/photos/${p.id}`, { method: 'PUT', body: { takenAt: value } });
        updateLocalPhoto(p.id, { taken_at: res.taken_at, display_date: res.display_date || res.taken_at });
        toast('Photo datée : elle a rejoint sa place dans l\'album');
        if (state.page === 'album') renderAlbum();
        // Enchaîner sur la photo suivante à dater
        const next = state.lightbox.list.findIndex((x, i) => i > state.lightbox.index && !x.taken_at);
        if (next !== -1) state.lightbox.index = next;
        showLightboxPhoto();
    } catch (err) { toast(err.message, 'error'); }
}

function fillActivitySelect(select, selected) {
    select.innerHTML = '<option value="">— Aucun —</option>' + (state.activities || []).map(a =>
        `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.activite)} · ${fmtDate(dateOnly(a.date), { day: 'numeric', month: 'short', year: 'numeric' })}</option>`).join('');
}

function updateLocalPhoto(id, fields) {
    for (const list of [state.photos || [], state.lightbox.list, state.lightbox.album || []]) {
        const p = list.find(x => x.id === id);
        if (p) Object.assign(p, fields);
    }
}

async function toggleFavorite() {
    const p = state.lightbox.list[state.lightbox.index];
    if (!p) return;
    const next = !p.is_favorite;
    updateLocalPhoto(p.id, { is_favorite: next ? 1 : 0 });
    showLightboxPhoto();
    try {
        await api(`/api/photos/${p.id}`, { method: 'PUT', body: { isFavorite: next } });
        if (next) toast('Ajoutée aux favorites');
        if (state.page === 'album') renderAlbum();
    } catch (err) {
        updateLocalPhoto(p.id, { is_favorite: next ? 0 : 1 });
        showLightboxPhoto();
        toast(err.message, 'error');
    }
}

async function savePhotoEdit(e) {
    e.preventDefault();
    const id = Number($('#peId').value);
    const body = { caption: $('#peCaption').value.trim(), takenAt: $('#peDate').value || null, activityId: Number($('#peActivity').value) || null };
    try {
        const res = await api(`/api/photos/${id}`, { method: 'PUT', body });
        for (const list of [state.photos || [], state.lightbox.list]) {
            const p = list.find(x => x.id === id);
            if (p) {
                p.caption = res.caption;
                p.taken_at = res.taken_at;
                p.activity_id = res.activity_id;
                p.display_date = res.taken_at || dateOnly(p.created_at);
            }
        }
        closeModal('photoEditModal');
        toast('Photo mise à jour');
        state.activities = null;
        ensureActivities().then(() => { showLightboxPhoto(); if (state.page === 'journal') renderJournal(); }).catch(() => {});
        showLightboxPhoto();
        if (state.page === 'album') renderAlbum();
    } catch (err) { toast(err.message, 'error'); }
}

// ---------- Envoi de photos ----------
async function openUploadModal(opts = {}) {
    if (!state.uploading) {
        state.uploadActivityId = opts.activityId || null;
        state.uploads.forEach(u => URL.revokeObjectURL(u.preview));
        state.uploads = [];
        renderUploads();
        $('#uploadError').textContent = '';
        $('#uploadProgress').classList.add('hidden');
    }
    openModal('uploadModal');
    await ensureActivities().catch(() => {});
    fillActivitySelect($('#uploadActivity'), state.uploadActivityId);
    $('#uploadActivityField').classList.toggle('hidden', !(state.activities || []).length);
}

function bindUpload() {
    const input = $('#photoInput');
    const zone = $('#dropzone');
    input.addEventListener('change', () => { addUploadFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
    zone.addEventListener('drop', (e) => addUploadFiles(e.dataTransfer.files));

    $('#uploadList').addEventListener('input', (e) => {
        const item = e.target.closest('[data-upload]');
        if (!item) return;
        const u = state.uploads[Number(item.dataset.upload)];
        if (e.target.name === 'caption') u.caption = e.target.value;
        if (e.target.name === 'date') { u.date = e.target.value; u.exif = false; item.querySelector('.exif')?.remove(); }
    });
    $('#uploadList').addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove]');
        if (!rm || state.uploading) return;
        const i = Number(rm.dataset.remove);
        URL.revokeObjectURL(state.uploads[i].preview);
        state.uploads.splice(i, 1);
        renderUploads();
    });
    $('#bulkApply').addEventListener('click', () => {
        const v = $('#bulkDate').value;
        state.uploads.forEach(u => { u.date = v; u.exif = false; });
        renderUploads();
    });
    $('#uploadSend').addEventListener('click', sendUploads);
}

async function addUploadFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => /^image\//.test(f.type));
    const rejected = (fileList?.length || 0) - files.length;
    if (rejected) toast(`${rejected} fichier(s) ignoré(s) : ce ne sont pas des images`, 'error');
    for (const file of files) {
        if (state.uploads.length >= 30) { toast('30 photos maximum à la fois', 'error'); break; }
        const u = { file, preview: URL.createObjectURL(file), caption: '', date: '', exif: false };
        state.uploads.push(u);
        const exifDate = await window.CosyExif?.readDate(file);
        if (exifDate && !u.date) { u.date = exifDate; u.exif = true; }
    }
    renderUploads();
}

function renderUploads() {
    const ups = state.uploads;
    $('#uploadBulk').classList.toggle('hidden', ups.length < 2);
    $('#dropzone').classList.toggle('compact', ups.length > 0);
    $('#dropzone strong').textContent = ups.length ? 'Ajouter d\'autres photos' : 'Choisir des photos';
    $('#uploadSend').disabled = ups.length === 0 || state.uploading;
    $('#uploadSend').textContent = ups.length ? `Envoyer ${ups.length > 1 ? `les ${ups.length} photos` : 'la photo'}` : 'Envoyer';
    $('#uploadList').innerHTML = ups.map((u, i) => `
        <div class="upload-item" data-upload="${i}">
            <img src="${u.preview}" alt="">
            <div class="fields">
                <input class="input" name="caption" placeholder="Légende (facultatif)" maxlength="1000" value="${esc(u.caption)}" aria-label="Légende">
                <input class="input input-sm" type="date" name="date" data-placeholder="Date (facultatif)" value="${esc(u.date)}" aria-label="Date de la photo (facultatif)" max="${isoDate(today())}">
                ${u.exif ? `<span class="exif">${icon('check', 'ic-xs')}Date lue dans la photo</span>` : ''}
            </div>
            <button type="button" class="icon-btn" data-remove="${i}" aria-label="Retirer">${icon('x', 'ic-sm')}</button>
        </div>`).join('');
}

/** Réduit les très grosses photos (> 2,5 Mo) à 2560 px max — qualité largement suffisante, envoi bien plus rapide */
async function prepareFile(file) {
    if (!/^image\/(jpeg|webp)$/.test(file.type) || file.size < 2.5 * 1024 * 1024 || !window.createImageBitmap) return file;
    try {
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const max = 2560;
        const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
        if (scale === 1 && file.size < 6 * 1024 * 1024) return file;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close?.();
        const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.88));
        if (!blob || blob.size >= file.size) return file;
        return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (e) {
        return file;
    }
}

function uploadOne(file, meta, onProgress) {
    return new Promise((resolve, reject) => {
        const fd = new FormData();
        fd.append('photos', file);
        fd.append('meta', JSON.stringify([meta]));
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/photos');
        if (state.socket?.id) xhr.setRequestHeader('X-Socket-Id', state.socket.id);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        xhr.onload = () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
            if (xhr.status >= 200 && xhr.status < 300) resolve(data);
            else if (xhr.status === 401) { logout(false); reject(new Error('Session expirée')); }
            else if (xhr.status === 413) reject(new Error('Photo trop lourde pour le serveur'));
            else reject(new Error(data?.error || 'Erreur lors de l\'envoi'));
        };
        xhr.onerror = () => reject(new Error('Connexion interrompue'));
        xhr.send(fd);
    });
}

async function sendUploads() {
    if (!state.uploads.length || state.uploading) return;
    state.uploading = true;
    $('#uploadSend').disabled = true;
    $('#uploadError').textContent = '';
    const bar = $('#uploadProgress');
    bar.classList.remove('hidden');
    const total = state.uploads.length;
    const failed = [];
    let done = 0;

    for (const u of [...state.uploads]) {
        try {
            const file = await prepareFile(u.file);
            const activityId = Number($('#uploadActivity').value) || null;
            await uploadOne(file, { caption: u.caption.trim(), takenAt: u.date || null, activityId }, (p) => {
                bar.firstElementChild.style.width = `${((done + p) / total) * 100}%`;
            });
            URL.revokeObjectURL(u.preview);
            state.uploads.splice(state.uploads.indexOf(u), 1);
        } catch (err) {
            failed.push(`${u.file.name} : ${err.message}`);
        }
        done++;
        bar.firstElementChild.style.width = `${(done / total) * 100}%`;
    }

    state.uploading = false;
    renderUploads();
    state.stats = null;
    await ensurePhotos(true).catch(() => {});
    if (state.page === 'album') renderAlbum();
    if (state.page === 'home') loadHome();

    const ok = total - failed.length;
    if (failed.length) {
        $('#uploadError').innerHTML = failed.map(esc).join('<br>');
        if (ok) toast(`${plural(ok, 'photo ajoutée', 'photos ajoutées')}, ${failed.length} en erreur`, 'error');
    } else {
        closeModal('uploadModal');
        bar.classList.add('hidden');
        bar.firstElementChild.style.width = '0';
        toast(ok > 1 ? `${ok} photos ajoutées` : 'Photo ajoutée');
        if (Number($('#uploadActivity').value)) {
            await ensureActivities(true).catch(() => {});
            if (state.page === 'journal') renderJournal(); else navigate('journal');
        } else if (state.page !== 'album') {
            navigate('album');
        }
    }
}
