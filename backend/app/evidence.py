
import json
import uuid
from pathlib import Path
from datetime import datetime, timezone


BACKEND_DIR = Path(__file__).resolve().parents[1]
EVIDENCE_DIR = BACKEND_DIR / "storage" / "evidence"

EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)


def save_evidence(
    saved_filename,
    generated_filename,
    input_data,
    cobol_result,
    python_result,
    comparison
):

    evidence_id = str(uuid.uuid4())

    evidence = {
        "evidence_id": evidence_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source_file": saved_filename,
        "generated_file": generated_filename,
        "input_data": input_data,

        "verification": {
            "status": comparison.get("status"),
            "parity": comparison.get("parity"),
            "message": comparison.get("message"),
            "total_differences": comparison.get(
                "total_differences", 0
            ),
            "line_differences": comparison.get(
                "line_differences", []
            )
        },

        "execution": {
            "cobol": {
                "success": cobol_result.get("success"),
                "stdout": cobol_result.get("stdout"),
                "stderr": cobol_result.get("stderr"),
                "execution_time": cobol_result.get(
                    "execution_time"
                )
            },

            "python": {
                "success": python_result.get("success"),
                "stdout": python_result.get("stdout"),
                "stderr": python_result.get("stderr"),
                "execution_time": python_result.get(
                    "execution_time"
                )
            }
        }
    }

    evidence_path = EVIDENCE_DIR / f"{evidence_id}.json"

    with open(evidence_path, "w", encoding="utf-8") as file:
        json.dump(evidence, file, indent=4)

    return {
        "evidence_id": evidence_id,
        "evidence_file": evidence_path.name
    }
