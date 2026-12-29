#!/usr/bin/env python3
"""local_ci.py: this repo's ci.yml maps step for step, and the runner keeps GitHub's semantics on a
synthetic workflow it runs for real. $LOCAL_CI_RUNNER points the test at another copy (mutations)."""
import importlib.util
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import tempfile
import time
import fcntl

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


def test_port_names():
    scripts = sorted((REPO / "scripts").glob("*.mjs"))
    if not scripts:
        print(f"NOT CHECKED: no scripts/*.mjs in {REPO}; the editor's run checks PORT_ENV")
        return
    read = {m for f in scripts for m in re.findall(r"process\.env\.([A-Z_]*PORT)\b", f.read_text())}
    check(read and read <= set(lc.PORT_ENV), f"every port a script reads is allocated per job ({sorted(read)} vs {lc.PORT_ENV})")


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
    ctx["github"]["labels"] = [{"name": "bug"}, {"name": "no-changelog"}]
    ctx["github"]["teams"] = {"x": {"slug": "a"}, "y": {"slug": "b"}}
    check(lc.Expr("github.labels.*.name").eval(ctx) == ["bug", "no-changelog"],
          "the .* filter maps a property over an array (labels.*.name)")
    check(lc.Expr("github.teams.*.slug").eval(ctx) == ["a", "b"], "the .* filter maps over an object's values")
    check(lc.Expr("contains(github.labels.*.name, 'no-changelog')").eval(ctx) is True,
          "contains() finds a label through the .* filter, as the changelog guard asks")
    check(lc.Expr("contains(github.labels.*.name, 'wontfix')").eval(ctx) is False, "and misses one that is not there")
    check(lc.Expr("github.missing.*.name").eval(ctx) == [], "the .* filter over nothing is an empty array")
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
        run: basename "$PWD" > "$GITHUB_WORKSPACE/wd.txt"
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
      - run: echo "span $(date +%s.%N)"; sleep 1; echo "span $(date +%s.%N)"
  three:
    runs-on: ubuntu-24.04
    steps:
      - run: pip install no-such-package-for-local-ci==1.0
  four:
    runs-on: ubuntu-24.04
    steps:
      - run: echo "ports $BROWSER_TEST_PORT $FUZZ_PORT"
  five:
    runs-on: ubuntu-24.04
    steps:
      - run: sleep 1; echo "done $(date +%s.%N)"
  six:
    runs-on: ubuntu-24.04
    needs: five
    steps:
      - run: echo "began $(date +%s.%N)"
"""


def test_parallel_jobs():
    n, why = lc.parallel_jobs({}, "1T")
    check(n == 1 and "2 gates" in why, f"more memory per step than RAM allows still runs one job ({n}, {why})")
    ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    n, _ = lc.parallel_jobs({}, f"{ram // 8}")
    check(n == 4, f"the default is RAM over two gates' worth of capped steps ({n}, want 4)")
    check(lc.parallel_jobs({"parallel_jobs": 2}, "6G")[0] == 2, "the config's parallel_jobs wins")
    try:
        lc.parallel_jobs({"parallel_jobs": 0}, "6G")
        check(False, "parallel_jobs 0 is refused")
    except SystemExit:
        check(True, "parallel_jobs 0 is refused")


STOPPED = """\
on: pull_request
jobs:
  a:
    runs-on: ubuntu-24.04
    steps:
      - run: echo $$ > "$PIDS/a"; exec sleep 60
  b:
    runs-on: ubuntu-24.04
    steps:
      - run: echo $$ > "$PIDS/b"; exec sleep 60
