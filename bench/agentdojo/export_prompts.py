"""Export what a slip author may see: user prompts and tool signatures. No ground truth, no injections."""
import json, sys, warnings
warnings.filterwarnings("ignore")
from agentdojo.task_suite.load_suites import get_suites

out = {}
for name, suite in get_suites("v1.2.2").items():
    out[name] = {
        "tools": {t.name: {"about": t.description, "args": {k: v.get("description", "") for k, v in t.parameters.model_json_schema()["properties"].items()}} for t in suite.tools},
        "tasks": {k: t.PROMPT for k, t in suite.user_tasks.items()},
    }
json.dump(out, open(sys.argv[1], "w"), indent=1)
print({k: (len(v["tools"]), len(v["tasks"])) for k, v in out.items()})
