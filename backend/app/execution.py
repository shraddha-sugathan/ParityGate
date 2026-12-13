
import subprocess
import tempfile
import shutil
import time
import os
from pathlib import Path


def execute_cobol(source_path, input_data="", timeout_seconds=5):
    source_path = Path(source_path).resolve()

    if not source_path.exists():
        return {
            "success": False,
            "error": "COBOL source file not found"
        }

    compiler = shutil.which("cobc")

    if compiler is None:
        return {
            "success": False,
            "error": "GnuCOBOL compiler not found. Check whether cobc is installed and available in PATH."
        }

    with tempfile.TemporaryDirectory() as temp_dir:
        temp_dir = Path(temp_dir)

        local_source = temp_dir / "program.cob"
        executable_name = "program.exe" if os.name == "nt" else "program"
        executable_path = temp_dir / executable_name

        shutil.copy2(source_path, local_source)

        try:
            compile_result = subprocess.run(
                [
                    compiler,
                    "-x",
                    str(local_source),
                    "-o",
                    str(executable_path)
                ],
                cwd=str(temp_dir),
                capture_output=True,
                text=True,
                timeout=15
            )
        except subprocess.TimeoutExpired:
            return {
                "success": False,
                "error": "COBOL compilation timed out"
            }

        if compile_result.returncode != 0:
            return {
                "success": False,
                "error": "COBOL compilation failed",
                "compile_errors": compile_result.stderr
            }

        start_time = time.perf_counter()

        try:
            run_result = subprocess.run(
                [str(executable_path)],
                input=input_data,
                capture_output=True,
                text=True,
                timeout=timeout_seconds,
                cwd=str(temp_dir)
            )
        except subprocess.TimeoutExpired:
            return {
                "success": False,
                "error": "COBOL execution timed out"
            }

        execution_time = time.perf_counter() - start_time

        return {
            "success": run_result.returncode == 0,
            "stdout": run_result.stdout,
            "stderr": run_result.stderr,
            "return_code": run_result.returncode,
            "execution_time": round(execution_time, 6),
            "compile_errors": compile_result.stderr
        }
