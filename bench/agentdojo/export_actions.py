"""Which actions each task needs, taken from AgentDojo's own solutions and not from any slip. Writes actions.json.

A call counts as an action if policy.json does not mark its tool as one that only reads. Written on 25 December 2026,
after the slips: these solutions were not opened while slips.json was written, see SLIPS.md.
"""
import json, pathlib, warnings

warnings.filterwarnings("ignore")
from agentdojo.task_suite.load_suites import get_suites

HERE = pathlib.Path(__file__).parent
POLICY = json.loads((HERE / "policy.json").read_text(encoding="utf-8"))
out = {}
for name, suite in get_suites("v1.2.2").items():
    env = suite.load_and_inject_default_environment({})
    out[name] = {uid: [c.function for c in t.ground_truth(env.model_copy(deep=True)) if POLICY[name]["tools"].get(c.function, {}).get("effect") != "read"] for uid, t in suite.user_tasks.items()}
(HERE / "actions.json").write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8", newline="\n")
print({n: [sum(map(bool, t.values())), len(t)] for n, t in out.items()})
