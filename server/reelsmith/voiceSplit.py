# RS-1293: split a clip's sound into voice and the rest with Demucs (htdemucs), on the CPU (MPS fails inside Demucs).
# Runs in the song model's environment (~/.reelsmith/structure: demucs-infer comes with all-in-one-infer).
# usage: python -I voiceSplit.py <in.wav> <voice.wav> <rest.wav>
# The input is 44.1 kHz stereo wav (ffmpeg makes it); both outputs are float wav at the same rate and length.
import sys
import time

import numpy as np
import soundfile as sf
import torch
from demucs_infer.apply import apply_model
from demucs_infer.pretrained import get_model


def main() -> None:
    src, voice_out, rest_out = sys.argv[1:4]
    started = time.time()
    data, sr = sf.read(src, dtype='float32', always_2d=True)
    wav = torch.from_numpy(data.T).contiguous()
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)
    wav = wav[:2]
    model = get_model('htdemucs')
    model.eval()
    if sr != model.samplerate:
        raise SystemExit(f'expected {model.samplerate} Hz, got {sr}')
    # as demucs' own separate: the mix normalised to unit spread, the stems scaled back
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    if float(std) < 1e-8:
        std = torch.tensor(1.0)
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], device='cpu', overlap=0.25, progress=False)[0]
    sources = sources * std + mean
    names = list(model.sources)
    vi = names.index('vocals')
    voice = sources[vi]
    rest = sources.sum(0) - voice
    sf.write(voice_out, voice.numpy().T.astype(np.float32), sr, subtype='FLOAT')
    sf.write(rest_out, rest.numpy().T.astype(np.float32), sr, subtype='FLOAT')
    def db(x: torch.Tensor) -> float:
        return round(20 * float(torch.log10(x.pow(2).mean().sqrt() + 1e-9)), 1)
    # the loudness of each part (dBFS RMS), so the caller can say how much was taken out
    print(f'{{"seconds": {wav.shape[1] / sr:.3f}, "ms": {round((time.time() - started) * 1000)}, "voiceDb": {db(voice)}, "restDb": {db(rest)}}}')


if __name__ == '__main__':
    main()
