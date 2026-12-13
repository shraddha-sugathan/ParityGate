from app.review import review_evidence
import json
from fastapi import Query
from app.evidence import save_evidence
from app.parity import compare_outputs
from app.python_execution import execute_python
from pydantic import BaseModel
from app.execution import execute_cobol
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path
import uuid

from app.translator import translate_cobol
# --------------------------------------------------
# DIRECTORY CONFIGURATION
# --------------------------------------------------

BACKEND_DIR = Path(__file__).resolve().parents[1]

UPLOAD_DIR = BACKEND_DIR / "storage" / "uploads"
GENERATED_DIR = BACKEND_DIR / "storage" / "generated"
EVIDENCE_DIR = BACKEND_DIR / "storage" / "evidence"

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
GENERATED_DIR.mkdir(parents=True, exist_ok=True)
EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)

MAX_FILE_SIZE = 1_000_000

class ExecuteRequest(BaseModel):
    saved_filename: str
    input_data: str = ""
class ExecutePythonRequest(BaseModel):
    generated_filename: str
    input_data: str = ""
class VerifyRequest(BaseModel):
    saved_filename: str
    generated_filename: str
    input_data: str = ""
class ReviewRequest(BaseModel):
    evidence_id: str
    decision: str
    reviewer: str
    comments: str = ""
# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="ParityGate API",
    description="Backend for COBOL-to-Python translation and verification",
    version="1.0.0"
)


# --------------------------------------------------
# CORS CONFIGURATION
# --------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5500",
        "http://127.0.0.1:5500",
        "http://127.0.0.1:5273",
        "http://localhost:5273"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------
# HOME AND HEALTH ENDPOINTS
# --------------------------------------------------

@app.get("/")
def home():
    return {
        "message": "Welcome to ParityGate API",
        "status": "running"
    }


@app.get("/api/health")
def health_check():
    return {
        "success": True,
        "message": "ParityGate backend is healthy"
    }


# --------------------------------------------------
# COBOL FILE UPLOAD
# --------------------------------------------------

@app.post("/api/projects/upload")
async def upload_cobol(file: UploadFile = File(...)):

    original_filename = file.filename or ""

    if Path(original_filename).suffix.lower() not in [".cob", ".cbl"]:
        raise HTTPException(
            status_code=400,
            detail="Only .cob and .cbl files are supported"
        )

    content = await file.read(MAX_FILE_SIZE + 1)

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="File exceeds the 1 MB upload limit"
        )

    try:
        source_code = content.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=400,
            detail="File must use UTF-8 encoding"
        )

    saved_filename = (
        f"{uuid.uuid4().hex}"
        f"{Path(original_filename).suffix.lower()}"
    )

    destination = UPLOAD_DIR / saved_filename
    destination.write_bytes(content)

    return {
        "success": True,
        "message": "COBOL file uploaded successfully",
        "original_filename": original_filename,
        "saved_filename": saved_filename,
        "file_size": len(content),
        "preview": source_code[:2000]
    }


# --------------------------------------------------
# COBOL TO PYTHON TRANSLATION
# --------------------------------------------------

@app.post("/api/projects/translate")
def translate_project(saved_filename: str):

    # Validate filename to prevent directory traversal.
    if Path(saved_filename).name != saved_filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename"
        )

    if Path(saved_filename).suffix.lower() not in [".cob", ".cbl"]:
        raise HTTPException(
            status_code=400,
            detail="Only COBOL files can be translated"
        )

    source_path = UPLOAD_DIR / saved_filename

    if not source_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Uploaded COBOL file not found"
        )

    # Call the Gemini translation service.
    result = translate_cobol(source_path)

    if not result["success"]:

        if result.get("code") == "RESOURCE_EXHAUSTED":
            raise HTTPException(
                status_code=429,
                detail=result["error"]
            )

        raise HTTPException(
            status_code=502,
            detail=result["error"]
        )

    # Save translated Python source.
    generated_filename = (
        f"translated_{uuid.uuid4().hex[:8]}.py"
    )

    generated_path = GENERATED_DIR / generated_filename

    generated_path.write_text(
        result["python_code"],
        encoding="utf-8"
    )

    return {
        "success": True,
        "message": "COBOL translated successfully",
        "source_filename": saved_filename,
        "generated_filename": generated_filename,
        "model": result["model"],
        "python_code": result["python_code"],
        "verified": False
    }
