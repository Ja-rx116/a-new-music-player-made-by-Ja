"""Analysis, download, and local-library logic for MediaGrab."""

from __future__ import annotations

import collections
import html as html_lib
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from server import paths as P

import yt_dlp
from yt_dlp.networking import Request
from yt_dlp.utils import DownloadCancelled

log = logging.getLogger("mediagrab.engine")

DESKTOP_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)
MOBILE_HEADERS = {
    "User-Agent": MOBILE_UA,
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
    "Referer": "https://www.douyin.com/",
}
BILI_HEADERS = {
    "User-Agent": DESKTOP_UA,
    "Accept": "application/json,text/plain,*/*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
    "Referer": "https://www.bilibili.com/",
}
THUMB_HEADERS = {"User-Agent": DESKTOP_UA, "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"}

AUDIO_EXTS = {
    ".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg", ".oga", ".opus", ".wma", ".aiff", ".aif",
}
VIDEO_EXTS = {
    ".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".flv", ".ts", ".m3u8", ".mpg", ".mpeg",
}
DIRECT_MEDIA_EXTS = AUDIO_EXTS | VIDEO_EXTS

IMAGE_EXT_BY_TYPE = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
}
IMAGE_TYPES_BY_EXT = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "gif": "image/gif",
    "avif": "image/avif",
}

MAX_URLS_PER_ANALYZE = 12
MAX_RESULTS_PER_ANALYZE = 48
MAX_BILI_PAGES = 24
MAX_PLAYLIST_ITEMS = 8
MAX_CONCURRENT_DOWNLOADS = 2
MAX_JOB_HISTORY = 80
CANDIDATE_TTL = 2 * 60 * 60
TEMP_PREFIX = "mg_tmp_"

STREAMABLE_EXTS = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".ts": "video/mp2t",
}

MUSIC_PLATFORMS = {"netease", "qqmusic", "kuwo", "kugou"}
PLATFORM_LABELS = {
    "bilibili": "哔哩哔哩",
    "douyin": "抖音",
    "netease": "网易云音乐",
    "qqmusic": "QQ音乐",
    "kuwo": "酷我音乐",
    "kugou": "酷狗音乐",
    "channels": "微信视频号",
    "direct": "直链媒体",
    "generic": "其他公开网页",
}


class EngineError(Exception):
    """An error whose message is safe and helpful to show in the UI."""

    def __init__(self, message: str, detail: str | None = None):
        super().__init__(message)
        self.user_message = message
        self.detail = detail


class QuietYdlLogger:
    """Forward yt-dlp's internal chatter to the application log at debug level."""

    def debug(self, message: str) -> None:
        log.debug("yt-dlp: %s", message)

    def warning(self, message: str) -> None:
        log.debug("yt-dlp warning: %s", message)

    def error(self, message: str) -> None:
        log.debug("yt-dlp error: %s", message)


def _now() -> int:
    return int(time.time())


def _host_matches(host: str, suffix: str) -> bool:
    host = (host or "").lower().rstrip(".")
    suffix = suffix.lower()
    return host == suffix or host.endswith("." + suffix)


def _clean_url(raw: str) -> str:
    url = raw.strip().strip("<>\"'")
    url = url.replace("&amp;", "&")
    url = url.lstrip("([{（【《")
    brackets = {")": "(", "]": "[", "}": "{", "）": "（", "】": "【", "》": "《"}
    trailing = ".,;:!?，。；：！？、”’"
    while url:
        last = url[-1]
        if last in trailing:
            url = url[:-1]
            continue
        if last in brackets and url.count(brackets[last]) < url.count(last):
            url = url[:-1]
            continue
        break
    return url


_FULL_URL_RE = re.compile(r"https?://[^\s<>\"'\u3000]+", re.I)
_BARE_URL_RE = re.compile(
    r"(?i)(?<![\w@.-])("
    r"(?:[a-z0-9-]+\.)*(?:douyin\.com|iesdouyin\.com|bilibili\.com|b23\.tv|bili2233\.cn|"
    r"music\.163\.com|y\.qq\.com|kuwo\.cn|kugou\.com)(?:/[^\s<>\"'\u3000]*)?)"
)


def extract_urls(text: str) -> list[str]:
    """Extract unique HTTP(S) URLs from links, share text, or a pasted blob."""

    raw = text or ""
    full_matches = list(_FULL_URL_RE.finditer(raw))
    found: list[tuple[int, str]] = []
    occupied_spans = [(m.start(), m.end()) for m in full_matches]
    for match in full_matches:
        cleaned = _clean_url(match.group(0))
        if cleaned:
            found.append((match.start(), cleaned))
    for match in _BARE_URL_RE.finditer(raw):
        if any(start <= match.start() < end for start, end in occupied_spans):
            continue
        cleaned = _clean_url(match.group(1))
        if cleaned:
            found.append((match.start(), "https://" + cleaned))
    found.sort(key=lambda pair: pair[0])
    unique: list[str] = []
    seen: set[str] = set()
    for _, url in found:
        if url not in seen:
            seen.add(url)
            unique.append(url)
    return unique


def detect_platform(url: str) -> tuple[str, str]:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower().rstrip(".")
    path = parts.path or ""
    ext = Path(path).suffix.lower()

    if ext in DIRECT_MEDIA_EXTS:
        return "direct", PLATFORM_LABELS["direct"]
    if _host_matches(host, "bilibili.com") or host in {"b23.tv", "bili2233.cn"}:
        return "bilibili", PLATFORM_LABELS["bilibili"]
    if _host_matches(host, "douyin.com") or _host_matches(host, "iesdouyin.com"):
        return "douyin", PLATFORM_LABELS["douyin"]
    if _host_matches(host, "music.163.com"):
        return "netease", PLATFORM_LABELS["netease"]
    if host in {"y.qq.com", "i.y.qq.com", "music.qq.com"} or _host_matches(host, "y.qq.com"):
        return "qqmusic", PLATFORM_LABELS["qqmusic"]
    if _host_matches(host, "kuwo.cn"):
        return "kuwo", PLATFORM_LABELS["kuwo"]
    if _host_matches(host, "kugou.com"):
        return "kugou", PLATFORM_LABELS["kugou"]
    if host in {"channels.weixin.qq.com", "finder.video.qq.com"}:
        return "channels", PLATFORM_LABELS["channels"]
    return "generic", PLATFORM_LABELS["generic"]


def _info_artist(info: dict) -> str:
    for key in ("uploader", "channel", "creator", "artist", "album_artist"):
        value = info.get(key)
        if isinstance(value, (list, tuple)):
            value = ", ".join(str(part) for part in value if part)
        if value:
            return str(value)
    return ""


def _info_media_kind(info: dict) -> str:
    formats = [f for f in (info.get("formats") or []) if isinstance(f, dict)]
    has_video = False
    has_audio = False
    for fmt in formats:
        if fmt.get("vcodec") not in (None, "none"):
            has_video = True
        if fmt.get("acodec") not in (None, "none"):
            has_audio = True
    if not formats:
        if info.get("vcodec") not in (None, "none"):
            has_video = True
        if info.get("acodec") not in (None, "none"):
            has_audio = True
    ext = "." + str(info.get("ext") or "").lower().lstrip(".")
    if has_video:
        return "video"
    if has_audio:
        return "audio"
    if ext in AUDIO_EXTS:
        return "audio"
    return "video"


def _media_modes(kind: str) -> list[str]:
    return ["mp4", "mp3"] if kind == "video" else ["mp3"]


