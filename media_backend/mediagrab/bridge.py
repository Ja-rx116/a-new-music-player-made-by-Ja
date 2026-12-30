"""The embedded private JSON-lines endpoint. The app never binds a TCP port."""
import os, sys, json, subprocess, threading, traceback
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

output, sys.stdout = sys.stdout, sys.stderr
sys.path[:0] = [str(Path(__file__).resolve().parent), os.environ['LUNARIA_VENDOR']]
from server import paths as P
from server.engine import Engine, EngineError
from yt_dlp.version import __version__
import socks, ssl, certifi

def health():
    versions = {}
    for tool in ['ffmpeg', 'ffprobe']:
        exe = P.FFMPEG_PATH.with_name(tool + P.FFMPEG_PATH.suffix)
        line = subprocess.check_output([exe, '-version'], timeout=15).decode(errors='replace').splitlines()[0]
        versions[tool] = line.split(' ')[2]
    if not ssl.create_default_context(cafile=certifi.where()).get_ca_certs():
        raise RuntimeError("缺少 HTTPS 证书")
    return {**versions, 'python': sys.version.split()[0], 'yt_dlp': __version__}

def conversion_check():
    # Only called in an isolated --lunaria-check profile. No network or library access.
    target = P.DOWNLOADS_DIR.parent/'Tracks'/'Lunaria Self Check.mp3'
    ffprobe = P.FFMPEG_PATH.with_name('ffprobe'+P.FFMPEG_PATH.suffix)
    subprocess.run([P.FFMPEG_PATH,'-nostdin','-loglevel','error','-f','lavfi','-i',
                    'anullsrc=channel_layout=stereo:sample_rate=44100','-t','0.5',
                    '-codec:a','libmp3lame',target], check=True,timeout=20)
    codec = subprocess.check_output([ffprobe,'-loglevel','error','-show_entries','stream=codec_name',
                                     '-of','csv=p=0',target],timeout=10).strip()
    if codec != b'mp3': raise ValueError('FFprobe result: '+repr(codec))
    return 'mp3'

engine = Engine()
lock = threading.Lock()
pending = {}
analyzers = ThreadPoolExecutor(3)
control = ThreadPoolExecutor(2)

def run(msg):
    seq, op = msg['id'], msg['op']
    args = msg.get('args') or {}
    try:
        if op == 'health': result = health()
        elif op == 'testConversion': result = conversion_check()
        elif op == 'state': result = engine.state()
        elif op == 'analyze': result = engine.analyze(args['text'][:16000])
        elif op == 'download': result = engine.create_jobs(args['items'], args.get('confirmed'))
        elif op == 'library': result = engine.library_payload()
        elif op == 'cancel': result = engine.cancel_job(args['id'])
        elif op == 'clear': result = engine.clear_finished_jobs()
        else: raise ValueError('未知操作')
        reply = dict(id=seq, result=result)
    except Exception as e:
        if not isinstance(e, EngineError): traceback.print_exc(file=sys.stderr)
        reply = dict(id=seq,error=e.user_message if isinstance(e, EngineError) else str(e))
    with lock:
        pending.pop(seq, None)
        print(json.dumps(reply,ensure_ascii=False),file=output,flush=True)

try:
    for line in sys.stdin:
        msg=json.loads(line)
        if msg['op']=='stop': break
        if msg['op']=='discard':
            with lock:
                for key,work in list(pending.items()):
                    if work.cancel():pending.pop(key)
        elif msg['op']=='analyze':
            with lock: pending[msg['id']]=analyzers.submit(run,msg)
        else: control.submit(run,msg)
finally:
    engine.shutdown()
    analyzers.shutdown(wait=False,cancel_futures=True)
    control.shutdown(wait=False,cancel_futures=True)
