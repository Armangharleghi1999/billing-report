#!/usr/bin/env python3
"""Measure labelling accuracy (docs/rules-v2-design.md §11).

Same as `python -m app.cli labelling-eval` run from backend/:
    python scripts/eval_labelling.py                 coverage and review load
    python scripts/eval_labelling.py --sample 300    write a gold set to check by hand
    python scripts/eval_labelling.py --gold [FILE]   score against the gold set
Uses DATABASE_URL from backend/.env like the app does.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND))
os.chdir(BACKEND)

from app.cli import main

if __name__ == "__main__":
    main(["labelling-eval", *sys.argv[1:]])
