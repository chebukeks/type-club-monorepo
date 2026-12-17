"""Load reply previews in one query, even when parents are outside the current page."""
from fastapi import HTTPException
from sqlalchemy import select

from app.models import User


async def previews(db, model, text_column, scope, ids):
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    rows = await db.execute(select(model.id, User.nickname, text_column)
                            .join(User, User.id == model.user_id)
                            .where(scope, model.id.in_(ids)))
    return {i: {"id": i, "nickname": nickname, "text": text[:160]} for i, nickname, text in rows}


async def reply_target(db, model, scope, reply_to_id):
    if reply_to_id is None:
        return None
    target = await db.scalar(select(model.user_id).where(scope, model.id == reply_to_id).with_for_update())
    if target is None:
        raise HTTPException(404, "Reply target not found")
    return target
