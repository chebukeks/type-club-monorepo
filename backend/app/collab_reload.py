import logging

import httpx

from app.config import settings

logger = logging.getLogger(__name__)


async def notify_collab_server_reload(article_id: int, content: str) -> None:
    """Notify collab-server that article content was updated via REST so any live or cached Yjs doc resyncs."""
    try:
        collab_url = (getattr(settings, "collab_internal_url", "http://localhost:8001") or "http://localhost:8001").rstrip("/")
        async with httpx.AsyncClient(timeout=1.5) as client:
            await client.post(
                f"{collab_url}/internal/reload-article?articleId={article_id}",
                headers={"Authorization": f"Bearer {settings.service_token}"},
                json={"content": content},
            )
    except Exception as e:
        logger.debug("Could not notify collab-server of article %s reload: %s", article_id, e)
