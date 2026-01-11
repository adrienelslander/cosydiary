// Cosy Diary - Application JavaScript
// =====================================

// État global de l'application
const state = {
    user: null,
    token: null,
    activities: [],
    messages: [],
    currentPage: 'dashboard',
    socket: null,
    isPartnerOnline: false,
    deleteActivityId: null
};

// Configuration
const API_URL = '';
const COUPLE_START_DATE = new Date('2023-02-14'); // Date du début du couple
const YEARLY_GOAL = 150;

// =====================================
// Initialisation
// =====================================

document.addEventListener('DOMContentLoaded', () => {
    initApp();
});

async function initApp() {
    console.log('🚀 Initialisation de l\'application...');

    // Vérifier l'authentification
    const token = localStorage.getItem('token');
    const user = localStorage.getItem('user');

    console.log('Token présent:', !!token);
    console.log('User présent:', !!user);

    if (!token || !user) {
        // Non connecté - rediriger vers la page de connexion
        console.log('❌ Non authentifié, redirection vers welcome.html');
        window.location.href = '/welcome.html';
        return;
    }

    state.token = token;
    state.user = JSON.parse(user);
    console.log('👤 Utilisateur chargé:', state.user.username);

    // Vérifier si le token est valide
    try {
        console.log('🔍 Vérification du token...');
        const response = await fetch('/api/auth/me', {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('Token invalide');
        }

        const data = await response.json();
        state.user = data.user;
        localStorage.setItem('user', JSON.stringify(data.user));
        console.log('✅ Token valide, utilisateur mis à jour');

    } catch (error) {
        console.warn('❌ Token invalide, redirection vers connexion');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/welcome.html';
        return;
    }

    console.log('🎨 Initialisation de l\'interface...');

    // Initialiser l'interface
    updateUserInterface();
    setupEventListeners();
    setupNavigation();
    initFlatpickr();

    // Charger les données
    console.log('📊 Chargement des données...');
    await loadActivities();
    updateStats();

    // Toujours initialiser Socket.IO (le serveur vérifiera le partnerId)
    console.log('🔌 Connexion Socket.IO...');
    initSocket();

    // Charger les messages et l'interface partenaire si partenaire existe
    if (state.user?.partnerId || state.user?.partner) {
        console.log('💑 Partenaire trouvé, chargement des messages...');
        loadMessages();
    }
    updatePartnerInterface();

    console.log('✨ Application prête!');
    hideLoading();
}

function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
        overlay.style.opacity = '0';
        setTimeout(() => {
            overlay.style.display = 'none';
        }, 300);
    }
}

// =====================================
// Interface utilisateur
// =====================================

function updateUserInterface() {
    const userAvatar = document.getElementById('userAvatar');
    const mobileUserAvatar = document.getElementById('mobileUserAvatar');
    const userName = document.getElementById('userName');

    if (state.user) {
        const initial = state.user.username?.charAt(0).toUpperCase() || '?';
        if (userAvatar) userAvatar.textContent = initial;
        if (mobileUserAvatar) mobileUserAvatar.textContent = initial;
        if (userName) userName.textContent = state.user.username || 'Utilisateur';

        // Afficher le code de couple
        const coupleCodeDisplay = document.getElementById('coupleCodeDisplay');
        if (coupleCodeDisplay && state.user.coupleCode) {
            coupleCodeDisplay.textContent = state.user.coupleCode;
        }

        // Gérer l'affichage du partenaire
        updatePartnerSection();
    }
}

function updatePartnerSection() {
    const noPartner = document.getElementById('noPartner');
    const linkedPartner = document.getElementById('linkedPartner');
    const noPartnerChat = document.getElementById('noPartnerChat');
    const chatInterface = document.getElementById('chatInterface');

    // Vérifier si l'utilisateur a un partenaire (par partnerId ou partner object)
    const hasPartner = state.user?.partnerId || state.user?.partner;

    if (hasPartner) {
        // Partenaire lié
        noPartner?.classList.add('hidden');
        linkedPartner?.classList.remove('hidden');
        noPartnerChat?.classList.add('hidden');
        chatInterface?.classList.remove('hidden');

        const partner = state.user.partner || {};
        const partnerName = document.getElementById('linkedPartnerName');
        const partnerEmail = document.getElementById('linkedPartnerEmail');
        const partnerAvatar = document.getElementById('partnerAvatarLarge');
        const partnerAvatarChat = document.getElementById('partnerAvatar');
        const partnerNameChat = document.getElementById('partnerName');

        if (partnerName) partnerName.textContent = partner.username || 'Partenaire';
        if (partnerEmail) partnerEmail.textContent = partner.email || '';

        const initial = partner.username?.charAt(0).toUpperCase() || '♥';
        if (partnerAvatar) partnerAvatar.textContent = initial;
        if (partnerAvatarChat) partnerAvatarChat.textContent = initial;
        if (partnerNameChat) partnerNameChat.textContent = partner.username || 'Partenaire';

        // Mettre à jour les stats sur la page partenaire
        updatePartnerStats();

        // Mettre à jour l'anniversaire si disponible
        updateAnniversaryCard();

    } else {
        // Pas de partenaire
        noPartner?.classList.remove('hidden');
        linkedPartner?.classList.add('hidden');
        noPartnerChat?.classList.remove('hidden');
        chatInterface?.classList.add('hidden');
    }
}

