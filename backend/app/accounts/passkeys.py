"""Passkeys: the only place that talks to the WebAuthn library.

A passkey lives on the person's phone, computer or password manager. The
server asks it to sign a random challenge and checks the signature against
the public key it kept at sign-up. Challenges work once, for five minutes.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Any

from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.cose import COSEAlgorithmIdentifier
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.accounts.models import Passkey
from app.config import settings

_ALGORITHMS = [
    COSEAlgorithmIdentifier.ECDSA_SHA_256,
    COSEAlgorithmIdentifier.RSASSA_PKCS1_v1_5_SHA_256,
]
_LASTS = 5 * 60
_MOST_WAITING = 1000


class PasskeyRefused(Exception):
    """The passkey's answer didn't check out."""


@dataclass
class Waiting:
    """What a challenge was made for, so it can't be used for anything else."""

    purpose: str  # "sign-up", "sign-in" or "add"
    expires: float
    name: str = ""
    code_hash: str | None = None
    user_handle: bytes | None = None
    person_id: str | None = None


_waiting: dict[bytes, Waiting] = {}


def _remember(challenge: bytes, waiting: Waiting) -> None:
    now = time.monotonic()
    for old in [c for c, w in _waiting.items() if w.expires < now]:
        del _waiting[old]
    while len(_waiting) >= _MOST_WAITING:
        del _waiting[next(iter(_waiting))]
    _waiting[challenge] = waiting


def take_challenge(credential: dict[str, Any], purpose: str) -> tuple[bytes, Waiting]:
    """The challenge a passkey answered. It's gone after this, whatever happens next."""
    try:
        client = json.loads(base64url_to_bytes(credential["response"]["clientDataJSON"]))
        challenge = base64url_to_bytes(client["challenge"])
    except (KeyError, TypeError, ValueError) as exc:
        raise PasskeyRefused("unreadable answer") from exc
    waiting = _waiting.pop(challenge, None)
    if waiting is None or waiting.expires < time.monotonic() or waiting.purpose != purpose:
        raise PasskeyRefused("unknown challenge")
    return challenge, waiting


def new_passkey_options(
    purpose: str, *, name: str, user_handle: bytes, existing: list[bytes] | None = None,
    code_hash: str | None = None, person_id: str | None = None,
) -> dict[str, Any]:
    """What the browser needs to make a passkey."""
    options = generate_registration_options(
        rp_id=settings.public_host, rp_name="Pots", user_name=name, user_display_name=name,
        user_id=user_handle, supported_pub_key_algs=_ALGORITHMS,
        authenticator_selection=AuthenticatorSelectionCriteria(
            # Kept on the device with the person's name, so signing in needs no typing.
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=i) for i in existing or []],
    )
    _remember(options.challenge, Waiting(
        purpose, time.monotonic() + _LASTS, name=name, code_hash=code_hash,
        user_handle=user_handle, person_id=person_id))
    return json.loads(options_to_json(options))


def check_new_passkey(credential: dict[str, Any], challenge: bytes, label: str) -> Passkey:
    """A passkey to keep, without its person yet."""
    try:
        made = verify_registration_response(
            credential=credential, expected_challenge=challenge,
            expected_rp_id=settings.public_host, expected_origin=settings.public_origin,
            require_user_verification=True, supported_pub_key_algs=_ALGORITHMS)
    except (WebAuthnException, ValueError, KeyError, TypeError) as exc:
        raise PasskeyRefused(type(exc).__name__) from exc
    return Passkey(credential_id=made.credential_id, public_key=made.credential_public_key,
                   sign_count=made.sign_count, label=label)


def sign_in_options() -> dict[str, Any]:
    """No list of passkeys: the browser offers the ones it has for this address."""
    options = generate_authentication_options(
        rp_id=settings.public_host, user_verification=UserVerificationRequirement.REQUIRED)
    _remember(options.challenge, Waiting("sign-in", time.monotonic() + _LASTS))
    return json.loads(options_to_json(options))


def credential_id_of(credential: dict[str, Any]) -> bytes:
    try:
        return base64url_to_bytes(credential["rawId"])
    except (KeyError, TypeError, ValueError) as exc:
        raise PasskeyRefused("unreadable answer") from exc


def check_sign_in(
    credential: dict[str, Any], challenge: bytes, passkey: Passkey, user_handle: bytes
) -> int:
    """Check the signature. Returns the passkey's new use count."""
    said = credential["response"].get("userHandle")
    if said is not None and said != bytes_to_base64url(user_handle):
        raise PasskeyRefused("another person's passkey")
    try:
        checked = verify_authentication_response(
            credential=credential, expected_challenge=challenge,
            expected_rp_id=settings.public_host, expected_origin=settings.public_origin,
            credential_public_key=passkey.public_key,
            credential_current_sign_count=passkey.sign_count, require_user_verification=True)
    except (WebAuthnException, ValueError, KeyError, TypeError) as exc:
        raise PasskeyRefused(type(exc).__name__) from exc
    return checked.new_sign_count


def label_for(user_agent: str) -> str:
    """A first name for a passkey, from the browser it was made in."""
    for found, label in (
        ("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android phone"),
        ("Windows", "Windows computer"), ("Macintosh", "Mac"), ("CrOS", "Chromebook"),
        ("Linux", "Linux computer"),
    ):
        if found in user_agent:
            return label
    return "Passkey"