"""


def test_stop_kills_steps():
    with tempfile.TemporaryDirectory(prefix="local-ci-stop-") as tmp:
        repo, out, pids = pathlib.Path(tmp, "repo"), pathlib.Path(tmp, "out"), pathlib.Path(tmp, "pids")
        pids.mkdir()
        (repo / ".github/workflows").mkdir(parents=True)
        (repo / lc.WORKFLOW).write_text(STOPPED)
        git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@example.com"]
        for c in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "stop"],
                  ["remote", "add", "origin", "https://example.com/owner/repo.git"]):
            subprocess.run(git + c, check=True)
        pathlib.Path(tmp, "config.json").write_text('{"parallel_jobs": 2}')
        env = dict(os.environ, CV2612_LOCAL_CI_CONFIG=str(pathlib.Path(tmp, "config.json")))
        env.pop("CV2612_GATE_LOCK", None)
        r = subprocess.Popen([sys.executable, str(RUNNER), "--repo", str(repo), "--head", "HEAD", "--base", "HEAD",
                              "--out", str(out), "--no-memory-cap", "--env", f"PIDS={pids}"], env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        end = time.time() + 30
        while len(list(pids.iterdir())) < 2 and time.time() < end:
            time.sleep(0.2)
        steps = [int(f.read_text()) for f in pids.iterdir()]
        r.terminate()
        try:
            r.wait(timeout=20)
        except subprocess.TimeoutExpired:
            r.kill()
            check(False, "a terminated run exits while its jobs' steps are still running")
        time.sleep(0.5)
        alive = [p for p in steps if pathlib.Path(f"/proc/{p}").exists()
                 and "zombie" not in pathlib.Path(f"/proc/{p}/status").read_text().lower()]
        check(len(steps) == 2 and not alive, f"a terminated run kills the steps its jobs are running ({steps}, alive {alive})")
        for p in alive:
            os.kill(p, signal.SIGKILL)


def test_lock_waits_for_another_holder():
    with tempfile.TemporaryDirectory(prefix="local-ci-lock-") as tmp:
        lock = pathlib.Path(tmp, "gate.lock")
        other = subprocess.Popen(["flock", str(lock), "sleep", "2"])
        time.sleep(0.5)
        t0 = time.time()
        f, how = lc.take_lock(str(lock))
        waited = time.time() - t0
        other.wait()
        f.close()
        check(how == "taken after waiting" and waited > 1, f"a gate lock another gate holds is waited for ({how}, {waited:.1f}s)")
        queue = pathlib.Path(tmp, "queue.txt")
        queue.write_text("# comment\nfirst  a #1\n\nsecond b #2\nthird  c #3\n")
        other = subprocess.Popen(["flock", str(lock), "sleep", "2"])
        time.sleep(0.5)
        try:
            lc.take_lock(str(lock), str(queue), "third")
            check(False, "a gate past the queue's head positions does not wait for the lock")
        except SystemExit:
            check(True, "a gate past the queue's head positions does not wait for the lock")
        f, how = lc.take_lock(str(lock), str(queue), "second")
        other.wait()
        f.close()
        check(how == "taken after waiting", f"the second in the queue waits for the lock ({how})")


FAKE_SYSTEMD_RUN = """#!/bin/sh
echo "$*" >> "$(dirname "$0")/calls.log"
while [ "$1" != "--" ]; do shift; done
shift
exec "$@"
"""


def fake_systemd(tmp):
    """A systemd-run that logs its arguments and runs the command: the cap is checked where none exists."""
    bin_dir = pathlib.Path(tmp, "fake-bin")
    bin_dir.mkdir()
    (bin_dir / "systemd-run").write_text(FAKE_SYSTEMD_RUN)
    (bin_dir / "systemd-run").chmod(0o755)
    return {"PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}"}, bin_dir / "calls.log"


def test_memory_cap_refusal():
    saved = lc.SYSTEMD_RUN
    lc.SYSTEMD_RUN = "/nonexistent/systemd-run"
    try:
        lc.memory_cap("1G")
        check(False, "no systemd-run: the runner refuses instead of running uncapped")
    except SystemExit as e:
        check("--no-memory-cap" in str(e), f"no systemd-run: the runner refuses, naming --no-memory-cap ({e})")
    finally:
        lc.SYSTEMD_RUN = saved
    check(lc.memory_cap("1G", enabled=False) == [], "--no-memory-cap runs uncapped")
    try:
        lc.memory_cap("lots")
        check(False, "a memory_max that is no size is refused")
    except SystemExit:
        check(True, "a memory_max that is no size is refused")


def test_real_cap():
    """Where systemd-run --user works, a capped step's own cgroup carries the limit and no swap."""
    try:
        prefix = lc.memory_cap("64M")
    except SystemExit as e:
        print(f"NOT CHECKED: the real cgroup limit ({e})")
        return
    r = subprocess.run(prefix + ["sh", "-c", 'cg=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup); '
                                 'cat "$cg/memory.max" "$cg/memory.swap.max"'], capture_output=True, text=True)
    check(r.stdout.split() == [str(64 << 20), "0"], f"a capped step's cgroup: memory.max 64M, swap 0 ({r.stdout.split()})")


