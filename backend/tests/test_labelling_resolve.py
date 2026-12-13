"""Stage 2: whole-word prefix lookup and merchant resolution order."""

from app.labelling.clean import Cleaned
from app.labelling.merchant_list import MerchantList
from app.labelling.prefix_index import PrefixIndex
from app.labelling.resolve import MERCHANT, MerchantResolver

LIST = MerchantList(
    [
        {"id": "bigmart", "name": "BigMart", "category": "groceries",
         "aliases": ["BIGMART", "BIGMART STORES"],
         "variants": [{"aliases": ["BIGMART PFS"], "category": "car_fuel"}]},
        {"id": "shopall", "name": "ShopAll", "category": "shopping",
         "aliases": ["SHOPALL"], "always_review": True},
    ],
    version="test",
)


def test_longest_alias_wins_over_shorter_prefix() -> None:
    # Arrange
    index: PrefixIndex[str] = PrefixIndex()
    index.add("TESCO", "groceries")
    index.add("TESCO PFS", "fuel")

    # Act / Assert
    assert index.find("TESCO PFS 1234") == ("TESCO PFS", "fuel")
    assert index.find("TESCO EXPRESS") == ("TESCO", "groceries")


def test_alias_only_matches_whole_words_from_the_start() -> None:
    index: PrefixIndex[str] = PrefixIndex()
    index.add("ROUND", "savings")
    assert index.find("GROUNDED COFFEE") is None
    assert index.find("ROUNDHOUSE") is None
    assert index.find("ROUND UP") == ("ROUND", "savings")


def test_list_variant_gets_its_own_category() -> None:
    assert LIST.find("BIGMART PFS 77").category_key == "car_fuel"
    assert LIST.find("BIGMART STORES 12").category_key == "groceries"


def test_list_is_checked_on_hint_name_when_cleaned_name_misses() -> None:
    assert LIST.find("BM GROCERY 123", "BIGMART").list_id == "bigmart"


def test_your_alias_beats_the_merchant_list() -> None:
    # Arrange
    resolver = MerchantResolver([], LIST)
    mine = resolver.new_merchant("m:BIGMART", "My BigMart", is_payee=False, source="user")
    resolver.add_alias(mine, "BIGMART", MERCHANT, "user")

    # Act
    got = resolver.resolve(Cleaned("card", "BIGMART STORES 12"))

    # Assert
    assert got is mine


def test_list_merchant_is_created_once_and_keeps_always_review() -> None:
    resolver = MerchantResolver([], LIST)
    first = resolver.resolve(Cleaned("card", "SHOPALL MARKETPLACE"))
    second = resolver.resolve(Cleaned("card", "SHOPALL"))
    assert first is second
    assert first.list_id == "shopall" and first.always_review


def test_transfers_resolve_to_payees_never_to_list_merchants() -> None:
    # A person who happens to share a brand's name is still a person.
    resolver = MerchantResolver([], LIST)
    payee = resolver.resolve(Cleaned("transfer_out", "BIGMART"))
    assert payee.is_payee and payee.list_id is None
    assert payee.key == "p:BIGMART"


def test_unknown_name_becomes_new_merchant_found_again_by_prefix() -> None:
    resolver = MerchantResolver([], LIST)
    first = resolver.resolve(Cleaned("card", "BREAD CO"))
    again = resolver.resolve(Cleaned("card", "BREAD CO BAKERY"))
    assert first is again
    assert first.display_name == "Bread Co"



def test_longer_list_alias_for_another_business_beats_your_alias() -> None:
    # Arrange: your "BIG" and the list's "BIG ARENA" are different businesses
    listed = MerchantList(
        [{"id": "big_arena", "name": "Big Arena", "category": "entertainment",
          "aliases": ["BIG ARENA"]}],
        version="test",
    )
    resolver = MerchantResolver([], listed)
    mine = resolver.new_merchant("m:BIG", "Big", is_payee=False, source="user")
    resolver.add_alias(mine, "BIG", MERCHANT, "user")

    # Act
    arena = resolver.resolve(Cleaned("card", "BIG ARENA LONDON"))
    other = resolver.resolve(Cleaned("card", "BIG BURGER 9"))

    # Assert
    assert arena.list_id == "big_arena"
    assert other is mine


def test_pipeline_merchant_picks_up_a_newer_list_entry() -> None:
    # Arrange: made from a payment line before the list knew the brand
    resolver = MerchantResolver([], LIST)
    old = resolver.new_merchant("m:SHOPALL CAMDEN", "Shopall Camden", is_payee=False,
                                source="pipeline")
    resolver.add_alias(old, "SHOPALL CAMDEN", MERCHANT, "pipeline")

    # Act
    got = resolver.resolve(Cleaned("card", "SHOPALL CAMDEN 0042"))

    # Assert: same merchant, now on the list, name kept
    assert got is old
    assert got.list_id == "shopall"
    assert got.always_review
    assert got.display_name == "Shopall Camden"


def test_merchants_you_made_or_set_up_are_not_changed_by_the_list() -> None:
    # Arrange: one you made, and a pipeline one you've already given a category
    resolver = MerchantResolver([], LIST)
    yours = resolver.new_merchant("m:BIGMART", "My BigMart", is_payee=False, source="user")
    resolver.add_alias(yours, "BIGMART", MERCHANT, "user")
    sorted_one = resolver.new_merchant("m:SHOPALL BOW", "Shopall Bow", is_payee=False,
                                       source="pipeline")
    sorted_one.default_category_id = 7
    resolver.add_alias(sorted_one, "SHOPALL BOW", MERCHANT, "pipeline")

    # Act
    resolver.resolve(Cleaned("card", "BIGMART STORES 12"))
    resolver.resolve(Cleaned("card", "SHOPALL BOW 1"))

    # Assert: yours untouched; the sorted one is linked but not made "always ask"
    assert yours.list_id is None
    assert sorted_one.list_id == "shopall"
    assert not sorted_one.always_review
