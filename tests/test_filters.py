from storesearch.filters import SYSTEM_PROMPT, CANONICAL_COLORS, parse_llm, parse_rules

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


class FakeLLM:
    def __init__(self, out):
        self.out, self.prompts = out, []

    def complete_json(self, system, user):
        self.prompts.append((system, user))
        return self.out


def test_rules_win_over_llm_for_price_and_colour():
    q = "kala lawn suit 5000 se kam"
    llm = FakeLLM({"search_text": q, "price_min": 5000, "price_max": None, "colors": [], "category": None})
    f = parse_llm(llm, q, CATS, rules=parse_rules(q, CATS))
    assert (f.price_min, f.price_max, f.colors, f.category, f.search_text) == (None, 5000, ["black"], "Lawn Suits", "kala lawn suit")


def test_llm_kept_where_rules_find_nothing():
    q = "something cosy for the bedroom, not too pricey"
    llm = FakeLLM({"search_text": "cosy bedroom", "price_min": None, "price_max": 3000, "colors": ["cream"], "category": "Beds"})
    f = parse_llm(llm, q, CATS, rules=parse_rules(q, CATS))
    assert (f.price_max, f.colors, f.category, f.search_text) == (3000, ["cream"], "Beds", "cosy bedroom")
    # without rules the LLM's answer is used as it is
    assert parse_llm(FakeLLM({"price_min": 5000}), "x", CATS).price_min == 5000


def test_prompt_has_price_examples():
    p = SYSTEM_PROMPT.format(colors=", ".join(CANONICAL_COLORS))
    for phrase in ("under 5000", "5000 se kam", "20k tak", "above 3000", "between 2000 and 4000"):
        assert phrase in p


def test_long_guessed_colour_list_is_dropped():
    q = "comfy chair for reading"
    llm = FakeLLM({"search_text": q, "colors": ["beige", "black", "blue", "brown", "green"], "category": None})
    assert parse_llm(llm, q, CATS, rules=parse_rules(q, CATS)).colors == []
