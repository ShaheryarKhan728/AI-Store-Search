"""Stores and their product catalogues."""
from __future__ import annotations

import csv
import io
import json
import re
import secrets

from pydantic import BaseModel, Field

from .db import conn
from .filters import colors_from_text


class ProductIn(BaseModel):
    id: str = Field(description="The store's own product id")
    title: str
    description: str = ""
    category: str = ""          # e.g. "Women / Unstitched / Lawn"
    product_class: str = ""     # the most specific category, e.g. "Lawn Suits"
    brand: str = ""
    price: float | None = None
    url: str | None = None
    image_url: str | None = None
    attributes: dict[str, str] = Field(default_factory=dict)
    colors: list[str] | None = None


def create_store(name: str, slug: str | None = None, currency: str = "PKR") -> dict:
    slug = slug or re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    with conn() as c:
        return c.execute(
            "INSERT INTO stores (name, slug, search_key, admin_key, currency) VALUES (%s,%s,%s,%s,%s) RETURNING *",
            (name, slug, "pk_" + secrets.token_urlsafe(18), "sk_" + secrets.token_urlsafe(24), currency),
        ).fetchone()


def get_store(store_id: int | None = None, slug: str | None = None, search_key: str | None = None, admin_key: str | None = None):
    with conn() as c:
        if store_id is not None:
            return c.execute("SELECT * FROM stores WHERE id=%s", (store_id,)).fetchone()
        if slug is not None:
            return c.execute("SELECT * FROM stores WHERE slug=%s", (slug,)).fetchone()
        if search_key is not None:
            return c.execute("SELECT * FROM stores WHERE search_key=%s", (search_key,)).fetchone()
        if admin_key is not None:
            return c.execute("SELECT * FROM stores WHERE admin_key=%s", (admin_key,)).fetchone()


def list_stores():
    with conn() as c:
        return c.execute(
            "SELECT s.*, (SELECT count(*) FROM products p WHERE p.store_id=s.id) AS product_count FROM stores s ORDER BY id"
        ).fetchall()


_ATTR_SKIP = re.compile(r"(width|depth|height|length|weight|diameter|capacity|dimension|warranty|countryoforigin|assembly|spec)", re.I)


def _attr_text(attrs: dict[str, str]) -> str:
    parts = []
    for k, v in attrs.items():
        if _ATTR_SKIP.search(k) or re.fullmatch(r"[\d.\s]+", str(v) or ""):
            continue
        parts.append(f"{k} {v}")
    return " ; ".join(parts)[:2000]


_EMBED_KEYS = ("style", "color", "colour", "material", "producttype", "fabric", "pattern", "occasion", "season", "finish", "shape")


def _embed_text(p: ProductIn) -> str:
    key_attrs = [f"{k}: {v}" for k, v in p.attributes.items() if any(x in k.lower() for x in _EMBED_KEYS)][:8]
    leaf = p.category.split("/")[-1].strip() if p.category else ""
    head = " | ".join(x for x in [p.title, p.brand, p.product_class, leaf] if x)
    body = "; ".join(key_attrs)
    desc = (p.description or "")[:400]
    return f"{head}. {body}. {desc}".strip()


def upsert_products(store_id: int, items: list[ProductIn]) -> list[int]:
    rows = []
    for p in items:
        colors = p.colors if p.colors is not None else colors_from_text(
            " ".join(v for k, v in p.attributes.items() if "colo" in k.lower()), p.title)
        rows.append((store_id, p.id, p.title, p.description or "", p.category or "", p.product_class or "", p.brand or "",
                     p.price, p.url, p.image_url, json.dumps(p.attributes), colors, _attr_text(p.attributes), _embed_text(p)))
    ids = []
    with conn() as c:
        with c.transaction():
            for i in range(0, len(rows), 1000):
                chunk = rows[i : i + 1000]
                cur = c.cursor()
                cur.executemany(
                    """INSERT INTO products (store_id, external_id, title, description, category, product_class, brand, price, url, image_url,
                                             attributes, colors, attr_text, embed_text)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (store_id, external_id) DO UPDATE SET title=EXCLUDED.title, description=EXCLUDED.description,
                         category=EXCLUDED.category, product_class=EXCLUDED.product_class, brand=EXCLUDED.brand, price=EXCLUDED.price,
                         url=EXCLUDED.url, image_url=EXCLUDED.image_url, attributes=EXCLUDED.attributes, colors=EXCLUDED.colors,
                         attr_text=EXCLUDED.attr_text, embed_text=EXCLUDED.embed_text, updated_at=now()
                       RETURNING id""",
                    chunk,
                    returning=True,
                )
                while True:
                    r = cur.fetchone()
                    if r:
                        ids.append(r["id"])
                    if not cur.nextset():
                        break
    return ids


def delete_product(store_id: int, external_id: str) -> bool:
    with conn() as c:
        return c.execute("DELETE FROM products WHERE store_id=%s AND external_id=%s", (store_id, external_id)).rowcount > 0


CSV_COLUMNS = ["id", "title", "description", "category", "product_class", "brand", "price", "url", "image_url"]


def parse_csv(data: bytes) -> list[ProductIn]:
    """CSV with a header row. Known columns map to fields; any other column becomes an attribute (e.g. color, size, fabric)."""
    text = data.decode("utf-8-sig")
    dialect = csv.Sniffer().sniff(text[:4096], delimiters=",\t;")
    out = []
    for row in csv.DictReader(io.StringIO(text), dialect=dialect):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        if not row.get("id") or not row.get("title"):
            continue
        attrs = {k: v for k, v in row.items() if k not in CSV_COLUMNS and v}
        price = row.get("price")
        try:
            price_v = float(price.replace(",", "")) if price else None
        except ValueError:
            price_v = None
        out.append(ProductIn(id=row["id"], title=row["title"], description=row.get("description", ""), category=row.get("category", ""),
                             product_class=row.get("product_class", ""), brand=row.get("brand", ""), price=price_v,
                             url=row.get("url") or None, image_url=row.get("image_url") or None, attributes=attrs))
    return out


def categories(store_id: int, limit: int = 2000) -> list[str]:
    with conn() as c:
        rows = c.execute(
            "SELECT product_class, count(*) n FROM products WHERE store_id=%s AND product_class<>'' GROUP BY 1 ORDER BY n DESC LIMIT %s",
            (store_id, limit),
        ).fetchall()
    return [r["product_class"] for r in rows]
