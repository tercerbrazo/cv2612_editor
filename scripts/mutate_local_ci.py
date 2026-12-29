#!/usr/bin/env python3
"""Each mutation breaks one rule of local_ci.py; test_local_ci.py must fail on every one.
A mutation whose text no longer matches is an error, not a skip."""
import os
import pathlib
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
SRC = next(p for p in (HERE / "local_ci.py", HERE.parent / "tools" / "local_ci.py") if p.is_file())
TEST = HERE / "test_local_ci.py"
MUTATIONS = [
    ("a step dropped from the parse", 'for i, step in enumerate(job["steps"]):', 'for i, step in enumerate(job["steps"][1:]):'),
    ("a step's env ignored", 'step.get("env"))', "None)"),
    ("the job's env ignored", 'env = self.layer(env, self.job.get("env"))', "env = env"),
    ("an unknown uses: skipped", "raise Unsupported(f\"{where}: uses {step['uses']!r} has no local equivalent\")", "continue"),
    ("an unknown key accepted", "extra = set(d) - allowed", "extra = set()"),
    ("the .* object filter read as a missing property", 'if p == "*":', 'if False:'),
    ("an unknown context accepted", 'raise Unsupported(f"expression {self.src!r}: unknown context {val!r}")', "pass"),
    ("if: ignored", 'if "if" in step and not condition(step["if"]).eval(ctx) or', "if False or"),
    ("steps after a failure still run", 'or "if" not in step and not self.status["success"]:', "or False:"),
    ("$GITHUB_OUTPUT not read", 'outputs = read_kv_file(files["GITHUB_OUTPUT"])', "outputs = {}"),
    ("working-directory ignored", 'substitute(step.get("working-directory", "."), ctx)', '"."'),
    ("a failure exits 0", 'return 1 if failed or counts["FAIL"] else 0', "return 0"),
    ("a missing pip package passes", "(CI installs {req})\")\n                rc = 1", "(CI installs {req})\")\n                rc = 0"),
    ("no ports allocated", "        env.update({k: str(free_port()) for k in PORT_ENV})\n", ""),
    ("one port shared by all", "{k: str(free_port()) for k in PORT_ENV}", "dict.fromkeys(PORT_ENV, str(free_port()))"),
    ("another gate's lock not waited for", "    fcntl.flock(f, fcntl.LOCK_EX)\n    return f, \"taken after waiting\"", "    return f, \"taken after waiting\""),
    ("any lock holder counts as the caller", "if lock_holders(path) & ancestors():", "if True:"),
    ("the queue position ignored", "if pos is None or pos > QUEUE_WAIT:", "if False:"),
    ("queue comments counted", 'if l.strip() and not l.startswith("#")]', 'if l.strip()]'),
    ("the matrix collapsed", "combos = [dict(c, **{k: v}) for c in combos for v in vals]", "combos = [dict(c, **{k: vals[0]}) for c in combos]"),
    ("job checkouts as worktrees of the source", 'sh("git", "clone", "-q", "--shared", "--no-checkout", str(src), str(path))',
     'sh("git", "-C", src, "worktree", "add", "-q", "--detach", "--no-checkout", str(path))'),
    ("a shallow source accepted", 'if sh("git", "-C", src, "rev-parse", "--is-shallow-repository") != "false":', "if False:"),
    ("run: steps uncapped", "        cmd = self.r.cap + cmd\n", ""),
    ("swap allowed under the cap", '"MemorySwapMax=0", "--"]', '"MemorySwapMax=infinity", "--"]'),
    ("no systemd-run, runs uncapped", "    if not probe:\n", "    if False:\n"),
    ("the cap left out of the summary", '    lines.append(f"MEMORY {run.cap_note}")\n', ""),
    ("jobs one at a time", "pool = concurrent.futures.ThreadPoolExecutor(self.parallel)", "pool = concurrent.futures.ThreadPoolExecutor(1)"),
    ("needs not waited for", "        concurrent.futures.wait(deps)\n", ""),
    ("the summary in finishing order", 'res = sorted(run.results, key=lambda r: (run.order.get(r["job"], -1), r["step"] or 0))', "res = run.results"),
    ("the config's parallel_jobs ignored", 'if "parallel_jobs" in config:', "if False:"),
    ("the default ignores the memory cap", "ram // (2 * int(m[1]) * SIZE[m[2]])", "ram // (2 * int(m[1]))"),
    ("parallel_jobs 0 accepted", "        if n < 1:\n", "        if False:\n"),
    ("a stopped run leaves its steps running", "        for p in list(self.procs):\n            p.kill()\n", ""),
]


def main():
    src = SRC.read_text()
    errors, survived = [], []
    for name, old, new in MUTATIONS:
        if src.count(old) != 1:
            errors.append(f"{name}: text matches {src.count(old)} times in {SRC.name}")
            continue
        with tempfile.TemporaryDirectory(prefix="mutate-local-ci-") as tmp:
            mutant = pathlib.Path(tmp, "local_ci.py")
            mutant.write_text(src.replace(old, new))
            r = subprocess.run([sys.executable, str(TEST)], env=dict(os.environ, LOCAL_CI_RUNNER=str(mutant)),
                               capture_output=True, text=True)
        killed = r.returncode != 0
        print(f"{'killed  ' if killed else 'SURVIVED'} {name}")
        if not killed:
            survived.append(name)
    if errors or survived:
        sys.exit("mutate_local_ci:\n  " + "\n  ".join([f"ERROR {e}" for e in errors] + [f"SURVIVED {s}" for s in survived]))
    print(f"mutate_local_ci: {len(MUTATIONS)} mutations, all killed")


if __name__ == "__main__":
    main()