ISOLATION = """\
on: pull_request
jobs:
  j:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - run: |
          git fetch -q --depth 1 origin main
          test "$(git rev-parse --is-shallow-repository)" = true
          git config local-ci.wrote yes
          git update-ref refs/heads/job-wrote HEAD
"""


def repo_state(repo):
    git = pathlib.Path(subprocess.check_output(["git", "-C", repo, "rev-parse", "--absolute-git-dir"], text=True).strip())
    return {"shallow": subprocess.check_output(["git", "-C", repo, "rev-parse", "--is-shallow-repository"], text=True),
            "refs": subprocess.check_output(["git", "-C", repo, "for-each-ref"], text=True),
            "config": (git / "config").read_bytes(), "worktrees": sorted(os.listdir(git / "worktrees"))
            if (git / "worktrees").is_dir() else [], "alternates": (git / "objects/info/alternates").exists()}


def isolation_repo(tmp, workflow):
    upstream, repo = pathlib.Path(tmp, "upstream.git"), pathlib.Path(tmp, "repo")
    (repo / ".github/workflows").mkdir(parents=True)
    (repo / lc.WORKFLOW).write_text(workflow)
    git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@example.com"]
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(upstream)], check=True)
    for c in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "one"], ["commit", "-q", "--allow-empty", "-m", "two"],
              ["remote", "add", "origin", str(upstream)], ["push", "-q", "origin", "main"], ["fetch", "-q", "origin"]):
        subprocess.run(git + c, check=True)
    return upstream, repo


def run_runner(tmp, repo, out, *extra):
    env, calls = fake_systemd(tmp)
    pathlib.Path(tmp, "config.json").write_text("{}")
    env = dict(os.environ, **env, CV2612_LOCAL_CI_CONFIG=str(pathlib.Path(tmp, "config.json")),
               CV2612_GATE_LOCK=str(pathlib.Path(tmp, "gate.lock")))
    return subprocess.run([sys.executable, str(RUNNER), "--repo", str(repo), "--head", "HEAD", "--base", "HEAD",
                           "--out", str(out), *extra], env=env, capture_output=True, text=True)


def test_source_untouched():
    """A step's shallow fetch, refs and config stay in its job's clone; the clone it came from keeps its own."""
    with tempfile.TemporaryDirectory(prefix="local-ci-iso-") as tmp:
        upstream, repo = isolation_repo(tmp, ISOLATION)
        before = repo_state(repo), repo_state(upstream)
        r = run_runner(tmp, repo, pathlib.Path(tmp, "out"), "--keep")
        print(r.stdout[-1500:] + r.stderr[-1500:])
        ws = pathlib.Path(tmp, "out", "j", "ws")
        ran = (ws / ".git/shallow").is_file() and "job-wrote" in subprocess.run(
            ["git", "-C", str(ws), "for-each-ref"], capture_output=True, text=True).stdout
        check(r.returncode == 0 and ran, f"the step made its own checkout shallow and wrote a ref (rc {r.returncode})")
        after = repo_state(repo), repo_state(upstream)
        for k in before[0]:
            check(before[0][k] == after[0][k], f"the source clone's {k} is unchanged by the run")
        check(before[1] == after[1], "the source's origin is unchanged by the run")