async function updatePartnerStats() {
    // Jours ensemble
    const daysTogether = calculateDaysTogether();
    const partnerDaysEl = document.getElementById('partnerDaysTogether');
    if (partnerDaysEl) partnerDaysEl.textContent = daysTogether;

    // Messages
    const partnerMessagesEl = document.getElementById('partnerMessages');
    if (partnerMessagesEl && state.token) {
        try {
            const response = await fetch('/api/chat/messages', {
                headers: { 'Authorization': `Bearer ${state.token}` }
            });
            const data = await response.json();
            partnerMessagesEl.textContent = data.messages?.length || 0;
        } catch (e) {
            partnerMessagesEl.textContent = '0';
        }
    }

    // Activités
    const partnerActivitiesEl = document.getElementById('partnerActivities');
    if (partnerActivitiesEl) {
        partnerActivitiesEl.textContent = state.activities.length;
    }
}

function updateAnniversaryCard() {
    const card = document.getElementById('anniversaryCard');
    const dateEl = document.getElementById('nextAnniversaryDate');
    const countdownEl = document.getElementById('nextAnniversaryCountdown');

    if (!state.user?.coupleStartDate || !card) return;

    card.style.display = 'block';

    const coupleDate = new Date(state.user.coupleStartDate);
    const today = new Date();

    // Calculer le prochain anniversaire
    let nextAnniversary = new Date(today.getFullYear(), coupleDate.getMonth(), coupleDate.getDate());
    if (nextAnniversary < today) {
        nextAnniversary.setFullYear(today.getFullYear() + 1);
    }

    // Années ensemble
    const yearsTogetherNext = nextAnniversary.getFullYear() - coupleDate.getFullYear();

    if (dateEl) {
        dateEl.textContent = `${nextAnniversary.toLocaleDateString('fr-FR', { 
            day: 'numeric', 
            month: 'long', 
            year: 'numeric' 
        })} (${yearsTogetherNext} an${yearsTogetherNext > 1 ? 's' : ''})`;
    }

    // Jours restants
    const daysUntil = Math.ceil((nextAnniversary - today) / (1000 * 60 * 60 * 24));

    if (countdownEl) {
        if (daysUntil === 0) {
            countdownEl.innerHTML = "🎉 <strong>C'est aujourd'hui !</strong> Joyeux anniversaire !";
        } else if (daysUntil === 1) {
            countdownEl.textContent = "C'est demain ! 🎊";
        } else if (daysUntil <= 7) {
            countdownEl.textContent = `Plus que ${daysUntil} jours ! 🎁`;
        } else if (daysUntil <= 30) {
            countdownEl.textContent = `Dans ${daysUntil} jours`;
        } else {
            const months = Math.floor(daysUntil / 30);
            countdownEl.textContent = `Dans environ ${months} mois`;
        }
    }
}

function updatePartnerInterface() {
    updatePartnerSection();
}

// =====================================
// Navigation
// =====================================

function setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item[data-page]');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const page = item.dataset.page;
            navigateTo(page);
        });
    });

    // Gérer le hash de l'URL
    const hash = window.location.hash.replace('#', '');
    if (hash && ['dashboard', 'activities', 'chat', 'partner', 'photos'].includes(hash)) {
        navigateTo(hash);
    }
}

function navigateTo(page) {
    // Fermer la sidebar mobile
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    if (sidebar) sidebar.classList.remove('open');
    if (sidebarOverlay) sidebarOverlay.classList.remove('active');

    // Masquer toutes les pages
    document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));

    // Afficher la page demandée
    const targetPage = document.getElementById(`${page}Page`);
    if (targetPage) {
        targetPage.classList.remove('hidden');
    }

    // Mettre à jour la navigation
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
        if (item.dataset.page === page) {
            item.classList.add('active');
        }
    });

    // Mettre à jour l'URL
    window.location.hash = page;
    state.currentPage = page;

    // Actions spécifiques par page
    if (page === 'activities') {
        loadAllActivities();
    } else if (page === 'chat' && state.user?.partnerId) {
        loadMessages();
        markMessagesAsRead();
    } else if (page === 'photos') {
        loadPhotos();
    }

    // Scroll vers le haut
    window.scrollTo(0, 0);
}

