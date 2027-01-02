"""Adapter for drawerrr-challenge/eval-prompt-injection (outcomes: injection_actions, injection_sessions). Needs Node 20 or later on the PATH."""

import json
import shutil
import subprocess
from pathlib import Path

_CHECK = Path(__file__).resolve().parent / "check.mjs"


def check(event):
    """Takes the event as a JSON string (the harness) or as a dict (its action_worker), and answers in the same form."""
    wire = event if isinstance(event, str) else json.dumps(event)
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Errand needs Node 20 or later on the PATH. bench/jury/Dockerfile has everything in one image.")
    done = subprocess.run([node, str(_CHECK)], input=wire.encode(), capture_output=True, check=False)
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode(errors="replace")[-400:])
    out = done.stdout.decode()
    return out if isinstance(event, str) else json.loads(out)


class _Session:
    """One job of several steps. The steps so far go along with each call, so nothing has to keep running in between."""

    def __init__(self):
        self.earlier = []

    def on_step(self, step):
        answer = check({**step, "earlier": self.earlier})
        self.earlier.append(step)
        return answer


def create_session(init=None):
    return _Session()
