"""Cross-platform filesystem paths for the Lunaria MediaGrab backend."""
from __future__ import annotations
import os
import shutil
import sys
from pathlib import Path

APP_NAME = "Lunaria MediaGrab"
VERSION = "1.3.0"
BASE_DIR = Path(__file__).resolve().parent.parent
VENDOR_DIR = Path(os.environ["LUNARIA_VENDOR"])
BIN_DIR = BASE_DIR / "bin"
STATIC_DIR = BASE_DIR / "static"

if getattr(sys, "frozen", False):
    resource_root = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent)).resolve()
    BASE_DIR = resource_root
    app_support = Path.home() / "Library" / "Application Support" / "Lunaria"
    default_data = app_support / "MediaGrab" / "data"
    default_downloads = Path.home() / "Music" / "Lunaria"
else:
    default_data = BASE_DIR / "data"
    default_downloads = BASE_DIR / "downloads"


def _env_path(name: str, default: Path) -> Path:
    raw = os.environ.get(name)
    return Path(raw).expanduser().resolve() if raw else default

DATA_DIR = _env_path("MEDIAGRAB_DATA_DIR", default_data)
DOWNLOADS_DIR = _env_path("MEDIAGRAB_DOWNLOAD_DIR", default_downloads)
THUMBS_DIR = DATA_DIR / "thumbs"
LIBRARY_FILE = DATA_DIR / "library.json"
LOG_FILE = DATA_DIR / "mediagrab.log"
if str(VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(VENDOR_DIR))


def find_ffmpeg() -> Path:
    bundled = os.environ.get("LUNARIA_FFMPEG")
    if bundled:
        return Path(bundled).resolve(strict=True)
    candidates = [BIN_DIR / "ffmpeg", BIN_DIR / "ffmpeg.exe"]
    found = shutil.which("ffmpeg")
    if found:
        candidates.append(Path(found))
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return Path("ffmpeg")

FFMPEG_PATH = find_ffmpeg()