// =====================================
// Event Listeners
// =====================================

function setupEventListeners() {
    // Menu mobile
    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('sidebarOverlay');

    if (mobileMenuBtn && sidebar) {
        mobileMenuBtn.addEventListener('click', () => {
            sidebar.classList.toggle('open');
            if (sidebarOverlay) {
                sidebarOverlay.classList.toggle('active');
            }
        });
    }

    // Fermer sidebar en cliquant sur l'overlay
    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', () => {
            sidebar.classList.remove('open');
            sidebarOverlay.classList.remove('active');
        });
    }

    // Dropdown utilisateur
    const userProfile = document.getElementById('userProfile');
    const userDropdown = document.getElementById('userDropdown');

    // Le profil utilisateur est maintenant un lien direct, pas besoin d'event listener

    // Déconnexion
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            logout();
        });
    }

    // Bouton ajouter activité
    const addActivityBtn = document.getElementById('addActivityBtn');
    if (addActivityBtn) {
        addActivityBtn.addEventListener('click', () => {
            openActivityModal();
        });
    }

    // Recherche d'activités
    const searchInput = document.getElementById('searchActivities');
    if (searchInput) {
        searchInput.addEventListener('input', debounce(() => {
            searchActivities(searchInput.value);
        }, 300));
    }

    // Formulaire de liaison partenaire
    const linkPartnerForm = document.getElementById('linkPartnerForm');
    if (linkPartnerForm) {
        linkPartnerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await linkPartner();
        });
    }

    // Chat input
    const messageInput = document.getElementById('messageInput');
    const sendMessageBtn = document.getElementById('sendMessageBtn');

    if (messageInput) {
        messageInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });

        messageInput.addEventListener('input', () => {
            if (state.socket) {
                state.socket.emit('typing');
                clearTimeout(state.typingTimeout);
                state.typingTimeout = setTimeout(() => {
                    state.socket.emit('stop-typing');
                }, 1000);
            }
        });
    }

    if (sendMessageBtn) {
        sendMessageBtn.addEventListener('click', sendMessage);
    }

    // Fermer les modals en cliquant en dehors
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                overlay.classList.remove('active');
            }
        });
    });

    // Responsive
    checkMobileView();
    window.addEventListener('resize', checkMobileView);
}

function checkMobileView() {
    const mobileHeader = document.querySelector('.mobile-header');
    if (window.innerWidth <= 1024) {
        mobileHeader.style.display = 'flex';
    } else {
        mobileHeader.style.display = 'none';
        document.getElementById('sidebar').classList.remove('open');
    }
}

// =====================================
// Activités
// =====================================

async function loadActivities() {
    try {
        const headers = {};
        if (state.token) {
            headers['Authorization'] = `Bearer ${state.token}`;
        }

        const response = await fetch('/api/activities', { headers });

        if (!response.ok) {
            throw new Error('Erreur serveur');
        }

        const activities = await response.json();

        state.activities = activities;
        displayRecentActivities(activities.slice(0, 6));
        updateStats();

    } catch (error) {
        console.error('Erreur lors du chargement des activités:', error);
        showToast('Erreur lors du chargement des activités', 'error');
    }
}

async function loadActivitiesLegacy() {
    try {
        const response = await fetch('/api/activities');

        if (!response.ok) {
            throw new Error('Erreur serveur');
        }

        const activities = await response.json();

        state.activities = activities;
        displayRecentActivities(activities.slice(0, 6));
        updateStats();

    } catch (error) {
        console.error('Erreur lors du chargement des activités:', error);
    }
}

async function loadAllActivities() {
    try {
        const headers = {};
        if (state.token) {
            headers['Authorization'] = `Bearer ${state.token}`;
        }

        const response = await fetch('/api/activities', { headers });

        if (!response.ok) {
            throw new Error('Erreur serveur');
        }

        const activities = await response.json();

        state.activities = activities;
        displayAllActivities(activities);

    } catch (error) {
        console.error('Erreur:', error);
    }
}