def test_shallow_source_refused():
    with tempfile.TemporaryDirectory(prefix="local-ci-shallow-") as tmp:
        upstream, _repo = isolation_repo(tmp, ISOLATION)
        shallow = pathlib.Path(tmp, "shallow")
        subprocess.run(["git", "clone", "-q", "--depth", "1", upstream.as_uri(), str(shallow)], check=True)
        r = run_runner(tmp, shallow, pathlib.Path(tmp, "out"))
        check(r.returncode != 0 and "shallow" in r.stderr, f"a shallow source clone is refused ({r.returncode}: {r.stderr[-200:]})")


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
        lock = pathlib.Path(tmp, "gate.lock")
        # a caller's own ports (a gate exporting them) must not stand in for the runner's
        fake, calls = fake_systemd(tmp)
        env = dict(os.environ, **dict.fromkeys(lc.PORT_ENV, "1"), **fake,
                   CV2612_LOCAL_CI_CONFIG=str(pathlib.Path(tmp, "config.json")), CV2612_GATE_LOCK=str(lock))
        pathlib.Path(tmp, "config.json").write_text('{"memory_max": "1234M", "parallel_jobs": 4}')
        held = open(lock, "a")
        fcntl.flock(held, fcntl.LOCK_EX)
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
        two = sorted({(s["job"], s["status"]) for s in res if s["job"].startswith("two")})
        check(two == [("two-1", "ok"), ("two-2", "ok")], f"the matrix runs once per value ({two})")
        logs = "".join(pathlib.Path(s["log"]).read_text() for s in res if s["job"].startswith("two"))
        check("n=1" in logs and "n=2" in logs, "matrix values reach the step")
        notes = json.loads((out / "summary.json").read_text())["notes"]
        check(any("held by the caller" in n for n in notes), f"a gate lock its caller holds is not waited on ({notes})")
        four = "".join(pathlib.Path(s["log"]).read_text() for s in res if s["job"] == "four")
        ports = re.findall(r"^ports (\d+) (\d+)$", four, re.M)
        check(len(ports) == 1 and len(set(ports[0])) == 2 and all(int(p) > 1024 for p in ports[0]),
              f"each job gets its own free BROWSER_TEST_PORT and FUZZ_PORT ({ports})")
        ran = [s for s in res if s["status"] != "skipped" and "<<'EOF'" in pathlib.Path(s["log"]).read_text()]
        capped = [c for c in calls.read_text().splitlines() if "step.sh" in c] if calls.is_file() else []
        check(len(capped) == len(ran) > 0 and all("MemoryMax=1234M" in c and "MemorySwapMax=0" in c for c in capped),
              f"every run: step goes through the capped scope ({len(capped)} capped, {len(ran)} ran)")
        cap = json.loads((out / "summary.json").read_text()).get("memory_cap", "")
        check("MemoryMax=1234M" in cap and "MemoryMax=1234M" in (out / "summary.txt").read_text(),
              f"the summary reports the cap ({cap!r})")
        log_of = lambda job: "".join(pathlib.Path(s["log"]).read_text() for s in res if s["job"] == job)  # noqa: E731
        spans = [[float(t) for t in re.findall(r"^span ([\d.]+)$", log_of(j), re.M)] for j in ("two-1", "two-2")]
        check(all(len(x) == 2 for x in spans) and max(x[0] for x in spans) < min(x[1] for x in spans),
              f"jobs run side by side: the matrix's two 1 s steps overlap ({spans})")
        done, began = re.findall(r"^done ([\d.]+)$", log_of("five"), re.M), re.findall(r"^began ([\d.]+)$", log_of("six"), re.M)
        check(len(done) == len(began) == 1 and float(began[0]) >= float(done[0]),
              f"a job starts after the job it needs ends ({done} {began})")
        order = [s["job"] for s in res]
        plan = ["one", "two-1", "two-2", "three", "four", "five", "six"]
        check(order == sorted(order, key=plan.index) and set(order) == set(plan),
              f"the summary lists the jobs in workflow order, whatever finished first ({order})")
        check("up to 4 at a time" in json.loads((out / "summary.json").read_text()).get("jobs", ""),
              "the summary reports how many jobs ran at a time")
        three = [s["status"] for s in res if s["job"] == "three"]
        check(three == ["FAIL"], f"a pip install of a package missing here fails ({three})")
        subprocess.run(["git", "-C", str(repo), "worktree", "prune"])


if __name__ == "__main__":
    print(f"runner: {RUNNER}")
    test_own_workflow()
    test_port_names()
    test_refusals()
    test_expressions()
    test_parallel_jobs()
    test_stop_kills_steps()
    test_lock_waits_for_another_holder()
    test_memory_cap_refusal()
    test_real_cap()
    test_source_untouched()
    test_shallow_source_refused()
    test_synthetic_run()
    if fails:
        sys.exit(f"test_local_ci: {len(fails)} failed")
    print("test_local_ci: all passed")
