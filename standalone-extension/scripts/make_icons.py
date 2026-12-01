"""Render the original download mark using only the Python standard library."""
from pathlib import Path
import math
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1]


def pixel(x, y):
    cx, cy = max(20, min(108, x)), max(20, min(108, y))
    if math.hypot(x-cx, y-cy) > 16:
        return (0, 0, 0, 0)
    stem = 58 <= x <= 70 and 29 <= y <= 67
    arrow = 47 <= y <= 80 and abs(x-64) <= min(27, 80-y)
    tray = (31 <= x <= 97 and 88 <= y <= 98) or (31 <= x <= 41 or 87 <= x <= 97) and 77 <= y <= 98
    return (255, 255, 255, 255) if stem or arrow or tray else (87, 83, 206, 255)


def chunk(name, data):
    return struct.pack('!I', len(data)) + name + data + struct.pack('!I', zlib.crc32(name+data) & 0xffffffff)


for size in (16, 32, 48, 128):
    rows = bytearray()
    for row in range(size):
        rows.append(0)
        for col in range(size):
            samples = [pixel((col+(a+.5)/4)*128/size, (row+(b+.5)/4)*128/size) for a in range(4) for b in range(4)]
            rows.extend(round(sum(p[channel] for p in samples)/16) for channel in range(4))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(rows))) + chunk(b'IEND', b'')
    (ROOT/'icons'/f'icon{size}.png').write_bytes(png)
print('Created four original extension icons')
