"""Exercise both /assets/ locations with local Docker and a disposable Nginx."""
import gzip
import re
import subprocess
from http.client import HTTPConnection
from pathlib import Path


def docker(*args, data=None):
    return subprocess.check_output(["docker", *args], input=data).decode().strip()


def run():
    base = Path(__file__).resolve().parents[1]
    servers = []
    for host, path in [("prod", "nginx/type-club.conf"), ("selfhost", "selfhost/nginx.conf")]:
        block = re.search(r"location /assets/ \{[^}]*\}", (base / path).read_text(encoding="utf8")).group()
        servers.append(f"server {{ listen 80; server_name {host}; root /usr/share/nginx/html; {block} }}")
    container = docker("run", "--rm", "-d", "-p", "127.0.0.1::80", "nginx:alpine", "sleep", "120")
    try:
        docker("exec", "-i", container, "sh", "-c", "cat >/etc/nginx/conf.d/default.conf",
               data="\n".join(servers).encode())
        sample = b"/* bundled asset */\n" * 1000
        docker("exec", "-i", container, "sh", "-ec", """
            mkdir -p /usr/share/nginx/html/assets /usr/share/nginx/type-club/assets
            cd /usr/share/nginx/html/assets
            cat >app.js
            cp app.js app.css
            cp app.js icon.svg
            cp app.js photo.png
            echo ok >tiny.js
            cp * /usr/share/nginx/type-club/assets/
            nginx -t
            nginx
        """, data=sample)
        port = int(docker("port", container, "80/tcp").split(":")[-1])
        for host in ("prod", "selfhost"):
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            for name in ("app.js", "app.css", "icon.svg", "photo.png", "tiny.js"):
                for encoding in ("gzip", "identity"):
                    conn.request("GET", "/assets/" + name, headers={"Host": host, "Accept-Encoding": encoding})
                    response = conn.getresponse()
                    body = response.read()
                    assert response.status == 200
                    compress = encoding == "gzip" and name not in ("photo.png", "tiny.js")
                    assert response.getheader("Content-Encoding") == ("gzip" if compress else None)
                    if compress:
                        assert "Accept-Encoding" in response.getheader("Vary", "")
                        assert len(body) < len(sample)
                        body = gzip.decompress(body)
                    assert body == (b"ok\n" if name == "tiny.js" else sample)
                    if host == "prod":
                        assert "immutable" in response.getheader("Cache-Control", "")
            conn.close()
            print(host, "assets passed")
    finally:
        docker("stop", "-t", "1", container)


if __name__ == "__main__":
    run()
