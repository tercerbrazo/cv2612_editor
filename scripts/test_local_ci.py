#!/usr/bin/env python3
"""local_ci.py: this repo's ci.yml maps step for step, and the runner keeps GitHub's semantics on a
synthetic workflow it runs for real. $LOCAL_CI_RUNNER points the test at another copy (mutations)."""
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
RUNNER = pathlib.Path(os.environ.get("LOCAL_CI_RUNNER") or next(
    p for p in (HERE / "local_ci.py", HERE.parent / "tools" / "local_ci.py") if p.is_file()))
spec = importlib.util.spec_from_file_location("local_ci", RUNNER)
lc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lc)
REPO = pathlib.Path(subprocess.check_output(["git", "-C", HERE, "rev-parse", "--show-toplevel"], text=True).strip())
fails = []


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


def steps_by_text(text):
    """Step items per job, counted from the text: `- ` lines one indent below each `steps:`."""
    counts, lines = [], text.splitlines()
    for i, line in enumerate(lines):
        m = re.match(r"^(\s*)steps:\s*$", line)
        if not m:
            continue
        n, ind = 0, len(m.group(1))
        for nxt in lines[i + 1:]:
            if not nxt.strip() or nxt.lstrip().startswith("#"):
                continue
            lead = len(nxt) - len(nxt.lstrip())
            if lead <= ind:
                break
            n += bool(re.match(r"^\s*- ", nxt)) and lead == ind + 2
        counts.append(n)
    return counts


def test_own_workflow():
    path = REPO / lc.WORKFLOW
    try:
        planned = lc.plan(lc.load(path))
    except lc.Unsupported as e:
        check(False, f"{lc.WORKFLOW}: a step the runner cannot execute or map: {e}")
        return
    by_job = [len(steps) for _name, _combo, _job, steps in planned]
    by_text = steps_by_text(path.read_text())
    check(sorted(by_job) == sorted(by_text) and sum(by_job) > 0,
          f"{lc.WORKFLOW}: the plan has every step the file lists ({by_job} planned, {by_text} in the text)")


def refused(wf, what):
    try:
        lc.plan(wf)
    except lc.Unsupported:
        check(True, f"refused: {what}")
        return
    check(False, f"refused: {what} (the plan accepted it)")


def job(*steps, **extra):
    return {"on": "pull_request", "jobs": {"j": dict({"runs-on": "ubuntu-24.04", "steps": list(steps)}, **extra)}}


def test_refusals():
    refused(job({"uses": "someone/unknown-action@v1"}), "an unknown uses:")
    refused(job({"uses": "actions/checkout@v4", "with": {"submodules": True}}), "an unmapped with: key")
    refused(job({"run": "true", "retry": 2}), "an unknown step key")
    refused(job({"run": "true", "shell": "pwsh"}), "an unmapped shell")
    refused(job({"run": "echo ${{ fromJSON('1') }}"}), "an unknown expression function")
    refused(job({"run": "echo ${{ secrets.X }}"}), "an unknown expression context")
    refused(job({"run": "true"}, services={"db": {}}), "an unknown job key")
    refused(job({"run": "true"}, **{"runs-on": "macos-14"}), "a non-Ubuntu runner")
    refused(job({"run": "true"}, strategy={"matrix": {"include": [{"a": 1}]}}), "matrix include")
    refused(dict(job({"run": "true"}), defaults={"run": {"shell": "bash"}}), "workflow defaults")
    refused(job({"run": "true", "uses": "actions/checkout@v4"}), "run and uses together")


def test_expressions():
    ctx = {"github": {"a": "", "b": "x"}, "env": {}, "steps": {"s": {"outputs": {"v": "True"}}}, "matrix": {},
           "runner": {}, "job": {}, "status": {"success": True, "always": True, "failure": False, "cancelled": False}}
    check(lc.Expr("github.a || github.b").eval(ctx) == "x", "|| takes the first truthy operand")
    check(lc.Expr("steps.s.outputs.v == 'true'").eval(ctx) is True, "string == ignores case")
    check(lc.Expr("github.missing.deeper").eval(ctx) is None, "a missing property is null")
    check(lc.condition("steps.s.outputs.v != 'true'").eval(ctx) is False, "if: != evaluates")
    ctx["status"].update(success=False, failure=True)
    check(lc.condition("github.b").eval(ctx) is False, "an if: without a status function is wrapped in success()")
    check(lc.condition("always()").eval(ctx) is True, "always() runs after a failure")
    try:
        lc.Expr("steps.nope.outputs.v").eval(ctx)
        check(False, "a reference to an undefined step id is an error")
    except lc.Unsupported:
        check(True, "a reference to an undefined step id is an error")


