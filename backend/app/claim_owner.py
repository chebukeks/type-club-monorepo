"""Local-only upgrade path. Run python -m app.claim_owner USER_ID."""
import argparse
import asyncio

from app.database import async_session
from app.instance import instance_config
from app.models import User


async def claim(uid: int):
    async with async_session() as db:
        instance = await instance_config(db, lock=True)
        if instance.private or instance.owner_id is not None:
            raise SystemExit("Ownership already established or reserved for private setup.")
        account = await db.get(User, uid)
        if not account or not account.email_verified:
            raise SystemExit("Choose an existing, email-verified account.")
        instance.owner_id = uid
        await db.commit()
        print(f"Instance owner assigned to account {uid}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("user_id", type=int)
    asyncio.run(claim(parser.parse_args().user_id))
