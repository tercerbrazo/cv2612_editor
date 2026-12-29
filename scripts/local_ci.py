#!/usr/bin/env python3
"""Runs every job and step of this repo's .github/workflows/ci.yml on this machine, on the pull
request's head merged into its base, as the hosted runner would.

  local_ci.py [--pr N | --head REF] [--base REF] [--out DIR] [--job NAME]... [--labels a,b]
              [--env K=V]... [--comment] [--keep] [--plan] [--no-memory-cap]

`run:` steps run as written; each `uses:` action maps to the local equivalent in ACTIONS below.
An action, key, shell, expression or `pip install` this file cannot map is an error, never a skip.
Machine-specific paths come from the JSON file in $CV2612_LOCAL_CI_CONFIG (default
~/.config/cv2612/local-ci.json):
  {"repos": {"owner/name": "/local/clone"},   checkouts of other repositories
   "cache": {"~/simavr-root": "/prebuilt/dir"}, every actions/cache path, to where it lives here
   "env": {"K": "V"},                          added to every step (e.g. C_INCLUDE_PATH)
   "lock": "/path/gate.lock",                  held for the whole run ($CV2612_GATE_LOCK overrides)
   "queue": "/path/merge-queue.txt",           with --front NAME: wait for the lock only in its first QUEUE_WAIT lines
   "memory_max": "6G",                         each run: step's systemd scope cap (MEMORY_DEFAULT), swap off
   "parallel_jobs": 3}                         jobs at a time (default: RAM / (2 x memory_max)); needs: still wait
Each checkout is its own clone borrowing the local clone's objects (--shared): nothing a step does to
its .git (a shallow fetch, refs, config) reaches the clone it came from, which must not be shallow.
Writes <out>/summary.txt, summary.json and one log per step; exits 1 if a step failed."""
import argparse
import concurrent.futures
import fnmatch
import glob
import hashlib
import json
import os
import pathlib
import re
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

import yaml

REPO = pathlib.Path(__file__).resolve().parent.parent
WORKFLOW = ".github/workflows/ci.yml"
CONFIG_ENV = "CV2612_LOCAL_CI_CONFIG"
LOCK_ENV = "CV2612_GATE_LOCK"
QUEUE_WAIT = 2
# the editor's browser scripts serve on these; each job gets free ones so concurrent gates never share
PORT_ENV = ("BROWSER_TEST_PORT", "FUZZ_PORT")
DEFAULT_CONFIG = "~/.config/cv2612/local-ci.json"
MEMORY_DEFAULT = "6G"
SIZE = {"": 1, "K": 1 << 10, "M": 1 << 20, "G": 1 << 30, "T": 1 << 40}
SYSTEMD_RUN = "systemd-run"

WORKFLOW_KEYS = {"name", "on", "permissions", "env", "concurrency", "jobs"}
JOB_KEYS = {"name", "runs-on", "env", "steps", "container", "timeout-minutes", "needs", "if",
            "permissions", "concurrency", "continue-on-error", "strategy"}
STEP_KEYS = {"id", "name", "run", "uses", "with", "env", "if", "working-directory", "shell",
             "continue-on-error", "timeout-minutes"}
# GitHub's defaults: no shell key runs `bash -e`, or `sh -e` inside a container
SHELLS = {None: ["bash", "-e"], "bash": ["bash", "--noprofile", "--norc", "-eo", "pipefail"],
          "sh": ["sh", "-e"]}
ACTIONS = {  # action -> its accepted `with:` keys; the local equivalent is in Job.uses
    "actions/checkout": {"repository", "ref", "path", "fetch-depth"},
    "actions/setup-node": {"node-version"},
    "actions/setup-python": {"python-version"},
    "actions/cache": {"path", "key"},
    "actions/upload-artifact": {"name", "path", "if-no-files-found"},
}
# a `pip install` step provisions the machine; here it checks the installed version instead
PIP_VERSION = {"platformio": ["pio", "--version"]}
CONTEXTS = {"github", "env", "steps", "matrix", "runner", "job"}
FUNCTIONS = {"always", "success", "failure", "cancelled", "hashFiles", "contains", "startsWith",
             "endsWith", "format", "toJSON"}
STATUS_FUNCS = ("always()", "success()", "failure()", "cancelled()")


class Unsupported(Exception):
    pass


# ---- expressions -------------------------------------------------------------------------------
TOKEN = re.compile(r"\s*(?:(?P<str>'(?:[^']|'')*')|(?P<num>\d+(?:\.\d+)?)|(?P<op>==|!=|<=|>=|&&|\|\||[!<>().,\[\]*])"
                   r"|(?P<id>[A-Za-z_][A-Za-z0-9_-]*))")


def tokenize(src):
    out, pos = [], 0
    while pos < len(src):
        if src[pos:].strip() == "":
            break
        m = TOKEN.match(src, pos)
        if not m or m.end() == pos:
            raise Unsupported(f"expression {src!r}: cannot read at {src[pos:]!r}")
        kind = m.lastgroup
        out.append((kind, m.group(kind)))
        pos = m.end()
    return out


