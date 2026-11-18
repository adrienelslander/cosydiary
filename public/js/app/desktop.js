/* Cosy Diary — raccourcis clavier et glisser-déposer */
'use strict';

// ==========================================================
// Ordinateur : raccourcis clavier et glisser-déposer
// ==========================================================
function bindShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return;
        if ($('.modal-backdrop.open') || $('#lightbox.open')) return;
        const key = e.key;
        const pages = ['home', 'journal', 'album', 'envies', 'chat', 'nous', 'profile'];
        if (/^[1-7]$/.test(key)) { navigate(pages[Number(key) - 1]); e.preventDefault(); return; }
        const k = key.toLowerCase();
        if (k === 'n') { e.preventDefault(); openActivityModal(); }
        else if (k === 'p') { e.preventDefault(); openUploadModal(); }
        else if (k === 'e') { e.preventDefault(); navigate('envies'); setTimeout(() => $('#wishTitle').focus(), 80); }
        else if (key === '?') { e.preventDefault(); openModal('shortcutsModal'); }
        else if (key === '/') {
            const target = state.page === 'album' ? '#albumSearch' : state.page === 'journal' ? '#journalSearch' : null;
            e.preventDefault();
            if (!target) navigate('journal');
            setTimeout(() => $(target || '#journalSearch').focus(), 80);
        }
    });
}

function bindGlobalDrop() {
    const overlay = $('#dropOverlay');
    let depth = 0;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const uploadOpen = () => $('#uploadModal').classList.contains('open');
    window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e) || uploadOpen()) return;
        depth++;
        overlay.classList.remove('hidden');
    });
    window.addEventListener('dragleave', () => {
        depth = Math.max(0, depth - 1);
        if (!depth) overlay.classList.add('hidden');
    });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        overlay.classList.add('hidden');
        if (uploadOpen()) return; // la zone de la fenêtre s'en charge
        const files = e.dataTransfer.files;
        await openUploadModal();
        addUploadFiles(files);
    });
}
