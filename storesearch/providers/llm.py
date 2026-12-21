from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass, field

from ._http import client, join


@dataclass
class LLMConfig:
    provider: str = "rules"
    model: str = ""
    base_url: str = ""
    api_key: str = ""
    options: dict = field(default_factory=dict)

    def key(self):
        return (self.provider, self.model, self.base_url)


class ChatLLM:
    def complete_json(self, system: str, user: str) -> dict:
        raise NotImplementedError


def parse_json(text: str) -> dict:
    text = text.strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if m:
            return json.loads(m.group(0))
        raise


class OpenAICompatLLM(ChatLLM):
    """POST {base_url}/chat/completions. Works with Ollama (http://localhost:11434/v1), vLLM, llama.cpp server, LM Studio."""

    def __init__(self, cfg: LLMConfig):
        self.cfg = cfg
        self.http = client(cfg.api_key, timeout=float(cfg.options.get("timeout", 60)))

    def complete_json(self, system, user):
        body = {
            "model": self.cfg.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0,
            "max_tokens": int(self.cfg.options.get("max_tokens", 200)),
            "response_format": {"type": "json_object"},
        }
        r = self.http.post(join(self.cfg.base_url, "chat/completions"), json=body)
        r.raise_for_status()
        return parse_json(r.json()["choices"][0]["message"]["content"])


class OllamaLLM(ChatLLM):
    """Ollama's own API: POST {base_url}/api/chat with JSON output."""

    def __init__(self, cfg: LLMConfig):
        self.cfg = cfg
        self.http = client(cfg.api_key, timeout=float(cfg.options.get("timeout", 60)))

    def complete_json(self, system, user):
        body = {
            "model": self.cfg.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "format": "json",
            "stream": False,
            "options": {"temperature": 0, "num_predict": int(self.cfg.options.get("max_tokens", 200))},
            "keep_alive": self.cfg.options.get("keep_alive", "30m"),
        }
        r = self.http.post(join(self.cfg.base_url, "api/chat"), json=body)
        r.raise_for_status()
        return parse_json(r.json()["message"]["content"])


class TransformersLLM(ChatLLM):
    """Runs a small instruct model in this process, e.g. Qwen/Qwen2.5-1.5B-Instruct."""

    def __init__(self, cfg: LLMConfig):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        torch.set_num_threads(int(cfg.options.get("threads", torch.get_num_threads())))
        self.tok = AutoTokenizer.from_pretrained(cfg.model)
        self.model = AutoModelForCausalLM.from_pretrained(cfg.model, torch_dtype=torch.float32)
        self.model.eval()
        self.max_new = int(cfg.options.get("max_tokens", 160))
        self._lock = threading.Lock()

    def complete_json(self, system, user):
        import torch

        msgs = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        prompt = self.tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        ids = self.tok(prompt, return_tensors="pt")
        with self._lock, torch.no_grad():
            out = self.model.generate(**ids, max_new_tokens=self.max_new, do_sample=False, pad_token_id=self.tok.eos_token_id)
        text = self.tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)
        return parse_json(text)


LLM_PROVIDERS = {
    "none": {"label": "Off (no filter reading)", "needs_url": False},
    "rules": {"label": "Built-in rules (no model: prices, colours, categories by keyword)", "needs_url": False},
    "ollama": {"label": "Ollama", "needs_url": True, "default_url": "http://localhost:11434"},
    "openai_compat": {"label": "OpenAI-style API (vLLM, llama.cpp server, LM Studio, Ollama /v1)", "needs_url": True, "default_url": "http://localhost:11434/v1"},
    "transformers": {"label": "Run in this server (transformers, Hugging Face model id)", "needs_url": False},
}

_cache: dict[tuple, ChatLLM] = {}
_lock = threading.Lock()


def make_llm(cfg: LLMConfig) -> ChatLLM | None:
    if cfg.provider in ("none", "rules", ""):
        return None
    with _lock:
        if cfg.key() in _cache:
            return _cache[cfg.key()]
        cls = {"openai_compat": OpenAICompatLLM, "ollama": OllamaLLM, "transformers": TransformersLLM}.get(cfg.provider)
        if cls is None:
            raise ValueError(f"unknown llm provider {cfg.provider!r}")
        m = cls(cfg)
        _cache[cfg.key()] = m
        return m
