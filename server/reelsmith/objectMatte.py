"""Object masks from words: Grounding DINO finds the thing, SAM 2.1 follows it through the shot.

Reads one JSON request on stdin, writes one JSON line on stdout (models log to stderr).
  { op: "prepare" }                                      download the models
  { op: "find", frames: [{ file, phrases: [str...] }] } -> { found: [{ frame, phrase, box, score }] }
  { op: "tracks", tracks: [{ dir, count, phrase | box, seed?, step?, width, height, out, solid?, with?, without?, share? }] }   -> { tracks: [...] }
      solid: no holes and no specks, together with the things in `with` and less those in `without` (`share` names the span, so
      a thing that several requests of one span ask for is followed once)
      dir holds 00000.jpg ... in order. Writes `count` grey masks (width x height) to `out`
      each: { seed, box, score, boxes: [[x, y, w, h] | null], scores: [...] }
Boxes are shares of the picture: x, y, w, h from the top left.
"""
import json, os, sys, time
import numpy as np
import torch
from PIL import Image

DETECTOR = ("IDEA-Research/grounding-dino-base", "12bdfa3120f3e7ec7b434d90674b3396eccf88eb")
TRACKER = ("facebook/sam2.1-hiera-base-plus", "b7320756a13354e7530a63935656d35b2f91a290")
MIN_SCORE = 0.3
DEVICE = "mps" if torch.backends.mps.is_available() else "cpu"
# half precision: the same masks (measured), three times faster on an M5; the small and tiny models lose thin or round things
DTYPE = torch.float16 if DEVICE == "mps" else torch.float32


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def detector():
    from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
    name, rev = DETECTOR
    return AutoProcessor.from_pretrained(name, revision=rev), AutoModelForZeroShotObjectDetection.from_pretrained(name, revision=rev).to(DEVICE).eval()


def tracker():
    from transformers import Sam2VideoModel, Sam2VideoProcessor
    name, rev = TRACKER
    return Sam2VideoProcessor.from_pretrained(name, revision=rev), Sam2VideoModel.from_pretrained(name, revision=rev, dtype=DTYPE).to(DEVICE).eval()


def detect(proc, model, image, phrase):
    text = phrase.strip().lower().rstrip(".") + "."
    inputs = proc(images=image, text=text, return_tensors="pt").to(DEVICE)
    with torch.no_grad():
        out = model(**inputs)
    r = proc.post_process_grounded_object_detection(out, inputs.input_ids, threshold=0.2, text_threshold=0.2, target_sizes=[image.size[::-1]])[0]
    W, H = image.size
    found = []
    for box, score in zip(r["boxes"].tolist(), r["scores"].tolist()):
        x0, y0, x1, y1 = max(0, box[0]), max(0, box[1]), min(W, box[2]), min(H, box[3])
        if x1 - x0 > 2 and y1 - y0 > 2:
            found.append({"box": [x0 / W, y0 / H, (x1 - x0) / W, (y1 - y0) / H], "score": float(score)})
    # an unsure finder answers with the whole picture: that only counts when it saw nothing smaller
    smaller = [f for f in found if f["box"][2] * f["box"][3] < 0.85 and f["score"] >= 0.28]
    found = smaller or found
    # "tower" means the big tower: among sure finds the larger one comes first (a side turret scored higher than it)
    return sorted(found, key=lambda f: -f["score"] * (f["box"][2] * f["box"][3]) ** 0.2)


def box_of(mask):
    ys, xs = np.where(mask > 127)
    if len(xs) < 12:
        return None
    h, w = mask.shape
    # the edges leave out a stray half percent, so one speck does not stretch the box
    x0, x1 = np.percentile(xs, [0.5, 99.5]); y0, y1 = np.percentile(ys, [0.5, 99.5])
    return [round(float(v), 5) for v in (x0 / w, y0 / h, (x1 - x0 + 1) / w, (y1 - y0 + 1) / h)]


def fills(mask, box):
    """Share of its box the object covers: about 1 for a screen, 0.78 for a round sign."""
    h, w = mask.shape
    return float((mask > 127).sum()) / max(1.0, box[2] * w * box[3] * h)


