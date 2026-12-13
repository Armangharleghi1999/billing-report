"""The UK merchant list's sources and the shipped gb.json (design §7)."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

from app.labelling.merchant_list import LIST_PATH, bundled_list

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "build_merchant_list.py"


def _builder():
    spec = importlib.util.spec_from_file_location("build_merchant_list", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_shipped_list_matches_its_sources() -> None:
    # Arrange
    builder = _builder()

    # Act
    built = builder.build()
    shipped = json.loads(LIST_PATH.read_text(encoding="utf-8"))

    # Assert: run scripts/build_merchant_list.py after editing the sources
    assert shipped == built


def test_shipped_list_loads_and_keeps_old_ids() -> None:
    # Arrange / Act
    entries = bundled_list().entries

    # Assert: ids stored on payments never go away
    for list_id in ("tesco", "tesco/1", "tesco/2", "uber/1", "uber/2", "amazon", "o2_arena"):
        assert list_id in entries


def test_a_common_word_on_its_own_is_refused_as_an_alias(tmp_path: Path) -> None:
    # Arrange
    builder = _builder()
    source = tmp_path / "gb-test.txt"
    source.write_text("next_retail | Next | shopping | NEXT\n", encoding="utf-8")

    # Act / Assert
    with pytest.raises(builder.SourceError, match="too common"):
        builder.parse(source)


def test_a_variant_and_review_flag_are_read(tmp_path: Path) -> None:
    # Arrange
    builder = _builder()
    source = tmp_path / "gb-test.txt"
    source.write_text(
        "# a comment\n"
        "bigmart | BigMart | groceries | BIGMART; BIGMART STORES\n"
        "  + car_fuel | BIGMART PFS | BigMart fuel\n"
        "shopall | ShopAll | shopping | SHOPALL | review\n",
        encoding="utf-8",
    )

    # Act
    bigmart, shopall = builder.parse(source)

    # Assert
    assert bigmart["variants"] == [
        {"aliases": ["BIGMART PFS"], "category": "car_fuel", "name": "BigMart fuel"}]
    assert not bigmart["always_review"] and shopall["always_review"]
