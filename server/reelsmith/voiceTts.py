# RS-1295: speak a voiceover script with VoxCPM2 (OpenBMB, Apache-2.0), each line cloned from a short sample of one of
# Maya 2 Native's Indian voice personas (Apache-2.0, synthetic voices), and time every word by forced alignment of the
# known text (stable-ts on whisper base). Runs in the voice model's environment (~/.reelsmith/voice).
#
# usage: python -I voiceTts.py   (a JSON request on stdin, the result JSON as the last stdout line)
#   speak:   { op: "speak", lines: [{ text, sample, lang, style, cache }], gap, out }
#            -> { seconds, lines: [{ start, end, said: [{ start, end }] }] }   (seconds from the file start)
#   prepare: { op: "prepare" }  downloads the model weights and the aligner once (the install's last step)
#
# Each line is made once and kept at its `cache` path (<key>.wav + <key>.json with its word spans), so a script with
# one line changed makes only that line again. The model is loaded only when a line has to be made.
import json
import os
import random
import sys
import zlib

import numpy as np
import soundfile as sf

MODEL = 'openbmb/VoxCPM2'
REVISION = '7936080b41163874f38610f46f438e2c0757f9fd'
SR = 48000


def heard_span(audio, sr):
    """Where the sound is (10 ms windows within 40 dB of the loudest), in samples; None when silent."""
    hop = int(0.01 * sr)
    n = len(audio) // hop
    if n < 3:
        return None
    rms = np.sqrt(np.mean(audio[: n * hop].reshape(n, hop) ** 2, axis=1))
    db = 20 * np.log10(rms + 1e-9)
    loud = np.nonzero(db > db.max() - 40)[0]
    return (loud[0] * hop, (loud[-1] + 1) * hop) if len(loud) else None


_model = None
_aligner = None


def snapshot():
    from huggingface_hub import snapshot_download
    return snapshot_download(MODEL, revision=REVISION)


def model():
    global _model
    if _model is None:
        from voxcpm import VoxCPM
        _model = VoxCPM.from_pretrained(snapshot(), load_denoiser=False)
    return _model


def aligner():
    global _aligner
    if _aligner is None:
        import stable_whisper
        _aligner = stable_whisper.load_model('base', device='cpu', download_root=os.environ.get('RS_WHISPER_DIR'))
    return _aligner


def make_line(line):
    """Speak one line (trimmed to its sound, 60 ms either side) and align its words; cached at line['cache']."""
    wav_path, json_path = line['cache'] + '.wav', line['cache'] + '.json'
    if os.path.exists(wav_path) and os.path.exists(json_path):
        audio, _ = sf.read(wav_path, dtype='float32')
        with open(json_path) as f:
            return audio, json.load(f)
    import torch
    seed = zlib.crc32(line['cache'].encode()) & 0x7FFFFFFF
    torch.manual_seed(seed)
    random.seed(seed)
    np.random.seed(seed)
    style = line.get('style') or ''
    audio = model().generate(text=(f'({style})' if style else '') + line['text'], reference_wav_path=line['sample'],
                             cfg_value=2.0, inference_timesteps=10)
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    span = heard_span(audio, SR)
    pad = int(0.06 * SR)
    if span:
        audio = audio[max(0, span[0] - pad): min(len(audio), span[1] + pad)]
    tmp = line['cache'] + '.tmp.wav'
    sf.write(tmp, audio, SR, subtype='PCM_16')
    result = aligner().align(tmp, line['text'], language=line['lang'], verbose=None)
    said = [{'start': round(float(w.start), 4), 'end': round(float(w.end), 4)} for s in result.segments for w in s.words]
    # the line is trimmed to its sound, so its first word starts at the pad (the aligner put it up to ~130 ms late)
    # and its last word ends where the sound does (the aligner ended it up to ~0.3 s early)
    if said and span:
        said[0]['start'] = min(said[0]['start'], round(pad / SR, 4))
        said[-1]['end'] = max(said[-1]['end'], round(len(audio) / SR - pad / SR, 4))
    os.replace(tmp, wav_path)
    with open(json_path, 'w') as f:
        json.dump(said, f)
    return audio, said


def main() -> None:
    req = json.loads(sys.stdin.read())
    if req.get('op') == 'prepare':
        snapshot()
        aligner()
        print(json.dumps({'ok': True}))
        return
    gap, lead = float(req['gap']), 0.1
    parts = [np.zeros(int(lead * SR), dtype=np.float32)]
    at = lead
    lines = []
    for k, line in enumerate(req['lines']):
        audio, said = make_line(line)
        seconds = len(audio) / SR
        lines.append({'start': round(at + (said[0]['start'] if said else 0), 4), 'end': round(at + (min(said[-1]['end'], seconds) if said else seconds), 4),
                      'said': [{'start': round(at + w['start'], 4), 'end': round(at + min(w['end'], seconds), 4)} for w in said]})
        parts.append(audio)
        at += seconds
        if k < len(req['lines']) - 1:
            parts.append(np.zeros(int(gap * SR), dtype=np.float32))
            at += int(gap * SR) / SR
    parts.append(np.zeros(int(0.25 * SR), dtype=np.float32))
    wav = np.concatenate(parts)
    sf.write(req['out'], wav, SR, subtype='PCM_16')
    print(json.dumps({'seconds': round(len(wav) / SR, 4), 'lines': lines}))


if __name__ == '__main__':
    main()
