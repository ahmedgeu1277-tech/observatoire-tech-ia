"""Atelier de produits : transforme une opportunité documentée en fiche de décision.

Le score est une aide au tri, pas une étude de marché ni une preuve de nouveauté.
Aucune vente, publication ou exécution de code n'est déclenchée par ce module.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

DIMENSIONS = {
    "customer_pain": 25,
    "demand_evidence": 20,
    "feasibility": 20,
    "differentiation": 15,
    "affordability": 10,
    "market_access": 10,
}

MAX_TEXT = 2000
WORKFLOW_STATUSES = {"candidate", "research", "prototype", "validated", "rejected"}

ROOT = Path(__file__).resolve().parent
ALLOWED_DATA_ROOT = (ROOT / ".laboratoire_prive").resolve()
DEFAULT_PRODUCTS_DIR = ALLOWED_DATA_ROOT / "produits"

PRODUCT_TYPES = {
    "software",
    "developer_tool",
    "ai_agent",
    "game_tool",
    "security_tool",
    "hardware_research",
    "digital_service",
}

OPPORTUNITY_ID_PATTERN = re.compile(r"[a-f0-9]{12}\Z")
SAFE_PATH_COMPONENT_PATTERN = re.compile(r"[\w .-]+\Z", re.UNICODE)
FORBIDDEN_PATH_CHARACTERS = re.compile(r'[<>:"|?*\x00-\x1f]')


def resolve_allowed_path(
    value: str | os.PathLike[str],
    *,
    must_exist: bool = False,
    expected_type: str | None = None,
) -> Path:
    """Résout un chemin et interdit toute sortie du répertoire privé autorisé.

    Les chemins absolus sont acceptés uniquement s'ils restent sous
    ALLOWED_DATA_ROOT. Les chemins relatifs sont interprétés depuis
    ALLOWED_DATA_ROOT.
    """
    if not isinstance(value, (str, os.PathLike)):
        raise ValueError("Chemin invalide.")

    raw_value = os.fspath(value)

    if not isinstance(raw_value, str) or not raw_value or len(raw_value) > 4096:
        raise ValueError("Chemin vide ou trop long.")

    if FORBIDDEN_PATH_CHARACTERS.search(raw_value):
        raise ValueError("Le chemin contient un caractère interdit.")

    if "\\" in raw_value:
        raise ValueError("Les séparateurs inverses sont interdits.")

    supplied_path = Path(raw_value)

    if ".." in supplied_path.parts:
        raise ValueError("Les segments '..' sont interdits.")

    for component in supplied_path.parts:
        if component in {"", ".", supplied_path.anchor}:
            continue
        if not SAFE_PATH_COMPONENT_PATTERN.fullmatch(component):
            raise ValueError("Le chemin contient un composant non autorisé.")

    if supplied_path.is_absolute():
        candidate = supplied_path
    else:
        candidate = ALLOWED_DATA_ROOT / supplied_path

    try:
        resolved_root = ALLOWED_DATA_ROOT.resolve()
        resolved_path = candidate.resolve()
    except (OSError, RuntimeError) as exc:
        raise ValueError("Impossible de résoudre le chemin demandé.") from exc

    if not resolved_path.is_relative_to(resolved_root):
        raise ValueError("Accès refusé : le chemin sort du répertoire autorisé.")

    if must_exist and not resolved_path.exists():
        raise ValueError("Le chemin demandé n'existe pas.")

    if expected_type == "file" and resolved_path.exists() and not resolved_path.is_file():
        raise ValueError("Le chemin demandé n'est pas un fichier.")

    if expected_type == "directory" and resolved_path.exists() and not resolved_path.is_dir():
        raise ValueError("Le chemin demandé n'est pas un dossier.")

    return resolved_path


def validate_opportunity_id(opportunity_id: str) -> str:
    """Valide strictement un identifiant avant de l'utiliser dans un chemin."""
    if (
        not isinstance(opportunity_id, str)
        or not OPPORTUNITY_ID_PATTERN.fullmatch(opportunity_id)
    ):
        raise ValueError("Identifiant d'opportunité invalide.")
    return opportunity_id


