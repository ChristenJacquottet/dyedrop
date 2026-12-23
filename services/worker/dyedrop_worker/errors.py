"""Failures a stage can raise. Codes and user messages live in packages/schemas/error-codes.json."""

from __future__ import annotations

from .error_codes import ERROR_CODES


def capture_notice(code: str) -> dict[str, str | None]:
    return {"code": code, **ERROR_CODES[code]}


class StageError(Exception):
    """A capture or processing failure with a code the user interface can explain."""

    def __init__(self, code: str, detail: str = "") -> None:
        if code not in ERROR_CODES or not code.startswith("E_"):
            raise ValueError(f"Unknown error code: {code}")
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail

    @property
    def user_message(self) -> str:
        message = ERROR_CODES[self.code]["message"]
        assert message is not None
        return message

    def report(self) -> dict[str, str | None]:
        return {**capture_notice(self.code), "detail": self.detail}
