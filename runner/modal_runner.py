"""
ParityGate Remote COBOL & Python Runner for Modal (https://modal.com).

Provides an isolated Linux container with GnuCOBOL (`cobc`) and Python 3.11
without exposing ParityGate's database, Gemini API key, or user storage.

Deploy:
  pip install modal
  modal setup
  modal secret create paritygate-runner PARITYGATE_RUNNER_TOKEN="<random-secret>"
  modal deploy runner/modal_runner.py
"""
import base64
import hmac
import os
import subprocess
import tempfile
import time
from pathlib import Path

import modal

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("gnucobol")
    .pip_install("fastapi[standard]")
)

app = modal.App("paritygate-runner")

with image.imports():
    from fastapi import HTTPException, Request


def _safe_filename(name: str) -> str:
    base = Path(str(name or "")).name.strip()
    if not base or base in {".", ".."} or "/" in base or "\\" in base:
        raise ValueError("Invalid filename")
    return base[:200]


def _scrubbed_env(workdir: str) -> dict[str, str]:
    return {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "HOME": workdir,
        "TMPDIR": workdir,
        "LANG": "C",
        "LC_ALL": "C",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONIOENCODING": "utf-8",
    }


def _run_cmd(argv: list[str], cwd: str, stdin_text: str, timeout_s: float, max_bytes: int, label: str) -> dict:
    started = time.monotonic()
    try:
        proc = subprocess.run(
            argv,
            cwd=cwd,
            env=_scrubbed_env(cwd),
            input=stdin_text.encode("utf-8"),
            capture_output=True,
            timeout=timeout_s,
            check=False,
        )
        stdout_raw = proc.stdout[:max_bytes]
        stderr_raw = proc.stderr[: max(1, max_bytes // 4)]
        truncated = len(proc.stdout) > max_bytes or len(proc.stderr) > max(1, max_bytes // 4)
        return {
            "success": proc.returncode == 0 and not truncated,
            "timedOut": False,
            "outputLimitExceeded": truncated,
            "return_code": proc.returncode,
            "stdout": stdout_raw.decode("utf-8", errors="replace"),
            "stderr": stderr_raw.decode("utf-8", errors="replace"),
            "stdout_base64": base64.b64encode(stdout_raw).decode("ascii"),
            "stderr_base64": base64.b64encode(stderr_raw).decode("ascii"),
            "stdout_bytes": len(stdout_raw),
            "stderr_bytes": len(stderr_raw),
            "truncated": truncated,
            "execution_time": round(time.monotonic() - started, 4),
            **({"error": "Output limit exceeded; the process was stopped."} if truncated else {}),
        }
    except subprocess.TimeoutExpired:
        return {
            "success": False,
            "timedOut": True,
            "outputLimitExceeded": False,
            "return_code": -1,
            "stdout": "",
            "stderr": "",
            "stdout_base64": "",
            "stderr_base64": "",
            "stdout_bytes": 0,
            "stderr_bytes": 0,
            "truncated": False,
            "execution_time": round(time.monotonic() - started, 4),
            "error": f"{label} exceeded the {int(timeout_s)}s time limit and was terminated.",
        }


@app.function(
    image=image,
    timeout=90,
    secrets=[modal.Secret.from_name("paritygate-runner")],
)
@modal.fastapi_endpoint(method="POST")
async def run_pair(request: Request):
    authorization = request.headers.get("authorization", "")
    expected = os.environ.get("PARITYGATE_RUNNER_TOKEN", "")
    if expected:
        token = authorization.removeprefix("Bearer ").strip()
        if not hmac.compare_digest(token, expected):
            raise HTTPException(status_code=401, detail="Unauthorized runner request.")

    payload = await request.json()

    cobol_bytes = base64.b64decode(payload["cobol_base64"])
    python_bytes = base64.b64decode(payload["python_base64"])
    stdin_text = str(payload.get("input") or "")
    compile_timeout_s = max(1.0, min(30.0, float(payload.get("compile_timeout_ms", 15000)) / 1000.0))
    exec_timeout_s = max(1.0, min(30.0, float(payload.get("exec_timeout_ms", 7000)) / 1000.0))
    max_bytes = max(1024, min(5_000_000, int(payload.get("max_output_bytes", 2_000_000))))

    datasets = payload.get("datasets") or []
    copybooks = payload.get("copybooks") or []

    with tempfile.TemporaryDirectory(prefix="pg-cbl-") as cobol_dir:
        cdir = Path(cobol_dir)
        (cdir / "main.cob").write_bytes(cobol_bytes)
        for item in copybooks + datasets:
            fname = _safe_filename(item["filename"])
            (cdir / fname).write_bytes(base64.b64decode(item["content_base64"]))

        compiled = _run_cmd(
            ["cobc", "-x", "-Wall", "-I", ".", "main.cob", "-o", "program"],
            cwd=cobol_dir,
            stdin_text="",
            timeout_s=compile_timeout_s,
            max_bytes=max_bytes,
            label="COBOL compilation",
        )
        if not compiled["success"]:
            cobol_res = {
                **compiled,
                "stage": "compile",
                "success": False,
                "error": compiled.get("error") or "COBOL compilation failed.",
                "compile_errors": compiled["stderr"][:20_000],
            }
        else:
            ran = _run_cmd(
                [str(cdir / "program")],
                cwd=cobol_dir,
                stdin_text=stdin_text,
                timeout_s=exec_timeout_s,
                max_bytes=max_bytes,
                label="COBOL execution",
            )
            cobol_res = {
                **ran,
                "stage": "execute",
                "compile_errors": compiled["stderr"][:20_000],
            }

    with tempfile.TemporaryDirectory(prefix="pg-py-") as py_dir:
        pdir = Path(py_dir)
        (pdir / "candidate.py").write_bytes(python_bytes)
        for item in datasets:
            fname = _safe_filename(item["filename"])
            (pdir / fname).write_bytes(base64.b64decode(item["content_base64"]))

        python_res = _run_cmd(
            ["python3", "candidate.py"],
            cwd=py_dir,
            stdin_text=stdin_text,
            timeout_s=exec_timeout_s,
            max_bytes=max_bytes,
            label="Python execution",
        )

    def _ver(cmd: list[str]) -> str:
        try:
            out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True, timeout=2)
            return out.splitlines()[0].strip() if out else "unknown"
        except Exception:
            return "unavailable"

    return {
        "cobol": cobol_res,
        "python": python_res,
        "runtimes": {
            "gnucobol": _ver(["cobc", "--version"]),
            "python": _ver(["python3", "--version"]),
        },
    }
