"""Install the optional Python wheels with their licenses, outside the source tree."""
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[1]


def install_dependencies(resources=None):
    target = resources / 'runtime/vendor' if resources else root / '.cache/vendor'
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as temp:
        subprocess.run([
            sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check',
            '--require-hashes', '--no-deps', '--no-compile', '--only-binary=:all:',
            '--target', temp, '-r', str(root / 'requirements.txt')
        ], check=True)
        for name in ('yt_dlp/__init__.py', 'socks.py', 'certifi/cacert.pem'):
            if not (Path(temp) / name).is_file():
                raise RuntimeError('Missing dependency: ' + name)
        shutil.copytree(temp, target, dirs_exist_ok=True, ignore=shutil.ignore_patterns('bin', 'Scripts'))
    if resources:
        notices = resources / 'Notices'
        notices.mkdir(exist_ok=True)
        for name in ('LICENSE', 'THIRD_PARTY_NOTICES.md', 'requirements.txt'):
            shutil.copyfile(root / name, notices / name)
    print('Installed optional dependencies in', target)


if __name__ == '__main__':
    install_dependencies()
