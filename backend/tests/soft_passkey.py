"""A passkey made in memory, for testing sign-up and sign-in without a browser."""

from __future__ import annotations

import json
import os
from hashlib import sha256
from typing import Any

import cbor2
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from webauthn.helpers import base64url_to_bytes
from webauthn.helpers import bytes_to_base64url as b64

_PRESENT, _VERIFIED, _HAS_KEY = 0x01, 0x04, 0x40


class SoftPasskey:
    """Answers the server's options as a phone with Face ID would."""

    def __init__(self, origin: str = "http://test", verified: bool = True) -> None:
        self.origin = origin
        self.verified = verified
        self.id = os.urandom(16)
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.user_handle: str | None = None
        self.uses = 0

    def _client_data(self, kind: str, challenge: str) -> bytes:
        return json.dumps({"type": kind, "challenge": challenge, "origin": self.origin}).encode()

    def _auth_data(self, rp_id: str, extra_flags: int = 0) -> bytes:
        flags = _PRESENT | (_VERIFIED if self.verified else 0) | extra_flags
        return sha256(rp_id.encode()).digest() + bytes([flags]) + self.uses.to_bytes(4, "big")

    def make(self, options: dict[str, Any]) -> dict[str, Any]:
        """navigator.credentials.create()"""
        self.user_handle = options["user"]["id"]
        public = self.key.public_key().public_numbers()
        cose = cbor2.dumps({1: 2, 3: -7, -1: 1, -2: public.x.to_bytes(32, "big"),
                            -3: public.y.to_bytes(32, "big")})
        data = (self._auth_data(options["rp"]["id"], _HAS_KEY) + bytes(16)
                + len(self.id).to_bytes(2, "big") + self.id + cose)
        return {
            "id": b64(self.id), "rawId": b64(self.id), "type": "public-key",
            "clientExtensionResults": {},
            "response": {
                "clientDataJSON": b64(self._client_data("webauthn.create", options["challenge"])),
                "attestationObject": b64(
                    cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": data})),
            },
        }

    def use(self, options: dict[str, Any]) -> dict[str, Any]:
        """navigator.credentials.get()"""
        self.uses += 1
        client = self._client_data("webauthn.get", options["challenge"])
        data = self._auth_data(options["rpId"])
        signature = self.key.sign(data + sha256(client).digest(), ec.ECDSA(hashes.SHA256()))
        return {
            "id": b64(self.id), "rawId": b64(self.id), "type": "public-key",
            "clientExtensionResults": {},
            "response": {
                "clientDataJSON": b64(client), "authenticatorData": b64(data),
                "signature": b64(signature), "userHandle": self.user_handle,
            },
        }


def challenge_of(options: dict[str, Any]) -> bytes:
    return base64url_to_bytes(options["challenge"])
