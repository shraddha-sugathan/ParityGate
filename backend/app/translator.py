
import os
from pathlib import Path

from dotenv import load_dotenv
from google import genai


BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")


def translate_cobol(source_path):

    api_key = os.getenv("GEMINI_API_KEY")
    model_name = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")

    if not api_key:
        return {
            "success": False,
            "error": "Gemini API key is not configured."
        }

    source_path = Path(source_path)

    if not source_path.exists():
        return {
            "success": False,
            "error": "COBOL source file not found."
        }

    try:
        cobol_code = source_path.read_text(encoding="utf-8")

        prompt = f"""
You are a COBOL to Python translation engine.

Translate the following COBOL program into Python 3.

STRICT RULES:
1. Preserve the original business logic.
2. Preserve the order of operations.
3. Preserve all input and output prompts.
4. Preserve fixed-width formatting where required.
5. Use Decimal for monetary calculations.
6. Use ROUND_HALF_UP when the COBOL program uses rounded calculations.
7. Do not invent additional business rules.
8. Include comments indicating corresponding COBOL line numbers.
9. Return only complete executable Python source code.
10. Do not claim that the translation has passed verification.

COBOL SOURCE:

{cobol_code}
"""

        # Express Mode SDK configuration.
        # No automatic retry: a 429 must stop immediately.
        client = genai.Client(
            enterprise=True,
            api_key=api_key
        )

        response = client.models.generate_content(
            model=model_name,
            contents=prompt
        )

        generated_code = response.text

        if not generated_code:
            return {
                "success": False,
                "error": "Gemini returned an empty translation."
            }

        # Remove Markdown code fences if present.
        if generated_code.startswith("```"):
            lines = generated_code.splitlines()

            if lines[-1].strip() == "```":
                lines = lines[1:-1]
            else:
                lines = lines[1:]

            generated_code = "\n".join(lines)

        return {
            "success": True,
            "python_code": generated_code,
            "model": model_name
        }

    except Exception as error:

        error_message = str(error)

        if "429" in error_message or "RESOURCE_EXHAUSTED" in error_message:
            return {
                "success": False,
                "error": "Gemini quota or serving capacity limit reached. No automatic retry was performed.",
                "code": "RESOURCE_EXHAUSTED"
            }

        return {
            "success": False,
            "error": error_message
        }
