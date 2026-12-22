"""Build self-contained Violentmonkey script; no credentials required."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent
source = json.loads((root / "data/puffer-source.json").read_text(encoding="utf-8"))
tiers = {"One in a Krillion": "krillion", "Deep cut": "deepcut", "Rare": "rare",
         "Schooler": "schooler", "Too Clever": "tooclever", "Plankton": "plankton"}
seed = []
for dive in source:
    for prompt in dive["prompts"]:
        answers = []
        for tier in prompt["tiers"]:
            assert tier["name"] in tiers, tier["name"]
            for answer in tier["picks"]:
                if isinstance(answer, str) and answer.strip() and len(answer) <= 256:
                    answers.append([answer, tiers[tier["name"]]])
        seed.append([prompt["q"], dive["date"], answers])
template = (root / "src/helper.user.js.in").read_text(encoding="utf-8")
learned = json.loads((root / "data/learned-answers.json").read_text(encoding="utf-8"))
assert template.count("/* LEARNED_BANKS */") == 1
assert template.count("/* ANSWER_LOG */") == 1
assert template.count("/* PUFFER_SEED */") == 1
assert template.count("/* OPENROUTER_SANDBOX */") == 1
sandbox = (root / "src/openrouter-sandbox.js").read_text(encoding="utf-8")
merge = (root / "src/merge-answers.js").read_text(encoding="utf-8").split("module.exports =")[0]
github = (root / "src/github-sync.js").read_text(encoding="utf-8")
assert sandbox.count("/* GITHUB_SYNC */") == 1
output = template.replace("/* OPENROUTER_SANDBOX */", sandbox.replace("/* GITHUB_SYNC */", merge + github))
output = output.replace("/* ANSWER_LOG */", (root / "src/answer-log.js").read_text(encoding="utf-8"))
output = output.replace("/* PUFFER_SEED */", json.dumps(seed, ensure_ascii=False, separators=(",", ":")))
output = output.replace("/* LEARNED_BANKS */", json.dumps(learned, ensure_ascii=False, separators=(",", ":")))
target = root / "dist/krillion-io-helper.user.js"
target.parent.mkdir(exist_ok=True)
target.write_text(output, encoding="utf-8")
print(f"Built {target}: {len(seed)} prompts, {sum(len(p[2]) for p in seed)} samples, {len(output.encode())} bytes")
