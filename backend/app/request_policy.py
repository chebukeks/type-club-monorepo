"""Request-local flags shared by response builders and collaborative saves."""
from contextvars import ContextVar

exports_enabled = ContextVar("exports_enabled", default=True)
review_required = ContextVar("review_required", default=False)
