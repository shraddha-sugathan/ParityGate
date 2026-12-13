
import json
from pathlib import Path
from datetime import datetime, timezone


BACKEND_DIR = Path(__file__).resolve().parents[1]
EVIDENCE_DIR = BACKEND_DIR / "storage" / "evidence"


def review_evidence(evidence_id, decision, reviewer, comments=""):

    if decision not in ["APPROVED", "REJECTED"]:
        return {
            "success": False,
            "error": "Decision must be APPROVED or REJECTED"
        }

    if not reviewer.strip():
        return {
            "success": False,
            "error": "Reviewer name is required"
        }

    # Prevent directory traversal
    if Path(evidence_id).name != evidence_id:
        return {
            "success": False,
            "error": "Invalid evidence ID"
        }

    evidence_path = EVIDENCE_DIR / f"{evidence_id}.json"

    if not evidence_path.exists():
        return {
            "success": False,
            "error": "Evidence record not found"
        }

    with open(evidence_path, "r", encoding="utf-8") as file:
        evidence = json.load(file)

    new_review = {
    "decision": decision,
    "reviewer": reviewer.strip(),
    "comments": comments,
    "reviewed_at": datetime.now(timezone.utc).isoformat()
}

# Preserve all previous review decisions
    if "review_history" not in evidence:
        evidence["review_history"] = []

    evidence["review_history"].append(new_review)

# Keep the latest decision easily accessible
    evidence["review"] = new_review

    with open(evidence_path, "w", encoding="utf-8") as file:
        json.dump(evidence, file, indent=4)

    return {
        "success": True,
        "evidence_id": evidence_id,
        "review": evidence["review"]
    }
