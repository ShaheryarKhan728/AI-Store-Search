import httpx


def client(api_key: str = "", timeout: float = 120.0) -> httpx.Client:
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    return httpx.Client(headers=headers, timeout=timeout)


def join(base: str, path: str) -> str:
    return base.rstrip("/") + "/" + path.lstrip("/")