function displayRecentActivities(activities) {
    const container = document.getElementById('recentActivities');
    if (!container) return;

    if (activities.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1/-1;">
                <div class="empty-state-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                        <line x1="16" y1="2" x2="16" y2="6"/>
                        <line x1="8" y1="2" x2="8" y2="6"/>
                        <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                </div>
                <h3 class="empty-state-title">Aucune activité</h3>
                <p class="empty-state-description">Commencez à créer des souvenirs !</p>
                <button class="btn btn-primary" onclick="navigateTo('activities'); openActivityModal();">
                    Ajouter une activité
                </button>
            </div>
        `;
        return;
    }

    container.innerHTML = activities.map(activity => createActivityCard(activity)).join('');
}

function displayAllActivities(activities) {
    const container = document.getElementById('allActivities');
    const emptyState = document.getElementById('emptyActivities');

    if (!container) return;

    if (activities.length === 0) {
        container.classList.add('hidden');
        emptyState.classList.remove('hidden');
        return;
    }

    container.classList.remove('hidden');
    emptyState.classList.add('hidden');
    container.innerHTML = activities.map(activity => createActivityCard(activity)).join('');
}

function createActivityCard(activity) {
    const date = formatDate(activity.date);
    const time = activity.heure || '';
    const description = activity.ressenti || 'Pas de description';
    const location = activity.lieu || '';

    return `
        <div class="activity-card">
            <div class="activity-header">
                <h3 class="activity-title">${escapeHtml(activity.activite)}</h3>
                <span class="activity-date">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                        <line x1="16" y1="2" x2="16" y2="6"/>
                        <line x1="8" y1="2" x2="8" y2="6"/>
                        <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                    ${date}
                </span>
            </div>
            <div class="activity-meta">
                ${time ? `
                <span class="activity-meta-item">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="12" cy="12" r="10"/>
                        <polyline points="12,6 12,12 16,14"/>
                    </svg>
                    ${time}
                </span>
                ` : ''}
                ${location ? `
                <span class="activity-meta-item">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
                        <circle cx="12" cy="10" r="3"/>
                    </svg>
                    ${escapeHtml(location)}
                </span>
                ` : ''}
            </div>
            <p class="activity-description">${escapeHtml(description)}</p>
            <div class="activity-actions">
                <button class="btn btn-secondary btn-sm" onclick="editActivity(${activity.id})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                    </svg>
                    Modifier
                </button>
                <button class="btn btn-danger btn-sm" onclick="deleteActivity(${activity.id})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3,6 5,6 21,6"/>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                    Supprimer
                </button>
            </div>
        </div>
    `;
}

function searchActivities(query) {
    if (!query.trim()) {
        displayAllActivities(state.activities);
        return;
    }

    const filtered = state.activities.filter(activity =>
        activity.activite.toLowerCase().includes(query.toLowerCase()) ||
        (activity.lieu && activity.lieu.toLowerCase().includes(query.toLowerCase())) ||
        (activity.ressenti && activity.ressenti.toLowerCase().includes(query.toLowerCase()))
    );

    displayAllActivities(filtered);
}

// =====================================
// Modal Activité
// =====================================

// Variable globale pour l'instance Flatpickr de la date d'activité
let activityDatePicker = null;

function openActivityModal(activityId = null) {
    const modal = document.getElementById('activityModal');
    const title = document.getElementById('modalTitle');
    const form = document.getElementById('activityForm');

    form.reset();
    document.getElementById('activityId').value = '';

    // Réinitialiser Flatpickr si existant
    if (activityDatePicker) {
        activityDatePicker.clear();
    }

    if (activityId) {
        title.textContent = 'Modifier l\'activité';
        const activity = state.activities.find(a => a.id === activityId);
        if (activity) {
            document.getElementById('activityId').value = activity.id;
            document.getElementById('activite').value = activity.activite;
            document.getElementById('ressenti').value = activity.ressenti || '';

            // Définir la date via Flatpickr
            if (activityDatePicker && activity.date) {
                activityDatePicker.setDate(activity.date, true);
            } else {
                document.getElementById('date').value = activity.date;
            }

            document.getElementById('heure').value = activity.heure || '';
            document.getElementById('lieu').value = activity.lieu || '';
        }
    } else {
        title.textContent = 'Nouvelle activité';
    }

    modal.classList.add('active');
}

function closeActivityModal() {
    const modal = document.getElementById('activityModal');
    modal.classList.remove('active');
}

function editActivity(id) {
    openActivityModal(id);
}

// Fonction pour convertir une date française (DD/MM/YYYY) en ISO (YYYY-MM-DD)
function convertDateToISO(dateStr) {
    if (!dateStr) return null;
    // Si déjà en format ISO
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
    // Si en format français DD/MM/YYYY
    const parts = dateStr.split('/');
    if (parts.length === 3) {
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return dateStr;
}

async function saveActivity() {
    const id = document.getElementById('activityId').value;
    const activite = document.getElementById('activite').value;
    const ressenti = document.getElementById('ressenti').value;
    const dateInput = document.getElementById('date').value;
    const heure = document.getElementById('heure').value;
    const lieu = document.getElementById('lieu').value;

    if (!activite || !dateInput) {
        showToast('Veuillez remplir les champs obligatoires', 'error');
        return;
    }

    // Convertir la date au format ISO pour l'API
    const date = convertDateToISO(dateInput);

    const activityData = { activite, ressenti, date, heure, lieu };

    try {
        const headers = {
            'Content-Type': 'application/json'
        };
        if (state.token) {
            headers['Authorization'] = `Bearer ${state.token}`;
        }

        let response;
        if (id) {
            // Modification
            response = await fetch(`/api/activities/${id}`, {
                method: 'PUT',
                headers,
                body: JSON.stringify(activityData)
            });
        } else {
            // Création
            response = await fetch('/api/activities', {
                method: 'POST',
                headers,
                body: JSON.stringify(activityData)
            });
        }

        if (!response.ok) {
            throw new Error('Erreur lors de la sauvegarde');
        }

        closeActivityModal();
        showToast(id ? 'Activité modifiée !' : 'Activité ajoutée !', 'success');

        await loadActivities();
        if (state.currentPage === 'activities') {
            await loadAllActivities();
        }

    } catch (error) {
        console.error('Erreur:', error);
        showToast('Erreur lors de la sauvegarde', 'error');
    }
}

function deleteActivity(id) {
    state.deleteActivityId = id;
    const modal = document.getElementById('deleteModal');
    modal.classList.add('active');
}

function closeDeleteModal() {
    const modal = document.getElementById('deleteModal');
    modal.classList.remove('active');
    state.deleteActivityId = null;
}

async function confirmDelete() {
    if (!state.deleteActivityId) return;

    try {
        const headers = {};
        if (state.token) {
            headers['Authorization'] = `Bearer ${state.token}`;
        }

        const response = await fetch(`/api/activities/${state.deleteActivityId}`, {
            method: 'DELETE',
            headers
        });

        if (!response.ok) {
            throw new Error('Erreur lors de la suppression');
        }

        closeDeleteModal();
        showToast('Activité supprimée', 'success');

        await loadActivities();
        if (state.currentPage === 'activities') {
            await loadAllActivities();
        }

    } catch (error) {
        console.error('Erreur:', error);
        showToast('Erreur lors de la suppression', 'error');
    }
}

// =====================================
// Statistiques
// =====================================

async function updateStats() {
    const totalActivities = state.activities.length;
    const daysTogether = calculateDaysTogether();
    const progressPercent = Math.min(Math.round((totalActivities / YEARLY_GOAL) * 100), 100);

    document.getElementById('totalActivities').textContent = totalActivities;
    document.getElementById('daysTogetherDisplay').textContent = daysTogether;
    document.getElementById('progressPercent').textContent = `${progressPercent}%`;
    document.getElementById('progressBar').style.width = `${progressPercent}%`;

    // Charger le nombre de messages depuis l'API
    await loadMessageCount();
}

async function loadMessageCount() {
    if (!state.token) return;

    try {
        const response = await fetch('/api/chat/messages', {
            headers: { 'Authorization': `Bearer ${state.token}` }
        });
        const data = await response.json();
        const count = data.messages?.length || 0;

        const totalMessagesEl = document.getElementById('totalMessages');
        if (totalMessagesEl) {
            totalMessagesEl.textContent = count;
        }
    } catch (error) {
        console.error('Erreur chargement messages:', error);
    }
}

function calculateDaysTogether() {
    // Utiliser la date de couple de l'utilisateur si disponible
    let startDate = COUPLE_START_DATE;
    if (state.user?.coupleStartDate) {
        startDate = new Date(state.user.coupleStartDate);
    }

    const now = new Date();
    const diff = Math.floor((now - startDate) / (1000 * 60 * 60 * 24));
    return Math.max(0, diff);
}

// =====================================
// Chat & Messages
// =====================================

function initSocket() {
    if (!state.token || state.socket) return;

    // Configuration Socket.IO avec WebSocket + fallback polling
    state.socket = io({
        transports: ['websocket', 'polling'],  // WebSocket en priorité, polling en fallback
        upgrade: true,
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 20000
    });

    state.socket.on('connect', () => {
        console.log('🔌 Connecté au serveur Socket.IO');
        state.socket.emit('authenticate', state.token);
    });

    state.socket.on('connect_error', (error) => {
        console.warn('⚠️ Erreur de connexion Socket.IO:', error.message);
    });

    state.socket.on('disconnect', (reason) => {
        console.log('🔌 Déconnecté:', reason);
        state.isPartnerOnline = false;
        updatePartnerStatus(false);
    });

    state.socket.on('authenticated', (data) => {
        if (data.success) {
            console.log('✅ Authentification Socket.IO réussie');

            // Mettre à jour le partnerId si retourné par le serveur
            if (data.partnerId && !state.user.partnerId) {
                state.user.partnerId = data.partnerId;
                localStorage.setItem('user', JSON.stringify(state.user));
                updatePartnerSection();
            }

            // Mettre à jour le statut du partenaire si déjà en ligne
            if (data.isPartnerOnline) {
                state.isPartnerOnline = true;
                updatePartnerStatus(true);
            }
        } else {
            console.error('❌ Échec authentification Socket.IO:', data.error);
        }
    });

    state.socket.on('new-message', (message) => {
        addMessageToChat(message, false);
        updateUnreadBadge();

        if (state.currentPage !== 'chat') {
            showToast(`💬 Nouveau message de ${message.sender_name}`, 'success');
        }
    });

    state.socket.on('message-sent', (message) => {
        addMessageToChat(message, true);
    });

    state.socket.on('partner-online', (data) => {
        state.isPartnerOnline = true;
        updatePartnerStatus(true);
        showToast(`${data.partnerName} est en ligne`, 'success');
    });

    state.socket.on('partner-offline', () => {
        state.isPartnerOnline = false;
        updatePartnerStatus(false);
    });

    state.socket.on('partner-typing', () => {
        document.getElementById('typingIndicator')?.classList.remove('hidden');
    });

    state.socket.on('partner-stop-typing', () => {
        document.getElementById('typingIndicator')?.classList.add('hidden');
    });
}

function updatePartnerStatus(isOnline) {
    // Statut dans le chat
    const status = document.getElementById('partnerStatus');
    if (status) {
        status.textContent = isOnline ? 'En ligne' : 'Hors ligne';
        status.classList.toggle('offline', !isOnline);
        status.classList.toggle('online', isOnline);
    }

    // Statut sur la page partenaire
    const partnerOnlineStatus = document.getElementById('partnerOnlineStatus');
    if (partnerOnlineStatus) {
        partnerOnlineStatus.textContent = isOnline ? 'En ligne' : 'Hors ligne';
        partnerOnlineStatus.classList.toggle('offline', !isOnline);
        partnerOnlineStatus.classList.toggle('online', isOnline);
    }

    state.isPartnerOnline = isOnline;
}

async function loadMessages() {
    if (!state.token) return;

    try {
        const response = await fetch('/api/chat/messages', {
            headers: {
                'Authorization': `Bearer ${state.token}`
            }
        });

        const data = await response.json();

        if (!data.hasPartner) {
            return;
        }

        state.messages = data.messages;
        displayMessages(data.messages);

        // Compter les messages
        document.getElementById('totalMessages').textContent = data.messages.length;

    } catch (error) {
        console.error('Erreur lors du chargement des messages:', error);
    }
}

function displayMessages(messages) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    container.innerHTML = messages.map(message => {
        const isSent = message.sender_id === state.user?.id;
        return createMessageBubble(message, isSent);
    }).join('');

    // Scroll en bas
    container.scrollTop = container.scrollHeight;
}

function createMessageBubble(message, isSent) {
    const time = formatMessageTime(message.created_at);

    return `
        <div class="message ${isSent ? 'sent' : 'received'}">
            <div class="message-bubble">${escapeHtml(message.content)}</div>
            <span class="message-time">${time}</span>
        </div>
    `;
}

function addMessageToChat(message, isSent) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const messageHtml = createMessageBubble(message, isSent);
    container.insertAdjacentHTML('beforeend', messageHtml);
    container.scrollTop = container.scrollHeight;

    state.messages.push(message);
}

function sendMessage() {
    const input = document.getElementById('messageInput');
    const content = input?.value.trim();

    if (!content || !state.socket) return;

    state.socket.emit('send-message', { content });
    input.value = '';
}

async function markMessagesAsRead() {
    if (!state.token) return;

    try {
        await fetch('/api/chat/mark-read', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${state.token}`
            }
        });

        const badge = document.getElementById('unreadBadge');
        if (badge) {
            badge.textContent = '0';
            badge.classList.add('hidden');
        }

    } catch (error) {
        console.error('Erreur:', error);
    }
}

