"""Disposable providers for the self-host PostgreSQL integration test."""
import secrets
import time
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa


def exercise(client, owner, password, uid):
    root = "/api/identity"
    ldap = dict(endpoint="ldaps://directory.example.com", password=password)
    assert client.patch(root+"/provider/ldap", headers=owner, json=dict(ldap, endpoint="ldap://example.com")).status_code == 422
    assert client.patch(root+"/provider/ldap", headers=owner, json=ldap).status_code == 204
    mapping = dict(subject="test@example.com", password=password)
    assert client.patch(root+"/link/ldap/1", headers=owner, json=mapping).status_code == 403
    assert client.patch(root+f"/link/ldap/{uid}", headers=owner, json=mapping).status_code == 204
    data = dict(identifier="test@example.com", password=secrets.token_hex(18))
    with patch("app.routers.identity.bind", return_value=False):
        assert client.post(root+"/ldap", json=data).status_code == 401
    with patch("app.routers.identity.bind", return_value=True):
        token = client.post(root+"/ldap", json=data).json()["access_token"]
    headers = {"Authorization": "Bearer " + token}
    assert client.get("/api/auth/me", headers=headers).json()["id"] == uid
    assert client.get(root, headers=headers).status_code == 403
    assert "identities" not in client.get("/api/instance").json()
    issuer = "https://id.example.com"
    provider = dict(endpoint=issuer, client_id="club", secret=secrets.token_hex(20), password=password)
    assert client.patch(root+"/provider/oidc", headers=owner, json=provider).status_code == 204
    assert provider["secret"] not in client.get(root, headers=owner).text
    assert client.patch(root+f"/link/oidc/{uid}", headers=owner,
                        json=dict(subject="local-subject", password=password)).status_code == 204
    signing = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = jwt.algorithms.RSAAlgorithm.to_jwk(signing.public_key(), as_dict=True)
    metadata = dict(issuer=issuer, token_endpoint=issuer+"/token", authorization_endpoint=issuer+"/authorize",
                    jwks_uri=issuer+"/jwks")
    claims = dict(iss=issuer, sub="local-subject", aud="club", exp=int(time.time())+90, iat=int(time.time()))

    def mock(request):
        if request.url.path == "/token":
            assert b"code_verifier=" in request.content
            return httpx.Response(200, json=dict(id_token=jwt.encode(claims, signing, algorithm="RS256", headers={"kid":"one"})))
        if request.url.path == "/jwks":
            return httpx.Response(200, json=dict(keys=[dict(public, kid="one")]))
        return httpx.Response(200, json=metadata)

    original = httpx.AsyncClient
    transport = httpx.MockTransport(mock)
    with patch("httpx.AsyncClient", side_effect=lambda **kw: original(transport=transport, **kw)):
        start = client.get(root+"/start", follow_redirects=False)
        params = parse_qs(urlsplit(start.headers["location"]).query)
        assert params["code_challenge_method"] == ["S256"]
        result = dict(state=params["state"][0], code=secrets.token_hex(10))
        assert client.post(root+"/complete", json=dict(result, state="wrong")).status_code == 401
        claims["nonce"] = "wrong"
        assert client.post(root+"/complete", json=result).status_code == 401
        claims["nonce"] = params["nonce"][0]
        claims["sub"] = "unlinked"
        assert client.post(root+"/complete", json=result).status_code == 401
        claims["sub"] = "local-subject"
        token = client.post(root+"/complete", json=result).json()["access_token"]
        assert client.get("/api/auth/me", headers={"Authorization":"Bearer "+token}).json()["id"] == uid
        assert client.post(root+"/complete", json=result).status_code == 401
    for kind in ("ldap", "oidc"):
        assert client.patch(root+"/provider/"+kind, headers=owner, json=dict(password=password, endpoint="")).status_code == 204
    assert client.get("/api/instance").json()["providers"] == []
