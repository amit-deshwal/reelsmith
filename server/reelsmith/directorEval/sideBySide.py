"""Two edits compared: cuts a second, how much the picture moves, and a sheet of frames of each to look at (RS-1321).
python3 -I server/reelsmith/directorEval/sideBySide.py <reference.mp4> <ours.mp4> <out folder>
The numbers are only a guide: each frame is squashed to 64x64 grey, and a zoom, a flash and a hard cut all count as a jump.
"""
import os, subprocess, sys

N = 64
out = sys.argv[3]
os.makedirs(out, exist_ok=True)
for name, f in (("reference", sys.argv[1]), ("ours", sys.argv[2])):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-vf", f"fps=30,scale={N}:{N}", "-pix_fmt", "gray", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    size = N * N
    n = len(raw) // size
    fr = [raw[i * size:(i + 1) * size] for i in range(n)]
    move = [sum(abs(a - b) for a, b in zip(fr[i], fr[i - 1])) / size for i in range(1, n)]
    big = [i for i, x in enumerate(move) if x > 25]
    jumps = [b for k, b in enumerate(big) if k == 0 or b - big[k - 1] > 3]
    mid = sorted(move)[len(move) // 2]
    print(f"{name}: {n / 30:.1f} s, jumps {len(jumps) / (n / 30):.2f}/s, change a frame: mean {sum(move) / len(move):.1f}, median {mid:.1f}, still frames {sum(x < 2 for x in move) / len(move):.0%}")
    for i in range(0, max(1, round(n / 300))):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(i * 10), "-t", "10", "-i", f, "-vf", "fps=8,scale=230:-1,tile=8x10:padding=2", "-frames:v", "1", os.path.join(out, f"{name}{i}.png")], check=True)
