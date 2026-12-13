
import difflib


def compare_outputs(cobol_result, python_result):

    if not cobol_result.get("success"):
        return {
            "parity": False,
            "status": "COBOL_EXECUTION_FAILED",
            "message": "The original COBOL program did not execute successfully."
        }

    if not python_result.get("success"):
        return {
            "parity": False,
            "status": "PYTHON_EXECUTION_FAILED",
            "message": "The translated Python program did not execute successfully."
        }

    cobol_output = cobol_result["stdout"]
    python_output = python_result["stdout"]

    cobol_normalized = (
        cobol_output.replace("\r\n", "\n").replace("\r", "\n")
    )

    python_normalized = (
        python_output.replace("\r\n", "\n").replace("\r", "\n")
    )

    is_match = cobol_normalized == python_normalized

    differences = []

    if not is_match:
        diff_lines = list(
            difflib.unified_diff(
                cobol_normalized.splitlines(),
                python_normalized.splitlines(),
                fromfile="COBOL Output",
                tofile="Python Output",
                lineterm=""
            )
        )

        differences = diff_lines

    # Compare individual output lines
    cobol_lines = cobol_normalized.splitlines()
    python_lines = python_normalized.splitlines()

    line_differences = []

    max_lines = max(len(cobol_lines), len(python_lines))

    for index in range(max_lines):

        cobol_line = (
            cobol_lines[index]
            if index < len(cobol_lines)
            else None
        )

        python_line = (
            python_lines[index]
            if index < len(python_lines)
            else None
        )

        if cobol_line != python_line:
            line_differences.append({
                "line": index + 1,
                "cobol": cobol_line,
                "python": python_line
            })

    return {
        "parity": is_match,
        "status": "PASS" if is_match else "MISMATCH",
        "message": (
            "Both programs produced identical output."
            if is_match
            else f"Found {len(line_differences)} differing output line(s)."
        ),
        "cobol_output": cobol_output,
        "python_output": python_output,
        "differences": differences,
        "line_differences": line_differences,
        "total_differences": len(line_differences)
    }