@app.post("/api/projects/execute")
def execute_original(request: ExecuteRequest):

    # Prevent users from accessing files outside the uploads folder
    filename = Path(request.saved_filename).name

    if filename != request.saved_filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename"
        )

    if Path(filename).suffix.lower() not in [".cob", ".cbl"]:
        raise HTTPException(
            status_code=400,
            detail="Only COBOL files can be executed"
        )

    source_path = UPLOAD_DIR / filename

    if not source_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Uploaded COBOL file not found"
        )

    result = execute_cobol(
        source_path,
        request.input_data
    )

    return result
@app.post("/api/projects/execute-python")
def execute_generated_python(request: ExecutePythonRequest):

    filename = Path(request.generated_filename).name

    if filename != request.generated_filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename"
        )

    if Path(filename).suffix.lower() != ".py":
        raise HTTPException(
            status_code=400,
            detail="Only Python files can be executed"
        )

    source_path = GENERATED_DIR / filename

    if not source_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Generated Python file not found"
        )

    result = execute_python(
        source_path,
        request.input_data
    )

    return result
@app.post("/api/projects/verify")
def verify_translation(request: VerifyRequest):

    cobol_filename = Path(request.saved_filename).name
    python_filename = Path(request.generated_filename).name

    # Validate filenames
    if cobol_filename != request.saved_filename:
        raise HTTPException(status_code=400, detail="Invalid COBOL filename")

    if python_filename != request.generated_filename:
        raise HTTPException(status_code=400, detail="Invalid Python filename")

    if Path(cobol_filename).suffix.lower() not in [".cob", ".cbl"]:
        raise HTTPException(status_code=400, detail="Invalid COBOL file")

    if Path(python_filename).suffix.lower() != ".py":
        raise HTTPException(status_code=400, detail="Invalid Python file")

    cobol_path = UPLOAD_DIR / cobol_filename
    python_path = GENERATED_DIR / python_filename

    if not cobol_path.exists():
        raise HTTPException(status_code=404, detail="COBOL file not found")

    if not python_path.exists():
        raise HTTPException(status_code=404, detail="Python file not found")

    # Execute original COBOL program
    cobol_result = execute_cobol(
        cobol_path,
        request.input_data
    )

    # Execute translated Python program with identical input
    python_result = execute_python(
        python_path,
        request.input_data
    )

    # Compare both outputs
    comparison = compare_outputs(
        cobol_result,
        python_result
    )
    evidence_record = save_evidence(
    saved_filename=cobol_filename,
    generated_filename=python_filename,
    input_data=request.input_data,
    cobol_result=cobol_result,
    python_result=python_result,
    comparison=comparison
)
    return {
    "success": True,

    "verification": comparison,

    "execution": {
        "cobol": cobol_result,
        "python": python_result
    },

    "evidence": evidence_record
}
@app.get("/api/projects/evidence")
def list_evidence():

    evidence_files = sorted(
        EVIDENCE_DIR.glob("*.json"),
        key=lambda file: file.stat().st_mtime,
        reverse=True
    )

    records = []

    for file_path in evidence_files:
        try:
            with open(file_path, "r", encoding="utf-8") as file:
                evidence = json.load(file)

            records.append(evidence)

        except (json.JSONDecodeError, OSError):
            continue

    return {
        "success": True,
        "total": len(records),
        "evidence": records
    }
@app.post("/api/projects/review")
def submit_review(request: ReviewRequest):

    result = review_evidence(
        evidence_id=request.evidence_id,
        decision=request.decision,
        reviewer=request.reviewer,
        comments=request.comments
    )

    if not result.get("success"):
        raise HTTPException(
            status_code=400,
            detail=result.get("error")
        )

    return result