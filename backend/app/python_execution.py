
import subprocess
import tempfile
import shutil
import time
import sys
from pathlib import Path


def execute_python(source_path, input_data="", timeout_seconds=5):

    source_path = Path(source_path).resolve()

    if not source_path.exists():
        return {
            "success": False,
            "error": "Python source file not found"
        }

    if source_path.suffix.lower() != ".py":
        return {
            "success": False,
            "error": "Only Python files are supported"
        }

    with tempfile.TemporaryDirectory() as temp_dir:
        temp_dir = Path(temp_dir)

        local_source = temp_dir / "program.py"
        shutil.copy2(source_path, local_source)

        start_time = time.perf_counter()

        try:
            run_result = subprocess.run(
                [sys.executable, str(local_source)],
                input=input_data,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
                cwd=str(temp_dir)
            )

        except subprocess.TimeoutExpired:
            return {
                "success": False,
                "error": "Python execution timed out"
            }

        execution_time = time.perf_counter() - start_time

        return {
            "success": run_result.returncode == 0,
            "stdout": run_result.stdout,
            "stderr": run_result.stderr,
            "return_code": run_result.returncode,
            "execution_time": round(execution_time, 6)
        }
