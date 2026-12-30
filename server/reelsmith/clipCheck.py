"""Does a clip show this? Qwen3.5 4B (4-bit, MLX) looks at frames in order and answers yes or no.

Reads one JSON request on stdin, writes one JSON line on stdout (everything else goes to stderr).
  { op: "prepare" }                                                    download the model
  { op: "check", budgetSec, asks: [{ phrase, gap, windows: [[file...]...] }] }
      -> { answers: [{ yes, said, window, looked }] }         window: the one that showed it, else -1
An ask stops at its first yes. When the budget runs out, `looked` is less than the number of windows.
"""
import contextlib, json, sys, time

MODEL = ("mlx-community/Qwen3.5-4B-MLX-4bit", "32f3e8ecf65426fc3306969496342d504bfa13f3")


def question(phrase, frames, gap):
    seen = "This is one photo." if frames == 1 else f"These are consecutive frames, {gap:g} s apart, from one phone video."
    return f'{seen} Is this really shown happening in {"it" if frames == 1 else "them"}: "{phrase}"? Answer yes or no, then what is actually shown in under 12 words.'


def main():
    from huggingface_hub import snapshot_download
    req = json.load(sys.stdin)
    path = snapshot_download(MODEL[0], revision=MODEL[1])
    if req["op"] == "prepare":
        return {"ok": True}
    from mlx_vlm import generate, load
    from mlx_vlm.prompt_utils import apply_chat_template
    model, processor = load(path)

    def say(text, files):
        prompt = apply_chat_template(processor, model.config, text, num_images=len(files), enable_thinking=False)
        return " ".join(generate(model, processor, prompt, image=files, max_tokens=40, temperature=0.0, verbose=False).text.split())

    asks = req["asks"]
    answers = [{"yes": False, "said": "", "window": -1, "looked": 0} for _ in asks]
    end = time.monotonic() + req["budgetSec"]
    # the likeliest stretch of every ask first, then the rest of each ask in order: a short budget says something about all
    # of them and settles the first. A phrase already seen in one clip is not looked for further in the others.
    seen = set()
    for i, turn in [(i, 0) for i in range(len(asks))] + [(i, t) for i, a in enumerate(asks) for t in range(1, len(a["windows"]))]:
        ask, answer = asks[i], answers[i]
        if answer["yes"] or (turn and ask["phrase"] in seen) or time.monotonic() > end:
            continue
        files = ask["windows"][turn]
        text = say(question(ask["phrase"], len(files), ask["gap"]), files)
        yes = text.lower().startswith("yes")
        answer["looked"] += 1
        if yes:
            seen.add(ask["phrase"])
        if yes or turn == 0:
            answer.update(yes=yes, said=text, window=turn if yes else -1)
    return {"answers": answers}


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        result = main()
    print(json.dumps(result), flush=True)
