"""Прогоняет demo.sql через psql на базе из DATABASE_URL. Запуск: uv run python -m scripts.db_demo"""

import shutil
import subprocess
import sys
from pathlib import Path

from app import config
from app.db import clean_url

DEMO = Path(__file__).resolve().parent.parent / "demo.sql"

if not shutil.which("psql"):
    sys.exit("Не найден psql. На маке: brew install postgresql")

# psql не понимает лишние параметры в DATABASE_URL (например, schema=) — clean_url их убирает
result = subprocess.run(["psql", clean_url(config.DATABASE_URL), "-v", "ON_ERROR_STOP=1", "-f", str(DEMO)])
sys.exit(result.returncode)