SYNTH = """\
on: pull_request
env: {A: wf, B: wf}
jobs:
  one:
    runs-on: ubuntu-24.04
    env: {B: job, C: job}
    steps:
      - uses: actions/checkout@v4
      - id: s
        env: {C: step}
        run: |
          echo "$A $B $C" > abc.txt
          echo "v=x" >> "$GITHUB_OUTPUT"
      - working-directory: sub
        run: basename "$PWD" > ../wd.txt
      - if: steps.s.outputs.v == 'y'
        run: touch never.txt
      - if: steps.s.outputs.v == 'x'
        run: touch cond.txt
      - run: exit 3
      - run: touch after_fail.txt
      - if: always()
        run: touch always.txt
  two:
    runs-on: ubuntu-24.04
    strategy: {matrix: {n: [1, 2]}}
    steps:
      - run: echo "n=${{ matrix.n }}"
  three:
    runs-on: ubuntu-24.04
    steps:
      - run: pip install no-such-package-for-local-ci==1.0
"""


def test_synthetic_run():
    with tempfile.TemporaryDirectory(prefix="local-ci-test-") as tmp:
        repo, out = pathlib.Path(tmp, "repo"), pathlib.Path(tmp, "out")
        (repo / ".github/workflows").mkdir(parents=True)
        (repo / "sub").mkdir()
        (repo / "sub/.keep").write_text("")
        (repo / lc.WORKFLOW).write_text(SYNTH)
        git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@example.com"]
        for c in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "synthetic"],
                  ["remote", "add", "origin", "https://example.com/owner/repo.git"]):
            subprocess.run(git + c, check=True)
        env = dict(os.environ, CV2612_LOCAL_CI_CONFIG=str(pathlib.Path(tmp, "config.json")))
        pathlib.Path(tmp, "config.json").write_text("{}")
        r = subprocess.run([sys.executable, str(RUNNER), "--repo", str(repo), "--head", "HEAD", "--base", "HEAD",
                            "--out", str(out), "--keep"], env=env, capture_output=True, text=True)
        print(r.stdout[-3000:] + r.stderr[-3000:])
        check(r.returncode == 1, f"a failing step makes the runner exit 1 (got {r.returncode})")
        res = json.loads((out / "summary.json").read_text())["steps"]
        one = [s["status"] for s in res if s["job"] == "one"]
        want = ["ok", "ok", "ok", "skipped", "ok", "FAIL", "skipped", "ok"]
        check(one == want, f"job one: every step recorded with GitHub's outcome ({one} vs {want})")
        ws = out / "one" / "ws"
        read = lambda f: (ws / f).read_text().strip() if (ws / f).is_file() else None  # noqa: E731
        check(read("abc.txt") == "wf job step", f"env layers workflow < job < step ({read('abc.txt')!r})")
        check(read("wd.txt") == "sub", f"working-directory is honoured ({read('wd.txt')!r})")
        check((ws / "cond.txt").exists() and not (ws / "never.txt").exists(), "if: reads a step's $GITHUB_OUTPUT")
        check(not (ws / "after_fail.txt").exists(), "a step after a failure is skipped")
        check((ws / "always.txt").exists(), "if: always() runs after a failure")
        two = sorted((s["job"], s["status"]) for s in res if s["job"].startswith("two"))
        check(two == [("two-1", "ok"), ("two-2", "ok")], f"the matrix runs once per value ({two})")
        logs = "".join(pathlib.Path(s["log"]).read_text() for s in res if s["job"].startswith("two"))
        check("n=1" in logs and "n=2" in logs, "matrix values reach the step")
        three = [s["status"] for s in res if s["job"] == "three"]
        check(three == ["FAIL"], f"a pip install of a package missing here fails ({three})")
        subprocess.run(["git", "-C", str(repo), "worktree", "prune"])


if __name__ == "__main__":
    print(f"runner: {RUNNER}")
    test_own_workflow()
    test_refusals()
    test_expressions()
    test_synthetic_run()
    if fails:
        sys.exit(f"test_local_ci: {len(fails)} failed")
    print("test_local_ci: all passed")
