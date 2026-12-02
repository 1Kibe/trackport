"""Prévias do Ouvir: um áudio temporário, fora da biblioteca, só de opções que o servidor já mostrou."""

from trackport.preview import errors
from trackport.preview.errors import PreviewError
from trackport.preview.manager import (
    MAX_BYTES,
    MAX_SECONDS,
    ByteRange,
    PreviewFile,
    Previews,
    RangeNotSatisfiable,
    byte_range,
    range_headers,
)

__all__ = [
    "MAX_BYTES",
    "MAX_SECONDS",
    "ByteRange",
    "PreviewError",
    "PreviewFile",
    "Previews",
    "RangeNotSatisfiable",
    "byte_range",
    "errors",
    "range_headers",
]
