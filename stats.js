function calculateDaysTogether() {
    const coupleAnniversaryText = "2024-02-23";
    const coupleAnniversary = new Date(coupleAnniversaryText);

    if (!isNaN(coupleAnniversary)) {
        const today = new Date();
        const timeDifference = today - coupleAnniversary;
        const daysTogether = Math.floor(timeDifference / (1000 * 60 * 60 * 24));
        document.getElementById("days-together").innerText = daysTogether + 1;
    } else {
        console.error("Invalid date format for couple anniversary:", coupleAnniversaryText);
        document.getElementById("days-together").innerText = "Invalid date";
    }
}

function calculateActivityCount() {
    fetch("/activities/count")
        .then(response => response.json())
        .then(data => {
            document.getElementById("activity-count").innerText = data.count;
        })
        .catch(error => {
            console.error("Error fetching activity count:", error);
        });
}

function updateProgressBar() {
    const now = new Date();
    const startOfWeek = new Date(now);
    const endOfWeek = new Date(now);

    startOfWeek.setDate(now.getDate() - now.getDay() + 1); // Sunday = 0, so +1 for Monday
    startOfWeek.setHours(0, 0, 0, 0);

    endOfWeek.setDate(startOfWeek.getDate() + 6);
    endOfWeek.setHours(23, 59, 59, 999);

    const currentTime = now.getTime();
    const totalWeekTime = endOfWeek.getTime() - startOfWeek.getTime();
    const elapsedTime = currentTime - startOfWeek.getTime();

    const progressPercentage = Math.min(
        Math.max((elapsedTime / totalWeekTime) * 100, 0),
        100
    );

    const progressBar = document.getElementById("progress-bar");
    const progressText = document.getElementById("progress-text");

    progressBar.style.width = progressPercentage + "%";

    const days = [
        "Dimanche",
        "Lundi",
        "Mardi",
        "Mercredi",
        "Jeudi",
        "Vendredi",
        "Samedi",
    ];

    progressText.textContent = `${progressPercentage.toFixed(1)}% - ${days[now.getDay()]}`;
}

setInterval(updateProgressBar, 1000);
updateProgressBar();