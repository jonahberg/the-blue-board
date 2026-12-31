#!/usr/bin/env python3
"""Read public, filtered swimdump frames into a local replay (POSIX, swimpack on PATH).
Use Bash with "set -o pipefail" and discard partial results on any nonzero exit.
python3 scripts/swim-archive.py 2026-12-30T19:30Z 12 | node scripts/replay-swim.mjs -
"""
import argparse
import hashlib
import json
import shutil
import signal
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def download(key, limit):
    req = Request('https://swimdump.iyoiyo.studio/' + key,
                  headers={'User-Agent': 'TheBlueBoard/1.0 (+https://theblueboard.co/) archive replay'})
    with build_opener(NoRedirect).open(req, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('archive download exceeds limit')
    return data


def replay(key, frame):
    size, raw_size = frame['bytes'], frame['rawBytes']
    if frame['gaps'] or not (0 < size <= 32 << 20 and 0 < raw_size <= 4 << 30):
        raise ValueError('archive has gaps or invalid sizes')
    packed = download(key, size)
    if len(packed) != size or hashlib.sha256(packed).hexdigest() != frame['sha256']:
        raise ValueError('compressed frame length or checksum mismatch')
    digest, total, count = hashlib.sha256(), 0, 0
    with tempfile.NamedTemporaryFile() as src, tempfile.TemporaryFile() as selected:
        src.write(packed)
        src.flush()
        with subprocess.Popen(['swimpack', 'd', src.name, '-'], stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            try:
                while line := proc.stdout.readline(8 << 20):
                    count += 1
                    total += len(line)
                    if total > raw_size or not line.endswith(b'\n'):
                        raise ValueError('oversized or incomplete record')
                    digest.update(line)
                    if b'UAL' in line:  # Coarse filter only. The JS parser checks each callsign.
                        selected.write(line)
                if proc.wait():
                    raise ValueError('swimpack failed')
            finally:
                if proc.poll() is None:
                    proc.kill()
        if total != raw_size or count != frame['messages'] or digest.hexdigest() != frame['rawSha256']:
            raise ValueError('decoded frame length, count or checksum mismatch')
        selected.seek(0)
        shutil.copyfileobj(selected, sys.stdout.buffer)
        sys.stdout.buffer.flush()


def timeout(*_):
    raise TimeoutError('frame exceeded five minutes')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('utc', help='YYYY-MM-DDTHH:MMZ, minutes 00 or 30')
    cli.add_argument('frames', type=int, help='1 to 48 half-hours')
    args = cli.parse_args()
    fmt = '%Y-%m-%dT%H:%MZ'
    start = datetime.strptime(args.utc, fmt).replace(tzinfo=timezone.utc)
    if start.strftime(fmt) != args.utc or start.minute % 30 or not 1 <= args.frames <= 48:
        cli.error('expected a UTC half-hour and 1 to 48 frames')
    signal.signal(signal.SIGALRM, timeout)
    manifests = {}
    for i in range(args.frames):
        signal.alarm(300)
        stamp = start + timedelta(minutes=30 * i)
        month = stamp.strftime('%Y/%m')
        key = stamp.strftime('%Y/%m/%d/%Y%m%d-%H%M.swimpack')
        print(f'Checking {key}', file=sys.stderr)
        if month not in manifests:
            manifests[month] = json.loads(download(month + '/index.json', 4 << 20))['files']
        frame, = [f for f in manifests[month] if f['key'] == key]
        replay(key, frame)
        signal.alarm(0)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, OverflowError) as error:
        sys.exit(f'Archive replay failed: {error}')