class Expr:
    """Parses one GitHub expression; eval() takes the contexts and the status-function values."""

    def __init__(self, src):
        self.src, self.toks, self.i = src, tokenize(src), 0
        self.tree = self.parse_or()
        if self.i != len(self.toks):
            raise Unsupported(f"expression {src!r}: trailing {self.toks[self.i:]}")

    def peek(self, val=None):
        if self.i < len(self.toks) and (val is None or self.toks[self.i][1] == val):
            return self.toks[self.i]
        return None

    def take(self, val=None):
        t = self.peek(val)
        if t is None:
            raise Unsupported(f"expression {self.src!r}: expected {val or 'more'}")
        self.i += 1
        return t

    def parse_or(self):
        node = self.parse_and()
        while self.peek("||"):
            self.take()
            node = ("or", node, self.parse_and())
        return node

    def parse_and(self):
        node = self.parse_cmp()
        while self.peek("&&"):
            self.take()
            node = ("and", node, self.parse_cmp())
        return node

    def parse_cmp(self):
        node = self.parse_not()
        while self.peek() and self.peek()[1] in ("==", "!=", "<", ">", "<=", ">="):
            op = self.take()[1]
            node = ("cmp", op, node, self.parse_not())
        return node

    def parse_not(self):
        if self.peek("!"):
            self.take()
            return ("not", self.parse_not())
        return self.parse_primary()

    def parse_primary(self):
        kind, val = self.take()
        if val == "(" and kind == "op":
            node = self.parse_or()
            self.take(")")
            return node
        if kind == "str":
            return ("lit", val[1:-1].replace("''", "'"))
        if kind == "num":
            return ("lit", float(val))
        if kind != "id":
            raise Unsupported(f"expression {self.src!r}: unexpected {val!r}")
        if val in ("true", "false", "null"):
            return ("lit", {"true": True, "false": False, "null": None}[val])
        if self.peek("("):
            if val not in FUNCTIONS:
                raise Unsupported(f"expression {self.src!r}: function {val}() has no local equivalent")
            self.take()
            args = []
            while not self.peek(")"):
                args.append(self.parse_or())
                if not self.peek(")"):
                    self.take(",")
            self.take(")")
            return ("call", val, args)
        if val not in CONTEXTS:
            raise Unsupported(f"expression {self.src!r}: unknown context {val!r}")
        path = [val]
        while self.peek(".") or self.peek("["):
            if self.take()[1] == ".":
                path.append(self.take()[1])
            else:
                path.append(self.parse_primary()[1])
                self.take("]")
        return ("path", path)

    def paths(self, node=None):
        node = self.tree if node is None else node
        if node[0] == "path":
            yield node[1]
        for child in node[1:]:
            if isinstance(child, tuple):
                yield from self.paths(child)
            elif isinstance(child, list):
                for c in child:
                    if isinstance(c, tuple):
                        yield from self.paths(c)

    def eval(self, ctx, node=None):
        node = self.tree if node is None else node
        op = node[0]
        if op == "lit":
            return node[1]
        if op == "or":
            return self.eval(ctx, node[1]) or self.eval(ctx, node[2])
        if op == "and":
            return self.eval(ctx, node[1]) and self.eval(ctx, node[2])
        if op == "not":
            return not self.eval(ctx, node[1])
        if op == "cmp":
            a, b = self.eval(ctx, node[2]), self.eval(ctx, node[3])
            if isinstance(a, str) and isinstance(b, str):
                a, b = a.lower(), b.lower()
            return {"==": a == b, "!=": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[node[1]]
        if op == "path":
            path = node[1]
            if path[0] == "steps" and len(path) > 1 and path[1] not in ctx["steps"]:
                raise Unsupported(f"expression {self.src!r}: no earlier step has id {path[1]!r}")
            cur, mapped = ctx[path[0]], False
            for p in path[1:]:
                # GitHub's object filter: x.*.y is the list of every element's y
                if p == "*":
                    cur = list(cur.values()) if isinstance(cur, dict) else cur if isinstance(cur, list) else []
                    mapped = True
                elif mapped:
                    cur = [e.get(p) if isinstance(e, dict) else None for e in cur]
                else:
                    cur = cur.get(p) if isinstance(cur, dict) else None
            return cur
        name, args = node[1], [self.eval(ctx, a) for a in node[2]]
        if name in ("always", "success", "failure", "cancelled"):
            return ctx["status"][name]
        if name == "hashFiles":
            return ctx["hashFiles"](args)
        if name == "contains":
            return (args[1] in args[0]) if isinstance(args[0], list) else str(args[1]).lower() in str(args[0]).lower()
        if name == "startsWith":
            return str(args[0]).lower().startswith(str(args[1]).lower())
        if name == "endsWith":
            return str(args[0]).lower().endswith(str(args[1]).lower())
        if name == "format":
            return re.sub(r"\{(\d+)\}", lambda m: to_str(args[1 + int(m.group(1))]), args[0])
        return json.dumps(args[0])


def to_str(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return v if isinstance(v, str) else json.dumps(v)


EMBED = re.compile(r"\$\{\{(.*?)\}\}", re.S)


def embedded(text):
    return [Expr(m.group(1)) for m in EMBED.finditer(text)]


def substitute(text, ctx):
    return EMBED.sub(lambda m: to_str(Expr(m.group(1)).eval(ctx)), text)


def condition(src):
    """An `if:` as an Expr, wrapped in success() when it names no status function."""
    src = str(src).strip()
    m = re.fullmatch(r"\$\{\{(.*)\}\}", src, re.S)
    src = m.group(1).strip() if m else src
    if not any(f in src.replace(" ", "") for f in STATUS_FUNCS):
        src = f"success() && ({src})"
    return Expr(src)


# ---- the plan: every job and step, mapped or refused --------------------------------------------
def load(path):
    wf = yaml.safe_load(pathlib.Path(path).read_text())
    wf["on"] = wf.pop(True, wf.get("on"))  # YAML 1.1 reads the bare key `on` as true
    return wf


def check_keys(where, d, allowed):
    if not isinstance(d, dict):
        raise Unsupported(f"{where}: expected a mapping, got {type(d).__name__}")
    extra = set(d) - allowed
    if extra:
        raise Unsupported(f"{where}: no local equivalent for {sorted(extra)}")


def walk_strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from walk_strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from walk_strings(x)


def matrix_of(job, name):
    strategy = job.get("strategy")
    if not strategy:
        return [{}]
    check_keys(f"job {name} strategy", strategy, {"matrix", "fail-fast", "max-parallel"})
    m = dict(strategy.get("matrix") or {})
    if {"include", "exclude"} & set(m):
        raise Unsupported(f"job {name}: matrix include/exclude has no local equivalent")
    combos = [{}]
    for k, vals in m.items():
        if not isinstance(vals, list):
            raise Unsupported(f"job {name}: matrix {k} is not a list")
        combos = [dict(c, **{k: v}) for c in combos for v in vals]
    return combos


def plan(wf):
    """[(job name, matrix, job, [(index, step, kind)])]; raises Unsupported on anything unmapped."""
    check_keys("workflow", wf, WORKFLOW_KEYS)
    out = []
    for name, job in wf["jobs"].items():
        check_keys(f"job {name}", job, JOB_KEYS)
        if not str(job.get("runs-on", "")).startswith("ubuntu-"):
            raise Unsupported(f"job {name}: runs-on {job.get('runs-on')!r} is not an Ubuntu runner")
        c = job.get("container")
        if isinstance(c, dict):
            check_keys(f"job {name} container", c, {"image"})
        elif c is not None and not isinstance(c, str):
            raise Unsupported(f"job {name}: container {c!r}")
        for s in walk_strings({k: v for k, v in job.items() if k != "steps"}):
            embedded(s)
        if "if" in job:
            condition(job["if"])
        steps = []
        for i, step in enumerate(job["steps"]):
            where = f"job {name} step {i + 1} ({step_name(step)})"
            check_keys(where, step, STEP_KEYS)
            if ("run" in step) == ("uses" in step):
                raise Unsupported(f"{where}: needs exactly one of run/uses")
            for s in walk_strings(step):
                embedded(s)
            if "if" in step:
                condition(step["if"])
            if "run" in step:
                if step.get("shell") not in SHELLS:
                    raise Unsupported(f"{where}: shell {step.get('shell')!r} has no local equivalent")
                kind = "pip" if PIP.fullmatch(step["run"].strip()) else "run"
            else:
                action = step["uses"].split("@")[0]
                if action not in ACTIONS:
                    raise Unsupported(f"{where}: uses {step['uses']!r} has no local equivalent")
                check_keys(f"{where} with", step.get("with") or {}, ACTIONS[action])
                kind = action
            steps.append((i, step, kind))
        for combo in matrix_of(job, name):
            out.append((name, combo, job, steps))
    needs = {n: job.get("needs") or [] for n, _, job, _ in out}
    order, seen = [], set()

    def visit(n, stack=()):
        if n in stack:
            raise Unsupported(f"job {n}: needs cycle {stack}")
        if n in seen:
            return
        for d in [needs[n]] if isinstance(needs[n], str) else needs[n]:
            if d not in needs:
                raise Unsupported(f"job {n}: needs unknown job {d!r}")
            visit(d, stack + (n,))
        seen.add(n)
        order.append(n)

    for n in needs:
        visit(n)
    return sorted(out, key=lambda e: order.index(e[0]))


def step_name(step):
    if step.get("name"):
        return step["name"]
    if "uses" in step:
        return step["uses"]
    return "Run " + step["run"].strip().splitlines()[0]


PIP = re.compile(r"pip install ((?:\S+ ?)+)")


# ---- execution ---------------------------------------------------------------------------------
def sh(*cmd, cwd=None, check=True):
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if check and r.returncode:
        raise SystemExit(f"local_ci: {' '.join(map(str, cmd))}: exit {r.returncode}\n{r.stderr.strip()}")
    return r.stdout.strip()


def read_kv_file(path):
    """$GITHUB_OUTPUT / $GITHUB_ENV: name=value lines and name<<DELIM heredocs."""
    out, lines = {}, pathlib.Path(path).read_text().splitlines() if pathlib.Path(path).exists() else []
    i = 0
    while i < len(lines):
        line = lines[i]
        if "<<" in line and ("=" not in line or line.index("<<") < line.index("=")):
            k, delim = line.split("<<", 1)
            j = lines.index(delim, i + 1)
            out[k] = "\n".join(lines[i + 1:j])
            i = j + 1
            continue
        if "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
        elif line.strip():
            raise Unsupported(f"{path}: unreadable line {line!r}")
        i += 1
    return out


def expand_vars(text, env):
    return re.sub(r"\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?", lambda m: env.get(m.group(1), ""), text)


class Run:
    def __init__(self, args, config):
        self.args, self.config, self.results, self.notes = args, config, [], []
        self.out = pathlib.Path(args.out).resolve()
        self.repo = pathlib.Path(args.repo).resolve()
        self.clones = []  # removed at the end
        self.procs, self.stopping, self.order = set(), False, {}

    def clone(self, src, path):
        """A checkout's own repository: src's objects borrowed read-only, its origin's refs and url copied."""
        if sh("git", "-C", src, "rev-parse", "--is-shallow-repository") != "false":
            raise SystemExit(f"local_ci: {src} is a shallow repository; run `git -C {src} fetch --unshallow` first")
        sh("git", "clone", "-q", "--shared", "--no-checkout", str(src), str(path))
        self.clones.append(path)
        sh("git", "-C", path, "fetch", "-q", "--prune", "--no-tags", str(src),
           "+refs/remotes/origin/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*")
        url = sh("git", "-C", src, "remote", "get-url", "origin", check=False)
        if url:
            sh("git", "-C", path, "remote", "set-url", "origin", url)
        else:
            sh("git", "-C", path, "remote", "remove", "origin")

    def checkout(self, path, rev):
        sh("git", "-C", path, "checkout", "-q", "--detach", rev)
        for ref in sh("git", "-C", path, "for-each-ref", "--format=%(refname)", "refs/heads").split():
            sh("git", "-C", path, "update-ref", "-d", ref)

    def cleanup(self):
        for path in reversed(self.clones):
            shutil.rmtree(path, ignore_errors=True)

    def merge(self):
        """The commit a pull_request run checks out: head merged into base."""
        a = self.args
        path = self.merged = self.out / "merge"
        self.clone(self.repo, path)
        if a.fetch:
            sh("git", "-C", path, "fetch", "-q", "origin", *a.fetch)
        where = path if a.fetch else self.repo
        self.head = sh("git", "-C", where, "rev-parse", a.head + "^{commit}")
        self.base = sh("git", "-C", where, "rev-parse", a.base + "^{commit}")
        self.checkout(path, self.base)
        env = dict(os.environ, GIT_AUTHOR_NAME="local-ci", GIT_AUTHOR_EMAIL="local-ci@example.com",
                   GIT_COMMITTER_NAME="local-ci", GIT_COMMITTER_EMAIL="local-ci@example.com")
        r = subprocess.run(["git", "merge", "--no-ff", "--no-edit", "-q", self.head], cwd=path, env=env,
                           capture_output=True, text=True)
        if r.returncode:
            raise SystemExit(f"local_ci: {a.head} does not merge cleanly into {a.base}:\n{r.stdout}{r.stderr}")
        self.sha = sh("git", "-C", path, "rev-parse", "HEAD")

    def github(self, ws, temp):
        a = self.args
        pr = {"number": a.pr, "labels": [{"name": l} for l in a.labels],
              "base": {"sha": self.base, "ref": a.base_ref}, "head": {"sha": self.head, "ref": a.head_ref}}
        return {"ref": f"refs/pull/{a.pr}/merge" if a.pr else f"refs/heads/{a.head_ref}",
                "sha": self.sha, "token": a.token, "workspace": str(ws), "repository": a.slug,
                "event_name": "pull_request", "head_ref": a.head_ref, "base_ref": a.base_ref,
                "event": {"pull_request": pr}, "run_id": "0", "actor": "local-ci"}

    def run_all(self):
        """Jobs run side by side as on the hosted runners, up to self.parallel; a job starts after its needs."""
        self.merge()
        wf = load(self.out / "merge" / WORKFLOW)
        pool = concurrent.futures.ThreadPoolExecutor(self.parallel)
        futures = {}
        try:
            for name, combo, job, steps in plan(wf):
                if self.args.job and name not in self.args.job:
                    self.notes.append(f"job {name}: not selected (--job)")
                    continue
                j = Job(self, wf, name, combo, job, steps)
                self.order[j.tag] = len(self.order)
                needs = job.get("needs") or []
                deps = [f for n in ([needs] if isinstance(needs, str) else needs) for f in futures.get(n, [])]
                futures.setdefault(name, []).append(pool.submit(self.after, deps, j))
            return any([f.result() for fs in futures.values() for f in fs])
        except BaseException:
            self.stop()
            raise
        finally:
            pool.shutdown(wait=True, cancel_futures=True)

    @staticmethod
    def after(deps, job):
        concurrent.futures.wait(deps)
        return job.run()

    def stop(self):
        self.stopping = True
        for p in list(self.procs):
            p.kill()


class Job:
    def __init__(self, run, wf, name, combo, job, steps):
        self.r, self.wf, self.name, self.combo, self.job, self.steps = run, wf, name, combo, job, steps
        tag = name + "".join(f"-{v}" for v in combo.values())
        self.dir = run.out / tag
        self.tag = tag
        self.ws, self.temp, self.home = self.dir / "ws", self.dir / "temp", self.dir / "home"
        for d in (self.ws, self.temp, self.home):
            d.mkdir(parents=True, exist_ok=True)
        self.added_env = {}
        self.rewrites = {}  # cache path as written -> local directory
        self.path_add = []
        self.step_ctx = {}
        self.status = {"always": True, "success": True, "failure": False, "cancelled": False}
        c = job.get("container")
        self.image = c.get("image") if isinstance(c, dict) else c

    def ctx(self, env):
        return {"github": self.r.github(self.ws, self.temp), "env": env, "steps": self.step_ctx,
                "matrix": self.combo, "runner": {"temp": str(self.temp), "os": "Linux"},
                "job": {}, "status": self.status, "hashFiles": self.hash_files}

    def hash_files(self, patterns):
        files = sorted({f for p in patterns for f in glob.glob(str(self.ws / p), recursive=True)})
        if not files:
            return ""
        h = hashlib.sha256()
        for f in files:
            h.update(hashlib.sha256(pathlib.Path(f).read_bytes()).digest())
        return h.hexdigest()

    def base_env(self):
        g = self.r.github(self.ws, self.temp)
        env = dict(self.r.config.get("env", {}))
        env.update({k: str(free_port()) for k in PORT_ENV})
        env.update(self.r.args.env)
        env.update({"CI": "true", "GITHUB_WORKSPACE": str(self.ws), "RUNNER_TEMP": str(self.temp),
                    "GITHUB_HEAD_REF": g["head_ref"], "GITHUB_BASE_REF": g["base_ref"],
                    "GITHUB_EVENT_NAME": g["event_name"], "GITHUB_REPOSITORY": g["repository"],
                    "GITHUB_SHA": g["sha"], "GITHUB_REF": g["ref"], "GITHUB_EVENT_PATH": str(self.dir / "event.json"),
                    "RUNNER_OS": "Linux"})
        (self.dir / "event.json").write_text(json.dumps(g["event"]))
        return env

    def layer(self, env, extra):
        for k, v in (extra or {}).items():
            env[k] = substitute(to_str(v), self.ctx(env))
        return env

    def run(self):
        env = self.layer(self.base_env(), self.wf.get("env"))
        env = self.layer(env, self.job.get("env"))
        self.job_env = env
        if "if" in self.job and not condition(self.job["if"]).eval(self.ctx(env)):
            self.record(None, "job if: false", "skipped", 0, 0, "")
            return False
        deadline = time.time() + 60 * float(self.job.get("timeout-minutes", 360))
        failed = False
        for i, step, kind in self.steps:
            if self.r.stopping:
                return True
            senv = self.layer(dict(env, **self.extra_env()), step.get("env"))
            ctx = self.ctx(senv)
            if "if" in step and not condition(step["if"]).eval(ctx) or "if" not in step and not self.status["success"]:
                self.record(i, step_name(step), "skipped", None, 0, "")
                self.set_step(step, "skipped", {})
                continue
            log = self.dir / f"{i + 1:02d}.log"
            t0 = time.time()
            limit = min(deadline - t0, 60 * float(step.get("timeout-minutes", 360)))
            try:
                rc, outputs = (self.run_step if kind in ("run", "pip") else self.uses)(step, kind, senv, ctx, log, limit)
            except subprocess.TimeoutExpired:
                rc, outputs = 124, {}
                with open(log, "a") as f:
                    f.write(f"\nlocal_ci: timed out after {limit:.0f}s\n")
            except OSError as e:
                rc, outputs = 127, {}
                with open(log, "a") as f:
                    f.write(f"\nlocal_ci: {e}\n")
            ok = rc == 0 or bool(step.get("continue-on-error"))
            self.set_step(step, "success" if rc == 0 else "failure", outputs)
            self.record(i, step_name(step), "ok" if rc == 0 else "FAIL", rc, time.time() - t0, log)
            if not ok:
                failed = True
                self.status.update(success=False, failure=True)
        return failed

    def extra_env(self):
        e = dict(self.added_env)
        if self.path_add:
            e["PATH"] = os.pathsep.join(self.path_add + [os.environ["PATH"]])
        return e

    def set_step(self, step, outcome, outputs):
        if "id" in step:
            self.step_ctx[step["id"]] = {"outputs": outputs, "outcome": outcome, "conclusion": outcome}

    def record(self, i, name, status, rc, secs, log):
        self.r.results.append({"job": self.tag, "step": None if i is None else i + 1, "name": name,
                               "status": status, "rc": rc, "seconds": round(secs, 1), "log": str(log)})
        print(f"[{self.tag} {'' if i is None else i + 1}] {status:7} rc={rc} {secs:6.1f}s  {name}", flush=True)

    def files(self):
        names = {"GITHUB_OUTPUT": "out", "GITHUB_ENV": "env", "GITHUB_PATH": "path", "GITHUB_STEP_SUMMARY": "summary.md"}
        paths = {k: self.dir / f"step.{v}" for k, v in names.items()}
        for k, p in paths.items():
            if k != "GITHUB_STEP_SUMMARY":
                p.write_text("")
        return paths

    def run_step(self, step, kind, env, ctx, log, limit):
        script = substitute(step["run"], ctx)
        if kind == "pip":
            return self.pip(expand_vars(script, env), log)
        for written, local in self.rewrites.items():
            for form in (written, written.replace("~/", "$HOME/", 1), written.replace("~/", "${HOME}/", 1)):
                script = script.replace(form, local)
        files = self.files()
        env = dict(os.environ, **env, **{k: str(v) for k, v in files.items()})
        cwd = self.ws / substitute(step.get("working-directory", "."), ctx)
        shell = SHELLS[step.get("shell")] if step.get("shell") or not self.image else SHELLS["sh"]
        script_file = self.dir / "step.sh"
        script_file.write_text(script)
        if self.image:
            cmd = self.docker(env, cwd, shell + [str(script_file)])
        else:
            cmd = shell + [str(script_file)]
        cmd = self.r.cap + cmd
        with open(log, "w") as f:
            f.write(f"$ {' '.join(shell)} <<'EOF'\n{script}\nEOF\n")
            f.flush()
            proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=f, stderr=subprocess.STDOUT)
            self.r.procs.add(proc)
            try:
                rc = proc.wait(timeout=limit)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
            finally:
                self.r.procs.discard(proc)
        outputs = read_kv_file(files["GITHUB_OUTPUT"])
        self.added_env.update(read_kv_file(files["GITHUB_ENV"]))
        self.path_add = [p for p in files["GITHUB_PATH"].read_text().splitlines() if p] + self.path_add
        return rc, outputs

    def docker(self, env, cwd, cmd):
        common = sh("git", "-C", self.ws, "rev-parse", "--path-format=absolute", "--git-common-dir")
        mounts = [self.dir, pathlib.Path(common)] + alternates(pathlib.Path(common) / "objects")
        passed = {k: v for k, v in env.items() if k not in os.environ or os.environ[k] != v}
        passed["HOME"] = str(self.home)
        args = ["docker", "run", "--rm", "--user", f"{os.getuid()}:{os.getgid()}", "-w", str(cwd)]
        if self.r.cap:  # the scope caps the docker client, not the container
            args += [f"--memory={self.r.args.memory_max}", f"--memory-swap={self.r.args.memory_max}"]
        for m in mounts:
            args += ["-v", f"{m}:{m}"]
        for k, v in passed.items():
            args += ["-e", f"{k}={v}"]
        return args + [self.image] + cmd

    def pip(self, script, log):
        lines = []
        rc = 0
        for req in shlex.split(PIP.fullmatch(script.strip()).group(1)):
            pkg, _, want = req.partition("==")
            if pkg in PIP_VERSION:
                r = subprocess.run(PIP_VERSION[pkg], capture_output=True, text=True)
                have = (re.findall(r"\d+\.\d+(?:\.\d+)?", r.stdout) or [None])[-1] if r.returncode == 0 else None
            else:
                r = subprocess.run([sys.executable, "-c", f"import importlib.metadata as m; print(m.version({pkg!r}))"],
                                   capture_output=True, text=True)
                have = r.stdout.strip() if r.returncode == 0 else None
            if have is None:
                lines.append(f"{pkg}: not installed here (CI installs {req})")
                rc = 1
            elif want and have != want:
                note = f"{pkg} {have} here, CI pins {want}"
                lines.append("WARNING " + note)
                self.r.notes.append(f"{self.tag}: {note}")
            else:
                lines.append(f"{pkg} {have}")
        log.write_text(f"$ {script}  (local: checks the installed version)\n" + "\n".join(lines) + "\n")
        return rc, {}

    def uses(self, step, action, env, ctx, log, limit):
        w = {k: substitute(to_str(v), ctx) for k, v in (step.get("with") or {}).items()}
        msg, outputs, rc = [], {}, 0
        if action == "actions/checkout":
            repo = w.get("repository")
            dest = self.ws / w.get("path", ".")
            if not repo or repo == self.r.args.slug:
                ref = w.get("ref")
                self.r.clone(self.r.merged, dest)
                self.r.checkout(dest, self.r.sha if not ref else ref if re.fullmatch(r"[0-9a-f]{40}", ref) else f"origin/{ref}")
                msg.append(f"clone of {self.r.repo.name} at {sh('git', '-C', dest, 'rev-parse', 'HEAD')} in {dest}")
            else:
                local = self.r.config.get("repos", {}).get(repo)
                if not local:
                    raise SystemExit(f"local_ci: {step_name(step)} checks out {repo}: add its clone to \"repos\" in the config")
                local = os.path.expanduser(local)
                ref = w.get("ref") or "main"
                self.r.clone(local, dest)
                sh("git", "-C", dest, "fetch", "-q", "origin")
                rev = ref if re.fullmatch(r"[0-9a-f]{40}", ref) else f"origin/{ref}"
                self.r.checkout(dest, rev)
                sha = sh("git", "-C", dest, "rev-parse", "HEAD")
                self.r.paired.append(f"{repo}@{ref} {sha}")
                msg.append(f"clone of {repo} {rev} = {sha} in {dest}")
        elif action == "actions/setup-node":
            have = sh("node", "--version").lstrip("v")
            want = w.get("node-version", "")
            msg.append(f"node {have} here, CI sets up {want}")
            if want and have.split(".")[0] != want.split(".")[0]:
                rc = 1
        elif action == "actions/setup-python":
            have = sh(sys.executable, "--version").split()[-1]
            want = w.get("python-version", "")
            msg.append(f"python {have} here, CI sets up {want}")
            if want and not have.startswith(want + "."):
                self.r.notes.append(f"{self.tag}: python {have} here, CI sets up {want}")
        elif action == "actions/cache":
            cache = self.r.config.get("cache", {})
            for p in [p for p in w["path"].splitlines() if p.strip()]:
                if p not in cache:
                    raise SystemExit(f"local_ci: cache path {p!r} ({step_name(step)}) has no local directory: "
                                     f"add it to \"cache\" in the config")
                local = os.path.expanduser(cache[p])
                if not os.path.isdir(local):
                    raise SystemExit(f"local_ci: cache {p!r} -> {local}: not a directory")
                if os.path.realpath(os.path.expanduser(p)) != os.path.realpath(local):
                    self.rewrites[p] = local
                msg.append(f"cache {p} -> {local} (hit)")
            outputs["cache-hit"] = "true"
        elif action == "actions/upload-artifact":
            dest = self.r.out / "artifacts" / w["name"]
            n = 0
            for pat in [p for p in w["path"].splitlines() if p.strip()]:
                for f in glob.glob(str(self.ws / pat.strip()), recursive=True):
                    rel = pathlib.Path(f).relative_to(self.ws)
                    (dest / rel).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(f, dest / rel)
                    n += 1
            msg.append(f"{n} files copied to {dest}")
            if n == 0 and w.get("if-no-files-found", "warn") == "error":
                rc = 1
        log.write_text(f"uses: {step['uses']} with {w}\n" + "\n".join(msg) + "\n")
        return rc, outputs


def alternates(objects):
    """Every object directory a clone borrows from, followed through chained --shared clones."""
    out, todo = [], [objects]
    while todo:
        f = todo.pop() / "info" / "alternates"
        for line in f.read_text().splitlines() if f.is_file() else []:
            if line.strip() and not line.startswith("#"):
                p = (f.parent.parent / line.strip()).resolve()
                if p not in out:
                    out.append(p)
                    todo.append(p)
    return out


def memory_cap(limit, enabled=True):
    """The prefix every run: step goes under: a user systemd scope capped at `limit`, swap off."""
    if not enabled:
        return []
    if not re.fullmatch(r"\d+[KMGT]?", str(limit)):
        raise SystemExit(f"local_ci: memory_max {limit!r}: expected bytes or a K/M/G/T size")
    prefix = [SYSTEMD_RUN, "--user", "--scope", "-q", "-p", f"MemoryMax={limit}", "-p", "MemorySwapMax=0", "--"]
    probe = shutil.which(SYSTEMD_RUN) and subprocess.run(prefix + ["true"], capture_output=True).returncode == 0
    if not probe:
        raise SystemExit(f"local_ci: `{SYSTEMD_RUN} --user --scope` cannot cap the steps' memory here; "
                         "pass --no-memory-cap to run them uncapped")
    return prefix


def parallel_jobs(config, memory_max):
    """(jobs at a time, why): the config's parallel_jobs, else RAM over two gates' worth of capped steps."""
    if "parallel_jobs" in config:
        n = int(config["parallel_jobs"])
        if n < 1:
            raise SystemExit(f"local_ci: parallel_jobs {n}: expected 1 or more")
        return n, f"up to {n} at a time (config parallel_jobs)"
    m = re.fullmatch(r"(\d+)([KMGT]?)", str(memory_max))
    if not m:
        raise SystemExit(f"local_ci: memory_max {memory_max!r}: expected bytes or a K/M/G/T size")
    ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    n = max(1, ram // (2 * int(m[1]) * SIZE[m[2]]))
    return n, f"up to {n} at a time ({ram >> 30} GiB RAM / (2 gates x {memory_max} per step))"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def ancestors():
    pid, out = os.getpid(), set()
    while pid > 1:
        out.add(pid)
        pid = int(pathlib.Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[1])
    return out


def lock_holders(path):
    ino = os.stat(path).st_ino
    lines = pathlib.Path("/proc/locks").read_text().splitlines() if os.path.exists("/proc/locks") else []
    return {int(f[4]) for f in (l.split() for l in lines) if len(f) > 5 and f[1] == "FLOCK" and f[5].endswith(f":{ino}")}


def queue_position(queue, front):
    names = [l.split()[0] for l in pathlib.Path(queue).read_text().splitlines() if l.strip() and not l.startswith("#")]
    return names.index(front) + 1 if front in names else None


def take_lock(path, queue=None, front=None):
    """Holds the gate lock for the whole run; a caller already holding it (flock <lock> local_ci.py) counts."""
    import fcntl
    f = open(path, "a")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return f, "taken"
    except BlockingIOError:
        if lock_holders(path) & ancestors():
            return f, "held by the caller"
    if queue:
        pos = queue_position(queue, front)
        if pos is None or pos > QUEUE_WAIT:
            raise SystemExit(f"local_ci: {front!r} is at position {pos} of {queue}; only the first {QUEUE_WAIT} wait for the gate lock")
    print(f"local_ci: waiting for the gate lock {path}", flush=True)
    fcntl.flock(f, fcntl.LOCK_EX)
    return f, "taken after waiting"


def load_config():
    path = pathlib.Path(os.path.expanduser(os.environ.get(CONFIG_ENV) or DEFAULT_CONFIG))
    if not path.is_file():
        if os.environ.get(CONFIG_ENV):
            raise SystemExit(f"local_ci: ${CONFIG_ENV}={path}: no such file")
        return {}, None
    return json.loads(path.read_text()), path


def summary(run, args, started):
    res = sorted(run.results, key=lambda r: (run.order.get(r["job"], -1), r["step"] or 0))
    counts = {s: sum(r["status"] == s for r in res) for s in ("ok", "FAIL", "skipped")}
    lines = [f"head {run.head}  base {run.base}  merge {run.sha}"]
    lines += [f"paired {p}" for p in run.paired]
    lines += [f"{r['job']:14} {str(r['step'] or ''):>2} {r['status']:7} rc={r['rc']} {r['seconds']:7.1f}s  {r['name']}" for r in res]
    lines.append(f"MEMORY {run.cap_note}")
    lines.append(f"JOBS {run.parallel_note}")
    lines += [f"NOTE {n}" for n in run.notes]
    lines.append(f"{counts['ok']} ok, {counts['FAIL']} failed, {counts['skipped']} skipped, "
                 f"{len(res)} steps, {time.time() - started:.0f}s")
    text = "\n".join(lines) + "\n"
    (run.out / "summary.txt").write_text(text)
    (run.out / "summary.json").write_text(json.dumps({"head": run.head, "base": run.base, "merge": run.sha,
                                                       "paired": run.paired, "memory_cap": run.cap_note, "jobs": run.parallel_note,
                                                       "notes": run.notes, "steps": res}, indent=1))
    return text, counts


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--repo", default=str(REPO))
    p.add_argument("--pr", type=int, help="pull request number: head, base and labels from gh")
    p.add_argument("--head", help="commit to check (default HEAD; with --pr, the PR's head)")
    p.add_argument("--head-ref", help="branch name the workflow sees as GITHUB_HEAD_REF")
    p.add_argument("--base", help="base to merge into (default origin/main or the PR's base)")
    p.add_argument("--labels", help="comma-separated PR labels, instead of reading them with gh")
    p.add_argument("--out", help="output directory (default: a new one under $TMPDIR)")
    p.add_argument("--job", action="append", help="run only this job (repeatable)")
    p.add_argument("--env", action="append", default=[], help="K=V added to every step (repeatable)")
    p.add_argument("--comment", action="store_true", help="post the summary on the PR with gh")
    p.add_argument("--front", help="this gate's name in the config's merge queue (required with \"queue\")")
    p.add_argument("--keep", action="store_true", help="keep the job clones")
    p.add_argument("--plan", action="store_true", help="only map every step and print the plan")
    p.add_argument("--no-memory-cap", action="store_true", help="run the steps without the systemd memory cap")
    a = p.parse_args(argv)
    if a.plan:
        for name, combo, _job, steps in plan(load(pathlib.Path(a.repo) / WORKFLOW)):
            for i, step, kind in steps:
                print(f"{name}{combo or ''} {i + 1:2} {kind:24} {step_name(step)}")
        return 0
    config, cpath = load_config()
    a.memory_max = str(config.get("memory_max", MEMORY_DEFAULT))
    cap = memory_cap(a.memory_max, not a.no_memory_cap)
    a.env = dict(kv.split("=", 1) for kv in a.env)
    url = sh("git", "-C", a.repo, "remote", "get-url", "origin")
    a.slug = re.search(r"[:/]([^/:]+/[^/]+?)(?:\.git)?/?$", url).group(1)
    labels = None if a.labels is None else [l for l in a.labels.split(",") if l]
    if a.pr:
        pr = json.loads(sh("gh", "pr", "view", str(a.pr), "--repo", a.slug, "--json",
                           "headRefName,headRefOid,baseRefName,labels"))
        a.fetch = [pr["headRefOid"], pr["baseRefName"]]
        a.head = a.head or pr["headRefOid"]
        a.head_ref = a.head_ref or pr["headRefName"]
        a.base_ref = pr["baseRefName"]
        a.base = a.base or f"origin/{pr['baseRefName']}"
        labels = labels if labels is not None else [l["name"] for l in pr["labels"]]
    else:
        a.fetch = []
        a.head = a.head or "HEAD"
        a.head_ref = a.head_ref or sh("git", "-C", a.repo, "rev-parse", "--abbrev-ref", a.head)
        a.base = a.base or "origin/main"
        a.base_ref = a.base.removeprefix("origin/")
    a.labels = labels or []
    a.token = sh("gh", "auth", "token", check=False) if shutil.which("gh") else ""
    a.out = a.out or tempfile.mkdtemp(prefix="local-ci-")
    pathlib.Path(a.out).mkdir(parents=True, exist_ok=True)
    if any(pathlib.Path(a.out).iterdir()):
        raise SystemExit(f"local_ci: {a.out} is not empty")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit("local_ci: terminated"))  # so the clones go
    lock = os.environ.get(LOCK_ENV) or config.get("lock")
    lock_note = "no gate lock configured: concurrent gates may collide"
    if lock:
        queue = config.get("queue")
        if queue and not a.front:
            raise SystemExit("local_ci: the config names a merge queue: pass --front <your line's name>")
        held, how = take_lock(os.path.expanduser(lock), queue and os.path.expanduser(queue), a.front)
        lock_note = f"gate lock {lock} {how}"
    run = Run(a, config)
    run.paired = []
    run.parallel, run.parallel_note = parallel_jobs(config, a.memory_max)
    run.cap = cap
    run.cap_note = (f"every run: step under {SYSTEMD_RUN} --user --scope, MemoryMax={a.memory_max} MemorySwapMax=0"
                    if cap else "NO memory cap (--no-memory-cap)")
    started = time.time()
    try:
        failed = run.run_all()
    finally:
        if not a.keep:
            run.cleanup()
    run.notes.append(lock_note)
    if cpath:
        run.notes.append(f"config {cpath}")
    text, counts = summary(run, a, started)
    print(text, end="")
    if a.comment:
        if not a.pr:
            raise SystemExit("local_ci: --comment needs --pr")
        verdict = "FAILED" if failed else "passed"
        body = (f"Local CI {verdict}: every step of `{WORKFLOW}`, run by `{pathlib.Path(__file__).name}`"
                f" (`{' '.join(['local_ci.py'] + (argv if argv is not None else sys.argv[1:]))}`)\n\n```\n{text}```\n")
        sh("gh", "pr", "comment", str(a.pr), "--repo", a.slug, "--body", body)
    return 1 if failed or counts["FAIL"] else 0


if __name__ == "__main__":
    sys.exit(main())