def _thumbnail_from_info(info: dict) -> str | None:
    thumb = info.get("thumbnail")
    if isinstance(thumb, str) and thumb.startswith(("http://", "https://", "//")):
        return thumb
    thumbnails = info.get("thumbnails") or []
    if isinstance(thumbnails, list):
        for candidate in reversed(thumbnails):
            if not isinstance(candidate, dict):
                continue
            url = candidate.get("url")
            if isinstance(url, str) and url.startswith(("http://", "https://", "//")):
                return url
    return None


def _clean_filename(value: str, max_chars: int = 78) -> str:
    name = str(value or "").strip()
    name = re.sub(r"[\x00-\x1f\x7f]", " ", name)
    name = re.sub(r'[<>:"/\\|?*]', " ", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    if not name:
        name = "未命名媒体"
    reserved = {
        "CON", "PRN", "AUX", "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
    if name.upper() in reserved:
        name = "媒体_" + name
    if len(name) > max_chars:
        name = name[:max_chars].rstrip(" .")
    return name or "未命名媒体"


def _unique_path(directory: Path, stem: str, ext: str) -> Path:
    ext = ext.lstrip(".").lower()
    stem = _clean_filename(stem)
    candidate = directory / f"{stem}.{ext}"
    counter = 2
    while candidate.exists():
        candidate = directory / f"{stem} ({counter}).{ext}"
        counter += 1
    return candidate


def _safe_thumb_name(name: str | None) -> str | None:
    if not name:
        return None
    if not re.fullmatch(r"[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp|gif|avif)", name):
        return None
    return name


def _normalise_thumb_bytes(data: bytes, content_type: str) -> tuple[bytes, str] | None:
    if not data:
        return None
    mime = (content_type or "").split(";")[0].strip().lower()
    ext = IMAGE_EXT_BY_TYPE.get(mime)
    if ext is None:
        if data.startswith(b"\xff\xd8\xff"):
            ext = "jpg"
        elif data.startswith(b"\x89PNG\r\n\x1a\n"):
            ext = "png"
        elif data.startswith((b"GIF87a", b"GIF89a")):
            ext = "gif"
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            ext = "webp"
        elif b"ftypavif" in data[:32] or b"ftypavis" in data[:32]:
            ext = "avif"
        else:
            return None
    if mime and not mime.startswith("image/"):
        return None
    return data, ext


def _format_duration(seconds: float | None) -> str:
    if seconds is None:
        return ""
    try:
        total = int(round(float(seconds)))
    except (TypeError, ValueError):
        return ""
    if total < 0:
        return ""
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes}:{secs:02d}"


def _user_error_message(exc: BaseException, platform: str | None = None) -> str:
    if isinstance(exc, EngineError):
        return exc.user_message
    raw = str(exc).strip()
    low = raw.lower()
    music_hint = (
        "该曲目需要登录、会员权限或已下架，无法取得公开音频。"
        "MediaGrab 不绕过 VIP、付费或 DRM 限制；可改用公开试听、你已购买的可下载文件，或粘贴音频直链。"
    )
    if any(token in low for token in (
        "login required", "please login", "sign in", "signin", "cookies", "fresh cookies",
        "membership", "premium", "vip", "paywall", "purchase", "付费", "会员",
    )):
        if platform in MUSIC_PLATFORMS:
            return music_hint
        return (
            "该内容需要登录、验证或相应权限才能访问。MediaGrab 仅处理公开可访问的内容，"
            "请改用公开链接，或下载你已获授权的文件。"
        )
    if "unsupported url" in low:
        if platform == "kugou":
            return "酷狗网页暂未找到可公开访问的音频地址（未集成会员绕过）。可以粘贴公开的 MP3 直链。"
        return (
            "暂不支持自动解析这个链接。目前支持 B站、抖音、公开音乐页面、"
            "MP3/MP4 直链和其他公开网页。"
        )
    if "unsupported" in low and platform == "kugou":
        return "酷狗网页暂未找到可公开访问的音频地址（未集成会员绕过）。可以粘贴公开的 MP3 直链。"
    if any(token in low for token in (
        "video unavailable", "not available", "has been removed", "removed by", "deleted",
        "does not exist", "404", "not found", "不存在", "已下架", "已删除", "不可见",
    )):
        return "内容不存在、已下架或当前不可用。"
    if any(token in low for token in ("403", "forbidden", "access denied")):
        return "来源拒绝访问（403），可能需要登录、区域权限或存在防盗链限制。"
    if "412" in low or "risk control" in low or "风控" in low:
        return "来源触发了访问验证（412），请稍后重试或改用公开直链。"
    if any(token in low for token in ("timed out", "timeout", "read operation timed out")):
        return "请求超时。请检查网络连接或代理设置后重试。"
    if any(token in low for token in (
        "getaddrinfo", "name or service not known", "failed to resolve", "connection refused",
        "connection reset", "network is unreachable", "proxy", "ssl", "certificate",
    )):
        return "网络连接失败。请检查网络、代理设置或稍后重试。"
    if "ffmpeg" in low or "ffprobe" in low:
        return "媒体处理失败：转码组件不可用，或源文件的音视频格式不受支持。"
    if any(token in low for token in ("no video formats", "requested format is not available")):
        return "没有找到可下载的音视频格式。"
    if any(token in low for token in (
        "errno 22", "invalid argument", "unable to open for writing",
        "filename too long", "path too long",
        "the filename, directory name, or volume label syntax is incorrect",
    )):
        return "无法写入文件：目标路径过长，或文件名包含系统不支持的字符。请缩短下载目录或文件名后重试。"
    if "private" in low:
        return "这是私有内容，无法公开下载。"
    if "age" in low and ("confirm" in low or "restricted" in low):
        return "该内容有年龄或身份验证限制，MediaGrab 不绕过此类限制。"
    cleaned = re.sub(r"\s+", " ", raw) or exc.__class__.__name__
    cleaned = re.sub(r"^ERROR:\s*", "", cleaned)
    if len(cleaned) > 240:
        cleaned = cleaned[:237] + "…"
    return cleaned


class Network:
    """Small fetch helper built on yt-dlp's networking (including SOCKS support)."""

    def __init__(self) -> None:
        self._local = threading.local()

    def _ydl(self) -> yt_dlp.YoutubeDL:
        ydl = getattr(self._local, "ydl", None)
        if ydl is None:
            ydl = yt_dlp.YoutubeDL({
                "quiet": True,
                "no_warnings": True,
                "noprogress": True,
                "socket_timeout": 30,
                "cachedir": False,
            })
            self._local.ydl = ydl
        return ydl

    def fetch(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        timeout: float = 30,
        max_bytes: int = 8 * 1024 * 1024,
        method: str = "GET",
    ) -> tuple[bytes, str, str]:
        request_headers = {"User-Agent": DESKTOP_UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7"}
        if headers:
            request_headers.update(headers)
        request = Request(
            url,
            headers=request_headers,
            method=method,
            extensions={"timeout": timeout},
        )
        with self._ydl().urlopen(request) as response:
            body = response.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise ValueError("响应内容过大")
            content_type = response.headers.get("Content-Type") or ""
            return body, str(getattr(response, "url", url) or url), content_type

    def fetch_json(self, url: str, *, headers: dict[str, str] | None = None, timeout: float = 30) -> dict:
        body, _, _ = self.fetch(url, headers=headers, timeout=timeout, max_bytes=4 * 1024 * 1024)
        try:
            return json.loads(body.decode("utf-8", "replace"))
        except json.JSONDecodeError as exc:
            raise EngineError("来源返回了无法识别的数据。", detail=str(exc)) from exc


def _decode_html(body: bytes, content_type: str = "") -> str:
    match = re.search(r"charset=([\w-]+)", content_type, re.I)
    if match:
        try:
            return body.decode(match.group(1))
        except (LookupError, UnicodeDecodeError):
            pass
    for encoding in ("utf-8", "gb18030"):
        try:
            return body.decode(encoding)
        except UnicodeDecodeError:
            continue
    return body.decode("utf-8", "replace")


def _extract_json_assignment(html: str, marker: str) -> dict | None:
    """Extract the complete JSON object assigned after a JS marker, braces included."""

    index = html.find(marker)
    if index < 0:
        return None
    payload_start = html.find("{", index + len(marker))
    if payload_start < 0:
        return None
    depth = 0
    in_string = False
    quote = ""
    escaped = False
    for pos in range(payload_start, len(html)):
        char = html[pos]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                in_string = False
            continue
        if char in ('"', "'"):
            in_string = True
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(html[payload_start:pos + 1])
                except json.JSONDecodeError:
                    return None
    return None


class Engine:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.queue_cond = threading.Condition(self.lock)
        self.candidates: dict[str, dict] = {}
        self.jobs: dict[str, dict] = {}
        self.queue: collections.deque[str] = collections.deque()
        self._stop = False
        self.network = Network()
        self.workers: list[threading.Thread] = []
        self.library_items: list[dict] = []

        self._ensure_directories()
        self._cleanup_temp_files()
        self._load_library()
        self._cleanup_orphan_thumbs()

        for index in range(MAX_CONCURRENT_DOWNLOADS):
            worker = threading.Thread(
                target=self._worker_loop,
                name=f"mediagrab-download-{index + 1}",
                daemon=True,
            )
            worker.start()
            self.workers.append(worker)

    # ------------------------------------------------------------------ setup
    def _ensure_directories(self) -> None:
        for directory in (P.DATA_DIR, P.DOWNLOADS_DIR, P.THUMBS_DIR):
            directory.mkdir(parents=True, exist_ok=True)

    def _cleanup_temp_files(self) -> None:
        for path in P.DOWNLOADS_DIR.glob(f"{TEMP_PREFIX}*"):
            try:
                if path.is_file():
                    path.unlink()
            except OSError:
                log.warning("Could not clean temporary file %s", path)

    def _load_library(self) -> None:
        items: list[dict] = []
        if P.LIBRARY_FILE.exists():
            try:
                raw = json.loads(P.LIBRARY_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("items"), list):
                    items = [item for item in raw["items"] if isinstance(item, dict)]
                elif isinstance(raw, list):
                    items = [item for item in raw if isinstance(item, dict)]
            except (OSError, json.JSONDecodeError):
                log.exception("Could not read library state; starting with a directory scan")
        files = {
            path.name: path
            for path in P.DOWNLOADS_DIR.iterdir()
            if path.is_file()
            and path.suffix.lower() in DIRECT_MEDIA_EXTS
            and not path.name.startswith(TEMP_PREFIX)
        }
        kept: list[dict] = []
        seen: set[str] = set()
        for item in items:
            filename = item.get("filename")
            if filename in files and filename not in seen:
                if "id" not in item:
                    item["id"] = "fl_" + uuid.uuid4().hex[:12]
                kept.append(item)
                seen.add(filename)
        for filename, path in files.items():
            if filename in seen:
                continue
            kind = path.suffix.lower().lstrip(".")
            stat = path.stat()
            kept.append({
                "id": "fl_" + uuid.uuid4().hex[:12],
                "title": _clean_filename(path.stem),
                "filename": filename,
                "format": kind,
                "size": stat.st_size,
                "duration": None,
                "platform": "local",
                "platform_label": "本地文件",
                "author": "",
                "source_url": "",
                "created_at": int(stat.st_mtime),
                "thumb": None,
            })
        with self.lock:
            self.library_items = kept
        self._persist_library()

    def _cleanup_orphan_thumbs(self) -> None:
        referenced = {item.get("thumb") for item in self.library_items if item.get("thumb")}
        for path in P.THUMBS_DIR.iterdir():
            if not path.is_file() or path.name in referenced:
                continue
            # A candidate thumbnail whose analysis result was lost in a restart.
            try:
                path.unlink()
            except OSError:
                pass

    def _persist_library(self) -> None:
        with self.lock:
            payload = {"version": 1, "items": list(self.library_items)}
        try:
            temp = P.LIBRARY_FILE.with_suffix(".json.tmp")
            temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(temp, P.LIBRARY_FILE)
        except OSError:
            log.exception("Could not persist library state")

    # --------------------------------------------------------------- helpers
    def _save_thumb_bytes(self, thumb_id: str, data: bytes, ext: str) -> str:
        P.THUMBS_DIR.mkdir(parents=True, exist_ok=True)
        filename = f"{thumb_id}.{ext}"
        (P.THUMBS_DIR / filename).write_bytes(data)
        return filename

    def _fetch_thumb(
        self,
        url: str | None,
        *,
        headers: dict[str, str] | None = None,
        max_bytes: int = 8 * 1024 * 1024,
    ) -> tuple[bytes, str] | None:
        if not url or os.environ.get("LUNARIA_NO_THUMBNAILS")=="1":
            return None
        if url.startswith("//"):
            url = "https:" + url
        request_headers = dict(THUMB_HEADERS)
        if headers:
            request_headers.update(headers)
        try:
            body, _, content_type = self.network.fetch(
                url,
                headers=request_headers,
                timeout=18,
                max_bytes=max_bytes,
            )
            return _normalise_thumb_bytes(body, content_type)
        except Exception as exc:  # Artwork is optional; never fail an analysis over it.
            log.debug("Thumbnail fetch failed for %s: %s", url, exc)
            return None

    def _public_candidate(self, candidate: dict) -> dict:
        return {
            "id": candidate["id"],
            "title": candidate["title"],
            "author": candidate.get("author") or "",
            "duration": candidate.get("duration"),
            "platform": candidate["platform"],
            "platform_label": candidate["platform_label"],
            "source_url": candidate.get("display_url") or candidate.get("download_url"),
            "thumbnail_url": (
                f"/api/thumb/{candidate['thumb']}" if candidate.get("thumb") else None
            ),
            "media_kind": candidate.get("media_kind", "video"),
            "modes": list(candidate.get("modes") or []),
            "default_mode": candidate.get("default_mode"),
            "group_title": candidate.get("group_title"),
            "part_label": candidate.get("part_label"),
        }

    def _public_job(self, job: dict) -> dict:
        return {
            "id": job["id"],
            "title": job["title"],
            "author": job.get("author") or "",
            "platform": job.get("platform") or "",
            "platform_label": job.get("platform_label") or "",
            "duration": job.get("duration"),
            "mode": job.get("mode"),
            "status": job.get("status"),
            "phase": job.get("phase") or "",
            "progress": round(float(job.get("progress") or 0), 1),
            "downloaded_bytes": job.get("downloaded_bytes"),
            "total_bytes": job.get("total_bytes"),
            "speed": job.get("speed"),
            "eta": job.get("eta"),
            "error": job.get("error"),
            "message": job.get("message"),
            "file_id": job.get("file_id"),
            "filename": job.get("filename"),
            "size": job.get("size"),
            "thumbnail_url": f"/api/thumb/{job['thumb']}" if job.get("thumb") else None,
            "cancel_requested": bool(job.get("cancel_event") and job["cancel_event"].is_set()),
            "created_at": job.get("created_at"),
            "started_at": job.get("started_at"),
            "finished_at": job.get("finished_at"),
        }

    def _new_candidate(
        self,
        *,
        download_url: str,
        display_url: str | None,
        platform: str,
        platform_label: str,
        title: str,
        author: str = "",
        duration: float | None = None,
        thumb_data: tuple[bytes, str] | None = None,
        thumb_url: str | None = None,
        thumbnail_headers: dict[str, str] | None = None,
        media_kind: str = "video",
        modes: list[str] | None = None,
        default_mode: str | None = None,
        file_stem: str | None = None,
        group_title: str | None = None,
        part_label: str | None = None,
        download_headers: dict[str, str] | None = None,
        playlist_index: int | None = None,
    ) -> dict:
        candidate_id = uuid.uuid4().hex[:12]
        modes = modes or _media_modes(media_kind)
        if default_mode not in modes:
            default_mode = modes[0]
        if thumb_data is None and thumb_url:
            thumb_data = self._fetch_thumb(thumb_url, headers=thumbnail_headers)
        thumb = None
        if thumb_data:
            data, ext = thumb_data
            try:
                thumb = self._save_thumb_bytes(candidate_id, data, ext)
            except OSError:
                log.exception("Could not save thumbnail")
        candidate = {
            "id": candidate_id,
            "title": (title or "未命名媒体").strip(),
            "author": (author or "").strip(),
            "duration": duration,
            "platform": platform,
            "platform_label": platform_label,
            "download_url": download_url,
            "display_url": display_url or download_url,
            "thumb": thumb,
            "media_kind": media_kind,
            "modes": modes,
            "default_mode": default_mode,
            "file_stem": file_stem or title or "未命名媒体",
            "group_title": group_title,
            "part_label": part_label,
            "download_headers": dict(download_headers or {}),
            "playlist_index": playlist_index,
            "created_at": time.time(),
        }
        with self.lock:
            self.candidates[candidate_id] = candidate
            self._prune_candidates_locked()
        return self._public_candidate(candidate)

    def _prune_candidates_locked(self) -> None:
        cutoff = time.time() - CANDIDATE_TTL
        expired = [
            cid for cid, candidate in self.candidates.items()
            if candidate.get("created_at", 0) < cutoff
        ]
        for cid in expired:
            self.candidates.pop(cid, None)
        if len(self.candidates) > 400:
            overflow = len(self.candidates) - 400
            for cid in list(self.candidates)[:overflow]:
                self.candidates.pop(cid, None)

    # -------------------------------------------------------------- analysis
    def analyze(self, text: str) -> dict:
        urls = extract_urls(text)
        warnings: list[str] = []
        errors: list[dict] = []
        if not urls:
            raise EngineError("没有识别到链接。请粘贴完整的 http(s) 链接，或包含短链的分享文案。")
        if len(urls) > MAX_URLS_PER_ANALYZE:
            warnings.append(f"一次最多解析 {MAX_URLS_PER_ANALYZE} 个链接，已忽略后面的 {len(urls) - MAX_URLS_PER_ANALYZE} 个。")
            urls = urls[:MAX_URLS_PER_ANALYZE]

        items: list[dict] = []
        with ThreadPoolExecutor(max_workers=min(3, len(urls)), thread_name_prefix="mediagrab-analyze") as pool:
            futures = [(url, pool.submit(self._analyze_one, url)) for url in urls]
            for url, future in futures:
                try:
                    found, local_warnings = future.result()
                    items.extend(found)
                    warnings.extend(local_warnings)
                except Exception as exc:
                    if isinstance(exc, EngineError):
                        log.info("Analysis declined for %s: %s", url, exc.user_message)
                    else:
                        log.warning("Analysis failed for %s: %s", url, exc, exc_info=True)
                    platform, _ = detect_platform(url)
                    errors.append({"url": url, "message": _user_error_message(exc, platform)})

        if len(items) > MAX_RESULTS_PER_ANALYZE:
            warnings.append(f"一次最多展示 {MAX_RESULTS_PER_ANALYZE} 个结果，其余结果已省略。")
            items = items[:MAX_RESULTS_PER_ANALYZE]
        return {"items": items, "warnings": warnings, "errors": errors}

    def _analyze_one(self, url: str) -> tuple[list[dict], list[str]]:
        platform, label = detect_platform(url)
        if platform == "channels":
            raise EngineError(
                "微信视频号需要借助微信客户端本机代理与证书拦截才能取得媒体地址，"
                "本工具未内置这一流程。如你已获授权，可粘贴导出后的公开 MP4 直链。"
            )
        if platform == "direct":
            return [self._analyze_direct(url, platform, label)], []
        if platform == "bilibili":
            result = self._analyze_bilibili(url, label)
            if result is not None:
                items, warnings = result
                return items, warnings
            # bangumi, live, or a short link that did not reveal a BV id:
            # let yt-dlp's own public extractors try.
            return self._analyze_generic(url, platform, label)
        if platform == "douyin":
            return self._analyze_douyin(url, label)
        return self._analyze_generic(url, platform, label)

    def _analyze_direct(self, url: str, platform: str, label: str) -> dict:
        parts = urlsplit(url)
        filename = unquote(Path(parts.path).name)
        title = Path(filename).stem if filename else (parts.hostname or "媒体文件")
        ext = Path(parts.path).suffix.lower()
        kind = "audio" if ext in AUDIO_EXTS else "video"
        return self._new_candidate(
            download_url=url,
            display_url=url,
            platform=platform,
            platform_label=label,
            title=title,
            author=parts.hostname or "",
            media_kind=kind,
            modes=_media_modes(kind),
            default_mode="mp3" if kind == "audio" else "mp4",
            file_stem=title,
        )

    def _analyze_bilibili(self, url: str, label: str) -> tuple[list[dict], list[str]] | None:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        search_text = parts.path + "?" + parts.query
        bvid_match = re.search(r"(BV[0-9A-Za-z]{10})", search_text, re.I)
        aid_match = re.search(r"/av(\d+)", search_text, re.I)
        short_host = host in {"b23.tv", "bili2233.cn"}
        if not bvid_match and not aid_match and short_host:
            try:
                body, final_url, content_type = self.network.fetch(
                    url, headers=BILI_HEADERS, timeout=25, max_bytes=2_500_000
                )
                final_parts = urlsplit(final_url)
                search_text = final_parts.path + "?" + final_parts.query
                bvid_match = re.search(r"(BV[0-9A-Za-z]{10})", search_text, re.I)
                aid_match = re.search(r"/av(\d+)", search_text, re.I)
                if not bvid_match and not aid_match:
                    page_text = _decode_html(body, content_type)
                    bvid_match = re.search(r"(BV[0-9A-Za-z]{10})", page_text, re.I)
                    aid_match = re.search(r"/av(\d+)", page_text, re.I)
            except Exception as exc:
                log.info("Bilibili short link resolution failed: %s", exc)
                return None
        if not bvid_match and not aid_match:
            return None

        if bvid_match:
            bvid = "BV" + bvid_match.group(1)[2:]
            api_url = f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}"
        else:
            aid = aid_match.group(1)
            api_url = f"https://api.bilibili.com/x/web-interface/view?aid={aid}"
        data = self.network.fetch_json(api_url, headers=BILI_HEADERS)
        if data.get("code") != 0:
            message = str(data.get("message") or "未知错误")
            lower = message.lower()
            if "不可见" in message or "隐私" in message or "not found" in lower or "-404" in str(data.get("code")):
                raise EngineError("这个 B站视频不存在、已删除或当前不可见。", detail=message)
            raise EngineError(f"B站解析失败：{message}", detail=json.dumps(data, ensure_ascii=False)[:500])

        info = data.get("data") or {}
        bvid = info.get("bvid") or (bvid_match.group(1) if bvid_match else "")
        title = html_lib.unescape(str(info.get("title") or "B站视频"))
        owner = info.get("owner") or {}
        author = html_lib.unescape(str(owner.get("name") or ""))
        pages = info.get("pages") or []
        if not pages:
            raise EngineError("这个 B站视频没有可用的分P信息。")
        total_pages = len(pages)
        requested_p: int | None = None
        raw_p = parse_qs(parts.query).get("p", [None])[0]
        if raw_p and str(raw_p).isdigit():
            requested_p = int(raw_p)
            if requested_p < 1 or requested_p > total_pages:
                raise EngineError(f"分P参数超出范围：这个视频共有 {total_pages} P。")

        warnings: list[str] = []
        if requested_p:
            selected_pages = [page for page in pages if page.get("page") == requested_p]
            if not selected_pages:
                selected_pages = [pages[requested_p - 1]]
        else:
            selected_pages = pages[:MAX_BILI_PAGES]
            if total_pages > MAX_BILI_PAGES:
                warnings.append(
                    f"这个 B站视频共有 {total_pages} P，这里只列出前 {MAX_BILI_PAGES} P；"
                    "其余分P可在原链接后加 ?p=序号 单独解析。"
                )

        multi = total_pages > 1
        group_title = title if multi else None
        thumb_url = info.get("pic")
        if isinstance(thumb_url, str) and thumb_url.startswith("//"):
            thumb_url = "https:" + thumb_url
        if isinstance(thumb_url, str) and thumb_url.startswith("http://"):
            thumb_url = "https://" + thumb_url[len("http://"):]
        thumb_data = self._fetch_thumb(thumb_url, headers={"Referer": "https://www.bilibili.com/"})

        items: list[dict] = []
        for page in selected_pages:
            page_number = int(page.get("page") or 1)
            part = html_lib.unescape(str(page.get("part") or "")).strip()
            if multi:
                page_title = part or f"第 {page_number} P"
                file_stem = f"{title} - P{page_number}" + (f" {part}" if part else "")
            else:
                page_title = title
                file_stem = title
            page_url = f"https://www.bilibili.com/video/{bvid}?p={page_number}"
            items.append(self._new_candidate(
                download_url=page_url,
                display_url=page_url,
                platform="bilibili",
                platform_label=label,
                title=page_title,
                author=author,
                duration=page.get("duration") or info.get("duration"),
                thumb_data=thumb_data,
                media_kind="video",
                modes=["mp4", "mp3"],
                default_mode="mp4",
                file_stem=file_stem,
                group_title=group_title,
                part_label=f"P{page_number}" if multi else None,
                playlist_index=None,
            ))
        return items, warnings

    @staticmethod
    def _douyin_id_from(value: str) -> str | None:
        for pattern in (
            r"/share/video/(\d{8,})",
            r"/video/(\d{8,})",
            r"/note/(\d{8,})",
            r"[?&](?:aweme_id|modal_id)=(\d{8,})",
        ):
            match = re.search(pattern, value)
            if match:
                return match.group(1)
        return None

    def _analyze_douyin(self, url: str, label: str) -> tuple[list[dict], list[str]]:
        try:
            body, final_url, content_type = self.network.fetch(
                url, headers=MOBILE_HEADERS, timeout=30, max_bytes=4_000_000
            )
        except Exception as exc:
            raise EngineError("抖音页面请求失败，请稍后重试或检查网络。", detail=str(exc)) from exc

        aweme_id = self._douyin_id_from(final_url) or self._douyin_id_from(url)
        page_text = _decode_html(body, content_type)
        if not aweme_id:
            aweme_id = self._douyin_id_from(page_text[:1_000_000])
        if not aweme_id:
            if any(token in final_url for token in ("/user/", "/collection/", "/search/")):
                raise EngineError("目前只支持单条抖音视频链接，用户主页、合集和搜索页暂不支持。")
            raise EngineError("没有从链接中识别出抖音视频 ID。请尝试粘贴该视频的分享链接。")

        share_html = page_text
        if "_ROUTER_DATA" not in share_html:
            share_url = f"https://www.iesdouyin.com/share/video/{aweme_id}/"
            try:
                body, _, content_type = self.network.fetch(
                    share_url, headers=MOBILE_HEADERS, timeout=30, max_bytes=4_000_000
                )
                share_html = _decode_html(body, content_type)
            except Exception as exc:
                raise EngineError("抖音视频页面加载失败，请稍后重试。", detail=str(exc)) from exc

        data = _extract_json_assignment(share_html, "window._ROUTER_DATA")
        if not isinstance(data, dict):
            raise EngineError("抖音分享页结构发生变化或触发了验证，暂时无法解析。")
        loader = data.get("loaderData") or {}
        page_data = None
        for value in loader.values():
            if isinstance(value, dict) and isinstance(value.get("videoInfoRes"), dict):
                page_data = value
                break
        info_res = (page_data or {}).get("videoInfoRes") or {}
        item_list = info_res.get("item_list") or []
        if not item_list:
            raise EngineError("这个抖音作品不存在、已删除，或需要登录/验证后才能查看。")
        item = item_list[0]
        video = item.get("video")
        if not isinstance(video, dict):
            raise EngineError("这个抖音作品可能是图文或直播，目前只支持视频作品。")

        urls: list[tuple[int, str]] = []
        main_play = ((video.get("play_addr") or {}).get("url_list") or [])
        for raw_url in main_play:
            if isinstance(raw_url, str):
                urls.append((0, raw_url))
        for rate in video.get("bit_rate") or []:
            if not isinstance(rate, dict):
                continue
            score = int(rate.get("bit_rate") or 0)
            play = rate.get("play_addr") or {}
            for raw_url in play.get("url_list") or []:
                if isinstance(raw_url, str):
                    urls.append((score, raw_url))
        if not urls:
            raise EngineError("抖音页面没有提供可用的视频播放地址。")
        best_score, download_url = max(urls, key=lambda pair: pair[0])
        if download_url.startswith("//"):
            download_url = "https:" + download_url
        log.debug("Douyin source quality score: %s", best_score)

        title = html_lib.unescape(str(item.get("desc") or f"抖音视频 {aweme_id}")).strip()
        author_info = item.get("author") or {}
        author = html_lib.unescape(str(author_info.get("nickname") or "")).strip()
        raw_duration = video.get("duration")
        try:
            duration = float(raw_duration) / 1000.0 if raw_duration is not None else None
        except (TypeError, ValueError):
            duration = None

        cover_url = None
        for key in ("cover", "origin_cover"):
            cover = video.get(key) or {}
            cover_list = cover.get("url_list") or []
            if cover_list:
                cover_url = cover_list[0]
                break
        thumb_data = self._fetch_thumb(cover_url, headers={"Referer": "https://www.douyin.com/"})
        candidate = self._new_candidate(
            download_url=download_url,
            display_url=f"https://www.douyin.com/video/{aweme_id}",
            platform="douyin",
            platform_label=label,
            title=title,
            author=author,
            duration=duration,
            thumb_data=thumb_data,
            media_kind="video",
            modes=["mp4", "mp3"],
            default_mode="mp4",
            file_stem=title,
            download_headers=MOBILE_HEADERS,
        )
        return [candidate], []

    def _analyze_generic(self, url: str, platform: str, label: str) -> tuple[list[dict], list[str]]:
        options = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "skip_download": True,
            "noplaylist": True,
            "playlistend": MAX_PLAYLIST_ITEMS,
            "geo_bypass": False,
            "cachedir": False,
            "socket_timeout": 12,
            "retries": 2,
            "extractor_retries": 0,
            "fragment_retries": 2,
            "logger": QuietYdlLogger(),
        }
        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                info = ydl.extract_info(url, download=False)
        except Exception as exc:
            log.warning("yt-dlp analysis failed for %s: %s", url, exc)
            raise EngineError(_user_error_message(exc, platform), detail=str(exc)) from exc
        if not isinstance(info, dict):
            raise EngineError("来源没有返回可识别的媒体信息。")

        warnings: list[str] = []
        entries = [entry for entry in (info.get("entries") or []) if isinstance(entry, dict)]
        is_playlist = bool(entries) or info.get("_type") in {"playlist", "multi_video"}
        if is_playlist:
            if not entries:
                raise EngineError("这个列表中没有可用的媒体。")
            total = info.get("playlist_count") or len(entries)
            if isinstance(total, int) and total > len(entries):
                warnings.append(f"列表较长，这里只展开前 {len(entries)} 项。")
            group_title = str(info.get("title") or "播放列表").strip()
            items = []
            for index, entry in enumerate(entries[:MAX_PLAYLIST_ITEMS], start=1):
                entry_url = entry.get("webpage_url") or entry.get("original_url")
                playlist_index = None
                download_url = url
                display_url = entry_url or url
                if entry_url:
                    download_url = entry_url
                else:
                    playlist_index = int(entry.get("playlist_index") or index)
                item = self._candidate_from_info(
                    entry,
                    fallback_info=info,
                    download_url=download_url,
                    display_url=display_url,
                    platform=platform,
                    platform_label=label,
                    group_title=group_title,
                    file_stem=None,
                    playlist_index=playlist_index,
                    fallback_title=f"第 {index} 项",
                )
                items.append(item)
            return items, warnings

        item = self._candidate_from_info(
            info,
            fallback_info=info,
            download_url=url,
            display_url=info.get("webpage_url") or url,
            platform=platform,
            platform_label=label,
        )
        return [item], []

    def _candidate_from_info(
        self,
        info: dict,
        *,
        fallback_info: dict,
        download_url: str,
        display_url: str,
        platform: str,
        platform_label: str,
        group_title: str | None = None,
        file_stem: str | None = None,
        playlist_index: int | None = None,
        fallback_title: str | None = None,
    ) -> dict:
        title = (
            info.get("title")
            or info.get("track")
            or fallback_info.get("title")
            or fallback_title
            or "未命名媒体"
        )
        title = html_lib.unescape(str(title)).strip()
        author = _info_artist(info) or _info_artist(fallback_info)
        kind = _info_media_kind(info)
        thumbnail_url = _thumbnail_from_info(info) or _thumbnail_from_info(fallback_info)
        host = urlsplit(display_url).hostname or urlsplit(download_url).hostname or ""
        thumb_headers = {"Referer": f"https://{host}/"} if host else None
        stem = file_stem or (f"{group_title} - {title}" if group_title else title)
        return self._new_candidate(
            download_url=download_url,
            display_url=display_url,
            platform=platform,
            platform_label=platform_label,
            title=title,
            author=author,
            duration=info.get("duration") if info.get("duration") is not None else fallback_info.get("duration"),
            thumb_url=thumbnail_url,
            thumbnail_headers=thumb_headers,
            media_kind=kind,
            modes=_media_modes(kind),
            default_mode="mp3" if kind == "audio" else "mp4",
            file_stem=stem,
            group_title=group_title,
            playlist_index=playlist_index,
        )

    # -------------------------------------------------------------- downloads
    def create_jobs(self, requests: list[dict], confirmed: bool) -> list[dict]:
        if confirmed is not True:
            raise EngineError("需要先确认你拥有下载权限，并同意不下载付费、会员或 DRM 内容。")
        if not isinstance(requests, list) or not requests:
            raise EngineError("没有选择要下载的项目。")
        if len(requests) > 50:
            raise EngineError("一次最多加入 50 个下载任务。")
        built: list[tuple[dict, str]] = []
        with self.lock:
            for request in requests:
                if not isinstance(request, dict):
                    raise EngineError("下载请求格式不正确。")
                candidate_id = str(request.get("candidate_id") or "")
                mode = str(request.get("mode") or "")
                candidate = self.candidates.get(candidate_id)
                if not candidate:
                    raise EngineError("解析结果已过期，请重新解析链接后再下载。")
                if time.time() - float(candidate.get("created_at") or 0) > CANDIDATE_TTL:
                    self.candidates.pop(candidate_id, None)
                    raise EngineError("解析结果已过期，请重新解析链接后再下载。")
                if mode not in (candidate.get("modes") or []):
                    raise EngineError("所选输出格式不适用于这个媒体，请重新选择。")
                built.append((candidate, mode))

            job_ids: list[str] = []
            for candidate, mode in built:
                job_id = uuid.uuid4().hex
                now = _now()
                job = {
                    "id": job_id,
                    "title": candidate["title"],
                    "author": candidate.get("author") or "",
                    "duration": candidate.get("duration"),
                    "platform": candidate["platform"],
                    "platform_label": candidate["platform_label"],
                    "source_url": candidate.get("display_url") or candidate.get("download_url"),
                    "mode": mode,
                    "download_url": candidate["download_url"],
                    "download_headers": dict(candidate.get("download_headers") or {}),
                    "playlist_index": candidate.get("playlist_index"),
                    "file_stem": candidate.get("file_stem") or candidate["title"],
                    "thumb": candidate.get("thumb"),
                    "status": "queued",
                    "phase": "排队中",
                    "progress": 0.0,
                    "downloaded_bytes": None,
                    "total_bytes": None,
                    "speed": None,
                    "eta": None,
                    "error": None,
                    "message": "等待空闲下载位",
                    "file_id": None,
                    "filename": None,
                    "size": None,
                    "created_at": now,
                    "started_at": None,
                    "finished_at": None,
                    "updated_at": time.time(),
                    "cancel_event": threading.Event(),
                    "_seen_downloads": [],
                    "_total_downloads": 1,
                }
                self.jobs[job_id] = job
                self.queue.append(job_id)
                job_ids.append(job_id)
            self._prune_job_history_locked()
            self.queue_cond.notify_all()
            return [self._public_job(self.jobs[job_id]) for job_id in job_ids]

    def _prune_job_history_locked(self) -> None:
        finished = [
            job for job in self.jobs.values()
            if job.get("status") in {"completed", "failed", "canceled"}
        ]
        if len(finished) <= MAX_JOB_HISTORY:
            return
        finished.sort(key=lambda job: job.get("finished_at") or job.get("created_at") or 0)
        for job in finished[: len(finished) - MAX_JOB_HISTORY]:
            self.jobs.pop(job["id"], None)

    def cancel_job(self, job_id: str) -> dict:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                raise EngineError("找不到这个下载任务。")
            status = job.get("status")
            if status in {"completed", "failed", "canceled"}:
                raise EngineError("任务已经结束，无法取消。")
            job["cancel_event"].set()
            if status == "queued":
                job["status"] = "canceled"
                job["phase"] = "已取消"
                job["message"] = "已从队列移除"
                job["finished_at"] = _now()
                job["updated_at"] = time.time()
            else:
                job["phase"] = "取消中…"
                job["message"] = "正在停止下载并清理临时文件"
                job["updated_at"] = time.time()
            self.queue_cond.notify_all()
            return self._public_job(job)

    def clear_finished_jobs(self) -> int:
        with self.lock:
            removable = [
                job_id for job_id, job in self.jobs.items()
                if job.get("status") in {"completed", "failed", "canceled"}
            ]
            for job_id in removable:
                self.jobs.pop(job_id, None)
            return len(removable)

    def state(self) -> dict:
        with self.lock:
            jobs = list(self.jobs.values())
            active = [job for job in jobs if job.get("status") in {"downloading", "processing"}]
            queued = [job for job in jobs if job.get("status") == "queued"]
            finished = [job for job in jobs if job.get("status") in {"completed", "failed", "canceled"}]
            active.sort(key=lambda job: job.get("created_at") or 0)
            queued.sort(key=lambda job: job.get("created_at") or 0)
            finished.sort(key=lambda job: job.get("finished_at") or job.get("created_at") or 0, reverse=True)
            selected = active + queued + finished[:30]
            return {
                "jobs": [self._public_job(job) for job in selected],
                "active": len(active),
                "queued": len(queued),
                "library_count": len(self.library_items),
                "version": P.VERSION,
            }

    def library_payload(self) -> dict:
        with self.lock:
            items = sorted(
                self.library_items,
                key=lambda item: item.get("created_at") or 0,
                reverse=True,
            )
            public = []
            total_size = 0
            audio_count = 0
            video_count = 0
            for item in items:
                total_size += int(item.get("size") or 0)
                if str(item.get("format") or "").lower() == "mp3":
                    audio_count += 1
                else:
                    video_count += 1
                public.append({
                    "id": item["id"],
                    "title": item.get("title") or "未命名媒体",
                    "filename": item.get("filename") or "",
                    "format": item.get("format") or "",
                    "size": int(item.get("size") or 0),
                    "duration": item.get("duration"),
                    "platform": item.get("platform") or "",
                    "platform_label": item.get("platform_label") or "",
                    "author": item.get("author") or "",
                    "source_url": item.get("source_url") or "",
                    "created_at": item.get("created_at"),
                    "thumbnail_url": f"/api/thumb/{item['thumb']}" if item.get("thumb") else None,
                    "media_url": f"/api/media/{item['id']}",
                    "download_url": f"/api/media/{item['id']}?download=1",
                })
            return {
                "items": public,
                "count": len(public),
                "total_size": total_size,
                "audio_count": audio_count,
                "video_count": video_count,
            }

    def library_item(self, item_id: str) -> dict | None:
        with self.lock:
            for item in self.library_items:
                if item.get("id") == item_id:
                    return dict(item)
        return None

    def delete_library_item(self, item_id: str) -> bool:
        with self.lock:
            item = next((entry for entry in self.library_items if entry.get("id") == item_id), None)
            if not item:
                return False
            filename = Path(str(item.get("filename") or "")).name
            path = P.DOWNLOADS_DIR / filename
            try:
                if path.is_file():
                    path.unlink()
            except OSError as exc:
                raise EngineError(f"删除文件失败：{exc}") from exc
            self.library_items = [entry for entry in self.library_items if entry.get("id") != item_id]
            thumb = item.get("thumb")
            if thumb:
                still_used = any(entry.get("thumb") == thumb for entry in self.library_items)
                if not still_used:
                    try:
                        (P.THUMBS_DIR / Path(str(thumb)).name).unlink(missing_ok=True)
                    except OSError:
                        pass
        self._persist_library()
        return True

    def reveal_item(self, item_id: str | None = None) -> None:
        target = P.DOWNLOADS_DIR
        if item_id:
            item = self.library_item(item_id)
            if not item:
                raise EngineError("找不到这个文件。")
            target = P.DOWNLOADS_DIR / Path(str(item.get("filename") or "")).name
        self._reveal_path(target)

    def _reveal_path(self, target: Path) -> None:
        target = target.resolve()
        try:
            if os.name == "nt":
                if target.is_dir():
                    os.startfile(str(target))  # type: ignore[attr-defined]
                else:
                    subprocess.Popen(["explorer", f"/select,{target}"])
            elif sys_platform() == "darwin":
                args = ["open", "-R", str(target)] if target.is_file() else ["open", str(target)]
                subprocess.Popen(args)
            else:
                directory = target if target.is_dir() else target.parent
                subprocess.Popen(["xdg-open", str(directory)])
        except Exception as exc:
            raise EngineError(f"无法打开文件夹：{exc}") from exc

    # ------------------------------------------------------------- worker flow
    def _worker_loop(self) -> None:
        while True:
            with self.queue_cond:
                while not self.queue and not self._stop:
                    self.queue_cond.wait(timeout=0.5)
                if self._stop:
                    return
                job_id = self.queue.popleft()
                job = self.jobs.get(job_id)
                if not job:
                    continue
                if job["cancel_event"].is_set() or job.get("status") != "queued":
                    if job.get("status") == "queued":
                        job["status"] = "canceled"
                        job["phase"] = "已取消"
                        job["finished_at"] = _now()
                    continue
                job["status"] = "downloading"
                job["phase"] = "准备下载"
                job["message"] = "正在连接来源"
                job["started_at"] = _now()
                job["updated_at"] = time.time()
            try:
                self._run_job(job_id)
            except Exception as exc:  # Defensive: keep the worker alive.
                log.exception("Unhandled job error for %s", job_id)
                self._mark_job_failed(job_id, _user_error_message(exc), str(exc))

    def _set_job(self, job_id: str, **fields) -> None:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                return
            job.update(fields)
            job["updated_at"] = time.time()

    def _mark_job_failed(self, job_id: str, message: str, detail: str | None = None) -> None:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                return
            if job["cancel_event"].is_set():
                job.update({
                    "status": "canceled",
                    "phase": "已取消",
                    "message": "已取消，临时文件已清理",
                    "finished_at": _now(),
                    "updated_at": time.time(),
                })
                return
            job.update({
                "status": "failed",
                "phase": "下载失败",
                "error": message,
                "message": "可以重新解析链接后再试",
                "finished_at": _now(),
                "updated_at": time.time(),
            })
        if detail:
            log.warning("Job %s failed: %s", job_id, detail)

    def _mark_job_canceled(self, job_id: str) -> None:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                return
            job.update({
                "status": "canceled",
                "phase": "已取消",
                "message": "已取消，临时文件已清理",
                "finished_at": _now(),
                "updated_at": time.time(),
            })

    def _job_prefix(self, job_id: str) -> str:
        return f"{TEMP_PREFIX}{job_id[:10]}_"

    def _cleanup_job_files(self, job_id: str) -> None:
        prefix = self._job_prefix(job_id)
        for path in P.DOWNLOADS_DIR.glob(prefix + "*"):
            try:
                if path.is_file():
                    path.unlink()
            except OSError:
                log.warning("Could not remove temporary download %s", path)

    def _run_job(self, job_id: str) -> None:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                return
            download_url = job["download_url"]
            download_headers = dict(job.get("download_headers") or {})
            mode = job["mode"]
            playlist_index = job.get("playlist_index")
            title = job["title"]
            platform = job.get("platform") or ""
            platform_label = job.get("platform_label") or ""
            file_stem = job.get("file_stem") or title
            author = job.get("author") or ""
            duration = job.get("duration")
            thumb = job.get("thumb")
            cancel_event = job["cancel_event"]

        prefix = self._job_prefix(job_id)
        # Keep the temporary name short and fully under our control. yt-dlp's
        # title/id for redirected media URLs can contain an entire query string
        # (several hundred characters), which pushes Windows past MAX_PATH.
        # The human-readable title is applied later in _finalise_file().
        outtmpl = str(P.DOWNLOADS_DIR / f"{prefix}.%(ext)s")

        def progress_hook(payload: dict) -> None:
            if cancel_event.is_set():
                raise DownloadCancelled("用户取消")
            status = payload.get("status")
            if status not in {"downloading", "finished"}:
                return
            info_dict = payload.get("info_dict") or {}
            filename = os.path.basename(str(payload.get("filename") or ""))
            with self.lock:
                current = self.jobs.get(job_id)
                if not current:
                    return
                requested = info_dict.get("requested_downloads") or []
                if isinstance(requested, list) and requested:
                    current["_total_downloads"] = max(1, min(len(requested), 8))
                if filename and filename not in current["_seen_downloads"]:
                    current["_seen_downloads"].append(filename)
                if len(current["_seen_downloads"]) > current["_total_downloads"]:
                    current["_total_downloads"] = min(8, len(current["_seen_downloads"]))
                total_expected = int(current.get("_total_downloads") or 1)
                stage = max(0, min(len(current["_seen_downloads"]) - 1, total_expected - 1))
                downloaded = payload.get("downloaded_bytes")
                total = payload.get("total_bytes") or payload.get("total_bytes_estimate")
                if total and downloaded:
                    local = min(1.0, max(0.0, float(downloaded) / float(total)))
                elif status == "finished":
                    local = 1.0
                else:
                    local = 0.0
                overall = ((stage + local) / max(1, total_expected)) * 100.0
                current.update({
                    "status": "downloading",
                    "phase": f"下载中 · {stage + 1}/{total_expected}" if total_expected > 1 else "下载中",
                    "progress": min(100.0, max(0.0, overall)),
                    "downloaded_bytes": downloaded,
                    "total_bytes": total,
                    "speed": payload.get("speed") if status == "downloading" else None,
                    "eta": payload.get("eta") if status == "downloading" else None,
                    "message": "正在从来源获取媒体",
                    "updated_at": time.time(),
                })
                if status == "finished":
                    current["progress"] = min(100.0, ((stage + 1) / max(1, total_expected)) * 100.0)

        def pp_hook(payload: dict) -> None:
            if cancel_event.is_set():
                raise DownloadCancelled("用户取消")
            if payload.get("status") != "started":
                return
            name = str(payload.get("postprocessor") or payload.get("name") or "")
            labels = {
                "ExtractAudio": "转换为 MP3",
                "FFmpegExtractAudio": "转换为 MP3",
                "Merger": "合并音视频为 MP4",
                "FFmpegMerger": "合并音视频为 MP4",
                "VideoRemuxer": "封装为 MP4",
                "FFmpegVideoRemuxer": "封装为 MP4",
                "Metadata": "写入媒体信息",
                "FFmpegMetadata": "写入媒体信息",
                "MoveFiles": "整理文件",
            }
            phase = labels.get(name, "处理媒体")
            with self.lock:
                current = self.jobs.get(job_id)
                if not current:
                    return
                current.update({
                    "status": "processing",
                    "phase": phase,
                    "progress": max(float(current.get("progress") or 0), 99.0),
                    "speed": None,
                    "eta": None,
                    "message": "正在处理媒体文件",
                    "updated_at": time.time(),
                })

        options: dict = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "noplaylist": True,
            "outtmpl": outtmpl,
            "windowsfilenames": True,
            "restrictfilenames": False,
            "ffmpeg_location": str(P.FFMPEG_PATH),
            "progress_hooks": [progress_hook],
            "postprocessor_hooks": [pp_hook],
            "socket_timeout": 30,
            "retries": 3,
            "fragment_retries": 3,
            "extractor_retries": 0,
            "continuedl": True,
            "overwrites": False,
            "nopart": False,
            "updatetime": False,
            "geo_bypass": False,
            "cachedir": False,
            "http_headers": download_headers,
            "logger": QuietYdlLogger(),
        }
        if playlist_index:
            options["noplaylist"] = False
            options["playlist_items"] = str(playlist_index)
        if mode == "mp3":
            options["format"] = "bestaudio/best"
            options["postprocessors"] = [{
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "0",
            }]
        else:
            options["format"] = (
                "bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/"
                "bv*[vcodec^=avc1]+ba/"
                "b[ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/"
                "bv*+ba/b"
            )
            options["merge_output_format"] = "mp4"
            options["postprocessors"] = [{
                "key": "FFmpegVideoRemuxer",
                "preferedformat": "mp4",
            }]

        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                ydl.extract_info(download_url, download=True)
        except DownloadCancelled:
            self._cleanup_job_files(job_id)
            self._mark_job_canceled(job_id)
            return
        except Exception as exc:
            log.warning("Download failed for job %s (%s): %s", job_id, platform, exc, exc_info=True)
            self._cleanup_job_files(job_id)
            self._mark_job_failed(job_id, _user_error_message(exc, platform), str(exc))
            return

        if cancel_event.is_set():
            self._cleanup_job_files(job_id)
            self._mark_job_canceled(job_id)
            return

        self._set_job(job_id, status="processing", phase="整理文件", progress=100.0, speed=None, eta=None)
        try:
            final = self._finalise_file(job_id, mode)
        except Exception as exc:
            log.warning("Finalising job %s failed: %s", job_id, exc, exc_info=True)
            self._cleanup_job_files(job_id)
            self._mark_job_failed(job_id, _user_error_message(exc, platform), str(exc))
            return

        if cancel_event.is_set():
            try:
                final.unlink(missing_ok=True)
            except OSError:
                pass
            self._cleanup_job_files(job_id)
            self._mark_job_canceled(job_id)
            return

        self._cleanup_job_files(job_id)
        try:
            library_item = self._register_library_item(
                job_id=job_id,
                path=final,
                title=title,
                mode=mode,
                platform=platform,
                platform_label=platform_label,
                author=author,
                duration=duration,
                thumb=thumb,
            )
        except Exception as exc:
            log.exception("Registering downloaded file failed")
            self._mark_job_failed(job_id, "文件已保存但写入媒体库失败，请重新扫描或重启应用。", str(exc))
            return

        self._set_job(
            job_id,
            status="completed",
            phase="已完成",
            progress=100.0,
            message="已保存到媒体库",
            speed=None,
            eta=None,
            file_id=library_item["id"],
            filename=library_item["filename"],
            size=library_item["size"],
            finished_at=_now(),
        )

    def _finalise_file(self, job_id: str, mode: str) -> Path:
        prefix = self._job_prefix(job_id)
        ext = "mp3" if mode == "mp3" else "mp4"
        matches = [
            path for path in P.DOWNLOADS_DIR.glob(f"{prefix}*.{ext}")
            if path.is_file() and not path.name.endswith(".part")
        ]
        if not matches:
            all_left = [p.name for p in P.DOWNLOADS_DIR.glob(prefix + "*") if p.is_file()]
            log.warning("Expected .%s output for job %s, found: %s", ext, job_id, all_left)
            raise EngineError(f"下载完成但没有生成 {ext.upper()} 文件。")
        source = max(matches, key=lambda path: path.stat().st_mtime)
        with self.lock:
            job = self.jobs.get(job_id) or {}
            stem = job.get("file_stem") or job.get("title") or "未命名媒体"
        destination = _unique_path(P.DOWNLOADS_DIR, stem, ext)
        os.replace(source, destination)
        return destination

    def _register_library_item(
        self,
        *,
        job_id: str,
        path: Path,
        title: str,
        mode: str,
        platform: str,
        platform_label: str,
        author: str,
        duration: float | None,
        thumb: str | None,
    ) -> dict:
        item_id = "fl_" + uuid.uuid4().hex[:12]
        new_thumb = None
        if thumb:
            source_thumb = P.THUMBS_DIR / Path(str(thumb)).name
            if source_thumb.is_file():
                ext = source_thumb.suffix.lstrip(".").lower()
                if ext in IMAGE_TYPES_BY_EXT:
                    new_thumb = f"{item_id}.{ext}"
                    try:
                        shutil.copyfile(source_thumb, P.THUMBS_DIR / new_thumb)
                    except OSError:
                        log.exception("Could not copy thumbnail for library item")
                        new_thumb = None
        stat = path.stat()
        item = {
            "id": item_id,
            "title": title,
            "filename": path.name,
            "format": mode,
            "size": stat.st_size,
            "duration": duration,
            "platform": platform,
            "platform_label": platform_label,
            "author": author,
            "source_url": (self.jobs.get(job_id) or {}).get("source_url") or "",
            "created_at": _now(),
            "thumb": new_thumb,
        }
        with self.lock:
            self.library_items.append(item)
        self._persist_library()
        return item

    def shutdown(self) -> None:
        with self.queue_cond:
            self._stop = True
            for job in self.jobs.values():
                if job.get("status") in {"queued", "downloading", "processing"}:
                    job["cancel_event"].set()
            self.queue_cond.notify_all()


def sys_platform() -> str:
    import sys
    return sys.platform
