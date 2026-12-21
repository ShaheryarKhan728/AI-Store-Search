from storesearch.filters import parse_rules

CATS = ["Lawn Suits", "Bar Stools", "Coffee & Cocktail Tables", "Curtains & Drapes", "Sofas", "Beds", "Kids Beds"]


def test_price_under_english():
    f = parse_rules("comfy black running shoes under 5000", CATS)
    assert f.price_max == 5000 and f.price_min is None
    assert f.colors == ["black"]
    assert "5000" not in f.search_text


def test_roman_urdu_price_and_colour():
    f = parse_rules("kala lawn suit 3000 se kam", CATS)
    assert f.price_max == 3000
    assert f.colors == ["black"]
    assert f.category == "Lawn Suits"


def test_urdu_script_colour():
    assert parse_rules("سفید کرتا", CATS).colors == ["white"]


def test_range_and_k_suffix():
    f = parse_rules("sofa between 20k and 40k", CATS)
    assert (f.price_min, f.price_max) == (20000, 40000)
    assert f.category == "Sofas"


def test_numbers_that_are_not_prices_stay():
    f = parse_rules("2 seater sofa 60 inch", CATS)
    assert f.price_min is None and f.price_max is None
    assert f.search_text == "2 seater sofa 60 inch"


def test_category_with_ampersand_and_plural():
    assert parse_rules("burnt orange curtains", CATS).category == "Curtains & Drapes"
    assert parse_rules("coffee table rs 15k", CATS).category == "Coffee & Cocktail Tables"
    assert parse_rules("kids bed", CATS).category == "Kids Beds"
