document.addEventListener("DOMContentLoaded", () => {
    loadActivities();
    calculateActivityCount();
    calculateDaysTogether();

    document.getElementById("formAddActivity").addEventListener("submit", addActivity);
});

document.addEventListener("DOMContentLoaded", function () {
    const form = document.getElementById("formAddActivity");
    const formIcon = document.getElementById("plusIcon");
    form.style.display = "none";
    formIcon.setAttribute("class", "feather feather-plus");

    const searchForm = document.getElementById("searchForm");
    const searchIcon = document.getElementById("searchIcon");
    searchForm.style.display = "none";
    searchIcon.setAttribute("class", "feather feather-search");
});

function toggleForm() {
    const form = document.getElementById("formAddActivity");
    const formIcon = document.getElementById("plusIcon");
    if (form.style.display === "none" || form.style.display === "") {
        form.style.display = "flex";
        formIcon.classList.add("cross");
        formIcon.innerHTML = '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>';
    } else {
        form.style.display = "none";
        formIcon.classList.remove("cross");
        formIcon.innerHTML = '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>';
        resetForm();
    }
}

function toggleSearch() {
    const searchForm = document.getElementById("searchForm");
    const searchIcon = document.getElementById("searchIcon");
    if (searchForm.style.display === "none" || searchForm.style.display === "") {
        searchForm.style.display = "flex";
        searchIcon.classList.add("cross");
        searchIcon.innerHTML = '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>';
    } else {
        searchForm.style.display = "none";
        searchIcon.classList.remove("cross");
        searchIcon.innerHTML = '<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>';
        resetSearch();
    }
}

function loadActivities() {
    fetch("/activities")
        .then(response => {
            if (!response.ok) {
                console.error('Error fetching activities', response.status);
            }
            return response.json();
        })
        .then(data => {
            const activitiesList = document.getElementById("activities");
            activitiesList.innerHTML = "";

            data.forEach(activity => {

                const listItem = document.createElement("li");
                listItem.dataset.id = activity.id;
                listItem.dataset.activite = activity.activite;
                listItem.dataset.ressenti = activity.ressenti;
                listItem.dataset.date = activity.date;
                listItem.dataset.heure = activity.heure;
                listItem.dataset.lieu = activity.lieu;

                listItem.innerHTML = `
                    <div class="activity-content">
                        <p><strong>${activity.activite}</strong></p>
                        <p>Le ${formatDate(activity.date)} à ${formatTime(activity.heure)}</p>
                        <p>Lieu : ${activity.lieu}</p>
                    </div>
                    <div class="activity-content">
                        <p>${activity.ressenti}</p>
                    </div>
                    <div class="activity-buttons">
                        <button class="deleteButton" onclick="deleteActivity('${activity.id}')">Supprimer</button>
                        <button class="editButton" onclick="editActivity(this)">Modifier</button>
                    </div>
            `;
                activitiesList.appendChild(listItem);
            });

            calculateActivityCount();
        })
        .catch(error => {
            console.error("Error loading activities:", error);
        });
}

function searchActivities() {
    const searchTitle = document.getElementById("searchTitle").value.toLowerCase();

    fetch(`/activities?title=${encodeURIComponent(searchTitle)}`)
        .then(response => {
            if (!response.ok) {
                console.error('Error fetching activities', response.status);
            }
            return response.json();
        })
        .then(data => {
            const activitiesList = document.getElementById("activities");
            activitiesList.innerHTML = "";

            data.forEach(activity => {
                const listItem = document.createElement("li");
                listItem.innerHTML = `
                <div class="activity-content">
                    <p><strong>${activity.activite}</strong></p>
                    <p>${formatDate(activity.date)} at ${formatTime(activity.heure)}</p>
                    <p>${activity.ressenti}</p>
                </div>
                <div class="activity-buttons">
                    <button class="deleteButton" onclick="deleteActivity('${activity.id}')">Supprimer</button>
                    <button class="editButton" onclick="editActivity('${activity.id}', '${activity.activite}', '${activity.ressenti}', '${activity.date}', '${activity.heure}')">Modifier</button>
                </div>
            `;
                activitiesList.appendChild(listItem);
            });

            calculateActivityCount();
        })
        .catch(error => {
            console.error("Error loading activities:", error);
        });
}

function addActivity(event) {
    event.preventDefault();

    const rawDate = document.getElementById("date").value;
    const formattedDate = rawDate.split('-').reverse().join('-');
    const newActivity = {
        activite: document.getElementById("activite").value,
        ressenti: document.getElementById("ressenti").value,
        date: formattedDate,
        heure: document.getElementById("heure").value,
        lieu: document.getElementById("lieu").value
    };
    const editId = document.getElementById("formAddActivity").dataset.editId;

    if (editId) {
        fetch(`/activities/${editId}`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(newActivity)
        })
            .then(response => response.json())
            .then(() => {
                loadActivities();
                resetForm();
            })
            .catch(error => {
                console.error("Erreur lors de la mise à jour de l'activité :", error);
            });
    } else {
        fetch("/activities", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(newActivity)
        })
            .then(response => response.json())
            .then(() => {
                loadActivities();
                resetForm();
            })
            .catch(error => {
                console.error("Erreur lors de l'ajout de l'activité :", error);
            });
    }
}

function editActivity(button) {
    const listItem = button.closest("li");

    const id = listItem.dataset.id;
    const activite = listItem.dataset.activite;
    const ressenti = listItem.dataset.ressenti;
    const date = listItem.dataset.date;
    const heure = listItem.dataset.heure;
    const lieu = listItem.dataset.lieu;

    const dateObj = new Date(date);
    const day = String(dateObj.getDate()).padStart(2, '0');
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const year = dateObj.getFullYear();

    const formattedDate = `${day}-${month}-${year}`;

    const timeParts = heure.split(':');
    const formattedTime = `${timeParts[0]}:${timeParts[1]}`;

    document.getElementById("activite").value = activite;
    document.getElementById("ressenti").value = ressenti;
    document.getElementById("date").value = formattedDate;
    document.getElementById("heure").value = formattedTime;
    document.getElementById("lieu").value = lieu;

    document.querySelector(".submitButton").innerText = "Modifier";
    document.getElementById("formAddActivity").dataset.editId = id;

    document.getElementById("addActivityForm").scrollIntoView({ behavior: 'smooth' });

    document.getElementById("activite").focus();
    toggleForm()
}

function deleteActivity(id) {
    fetch(`/activities/${id}`, {
        method: "DELETE"
    })
        .then(() => {
            loadActivities();
            resetForm();
        })
        .catch(error => {
            console.error('Erreur lors de la suppression de l\'activité:', error);
        });
}

function resetForm() {
    document.getElementById("formAddActivity").reset();
    delete document.getElementById("formAddActivity").dataset.editId;
    document.querySelector(".submitButton").innerText = "Ajouter l'activité";
}

function resetSearch() {
    document.getElementById("searchTitle").value = "";
    loadActivities();
}

function formatDate(dateString) {
    const date = new Date(dateString);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}-${month}-${year}`;
}

function formatTime(timeString) {
    const [hours, minutes] = timeString.split(':');
    return `${hours}:${minutes}`;
}