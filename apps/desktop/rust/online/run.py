"""Windows and Linux integration check. Run from apps/desktop after tauri:ui."""
import asyncio
from contextlib import contextmanager
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT.parents[1] / "backend"))


def loopback():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    return sock


@contextmanager
def postgres():
    # No compose project, persistent volume or externally supplied database URL.
    password = secrets.token_hex(24)
    container = subprocess.check_output([
        "docker", "run", "--rm", "-d", "--pull=never",
        "--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432",
        "-e", "POSTGRES_PASSWORD", "postgres:16-alpine",
    ], text=True, env=dict(os.environ, POSTGRES_PASSWORD=password)).strip()
    try:
        port = int(subprocess.check_output(
            ["docker", "port", container, "5432/tcp"], text=True
        ).strip().rsplit(":", 1)[1])
        for _ in range(60):
            if subprocess.run(["docker", "exec", container, "pg_isready", "-q",
                               "-h", "127.0.0.1", "-U", "postgres"]).returncode == 0:
                yield f"postgresql+asyncpg://postgres:{password}@127.0.0.1:{port}/postgres"
                return
            time.sleep(.25)
        raise TimeoutError("PostgreSQL")
    finally:
        subprocess.run(["docker", "stop", "-t", "5", container], check=True,
                       stdout=subprocess.DEVNULL)


async def verify_publication_migration(conn):
    from sqlalchemy import text
    from app.publication import migrate_publications

    # A connection-local legacy table shadows the new one until commit.
    await conn.execute(text("""CREATE TEMP TABLE typeclub_articles (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL,
        access_state TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    ) ON COMMIT DROP"""))
    await conn.execute(text("""INSERT INTO typeclub_articles (id,title,content,access_state) VALUES
        (1,'Public','Original','public'), (2,'Link','','link'),
        (3,'Private','Secret','private'), (4,'Blocked','Hidden','blocked')"""))
    await migrate_publications(conn)
    await conn.execute(text("UPDATE typeclub_articles SET title='Edited', content='Later'"))
    await migrate_publications(conn)
    rows = (await conn.execute(text(
        "SELECT published_title,published_content FROM typeclub_articles ORDER BY id"
    ))).all()
    assert rows == [('Public', 'Original'), ('Link', ''), (None, None), (None, None)]


async def run(work, database):
    import uvicorn
    from fastapi import FastAPI

    password = secrets.token_urlsafe(20)
    with loopback() as ws:
        ws_port = ws.getsockname()[1]
    with loopback() as http:
        api_port = http.getsockname()[1]
        os.environ.update(
            DATABASE_URL=database, JWT_SECRET_KEY=secrets.token_hex(32),
            FILE_SYNC_ENABLED="true",
            PROJECT_SYNC_ENABLED="true",
            PARTICIPANT_SYNC_ENABLED="true",
            SERVICE_TOKEN=secrets.token_hex(32), SMTP_HOST="", UPLOADS_DIR="uploads",
            COLLAB_INTERNAL_URL=f"http://127.0.0.1:{ws_port}", DEBUG="false",
        )
        from app.auth import hash_password
        from app.database import engine, async_session
        from app.instance import initialize_instance
        from app.models import Base, User
        from app.routers import articles, auth, file_sync, images, projects, notifications, trash

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await initialize_instance(conn, existing=False)
        async with engine.begin() as conn:
            await verify_publication_migration(conn)
        async with async_session() as db:
            for nickname, email in [("author", "user@example.com"), ("partner", "test@example.com")]:
                db.add(User(nickname=nickname, email=email, email_verified=True,
                            password_hash=hash_password(password)))
            await db.commit()

        api = FastAPI()
        for module in (auth, articles, file_sync, images, projects, notifications, trash):
            api.include_router(module.router)
        server = uvicorn.Server(uvicorn.Config(api, log_level="warning", access_log=False))
        task = asyncio.create_task(server.serve(sockets=[http]))
        env = dict(os.environ, BACKEND_URL=f"http://127.0.0.1:{api_port}", COLLAB_BIND_HOST="127.0.0.1",
                   PORT=str(ws_port), SAVE_DEBOUNCE_MS="150", STORAGE_DIR=str(work / "docs"),
                   TC_TEST_API_PORT=str(api_port), TC_TEST_BUNDLE=str(work / "client.js"))
        subprocess.run(["node", "rust/online/build.mjs"], cwd=ROOT, check=True,
                       env=dict(env, TC_TEST_PASSWORD=password))
        collab = subprocess.Popen(["node", "server.cjs"], cwd=work, env=env)
        try:
            for _ in range(100):
                if collab.poll() is not None:
                    raise RuntimeError("collab-server exited")
                try:
                    with socket.create_connection(("127.0.0.1", ws_port), timeout=.1):
                        break
                except OSError:
                    await asyncio.sleep(.1)
            else:
                raise TimeoutError("collab-server")
            await asyncio.to_thread(subprocess.run, [
                "cargo", "test", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
                "desktop_online_workflow", "--", "--ignored",
            ], cwd=ROOT, env=env, check=True)
        finally:
            collab.terminate()
            collab.wait(timeout=10)
            server.should_exit = True
            await task
            await engine.dispose()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=ROOT / "src-tauri/target") as folder:
        # Keep .env discovery, uploads, CRDT snapshots and the database isolated.
        old = Path.cwd()
        try:
            os.chdir(folder)
            with postgres() as database:
                asyncio.run(run(Path(folder), database))
        finally:
            os.chdir(old)