def evaluate_opportunity(data: object) -> dict:
    """Valide et note une opportunité sur 100 à partir de notes humaines sourcées."""
    if not isinstance(data, dict):
        raise ValueError("L'opportunité doit être un objet JSON.")

    required_text = (
        "name",
        "problem",
        "target_customer",
        "proposed_solution",
        "product_type",
    )

    values = {}

    for key in required_text:
        value = data.get(key)

        if not isinstance(value, str) or not value.strip() or len(value) > MAX_TEXT:
            raise ValueError(f"Champ texte obligatoire invalide : {key}.")

        values[key] = value.strip()

    if values["product_type"] not in PRODUCT_TYPES:
        raise ValueError("Type de produit inconnu.")

    evidence = data.get("evidence", [])

    if not isinstance(evidence, list) or len(evidence) > 20:
        raise ValueError("evidence doit être une liste de 20 références maximum.")

    clean_evidence = []

    for item in evidence:
        if not isinstance(item, str) or not item.strip() or len(item) > 1000:
            raise ValueError("Chaque preuve doit être une référence textuelle valide.")

        clean_evidence.append(item.strip())

    scores = data.get("scores")

    if not isinstance(scores, dict) or set(scores) != set(DIMENSIONS):
        raise ValueError(
            "Fournis une note de 1 à 5 pour chacune des six dimensions."
        )

    clean_scores = {}

    for key in DIMENSIONS:
        value = scores[key]

        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
            raise ValueError(f"La note {key} doit être un entier de 1 à 5.")

        clean_scores[key] = value

    weighted = sum(
        clean_scores[key] * weight
        for key, weight in DIMENSIONS.items()
    )

    score = round(weighted / 5)

    if score >= 80:
        decision = "priorite_prototype"
    elif score >= 65:
        decision = "etude_complementaire"
    elif score >= 50:
        decision = "a_retravailler"
    else:
        decision = "ne_pas_prioriser"

    return {
        "id": uuid4().hex[:12],
        **values,
        "scores": clean_scores,
        "weights_percent": DIMENSIONS.copy(),
        "score_percent": score,
        "decision": decision,
        "evidence": clean_evidence,
        "evidence_status": (
            "references_fournies_a_verifier"
            if clean_evidence
            else "aucune_preuve_fournie"
        ),
        "novelty_status": "non_verifiee",
        "commercial_status": "aucune_vente_autorisee",
        "workflow_status": "candidate",
        "status_history": [
            {
                "status": "candidate",
                "at": datetime.now(UTC).isoformat(timespec="seconds"),
                "note": "Fiche créée ; preuves et hypothèses à vérifier.",
            }
        ],
        "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "next_steps": [
            "Interroger des utilisateurs potentiels et conserver leurs retours.",
            "Comparer au moins trois solutions concurrentes avec des sources datées.",
            "Vérifier les licences, la propriété intellectuelle, la sécurité et les coûts.",
            "Construire un prototype minimal sans données sensibles.",
            "Tester avec des critères mesurables et faire valider les résultats.",
            "Faire examiner les conditions commerciales et légales par un adulte responsable avant toute vente.",
        ],
        "commercial_model_hypotheses": [
            "version gratuite limitée puis offre payante",
            "licence par utilisateur ou par équipe",
            "paiement unique pour un outil autonome",
            "prestation d'installation ou de personnalisation",
        ],
        "safety": {
            "automatic_publication": False,
            "automatic_sale": False,
            "code_execution": False,
            "human_review_required": True,
        },
    }


def save_opportunity(report: dict, directory: Path) -> Path:
    """Sauvegarde une fiche dans le répertoire privé autorisé."""
    if not isinstance(report, dict):
        raise ValueError("Fiche d'opportunité invalide.")

    opportunity_id = validate_opportunity_id(report.get("id"))

    safe_directory = resolve_allowed_path(directory)
    safe_directory.mkdir(parents=True, exist_ok=True)

    safe_directory = resolve_allowed_path(
        safe_directory,
        must_exist=True,
        expected_type="directory",
    )

    target = resolve_allowed_path(safe_directory / f"{opportunity_id}.json")
    temporary = resolve_allowed_path(
        safe_directory / f"{opportunity_id}.json.tmp"
    )

    if target.is_symlink() or temporary.is_symlink():
        raise ValueError("Les liens symboliques ne sont pas autorisés pour les fiches.")

    content = json.dumps(report, ensure_ascii=False, indent=2) + "\n"

    temporary.write_text(content, encoding="utf-8")
    temporary.replace(target)

    return target


def update_opportunity_status(
    directory: Path,
    opportunity_id: str,
    status: str,
    note: str | None = None,
) -> dict:
    """Met à jour explicitement le statut d'une fiche locale."""
    opportunity_id = validate_opportunity_id(opportunity_id)

    if not isinstance(status, str) or status not in WORKFLOW_STATUSES:
        raise ValueError("Statut inconnu.")

    if note is not None:
        if not isinstance(note, str) or len(note) > 1000:
            raise ValueError("La note doit être un texte de 1 000 caractères maximum.")

        from agent_gardien import contient_secret_potentiel

        if contient_secret_potentiel(note):
            raise ValueError(
                "La note contient un secret potentiel ; elle n'a pas été enregistrée."
            )

        note = note.strip()

    safe_directory = resolve_allowed_path(
        directory,
        must_exist=True,
        expected_type="directory",
    )

    path = resolve_allowed_path(
        safe_directory / f"{opportunity_id}.json",
        must_exist=True,
        expected_type="file",
    )

    if path.is_symlink():

