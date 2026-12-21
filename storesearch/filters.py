"""Reading filters (price, colour, category) out of a shopper's words.

Two readers share one output shape:
  * rules: fast regular expressions and word lists, no model needed;
  * an LLM chosen on the Models screen (e.g. Qwen through Ollama), which handles looser
    wording. If the LLM fails or returns something invalid, the rules result is used.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

from .providers.llm import ChatLLM

COLOR_SYNONYMS: dict[str, str] = {
    # English
    "black": "black", "white": "white", "grey": "grey", "gray": "grey", "silver": "silver", "gold": "gold",
    "golden": "gold", "red": "red", "maroon": "maroon", "burgundy": "maroon", "pink": "pink", "orange": "orange",
    "yellow": "yellow", "mustard": "yellow", "green": "green", "olive": "green", "teal": "teal", "turquoise": "turquoise",
    "blue": "blue", "navy": "navy", "purple": "purple", "lavender": "purple", "violet": "purple", "brown": "brown",
    "espresso": "brown", "walnut": "brown", "beige": "beige", "cream": "cream", "ivory": "cream", "tan": "beige",
    "khaki": "beige", "peach": "peach", "multicolor": "multicolor", "multicolored": "multicolor", "multi": "multicolor",
    "copper": "copper", "bronze": "bronze", "brass": "gold", "nickel": "silver", "chrome": "silver", "natural": "natural",
    # Roman Urdu
    "kala": "black", "kaala": "black", "kali": "black", "kaali": "black", "safaid": "white", "safed": "white",
    "sufaid": "white", "laal": "red", "lal": "red", "surkh": "red", "neela": "blue", "nila": "blue", "neeli": "blue",
    "hara": "green", "hari": "green", "sabz": "green", "peela": "yellow", "pila": "yellow", "peeli": "yellow",
    "gulabi": "pink", "narangi": "orange", "bhoora": "brown", "bhura": "brown", "jamni": "purple", "baingani": "purple",
    "sunehra": "gold", "sunehri": "gold", "surmai": "grey", "firozi": "turquoise", "aasmani": "blue",
    # Urdu script
    "کالا": "black", "کالی": "black", "سفید": "white", "لال": "red", "سرخ": "red", "نیلا": "blue", "نیلی": "blue",
    "سبز": "green", "ہرا": "green", "پیلا": "yellow", "پیلی": "yellow", "گلابی": "pink", "سنہری": "gold",
}
CANONICAL_COLORS = sorted(set(COLOR_SYNONYMS.values()))

_NUM = r"(?:rs\.?|pkr|aed|sar|usd|\$|£|€)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:rs\.?|pkr|aed|sar|dirhams?|rupees?|dollars?|usd)?"
_PRICE_PATTERNS = [
    ("range", re.compile(r"(?:between|from)\s+" + _NUM + r"\s*(?:and|to|-)\s*" + _NUM, re.I)),
    ("range", re.compile(_NUM + r"\s*(?:-|to)\s*" + _NUM + r"(?=\s|$)", re.I)),
    ("max", re.compile(r"(?:under|below|less than|cheaper than|upto|up to|within|max(?:imum)?|budget(?: of)?|<=?)\s*" + _NUM, re.I)),
    ("min", re.compile(r"(?:over|above|more than|at least|min(?:imum)?|>=?)\s*" + _NUM, re.I)),
    ("max", re.compile(_NUM + r"\s*(?:se kam|say kam|tak|or less|max|and under|ya kam)", re.I)),
    ("min", re.compile(_NUM + r"\s*(?:se zyada|say zyada|or more|and up|plus|\+)", re.I)),
    # a bare amount with a currency ("rs 15k", "3000 pkr") is read as a budget
    ("max", re.compile(r"(?:rs\.?|pkr|aed|sar|usd|\$)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\b", re.I)),
    ("max", re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:rs\.?|pkr|aed|sar|dirhams?|rupees?|usd|dollars?)\b", re.I)),
]


def _num(n: str, k: str | None) -> float:
    v = float(n.replace(",", ""))
    return v * 1000 if k else v


@dataclass
class QueryFilters:
    search_text: str
    price_min: float | None = None
    price_max: float | None = None
    colors: list[str] = field(default_factory=list)
    category: str | None = None
    source: str = "none"  # none, rules, llm, llm_fallback_rules

    def to_dict(self):
        return asdict(self)

    def is_empty(self):
        return self.price_min is None and self.price_max is None and not self.colors and not self.category


def _stem(w: str) -> str:
    w = w.lower()
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and re.search(r"(ch|sh|x|ss)es$", w):
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def _tokens(s: str) -> list[str]:
    return [_stem(t) for t in re.findall(r"[\w']+", s.lower())]


def _category_variants(name: str) -> list[list[str]]:
    """'Curtains & Drapes' -> [curtain], [drape]; 'Coffee & Cocktail Tables' -> [coffee, table], [cocktail, table]."""
    parts = [p.strip() for p in re.split(r"&|,|/| and ", name) if p.strip()]
    toks = [[t for t in _tokens(p) if t not in {"the", "for", "of"}] for p in parts]
    toks = [t for t in toks if t]
    if len(toks) > 1 and len(toks[-1]) >= 2:
        head = toks[-1][-1]
        toks = [t + [head] if len(t) == 1 else t for t in toks[:-1]] + [toks[-1]]
    return toks


def match_category(query: str, categories: list[str]) -> str | None:
    """Category whose words all appear in the query (singular/plural ignored); the most specific one wins."""
    q = set(_tokens(query))
    best, best_len = None, 0
    for c in categories:
        for ct in _category_variants(c):
            if all(t in q for t in ct) and len(ct) > best_len:
                best, best_len = c, len(ct)
    return best


def parse_rules(query: str, categories: list[str] | None = None) -> QueryFilters:
    text = query
    pmin = pmax = None
    for kind, pat in _PRICE_PATTERNS:
        m = pat.search(text)
        if not m:
            continue
        g = m.groups()
        if kind == "range":
            a, b = _num(g[0], g[1]), _num(g[2], g[3])
            pmin, pmax = min(a, b), max(a, b)
        elif kind == "max":
            pmax = _num(g[0], g[1])
        else:
            pmin = _num(g[0], g[1])
        # Only treat it as a price if it has a price word or is a plausibly large number,
        # so "2 seater sofa" or "queen bed 60 inch" keep their numbers.
        has_word = kind != "range" or re.search(r"between|from|rs|pkr|aed|\$|k\b", m.group(0), re.I) or (pmin or 0) >= 500
        big = (pmax or pmin or 0) >= 100
        if has_word and big:
            text = (text[: m.start()] + " " + text[m.end():]).strip()
            break
        pmin = pmax = None
    colors = []
    for t in re.findall(r"[\w']+", query.lower()):
        c = COLOR_SYNONYMS.get(t)
        if c and c not in colors:
            colors.append(c)
    cat = match_category(query, categories) if categories else None
    text = re.sub(r"\s+", " ", text).strip() or query
    f = QueryFilters(search_text=text, price_min=pmin, price_max=pmax, colors=colors, category=cat, source="rules")
    return f


SYSTEM_PROMPT = """You read a shopper's search on an online store and return JSON filters.
Return exactly these keys:
  "search_text": the search with any price limit removed, otherwise unchanged,
  "price_min": number or null, "price_max": number or null,
  "colors": list of colours the shopper wants, using only these names: {colors},
  "category": one name copied exactly from CATEGORIES that the shopper is clearly asking for, or null.