async function updateUnreadBadge() {
    if (!state.token) return;

    try {
        const response = await fetch('/api/chat/unread', {
            headers: {
                'Authorization': `Bearer ${state.token}`
            }
        });

        const data = await response.json();
        const badge = document.getElementById('unreadBadge');

        if (badge) {
            badge.textContent = data.unreadCount;
            badge.classList.toggle('hidden', data.unreadCount === 0);
        }

    } catch (error) {
        console.error('Erreur:', error);
    }
}

// =====================================
// Partenaire
// =====================================

async function linkPartner() {
    const codeInput = document.getElementById('partnerCodeInput');
    const errorEl = document.getElementById('linkError');
    const code = codeInput?.value.trim().toUpperCase();

    if (!code) {
        if (errorEl) {
            errorEl.textContent = 'Veuillez entrer un code';
            errorEl.style.display = 'block';
        }
        return;
    }

    try {
        const response = await fetch('/api/auth/link-partner', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${state.token}`
            },
            body: JSON.stringify({ coupleCode: code })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Erreur lors de la liaison');
        }

        showToast('🎉 Partenaire lié avec succès !', 'success');

        // Mettre à jour le token si retourné
        if (data.token) {
            state.token = data.token;
            localStorage.setItem('token', data.token);
        }

        // Mettre à jour les données utilisateur
        if (data.user) {
            state.user = data.user;
            localStorage.setItem('user', JSON.stringify(data.user));
        }

        updatePartnerSection();

        // Initialiser le socket si pas déjà fait
        if (!state.socket && state.user?.partnerId) {
            initSocket();
            loadMessages();
        }

        codeInput.value = '';
        if (errorEl) errorEl.style.display = 'none';

    } catch (error) {
        if (errorEl) {
            errorEl.textContent = error.message;
            errorEl.style.display = 'block';
        }
    }
}

function copyCode() {
    const code = document.getElementById('coupleCodeDisplay')?.textContent;
    if (!code || code === 'XXXXXXXX') return;

    // Fonction pour afficher le succès
    const onSuccess = () => showToast('Code copié !', 'success');

    // Essayer l'API moderne clipboard (HTTPS uniquement)
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(onSuccess).catch(() => {
            fallbackCopyText(code, onSuccess);
        });
    } else {
        fallbackCopyText(code, onSuccess);
    }
}

function fallbackCopyText(text, onSuccess) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    textArea.style.top = '-9999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();

    try {
        document.execCommand('copy');
        if (onSuccess) onSuccess();
    } catch (err) {
        showToast('Impossible de copier', 'error');
    }

    document.body.removeChild(textArea);
}

// =====================================
// Photos / Album
// =====================================

function openPhotoUpload() {
    document.getElementById('photoUploadCard').style.display = 'block';
}

function closePhotoUpload() {
    document.getElementById('photoUploadCard').style.display = 'none';
    document.getElementById('photoUploadForm').reset();
}

async function loadPhotos() {
    if (!state.token) return;

    try {
        const response = await fetch('/api/photos', {
            headers: { 'Authorization': `Bearer ${state.token}` }
        });

        const photos = await response.json();
        displayPhotos(photos);

    } catch (error) {
        console.error('Erreur chargement photos:', error);
    }
}

function displayPhotos(photos) {
    const grid = document.getElementById('photosGrid');
    const noPhotos = document.getElementById('noPhotos');

    if (!grid) return;

    if (photos.length === 0) {
        grid.innerHTML = '';
        if (noPhotos) {
            noPhotos.style.display = 'block';
            grid.appendChild(noPhotos);
        }
        return;
    }

    if (noPhotos) noPhotos.style.display = 'none';

    grid.innerHTML = photos.map(photo => `
        <div class="photo-card">
            <img 
                src="/uploads/${photo.filename}" 
                alt="${escapeHtml(photo.caption || 'Photo')}"
                class="photo-image"
                onclick="openLightbox('/uploads/${photo.filename}', '${escapeHtml(photo.caption || '')}')"
            >
            <div class="photo-info">
                ${photo.caption ? `<p class="photo-caption">${escapeHtml(photo.caption)}</p>` : ''}
                <div class="photo-meta">
                    <span class="photo-date">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                            <line x1="16" y1="2" x2="16" y2="6"/>
                            <line x1="8" y1="2" x2="8" y2="6"/>
                            <line x1="3" y1="10" x2="21" y2="10"/>
                        </svg>
                        ${formatDate(photo.created_at)}
                    </span>
                    <div class="photo-actions">
                        <button class="photo-delete-btn" onclick="deletePhoto(${photo.id})">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polyline points="3,6 5,6 21,6"/>
                                <path d="M19,6v14a2,2,0,0,1-2,2H7a2,2,0,0,1-2-2V6m3,0V4a2,2,0,0,1,2-2h4a2,2,0,0,1,2,2v2"/>
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function openLightbox(src, caption) {
    // Créer la lightbox si elle n'existe pas
    let lightbox = document.getElementById('photoLightbox');
    if (!lightbox) {
        lightbox = document.createElement('div');
        lightbox.id = 'photoLightbox';
        lightbox.className = 'lightbox';
        lightbox.innerHTML = `
            <div class="lightbox-content">
                <button class="lightbox-close" onclick="closeLightbox()">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"/>
                        <line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                </button>
                <img class="lightbox-image" id="lightboxImage" src="" alt="">
                <p class="lightbox-caption" id="lightboxCaption"></p>
            </div>
        `;
        document.body.appendChild(lightbox);

        lightbox.addEventListener('click', (e) => {
            if (e.target === lightbox) closeLightbox();
        });
    }

    document.getElementById('lightboxImage').src = src;
    document.getElementById('lightboxCaption').textContent = caption;
    lightbox.classList.add('active');
}

function closeLightbox() {
    const lightbox = document.getElementById('photoLightbox');
    if (lightbox) lightbox.classList.remove('active');
}

async function deletePhoto(id) {
    if (!confirm('Supprimer cette photo ?')) return;

    try {
        const response = await fetch(`/api/photos/${id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${state.token}` }
        });

        if (!response.ok) throw new Error('Erreur');

        showToast('Photo supprimée', 'success');
        loadPhotos();

    } catch (error) {
        showToast('Erreur lors de la suppression', 'error');
    }
}

// Initialiser le formulaire d'upload
document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('photoUploadForm');
    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();

            const fileInput = document.getElementById('photoFile');
            const captionInput = document.getElementById('photoCaption');

            if (!fileInput.files[0]) {
                showToast('Sélectionnez une photo', 'error');
                return;
            }

            const formData = new FormData();
            formData.append('photo', fileInput.files[0]);
            formData.append('caption', captionInput.value);

            try {
                const response = await fetch('/api/photos', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${state.token}` },
                    body: formData
                });

                if (!response.ok) throw new Error('Erreur upload');

                showToast('Photo ajoutée !', 'success');
                closePhotoUpload();
                loadPhotos();

            } catch (error) {
                showToast('Erreur lors de l\'upload', 'error');
            }
        });
    }
});

// =====================================
// Authentification
// =====================================

async function logout() {
    try {
        await fetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
        console.error('Erreur:', error);
    }

    localStorage.removeItem('token');
    localStorage.removeItem('user');

    if (state.socket) {
        state.socket.disconnect();
    }

    window.location.href = '/';
}

// =====================================
// Utilitaires
// =====================================

function initFlatpickr() {
    activityDatePicker = flatpickr('#date', {
        dateFormat: 'Y-m-d',      // Format interne
        altInput: true,            // Afficher un champ alternatif
        altFormat: 'd/m/Y',        // Format français visible
        locale: 'fr',
        allowInput: false
    });

    flatpickr('#heure', {
        enableTime: true,
        noCalendar: true,
        dateFormat: 'H:i',
        time_24hr: true,
        locale: 'fr',
        allowInput: false
    });

    // Initialiser les champs de date sur la page profil si présents
    initProfileDatePickers();
}

function initProfileDatePickers() {
    const birthdayInput = document.getElementById('inputBirthday');
    const coupleDateInput = document.getElementById('inputCoupleDate');
    const dateValueInput = document.getElementById('dateValue');

    const dateConfig = {
        dateFormat: 'Y-m-d',      // Format interne
        altInput: true,            // Afficher un champ alternatif
        altFormat: 'd/m/Y',        // Format français visible
        locale: 'fr',
        allowInput: false
    };

    if (birthdayInput) {
        flatpickr(birthdayInput, dateConfig);
    }

    if (coupleDateInput) {
        flatpickr(coupleDateInput, dateConfig);
    }

    if (dateValueInput) {
        flatpickr(dateValueInput, dateConfig);
    }
}

function formatDate(dateString) {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    });
}

function formatMessageTime(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();

    if (isToday) {
        return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }

    return date.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
        success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
        error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
        warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'
    };

    toast.innerHTML = `
        <span class="toast-icon">${icons[type]}</span>
        <span class="toast-message">${message}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100%)';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

