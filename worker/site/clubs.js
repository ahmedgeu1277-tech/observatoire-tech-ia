"use strict";

const API_BASE = "https://workers.dev";

const clubsList = document.querySelector("#clubs-list");
const clubsStatus = document.querySelector("#clubs-status");
const challengesList = document.querySelector("#challenges-list");
const challengesStatus = document.querySelector("#challenges-status");
const leaderboardList = document.querySelector("#leaderboard-list");
const leaderboardStatus = document.querySelector("#leaderboard-status");
const refreshButton = document.querySelector("#refresh-clubs");

function makeElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined && text !== null) {
    element.textContent = String(text);
  }

  return element;
}

async function apiGet(path) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "GET",
    credentials: "include",
    headers: {
      Accept: "application/json"
    }
  });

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

function renderClubs(clubs) {
  clubsList.replaceChildren();

  if (!Array.isArray(clubs) || clubs.length === 0) {
    clubsList.append(
      makeElement("p", "empty-state", "Aucun club public disponible pour le moment.")
    );
    return;
  }

  for (const club of clubs) {
    const card = makeElement("article", "club-card");
    const title = makeElement("h3", "", club.name || "Club sans nom");
    const description = makeElement(
      "p",
      "",
      club.description || "Aucune description."
    );
    const details = makeElement(
      "p",
      "muted",
      `Membres : ${Number(club.member_count) || 0}`
    );

    card.append(title, description, details);

    if (club.theme) {
      card.append(makeElement("span", "badge", club.theme));
    }

    clubsList.append(card);
  }
}

function renderChallenges(challenges) {
  challengesList.replaceChildren();

  if (!Array.isArray(challenges) || challenges.length === 0) {
    challengesList.append(
      makeElement("p", "empty-state", "Aucun défi disponible actuellement.")
    );
    return;
  }

  for (const challenge of challenges) {
    const card = makeElement("article", "challenge-card");
    card.append(
      makeElement("h3", "", challenge.title || "Défi"),
      makeElement("p", "", challenge.description || "Aucune description."),
      makeElement(
        "p",
        "muted",
        `Difficulté : ${challenge.difficulty || "Non précisée"}`
      ),
      makeElement(
        "p",
        "badge",
        `${Number(challenge.points) || 0} points`
      )
    );

    challengesList.append(card);
  }
}

function renderLeaderboard(entries) {
  leaderboardList.replaceChildren();

  if (!Array.isArray(entries) || entries.length === 0) {
    leaderboardList.append(
      makeElement("li", "empty-state", "Le classement est encore vide.")
    );
    return;
  }

  entries.forEach((entry, index) => {
    const item = makeElement("li", "leaderboard-item");
    const name = makeElement(
      "span",
      "player-name",
      entry.pseudonym || "Joueur"
    );
    const points = makeElement(
      "strong",
      "badge",
      `${Number(entry.points) || 0} pts`
    );

    item.append(
      makeElement("span", "rank-number", `#${index + 1}`),
      name,
      points
    );

    leaderboardList.append(item);
  });
}

async function loadClubs() {
  clubsStatus.textContent = "Chargement des clubs…";

  try {
    const data = await apiGet("/v1/clubs");
    renderClubs(data.items || data.clubs || []);
    clubsStatus.textContent = "";
  } catch (error) {
    clubsStatus.textContent = `Impossible de charger les clubs : ${error.message}`;
  }
}

async function loadChallenges() {
  challengesStatus.textContent = "Chargement des défis…";

  try {
    const data = await apiGet("/v1/challenges");
    renderChallenges(data.challenges || []);
    challengesStatus.textContent = "";
  } catch (error) {
    challengesStatus.textContent = `Impossible de charger les défis : ${error.message}`;
  }
}

async function loadLeaderboard() {
  leaderboardStatus.textContent = "Chargement du classement…";

  try {
    const data = await apiGet("/v1/leaderboard");
    renderLeaderboard(data.leaderboard || []);
    leaderboardStatus.textContent = "";
  } catch (error) {
    leaderboardStatus.textContent = `Impossible de charger le classement : ${error.message}`;
  }
}

async function loadPage() {
  await Promise.all([
    loadClubs(),
    loadChallenges(),
    loadLeaderboard()
  ]);
}

refreshButton.addEventListener("click", loadPage);

loadPage();