Only include what the shopper actually said. Searches may be in English, Urdu or Roman Urdu
("5000 se kam" means price_max 5000, "kala" means black). Never invent values."""


def parse_llm(llm: ChatLLM, query: str, categories: list[str]) -> QueryFilters:
    sys = SYSTEM_PROMPT.format(colors=", ".join(CANONICAL_COLORS))
    user = "CATEGORIES: " + " | ".join(categories[:40]) + "\nSEARCH: " + query
    data = llm.complete_json(sys, user)
    cat = data.get("category")
    if cat not in categories:
        # small models sometimes paraphrase; accept a case-insensitive exact match only
        lower = {c.lower(): c for c in categories}
        cat = lower.get(str(cat).lower()) if cat else None

    def num(v):
        try:
            return float(v) if v not in (None, "", "null") else None
        except (TypeError, ValueError):
            return None

    colors = [COLOR_SYNONYMS.get(str(c).lower(), str(c).lower()) for c in (data.get("colors") or []) if isinstance(c, str)]
    colors = [c for c in dict.fromkeys(colors) if c in CANONICAL_COLORS]
    text = data.get("search_text") or query
    if not isinstance(text, str) or len(text) > 3 * len(query) + 20:
        text = query
    return QueryFilters(search_text=text, price_min=num(data.get("price_min")), price_max=num(data.get("price_max")),
                        colors=colors, category=cat, source="llm")


def colors_from_text(*texts: str) -> list[str]:
    out = []
    for t in texts:
        for w in re.findall(r"[a-z]+", (t or "").lower()):
            c = COLOR_SYNONYMS.get(w)
            if c and c not in out:
                out.append(c)
    return out
