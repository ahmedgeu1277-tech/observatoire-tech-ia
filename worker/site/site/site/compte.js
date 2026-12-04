"use strict";

const API_BASE = "https://workers.dev";

const statusElement = document.querySelector("#account-status");
const authSection = document.querySelector("#auth-section");
const profileSection = document.querySelector("#profile-section");

const registerForm = document.querySelector("#register-form");
const loginForm = document.querySelector("#login-form");
const logoutButton = document.querySelector("#logout-button");
const createClubForm = document.querySelector("#create-club-form");
const joinClubForm = document.querySelector("#join-club-form");

const pseudonymElement = document.querySelector("#profile-pseudonym");
const pointsElement = document.querySelector("#profile-points");
const divisionElement = document.querySelector("#profile-division");
const clubsElement = document.querySelector("#profile-clubs");

function showStatus(message) {
  statusElement.textContent = message || "";
}

async function apiRequest(path, options = {}) {
  const requestOptions = {
    method: options.method || "GET",
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    }
  };

  if (options.body) {
    requestOptions.body = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_BASE}${path}`, requestOptions);

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Réponse invalide du serveur.");
  }

  if (!response.ok || data.ok === false) {
    throw new Error(data.error || "Une erreur est survenue.");
  }

  return data;
}

function getDivision(points) {
  const total = Number(points) || 0;

  if (total >= 5000) return "Maître";
  if (total >= 2500) return "Diamant";
  if (total >= 1000) return "Or";
  if (total >= 300) return "Argent";

  return "Bronze";
}

function renderProfile(user) {
  const points = Number(user.points) || 0;

  pseudonymElement.textContent = user.pseudonym || "Joueur";
  pointsElement.textContent = String(points);
  divisionElement.textContent = user.division || getDivision(points);

  clubsElement.replaceChildren();

  const clubs = Array.isArray(user.clubs) ? user.clubs : [];

  if (clubs.length === 0) {
    const item = document.createElement("li");
    item.textContent = "Tu ne fais partie d'aucun club pour le moment.";
    clubsElement.append(item);
  } else {
    for (const club of clubs) {
      const item = document.createElement("li");
      item.textContent = typeof club === "string" ? club : club.name || "Club";
      clubsElement.append(item);
    }
  }

  authSection.hidden = true;
  profileSection.hidden = false;
}

function showAuthForms() {
  profileSection.hidden = true;
  authSection.hidden = false;
}

async function loadProfile() {
  try {
    const data = await apiRequest("/v1/auth/me");

    if (!data.user) {
      showAuthForms();
      return;
    }

    renderProfile(data.user);
    showStatus("Tu es connecté.");
  } catch {
    showAuthForms();
    showStatus("Connecte-toi pour accéder à ton profil.");
  }
}

registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  showStatus("Création du compte…");

  const formData = new FormData(registerForm);

  try {
    const data = await apiRequest("/v1/auth/register", {
      method: "POST",
      body: {
        pseudonym: String(formData.get("pseudonym") || "").trim(),
        email: String(formData.get("email") || "").trim(),
        password: String(formData.get("password") || "")
      }
    });

    registerForm.reset();
    showStatus(data.message || "Compte créé. Vérification de l'adresse requise.");
  } catch (error) {
    showStatus(`Inscription impossible : ${error.message}`);
  }
});

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  showStatus("Connexion en cours…");

  const formData = new FormData(loginForm);

  try {
    await apiRequest("/v1/auth/login", {
      method: "POST",
      body: {
        email: String(formData.get("email") || "").trim(),
        password: String(formData.get("password") || "")
      }
    });

    loginForm.reset();
    await loadProfile();
  } catch (error) {
    showStatus(`Connexion refusée : ${error.message}`);
  }
});

logoutButton.addEventListener("click", async () => {
  try {
    await apiRequest("/v1/auth/logout", { method: "POST" });
  } catch {
    // Ignore les erreurs réseau lors de la déconnexion locale.
  }

  showAuthForms();
  showStatus("Tu es déconnecté.");
});

createClubForm.addEventListener("submit", async event => {
  event.preventDefault();
  showStatus("Création du club…");

  const formData = new FormData(createClubForm);

  try {
    await apiRequest("/v1/clubs", {
      method: "POST",
      body: {
        name: String(formData.get("name") || "").trim(),
        theme: String(formData.get("theme") || "technologie").trim(),
        description: String(formData.get("description") || "").trim()
      }
    });

    createClubForm.reset();
    await loadProfile();
    showStatus("Club créé avec succès.");
  } catch (error) {
    showStatus(`Création refusée : ${error.message}`);
  }
});

joinClubForm.addEventListener("submit", async event => {
  event.preventDefault();
  showStatus("Adhésion au club…");

  const formData = new FormData(joinClubForm);

  try {
    await apiRequest("/v1/clubs/join", {
      method: "POST",
      body: {
        club_id: String(formData.get("club_id") || "").trim()
      }
    });

    joinClubForm.reset();
    await loadProfile();
    showStatus("Tu as rejoint le club.");
  } catch (error) {
    showStatus(`Impossible de rejoindre : ${error.message}`);
  }
});

loadProfile();