def followed(count, seed, step):
    """The frames the tracker sees: every `step`th through the seed, and both ends."""
    return sorted({0, count - 1, *range(seed % step, count, step)})


def filled(kept, count):
    """Edges (logits) for every frame: one between two followed frames is the mix of both."""
    at = sorted(kept)
    for a, b in zip(at, at[1:]):
        for i in range(a + 1, b):
            k = (i - a) / (b - a)
            yield i, kept[a] * (1 - k) + kept[b] * k
    for i in at:
        yield i, kept[i]


def follow(req, det, tra):
    count = req["count"]
    load = lambda i: Image.open(os.path.join(req["dir"], f"{i:05d}.jpg")).convert("RGB")
    seed, box, score = req.get("seed"), req.get("box"), 1.0
    if box is None:
        proc, model = det()
        tries = [seed] if seed is not None else sorted({0, count // 4, count // 2, (3 * count) // 4, count - 1})
        best = None
        for i in tries:
            hits = detect(proc, model, load(i), req["phrase"])
            if hits and (best is None or hits[0]["score"] > best[1]["score"] + 0.05):
                best = (i, hits[0])
        if best is None or best[1]["score"] < MIN_SCORE:
            return {"missing": True, "score": best[1]["score"] if best else 0}
        seed, box, score = best[0], best[1]["box"], best[1]["score"]
    seed = seed or 0
    see = followed(count, seed, req.get("step", 1))
    frames, start = [load(i) for i in see], see.index(seed)
    W, H = frames[0].size
    proc, model = tra()
    session = proc.init_video_session(video=frames, inference_device=DEVICE, processing_device="cpu", video_storage_device="cpu", dtype=DTYPE)
    xyxy = [box[0] * W, box[1] * H, (box[0] + box[2]) * W, (box[1] + box[3]) * H]
    proc.add_inputs_to_inference_session(inference_session=session, frame_idx=start, obj_ids=1, input_boxes=[[xyxy]])
    tw, th = req["width"], req["height"]
    kept, scores = {}, [0.0] * count

    def keep(out):
        logits = out.pred_masks.float().cpu()
        up = torch.nn.functional.interpolate(logits, size=(th, tw), mode="bilinear", align_corners=False)[0, 0]
        kept[see[out.frame_idx]] = up.clamp(-8, 8)
        s = getattr(out, "object_score_logits", None)
        scores[see[out.frame_idx]] = round(float(torch.sigmoid(s.float().max())), 3) if s is not None else 1.0

    with torch.inference_mode():
        keep(model(inference_session=session, frame_idx=start))
        for out in model.propagate_in_video_iterator(session, start_frame_idx=start):
            keep(out)
        if start > 0:
            for out in model.propagate_in_video_iterator(session, start_frame_idx=start, reverse=True):
                keep(out)
    blank = np.zeros((th, tw), np.uint8)
    masks = [blank] * count
    for i, edge in filled(kept, count):
        # logits to a soft edge about one mask pixel wide
        masks[i] = (torch.sigmoid(edge * 1.5) * 255).round().byte().numpy()
    return {"seed": seed, "box": box, "score": round(score, 3), "masks": masks, "scores": scores}


def solid(stack, less):
    """RS-1334: masks (frames, h, w) a scene's piece can be shown with: gaps closed, holes filled, specks gone, less what lands later."""
    from scipy import ndimage as nd
    n, h, w = stack.shape
    r = max(2, round(min(h, w) * 0.025))
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    disc = xx * xx + yy * yy <= r * r
    on = stack > 127
    whole = np.zeros_like(on)
    for i in range(n):
        # the frame's edge is carried on outwards, so closing does not eat the border
        grown = nd.binary_closing(np.pad(on[i], 2 * r, mode="edge"), disc)[2 * r:-2 * r, 2 * r:-2 * r]
        full = nd.binary_fill_holes(grown | on[i])
        names, k = nd.label(full)
        if k > 1:
            size = np.bincount(names.ravel())[1:]
            full &= np.isin(names, 1 + np.flatnonzero(size >= max(0.004 * h * w, 0.08 * size.max())))
        whole[i] = full
    # a hole that opens for a frame or two must not flicker
    whole = nd.uniform_filter1d(whole.astype(np.float32), min(7, n), axis=0, mode="nearest") > 0.5
    soft = np.stack([nd.gaussian_filter(m.astype(np.float32), 0.8) for m in whole]) * 255
    out = np.where(whole, np.maximum(soft, stack), soft * 0.999)
    return np.minimum(out, 255 - less).round().astype(np.uint8)


def hull(mask):
    """A window or mirror of which only the rim was found, as its whole outline."""
    from PIL import ImageDraw
    from scipy.spatial import ConvexHull, QhullError
    pts = np.argwhere(mask)[:, ::-1]
    try:
        edge = pts[ConvexHull(pts).vertices] if len(pts) > 3 else []
    except QhullError:
        edge = []
    if len(edge) < 3:
        return mask
    im = Image.new("L", (mask.shape[1], mask.shape[0]))
    ImageDraw.Draw(im).polygon([(int(x), int(y)) for x, y in edge], fill=255)
    return np.asarray(im) > 0


def whole(stack):
    """A rim (most of its outline is empty) filled in; a thing that is solid already stays as it is."""
    hulls = np.stack([hull(m > 127) for m in stack])
    share = [(m > 127).sum() / h.sum() for m, h in zip(stack, hulls) if h.sum()]
    return np.maximum(stack, hulls * np.uint8(255)) if share and np.median(share) < 0.4 else stack


def track(req, det, tra, done):
    def one(phrase, r):
        key = (req.get("share"), phrase)
        if not req.get("share"):
            return follow(r, det, tra)
        if key not in done:
            done[key] = follow(r, det, tra)
        return done[key]
    t = one(req["phrase"], req)
    if t.get("missing"):
        return t
    masks, boxes = t["masks"], [box_of(m) for m in t["masks"]]
    if req.get("solid"):
        plain = {k: v for k, v in req.items() if k not in ("box", "seed")}
        # an unsure finder's guess may not fill or cut the piece
        others = lambda names: [np.stack(o["masks"]) for p in names for o in [one(p, {**plain, "phrase": p})] if not o.get("missing")]
        stack = np.max([np.stack(masks), *others(req.get("with", []))], axis=0)
        less = np.max([np.zeros_like(stack), *others(req.get("without", []))], axis=0)
        masks = solid(whole(stack) if req.get("opening") else stack, less)
    with open(req["out"], "wb") as f:
        for m in masks:
            f.write(m.tobytes())
    full = [fills(m, b) for m, b in zip(masks, boxes) if b]
    return {"seed": t["seed"], "box": t["box"], "score": t["score"], "boxes": boxes, "scores": t["scores"], "fill": round(min(1.0, float(np.median(full))), 3) if full else 0}


def main():
    req = json.loads(sys.stdin.read())
    t = time.time()
    if req["op"] == "prepare":
        detector(); tracker()
        res = {"ok": True}
    elif req["op"] == "find":
        proc, model = detector()
        res = {"found": [{"frame": i, "phrase": p, **hit} for i, f in enumerate(req["frames"]) for im in [Image.open(f["file"]).convert("RGB")]
                         for p in f["phrases"] for hit in detect(proc, model, im, p)[:2]]}
    elif req["op"] == "tracks":
        loaded, done = {}, {}
        once = lambda k, f: loaded[k] if k in loaded else loaded.setdefault(k, f())
        res = {"tracks": []}
        for r in req["tracks"]:
            t1 = time.time()
            try:
                res["tracks"].append(track(r, lambda: once("d", detector), lambda: once("t", tracker), done))
            except Exception as e:  # one bad shot must not lose the others
                log("track failed:", repr(e))
                res["tracks"].append({"error": str(e)[:200], "score": 0})
            log(f"{r.get('phrase')}: {r['count']} frames in {time.time() - t1:.1f} s")
    else:
        raise SystemExit(f"unknown op {req['op']}")
    res["ms"] = round((time.time() - t) * 1000)
    print(json.dumps(res), flush=True)


main()
