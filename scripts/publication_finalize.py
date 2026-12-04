"""Opt-in, exact-head editorial merge; run only from the trusted main workflow.

The PR-body handoff is an editorial attestation by trusted repository writers,
not cryptographic proof that two GPT runs have different human operators.
No PR code/artifact is executed and no credentials are provisioned here.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    from .photo_stories import STORY_RECORD_PATHS
    from .review_release_guard import GitHub as ReadGitHub, owner_check, require, sha
except ImportError:
    from photo_stories import STORY_RECORD_PATHS
    from review_release_guard import GitHub as ReadGitHub, owner_check, require, sha

REPO = "RollNuts/mihassei-news"
ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ".github/workflows/check.yml"
NOTICE = re.compile(r"Publication notice ([a-f0-9]{40}) \(PR #([1-9][0-9]{0,8})\) (publish|verify|photo|skip)")
VERIFY = "/actions/workflows/verify-public-photos.yml/dispatches"
MOTION = "/actions/workflows/auto-motion-clips.yml/dispatches"
MARKER = re.compile(r"<!-- publication-finalize\s*\n(.*?)\n-->", re.S)
RUN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{7,199}")
LOGIN = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})")
ORDINARY_MARKER = re.compile(r"<!-- ordinary-editorial-merge\s*\n(.*?)\n-->", re.S)
LEGACY_STORIES = "content/photo_stories.json"
STORY_FILES = STORY_RECORD_PATHS | {LEGACY_STORIES}
DATA = STORY_RECORD_PATHS | frozenset({
    "content/articles.json", "content/serials.json", "content/visual_reviews.json",
    "content/approved_photos.json", "content/market_outlook.json",
    "content/market_outlooks.json", "content/market_bulletins.json",
    "content/market_figures.json", "content/photo_stories.json",
    "content/photo_issues.json", "content/photo_editions.json",
    "assets/generated/manifest.json",
})
EDITORIAL_DOCS = frozenset({"docs/DAILY_EDITORIAL_BRIEF.md", "docs/EDITORIAL_IDEAS.md"})
BROADCAST_DATA = frozenset({"content/articles.json", "content/broadcasts.json"})
MEDIA = re.compile(r"assets/(?:generated|editorial-scenes|article-diagrams|photos)/[a-z0-9][a-z0-9-]*\.(?:jpg|jpeg|png|svg)")
SOURCE = re.compile(r"maintenance/(?:native-image-candidates|photo-issues|editorial-scenes|article-diagrams)/[a-z0-9][a-z0-9/._-]*\.(?:json|png|jpg|jpeg|txt|part-[0-9]+)")
PLAN = re.compile(r"maintenance/photo-issue-plans/[a-z0-9]+(?:-[a-z0-9]+)*/[a-z0-9][a-z0-9-]*\.json")
DAILY_SNAPSHOT = re.compile(r"analytics/daily/([0-9]{4}-[0-9]{2}-[0-9]{2})\.json")
KIND_DATA = {
    "news": {"content/articles.json"},
    "market": {"content/articles.json", "content/serials.json", "content/market_outlook.json",
               "content/market_outlooks.json", "content/market_bulletins.json", "content/market_figures.json"},
    "cast_story": STORY_FILES,
    "photo_issue": {"content/photo_issues.json", "content/photo_editions.json", "content/photo_stories.json"},
}
COMMON_DATA = {"content/visual_reviews.json", "content/approved_photos.json", "assets/generated/manifest.json"}
PHOTO_VALIDATION = """from pathlib import Path
from scripts.photo_issues import load_photo_issues, published_issues
from scripts.photo_stories import read_story_document, validate_photo_stories
from scripts.photo_editions import load_photo_editions
root = Path.cwd()
catalog = load_photo_issues(root)
published = published_issues(catalog, root=root)
validate_photo_stories(read_story_document(root),
                       catalog=catalog, published=published, root=root)
load_photo_editions(root, catalog=catalog, published=published)
"""


def allowed(path):
    return (isinstance(path, str) and ".." not in path and "//" not in path
            and (path in DATA or path in EDITORIAL_DOCS or MEDIA.fullmatch(path)
                 or SOURCE.fullmatch(path) or PLAN.fullmatch(path)))


def allowed_for(kind, path):
    if kind == "cast_story":
        return isinstance(path, str) and path in STORY_FILES
    return (allowed(path) and (path not in DATA or path in KIND_DATA[kind] | COMMON_DATA)
            and (not PLAN.fullmatch(path) or kind == "photo_issue"))


def approval(pr):
    blocks = MARKER.findall(pr.get("body") or "")
    require(len(blocks) == 1, "Exactly one publication-finalize handoff is required")
    obj = json.loads(blocks[0])
    required = {"version", "kind", "approved_head", "authorized_by", "author_run",
                "reviewer_run", "first_read", "merge_after_ci"}
    require(isinstance(obj, dict) and required <= obj.keys()
            and obj.keys() <= required | {"article_sha256"}, "Invalid handoff fields")
    require(type(obj["version"]) is int and obj["version"] == 1
            and obj["merge_after_ci"] is True and obj["first_read"] == "passed",
            "Explicit passed first read and merge opt-in are required")
    require(obj["kind"] in {"news", "market", "cast_story", "photo_issue"}, "Invalid publication kind")
    sha(obj["approved_head"])
    require(isinstance(obj["authorized_by"], str) and LOGIN.fullmatch(obj["authorized_by"]), "Invalid maintainer")
    require(all(isinstance(obj[k], str) and RUN.fullmatch(obj[k]) for k in ("author_run", "reviewer_run")), "Missing actual run references")
    if obj["kind"] in {"news", "market"}:
        require(obj["author_run"] != obj["reviewer_run"], "News/market require an independent reviewer run")
        fingerprints = obj.get("article_sha256")
        require(isinstance(fingerprints, dict) and (fingerprints or obj["kind"] == "market"), "Article fingerprints required")
        require(all(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", k) and isinstance(v, str)
                    and re.fullmatch(r"[a-f0-9]{64}", v) for k, v in fingerprints.items()), "Invalid article fingerprints")
    return obj


def handoff(pr):
    body = pr.get("body") or ""
    if "<!-- ordinary-editorial-merge" not in body:
        return approval(pr) if MARKER.search(body) else None
    require("<!-- publication-finalize" not in body and body.count("<!-- ordinary-editorial-merge") == 1,
            "Only one ordinary editorial handoff is permitted")
    block = ORDINARY_MARKER.search(body)
    require(block, "Malformed ordinary editorial handoff")
    obj = json.loads(block[1])
    required = {"version", "approved_head", "authorized_by", "editor_run", "merge_after_ci"}
    require(isinstance(obj, dict) and required <= obj.keys() <= required | {"broadcast_slug"}
            and ("broadcast_slug" not in obj or isinstance(obj["broadcast_slug"], str)
                 and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", obj["broadcast_slug"]))
            and type(obj["version"]) is int and obj["version"] == 1 and obj["merge_after_ci"] is True
            and isinstance(obj["authorized_by"], str) and LOGIN.fullmatch(obj["authorized_by"])
            and isinstance(obj["editor_run"], str) and RUN.fullmatch(obj["editor_run"]),
            "Invalid ordinary editorial approval")
    sha(obj["approved_head"])
    return {**obj, "kind": "ordinary_editorial"}


class GitHub(ReadGitHub):
    def verify_body_editor(self, pr, login):
        # On workflow_run GitHub sends the CI author, not the PR-body editor.
        # Read the authenticated actor and the exact body together.
        query = ('query($number:Int!){repository(owner:"RollNuts",name:"mihassei-news"){'
                 'pullRequest(number:$number){body headRefOid author{login} editor{login} lastEditedAt}}}')
        request = urllib.request.Request("https://api.github.com/graphql",
            data=json.dumps({"query": query, "variables": {"number": pr["number"]}}).encode(),
            headers={"Authorization": "Bearer " + os.environ["GH_TOKEN"], "Content-Type": "application/json",
                     "User-Agent": "Veripsa-exact-head-finalizer"})
        result = self.read_json(request, 512 * 1024)
        require(not result.get("errors"), "GitHub could not establish the PR-body editor")
        snapshot = result["data"]["repository"]["pullRequest"]
        actor = snapshot["editor"] if snapshot["lastEditedAt"] is not None else snapshot["author"]
        require(actor and actor["login"] == login and snapshot["headRefOid"] == pr["head"]["sha"]
                and snapshot["body"] == pr["body"], "Current PR-body editor did not authorize the exact handoff")

    def get(self, path):
        if path != "":
            return super().get(path)
        # The inherited path reader deliberately rejects an empty path. Read
        # only this exact repository root, through the same no-redirect opener.
        headers = {"Accept": "application/vnd.github+json", "Cache-Control": "no-cache",
                   "User-Agent": "Veripsa-exact-head-finalizer"}
        if os.environ.get("GH_TOKEN"):
            headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
        request = urllib.request.Request("https://api.github.com/repos/" + REPO, headers=headers)
        return self.read_json(request, 64 * 1024)

    def request(self, method, path, body):
        require(method in {"PUT", "POST"} and
                (method == "PUT" and re.fullmatch(r"/pulls/[1-9][0-9]*/merge", path)
                 or method == "POST" and (path == VERIFY or path == MOTION and body == {"ref": "main"})),
                "Unapproved API mutation")
        token = os.environ.get("GH_TOKEN")
        require(bool(token), "Missing workflow token")
        request = urllib.request.Request("https://api.github.com/repos/" + REPO + path,
            data=json.dumps(body).encode(), method=method, headers={
                "Accept": "application/vnd.github+json", "Content-Type": "application/json",
                "Authorization": "Bearer " + token, "User-Agent": "Veripsa-exact-head-finalizer",
                "X-GitHub-Api-Version": "2022-11-28"})
        # The inherited opener refuses redirects, including credential-bearing ones.
        try:
            with self.opener.open(request, timeout=20) as response:
                raw = response.read(64 * 1024 + 1)
        except urllib.error.HTTPError as exc:
            exc.github_method = method
            exc.close()
            raise
        require(len(raw) <= 64 * 1024, "Mutation response exceeded bound")
        return json.loads(raw) if raw else None


def trusted(api, login):
    require(isinstance(login, str) and LOGIN.fullmatch(login), "Invalid repository writer")
    value = api.get("/collaborators/" + login + "/permission")
    require(value.get("permission") in {"admin", "maintain", "write"}, "Handoff requires a trusted repository writer")


def image_affecting(kind, files):
    return (kind in {"cast_story", "photo_issue"}
            or any(row["filename"].startswith(("assets/", "maintenance/"))
                   or row["filename"] in {"content/visual_reviews.json", "content/approved_photos.json",
                                          "content/market_figures.json"} for row in files))


def live_image_guard(api):
    repo = api.get("")
    require(repo.get("full_name") == REPO and repo.get("private") is False
            and repo.get("visibility") == "public", "Image publication requires the fixed public repository")
    workflow = api.get("/actions/workflows/free-cpu-scenes.yml")
    require(workflow.get("path") == ".github/workflows/free-cpu-scenes.yml"
            and workflow.get("state") == "active", "Image publication is stopped or unverified")


def git(root, *args):
    return subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=root,
                          check=True, capture_output=True, text=True, timeout=60).stdout.strip()


def validate_story_append(path, before, after):
    for document in (before, after):
        require(isinstance(document, dict) and set(document) == {"schema_version", "stories"}
                and type(document["schema_version"]) is int and document["schema_version"] == 1
                and isinstance(document["stories"], list), "Invalid story source document")
    older, newer = before["stories"], after["stories"]
    require(len(newer) == len(older) + 1
            and json.dumps(newer[:-1], sort_keys=True) == json.dumps(older, sort_keys=True),
            "Story publication must append exactly one record without changing its history")
    require(isinstance(newer[-1], dict) and (path == LEGACY_STORIES
            or newer[-1].get("model_id") == Path(path).stem), "Story does not belong to its model file")


def daily_snapshot_day(path):
    match = DAILY_SNAPSHOT.fullmatch(path) if isinstance(path, str) else None
    if match:
        try:
            return date.fromisoformat(match[1]).isoformat()
        except ValueError:
            pass
    return None


def validate_merge(api, pr, run, root):
    """Merge only data into a temporary tree and freshly run trusted source guards.

    Content/docs and new valid daily metrics on main do not repeat the long CI.
    Changed executable/config/test code since that CI does require fresh CI.
    """
    current = sha(api.get("/git/ref/heads/main")["object"]["sha"])
    tested = sha(next(p for p in run["pull_requests"] if p["number"] == pr["number"])["base"]["sha"])
    head = sha(pr["head"]["sha"])
    git(root, "fetch", "--no-tags", "https://github.com/" + REPO + ".git", current, tested, head)
    git(root, "merge-base", "--is-ancestor", tested, current)
    changed = git(root, "diff", "--name-only", tested + "..." + head).splitlines()
    require(changed and all(allowed(p) for p in changed), "PR includes code/configuration or unsupported publication paths")
    later = git(root, "diff", "--name-only", "--no-renames", tested + ".." + current).splitlines()
    # The recorder only adds immutable snapshots. This main-only exception must
    # not expand allowed()/allowed_for() or permit edits to metric history.
    added = git(root, "diff", "--name-only", "--no-renames", "--diff-filter=A", tested + ".." + current).splitlines()
    metrics = {p: day for p in added if (day := daily_snapshot_day(p)) is not None}
    if not all(allowed(p) or p in metrics or p == "README.md"
               or p.startswith("docs/") and p.endswith(".md") for p in later):
        raise PublicationBlocked(pr, run["head_sha"], "latest_main", "Main runtime changed since CI; fresh CI is required",
                                 kind=approval(pr)["kind"], ci_run_id=run["id"], ci_run_attempt=run["run_attempt"],
                                 tested_main=tested, current_main=current)
    with tempfile.TemporaryDirectory(prefix="publication-finalize-") as folder:
        checkout = Path(folder) / "merged"
        git(root, "worktree", "add", "--detach", str(checkout), current)
        try:
            git(checkout, "-c", "user.name=Veripsa publication validation",
                "-c", "user.email=publication-validation@users.noreply.github.com",
                "merge", "--no-commit", "--no-ff", "--no-edit", head)
            # Reject symlinks/submodules: allowed paths must remain ordinary data.
            for path in changed:
                target = checkout / path
                require(target.is_file() and not target.is_symlink(), "Publication path is not an ordinary file")
            if metrics:
                try:
                    from .record_metrics import validate_snapshot
                except ImportError:
                    from record_metrics import validate_snapshot
                for path, day in metrics.items():
                    target = checkout / path
                    require(target.is_file() and not target.is_symlink(), "Daily snapshot is not an ordinary file")
                    validate_snapshot(json.loads(target.read_text(encoding="utf-8")), day)
            attestation = approval(pr)
            # A later bulletin can land on main after CI. A clean Git merge
            # can then append an older dispatch after the newer one.
            if "content/market_bulletins.json" in changed:
                try:
                    from .market_bulletins import load_market_bulletins
                except ImportError:
                    from market_bulletins import load_market_bulletins
                load_market_bulletins(checkout)
            if attestation["kind"] == "cast_story":
                require(len(changed) == 1 and changed[0] in STORY_FILES, "Expected one story source file")
                path = changed[0]
                validate_story_append(path, json.loads(git(root, "show", current + ":" + path)),
                                      json.loads((checkout / path).read_text(encoding="utf-8")))
            if attestation["kind"] in {"news", "market"}:
                try:
                    from .generated_photos import article_fingerprint
                except ImportError:
                    from generated_photos import article_fingerprint
                articles = json.loads((checkout / "content/articles.json").read_text())
                by_slug = {a["slug"]: a for a in articles}
                for slug, fingerprint in attestation["article_sha256"].items():
                    require(slug in by_slug and article_fingerprint(by_slug[slug]) == fingerprint,
                            "Approved article changed in the merged tree")
                old = json.loads(git(root, "show", tested + ":content/articles.json"))
                proposed = json.loads(git(root, "show", head + ":content/articles.json"))
                old = {a["slug"]: a for a in old}
                proposed = {a["slug"]: a for a in proposed}
                touched = {s for s in old.keys() | proposed.keys() if old.get(s) != proposed.get(s)}
                require(touched <= attestation["article_sha256"].keys(), "Changed article missing from approved fingerprint map")
            env = {k: v for k, v in os.environ.items()
                   if k not in {"GH_TOKEN", "GITHUB_TOKEN", "ACTIONS_RUNTIME_TOKEN", "PYTHONPATH"}}
            commands = [[sys.executable, "-S", "-c", "from scripts.build import load; load()"]]
            commands += [[sys.executable, "-S", "scripts/" + script, current] for script in
                         ("guard_serial_history.py", "guard_market_outlook_history.py", "guard_generated_media_history.py")]
            if attestation["kind"] in {"cast_story", "photo_issue"}:
                commands.append([sys.executable, "-S", "-c", PHOTO_VALIDATION])
            for command in commands:
                subprocess.run(command, cwd=checkout, env=env, check=True, timeout=90)
        finally:
            git(root, "worktree", "remove", "--force", str(checkout))
    return current


def validate_editorial_docs(api, pr, run, root):
    current = sha(api.get("/git/ref/heads/main")["object"]["sha"])
    tested = sha(next(p for p in run["pull_requests"] if p["number"] == pr["number"])["base"]["sha"])
    head = sha(pr["head"]["sha"])
    require(current == tested, "Editorial main changed since CI; refresh this PR and approve its new head")
    git(root, "fetch", "--no-tags", "https://github.com/" + REPO + ".git", current, head)
    git(root, "merge-base", "--is-ancestor", current, head)
    slug = handoff(pr).get("broadcast_slug")
    verify_editorial_paths(root, current, head, slug)
    if slug:
        validate_broadcast_selection(root, current, head, slug)
    return current


def verify_editorial_paths(root, base, tip, broadcast_slug=None):
    allowed_paths = EDITORIAL_DOCS | BROADCAST_DATA if broadcast_slug else EDITORIAL_DOCS
    changes = git(root, "diff", "--raw", "--no-renames", base, tip).splitlines()
    require(0 < len(changes) <= len(allowed_paths), "Unexpected number of ordinary editorial files")
    paths = set()
    for change in changes:
        metadata, path = change.split("\t")
        require(path in allowed_paths and metadata.startswith(":100644 100644 ") and metadata.endswith(" M"),
                "Ordinary editorial merge requires modified regular editorial documents")
        paths.add(path)
    if broadcast_slug:
        require(BROADCAST_DATA <= paths, "Broadcast selection requires both the article and its captions")


def validate_broadcast_selection(root, base, head, slug):
    try:
        from .broadcast_captions import story_cues
        from .visual_review import reviewed_generated_scene
    except ImportError:
        from broadcast_captions import story_cues
        from visual_review import reviewed_generated_scene

    def unique_object(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), "Duplicate JSON key in broadcast source")
        return result

    def read(ref, path):
        return json.loads(git(root, "show", ref + ":" + path), object_pairs_hook=unique_object)

    # Compare JSON types as well as values (in Python, True == 1).
    def canonical(document):
        return json.dumps(document, sort_keys=True, allow_nan=False)

    articles = read(base, "content/articles.json")
    require(isinstance(articles, list) and all(isinstance(row, dict) for row in articles), "Invalid article list")
    matches = [row for row in articles if row.get("slug") == slug]
    require(len(matches) == 1, "Expected one existing article for broadcast selection")
    article = matches[0]
    require(article.get("broadcast_feature", False) is False and article.get("visual_strategy") != "illustration",
            "Expected an unselected photographic article")
    require(isinstance(article.get("published_at"), str), "Missing article publication date")
    stamp = datetime.fromisoformat(article["published_at"].replace("Z", "+00:00"))
    require(stamp.utcoffset() is not None and stamp <= datetime.now(timezone.utc), "Article has not been published")
    article["broadcast_feature"] = True
    require(canonical(articles) == canonical(read(head, "content/articles.json")),
            "Only the chosen article's broadcast selection may change")

    captions = read(head, "content/broadcasts.json")
    require(isinstance(captions, dict) and isinstance(captions.get("stories"), dict), "Invalid broadcast source")
    entry = captions["stories"].pop(slug, None)
    require(canonical(captions) == canonical(read(base, "content/broadcasts.json"))
            and isinstance(entry, dict) and set(entry) == {"article_sha256", "cues"}
            and isinstance(entry["cues"], list) and len(entry["cues"]) == 3
            and all(isinstance(cue, dict) and set(cue) == {"at", "label", "text"} for cue in entry["cues"]),
            "Only three new captions for the selected article are allowed")

    # Read only the immutable inputs used by the existing caption and accepted-photo gates.
    with tempfile.TemporaryDirectory(prefix="broadcast-selection-") as folder:
        checkout = Path(folder) / "inputs"
        git(root, "worktree", "add", "--detach", "--no-checkout", str(checkout), head)
        try:
            git(checkout, "checkout", head, "--", "content/broadcasts.json", "content/visual_reviews.json",
                "assets/generated/manifest.json", f"assets/generated/{slug}.jpg")
            require(story_cues(article, root=checkout) and reviewed_generated_scene(article, root=checkout),
                    "Broadcast selection requires current validated captions and an accepted photograph")
        finally:
            git(root, "worktree", "remove", "--force", str(checkout))


def check_editorial_parents(root, revision, base, head):
    git(root, "fetch", "--no-tags", "https://github.com/" + REPO + ".git", sha(revision))
    require(git(root, "show", "-s", "--format=%P", revision).split() == [base, head],
            "Actual editorial merge parents differ from the checked main and head")


def verify_editorial_revision(root, revision, base, head):
    try:
        from .check_live import public_revision_matches
        from .wait_for_live_revision import wait_for_live_revision
    except ImportError:
        from check_live import public_revision_matches
        from wait_for_live_revision import wait_for_live_revision
    revision = sha(revision)
    check_editorial_parents(root, revision, base, head)
    verify_editorial_paths(root, base, revision)
    actual = wait_for_live_revision(revision, max_wait_seconds=150, log=lambda line: print(line, file=sys.stderr),
        equivalent_revision=lambda expected, live: public_revision_matches(expected, live, root=root))
    return {"status": "verified", "merge_sha": revision, "public_revision": actual}


def dispatch(api, revision, *, previous_main=None, source=None, reviewed_photo_pr=None):
    revision = sha(revision)
    current = sha(api.get("/git/ref/heads/main")["object"]["sha"])
    # A confirmed merge can reach the ref reader after the PUT response.
    # Poll only the exact pre-merge tip; never repeat the merge or dispatch.
    for delay in (1, 2, 4):
        if current != previous_main or current == revision:
            break
        time.sleep(delay)
        current = sha(api.get("/git/ref/heads/main")["object"]["sha"])
    if current != revision:
        comparison = api.get(f"/compare/{revision}...{current}?per_page=1")
        require(comparison.get("status") == "ahead", "Merged revision is not on main")
    inputs = {"expected_sha": revision}
    # A merge made by GITHUB_TOKEN does not trigger another pull_request_target
    # run. Carry the opt-in on this already-required public verification.
    if reviewed_photo_pr:
        inputs["reviewed_photo_source"] = str(reviewed_photo_pr)
    elif source and (source.get("body") or "").splitlines().count("<!-- reviewed-photo-ready -->") == 1:
        if approval(source)["kind"] == "news" and re.search(r"^<!-- photo-recovery(?::[1-9][0-9]*)? -->\r?$", source["body"], re.M):
            inputs["reviewed_photo_source"] = str(source["number"])
    api.request("POST", VERIFY, {"ref": "main", "inputs": inputs})
    return {"status": "verification_dispatched", "merge_sha": revision}


class PublicationBlocked(ValueError):
    """Expose the safe stopping snapshot without weakening a publication gate."""
    def __init__(self, pr, expected_head, stage, message, **context):
        super().__init__(message)
        if stage == "latest_main":
            operation = ("Current owner: remove the old approval from this PR, save it and verify its removal. "
                         "Merge latest main into this same PR without force. Verify preserved content, media and history, "
                         "then run fresh CI and renew the approval for the new exact head under docs/OPERATIONS.md.")
        elif pr["head"]["sha"] != expected_head:
            operation = "Current owner: review the changed head and refresh its CI and exact-head approval."
        elif pr.get("draft") is True:
            operation = "Current owner: after saving the passed current-head review, mark this same PR ready and reread draft=false."
        elif pr.get("mergeable") is False or pr.get("mergeable_state") == "dirty":
            operation = "Current owner: resolve latest-main conflicts in this same PR without force, then run CI and renew the changed-head review."
        elif pr.get("mergeable") is None or pr.get("mergeable_state") == "unknown":
            operation = "Current owner: reread GitHub mergeability at the next existing task; retain this PR and do not force a merge."
        else:
            operation = "Current owner: recheck this PR, its approval and current main before continuing the same handoff; do not force a merge."
        self.result = {"status": "unverified", "error": message, "pr": pr["number"],
                       "expected_head": expected_head, "current_head": pr["head"]["sha"],
                       "stage": stage, "blocking_snapshot": {
                           key: pr.get(key) for key in ("state", "draft", "mergeable", "mergeable_state")},
                       "next_operation": operation, **context}


def same_approved_open_pr(pr, expected_head, attestation):
    return (pr.get("state") == "open" and pr.get("draft") is False
            and pr["head"]["sha"] == expected_head and handoff(pr) == attestation
            and pr["head"]["repo"]["full_name"] == REPO
            and pr["base"]["repo"]["full_name"] == REPO and pr["base"]["ref"] == "main")


def merge_approved_head(api, pr, head, base):
    path = f'/pulls/{pr["number"]}'
    try:
        result = api.request("PUT", path + "/merge", {"sha": head, "merge_method": "merge"})
    except urllib.error.HTTPError as exc:
        exc.close()
        if exc.code != 408 and not 500 <= exc.code < 600:
            raise
        cause = f"HTTP {exc.code}"
    except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.IncompleteRead,
            json.JSONDecodeError, UnicodeDecodeError) as exc:
        cause = type(exc).__name__
    else:
        if isinstance(result, dict) and result.get("merged") is False:
            raise ValueError("GitHub declined the merge")
        if (isinstance(result, dict) and result.get("merged") is True
                and isinstance(result.get("sha"), str) and re.fullmatch(r"[0-9a-f]{40}", result["sha"])):
            return result["sha"]
        cause = "incomplete merge response"

    # GitHub may already have applied the PUT. Only reads may follow until the
    # same PR and the immutable merge parents confirm the validated operation.
    snapshot = pr
    stage = "read the PR"
    try:
        observed = api.get(path)
        require(observed["number"] == pr["number"] and observed["head"]["repo"]["full_name"] == REPO
                and observed["base"]["repo"]["full_name"] == REPO, "Unexpected PR")
        sha(observed["head"]["sha"])
        snapshot = observed
        stage = "confirm the approved PR is merged to main"
        require(observed.get("merged") is True and observed.get("state") == "closed"
                and observed["head"]["sha"] == head and observed["base"]["ref"] == "main"
                and observed.get("body") == pr["body"], "Changed or unmerged PR")
        revision = sha(observed.get("merge_commit_sha"))
        stage = "confirm the merge commit and both parents"
        commit = api.get("/git/commits/" + revision)
        require(commit["sha"] == revision and [parent["sha"] for parent in commit["parents"]] == [base, head],
                "Unexpected merge commit")
        return revision
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError) as exc:
        detail = f"HTTP {exc.code}" if isinstance(exc, urllib.error.HTTPError) else type(exc).__name__
        raise PublicationBlocked(snapshot, head, "merge_readback",
            f"Merge response: {cause}. Could not {stage} ({detail}).",
            next_operation="Read this PR, its approved head and merge commit in GitHub. If merged, verify "
                           "that revision in production. If still open, recheck the current head, approval, "
                           "main and CI before continuing the same PR.") from None


def await_mergeability(api, number, pr, expected_head, attestation):
    # GitHub briefly reports null/unknown while recalculating after a main push.
    # Only reread this same approved open PR; errors and changed gates still stop.
    # Each snapshot waits at most seven seconds; no job/CI rerun is requested.
    for delay in (2, 5):
        if not (pr.get("mergeable") is None and pr.get("mergeable_state") == "unknown"
                and same_approved_open_pr(pr, expected_head, attestation)):
            break
        time.sleep(delay)
        pr = api.get(f"/pulls/{number}")
    return pr


def latest_validation_id(api, head):
    listing = api.get("/actions/workflows/check.yml/runs?event=pull_request&head_sha=" + head + "&per_page=100")
    candidates = listing.get("workflow_runs")
    require(isinstance(candidates, list), "CI run inventory unavailable")
    candidates = [r for r in candidates if r.get("head_sha") == head
                  and r.get("event") == "pull_request" and r.get("path") == WORKFLOW
                  and not NOTICE.fullmatch(r.get("display_title") or "")]
    require(all(type(r.get("id")) is int and r["id"] > 0 for r in candidates), "Invalid CI run inventory")
    return max((r["id"] for r in candidates), default=None)


def editorial_finalizer_is_only_blocker(api, number, head, test_job):
    """Explain an unstable head from GitHub's check runs and legacy statuses."""
    checks = api.get(f"/commits/{head}/check-runs?filter=latest&per_page=100")
    runs = checks.get("check_runs")
    if not isinstance(runs, list) or checks.get("total_count") != len(runs) or not 0 < len(runs) <= 100:
        return False
    test_id = test_job.get("id")
    if type(test_id) is not int or not any(check.get("id") == test_id
               and check.get("name") == "test" and check.get("status") == "completed"
               and check.get("conclusion") == "success" for check in runs):
        return False
    found_finalizer = False
    for check in runs:
        if check.get("head_sha") != head:
            return False
        if check.get("status") == "completed" and check.get("conclusion") in {"success", "skipped", "neutral"}:
            continue
        # A job name alone does not establish which workflow produced it.
        if check.get("name") != "finalize" or (check.get("app") or {}).get("slug") != "github-actions":
            return False
        job = re.fullmatch(rf"https://github\.com/{REPO}/actions/runs/([1-9][0-9]*)/job/([1-9][0-9]*)",
                           check.get("details_url") or "")
        suite_id = (check.get("check_suite") or {}).get("id")
        if not job or int(job[2]) != check.get("id") or type(suite_id) is not int:
            return False
        run = api.get(f"/actions/runs/{job[1]}")
        if not (run.get("id") == int(job[1]) and run.get("check_suite_id") == suite_id
                and run.get("path") == ".github/workflows/verify-public-photos.yml"
                and run.get("event") == "pull_request_target" and run.get("head_sha") == head
                and (run.get("repository") or {}).get("full_name") == REPO
                and (run.get("head_repository") or {}).get("full_name") == REPO
                and any(p.get("number") == number and (p.get("head") or {}).get("sha") == head
                        and (p.get("base") or {}).get("ref") == "main" for p in run.get("pull_requests", []))):
            return False
        found_finalizer = True
    if not found_finalizer:
        return False
    combined = api.get(f"/commits/{head}/status?per_page=100")
    statuses = combined.get("statuses")
    return (combined.get("sha") == head and isinstance(statuses, list)
            and combined.get("total_count") == len(statuses) <= 100
            and all(status.get("state") == "success" for status in statuses))


def receive_notice(api, run, notice):
    """A read-only PR job can wake us, but cannot attest a review or CI."""
    head, pr_id, kind = notice.groups()
    number = int(pr_id)
    require(run["path"] == WORKFLOW and run["event"] == "pull_request"
            and run["status"] == "completed" and run["conclusion"] == "success"
            and run["head_repository"]["full_name"] == REPO and run["repository"]["full_name"] == REPO
            and run["head_sha"] == head, "Unverified publication notice")
    pr = api.get(f"/pulls/{number}")
    require(pr["number"] == number and pr["head"]["repo"]["full_name"] == REPO
            and pr["base"]["repo"]["full_name"] == REPO and pr["base"]["ref"] == "main"
            and pr["head"]["ref"] == run["head_branch"], "Notice identifies another branch")
    if pr["head"]["sha"] != head or kind == "skip":
        return {"status": "superseded", "pr": number}
    actor = run["actor"]["login"]
    trusted(api, actor)
    if kind == "publish":
        if pr.get("state") != "open" or pr.get("draft") is not False:
            return {"status": "superseded", "pr": number}
        return finalize(api, number, head, automatic=True)
    require(pr.get("merged") is True and pr["state"] == "closed", "Expected a merged source")
    trusted(api, pr["user"]["login"])
    if kind == "photo":
        require((pr.get("body") or "").splitlines().count("<!-- reviewed-photo-ready -->") == 1,
                "Missing photo handoff")
        api.verify_body_editor(pr, actor)
        live_image_guard(api)
        return dispatch(api, pr["merge_commit_sha"], reviewed_photo_pr=number)
    consent = approval(pr)
    require(consent["approved_head"] == head and actor == consent["authorized_by"], "Changed approval")
    api.verify_body_editor(pr, actor)
    return dispatch(api, pr["merge_commit_sha"], source=pr)


def finalize(api, number, expected_head, run_id=None, *, owner=owner_check, validate=None, root=ROOT,
             automatic=False):
    require(type(number) is int and number > 0
            and (run_id is None or type(run_id) is int and run_id > 0), "Invalid PR/run")
    expected_head = sha(expected_head)
    repo = api.get("")
    require(repo.get("full_name") == REPO and repo.get("private") is False
            and repo.get("visibility") == "public", "Only the fixed public repository is permitted")
    pr = api.get(f"/pulls/{number}")
    attestation = handoff(pr)
    if attestation is None:
        return {"status": "not_armed", "pr": number}
    editorial = attestation["kind"] == "ordinary_editorial"
    broadcast_slug = attestation.get("broadcast_slug")
    if validate is None:
        validate = validate_editorial_docs if editorial else validate_merge
    require(pr["head"]["sha"] == expected_head == attestation["approved_head"], "Approved head changed")
    require(pr["head"]["repo"]["full_name"] == REPO and pr["base"]["repo"]["full_name"] == REPO
            and pr["base"]["ref"] == "main", "Only a same-repository PR to main is permitted")
    trusted(api, pr["user"]["login"])
    trusted(api, attestation["authorized_by"])
    if pr.get("merged") is True:
        # Recovery dispatch has not checked CI in this invocation. Keep its
        # legacy result unbound rather than attesting the supplied run/attempt.
        if editorial or automatic:
            return {"status": "already_merged", "pr": number, "merge_sha": sha(pr["merge_commit_sha"])}
        return dispatch(api, pr["merge_commit_sha"], source=pr)
    pr = await_mergeability(api, number, pr, expected_head, attestation)
    # An optional failed finalizer can itself leave a conflict-free PR unstable.
    # Exact primary CI and the fresh source/merge guards still precede every PUT.
    if not (same_approved_open_pr(pr, expected_head, attestation)
            and pr.get("mergeable") is True and pr.get("mergeable_state") in {"clean", "unstable"}):
        raise PublicationBlocked(pr, expected_head, "preflight", "PR is not safely mergeable")
    if run_id is None or editorial:
        latest_id = latest_validation_id(api, expected_head)
        if latest_id is None:
            return {"status": "ci_pending", "pr": number, "head": expected_head}
        require(run_id is None or run_id == latest_id, "A newer CI run exists for this editorial head")
        run_id = latest_id
    run = api.get(f"/actions/runs/{run_id}")
    if run.get("status") in {"queued", "in_progress", "waiting", "pending", "requested"}:
        return {"status": "ci_pending", "pr": number, "head": expected_head}
    require(run.get("path") == WORKFLOW and run.get("event") == "pull_request"
            and run.get("id") == run_id and type(run.get("run_attempt")) is int
            and run["run_attempt"] > 0
            and run.get("status") == "completed" and run.get("conclusion") == "success"
            and run.get("head_sha") == expected_head
            and run.get("head_repository", {}).get("full_name") == REPO, "CI is not successful for the exact head")
    matching = [p for p in run.get("pull_requests", []) if p.get("number") == number
                and p.get("head", {}).get("sha") == expected_head and p.get("base", {}).get("ref") == "main"]
    require(len(matching) == 1, "CI does not identify this PR/base")
    job_response = api.get(f"/actions/runs/{run_id}/jobs?per_page=100")
    jobs = job_response.get("jobs")
    require(isinstance(jobs, list) and job_response.get("total_count") == len(jobs)
            and len(jobs) <= 100, "Incomplete CI job listing")
    tests = [job for job in jobs if job.get("name") == "test"]
    require(len(tests) == 1 and tests[0].get("status") == "completed"
            and tests[0].get("conclusion") == "success" and tests[0].get("run_id") == run_id
            and tests[0].get("head_sha") == expected_head
            and type(tests[0].get("run_attempt")) is int
            and tests[0]["run_attempt"] == run["run_attempt"], "Validation job is unverified for the exact CI attempt")

    def allowed_merge_state(snapshot):
        state = snapshot.get("mergeable_state")
        if state == "unstable" and editorial:
            return editorial_finalizer_is_only_blocker(api, number, expected_head, tests[0])
        return state in {"clean", "unstable"}

    if not allowed_merge_state(pr):
        raise PublicationBlocked(pr, expected_head, "preflight", "PR is not safely mergeable")
    files = api.pages(f"/pulls/{number}/files")
    if editorial:
        paths = EDITORIAL_DOCS | BROADCAST_DATA if broadcast_slug else EDITORIAL_DOCS
        require(files and all(f.get("status") == "modified" and f.get("filename") in paths for f in files)
                and (not broadcast_slug or BROADCAST_DATA <= {f["filename"] for f in files}),
                "Unsupported ordinary editorial files")
    else:
        require(files and all(f.get("status") in {"added", "modified"}
                             and allowed_for(attestation["kind"], f.get("filename")) for f in files),
                "Unsupported PR paths, publication kind or removals")
    if attestation["kind"] == "cast_story":
        require(len(files) == 1 and files[0]["status"] == "modified", "Expected one modified story source")
    images = bool(broadcast_slug) or image_affecting(attestation["kind"], files)
    if images:
        live_image_guard(api)
    # Two different creators can pass CI together. If the other merges first,
    # validate the same approved head once against the actual new main.
    independent_story = attestation["kind"] == "cast_story" and files[0]["filename"] in STORY_RECORD_PATHS
    for _ in range(2 if independent_story else 1):
        current = validate(api, pr, run, root)
        require(owner(api, number, expected_head).get("status") == "clear", "Another PR owns this publication")
        fresh = await_mergeability(api, number, api.get(f"/pulls/{number}"), expected_head, attestation)
        if not (same_approved_open_pr(fresh, expected_head, attestation)
                and fresh.get("mergeable") is True and allowed_merge_state(fresh)):
            raise PublicationBlocked(fresh, expected_head, "premerge", "PR or main changed during finalization")
        if api.get("/git/ref/heads/main")["object"]["sha"] == current:
            break
    else:
        raise PublicationBlocked(fresh, expected_head, "premerge", "PR or main changed during finalization")
    latest = api.get(f"/actions/runs/{run_id}")
    require(latest.get("id") == run_id
            and latest.get("status") == "completed" and latest.get("conclusion") == "success"
            and latest.get("head_sha") == expected_head
            and latest.get("run_attempt") == run.get("run_attempt"), "CI was restarted during finalization")
    if editorial or automatic:
        api.verify_body_editor(fresh, attestation["authorized_by"])
        require(latest_validation_id(api, expected_head) == run_id, "New validation started during editorial approval")
        require(api.get("/git/ref/heads/main")["object"]["sha"] == current, "Main advanced before editorial merge")
    if images:
        live_image_guard(api)
    revision = merge_approved_head(api, fresh, expected_head, current)
    # workflow_run uses trusted-main metadata, not the reviewed PR head. Bind
    # the completed operation to exactly the PR and CI attempt checked above.
    if broadcast_slug:
        check_editorial_parents(root, revision, current, expected_head)
        require(git(root, "rev-parse", revision + "^{tree}") == git(root, "rev-parse", expected_head + "^{tree}"),
                "Merged broadcast tree differs from the approved head")
        verification = dispatch(api, revision, previous_main=current)
        live_image_guard(api)
        api.request("POST", MOTION, {"ref": "main"})
        verification["motion_dispatch"] = "requested"
    elif editorial:
        verification = verify_editorial_revision(root, revision, current, expected_head)
    else:
        verification = dispatch(api, revision, previous_main=current, source=fresh)
    return {**verification, "pr": number, "head": expected_head,
            "ci_run_id": run_id, "ci_run_attempt": run["run_attempt"]}


def http_error_report(exc):
    report = {"status": "unverified", "error": f"HTTP {exc.code}"}
    try:
        url = urllib.parse.urlsplit(exc.geturl())
    except (TypeError, ValueError):
        return report
    if url.scheme != "https" or url.netloc != "api.github.com":
        return report
    prefix = "/repos/" + REPO
    if url.path == "/graphql":
        path = url.path
    elif url.path == prefix or url.path.startswith(prefix + "/"):
        path = url.path[len(prefix):] or "/"
    else:
        return report
    if (re.fullmatch(r"/[A-Za-z0-9._/-]{0,255}", path) and "//" not in path
            and not {".", ".."}.intersection(path.split("/"))):
        report["api_path"] = path
        method = getattr(exc, "github_method", None)
        if method in {"GET", "PUT", "POST"}:
            report["api_method"] = method
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--event", type=Path)
    mode.add_argument("--print-handoff", action="store_true", help="Print the PR-body opt-in; no API call or write")
    parser.add_argument("--kind", choices=tuple(KIND_DATA))
    parser.add_argument("--head")
    parser.add_argument("--authorized-by")
    parser.add_argument("--author-run")
    parser.add_argument("--reviewer-run")
    parser.add_argument("--article-sha", action="append", default=[], metavar="SLUG=SHA256")
    args = parser.parse_args(argv)
    try:
        if args.print_handoff:
            obj = {"version": 1, "kind": args.kind, "approved_head": args.head,
                   "authorized_by": args.authorized_by, "author_run": args.author_run,
                   "reviewer_run": args.reviewer_run, "first_read": "passed", "merge_after_ci": True}
            if args.kind in {"news", "market"}:
                pairs = [part.split("=", 1) for part in args.article_sha]
                require(all(len(pair) == 2 for pair in pairs), "Use SLUG=SHA256")
                require(len(dict(pairs)) == len(pairs), "Duplicate approved article")
                obj["article_sha256"] = dict(pairs)
            body = "<!-- publication-finalize\n" + json.dumps(obj, ensure_ascii=False, indent=2) + "\n-->"
            approval({"body": body})
            print(body)
            return 0
        event = json.loads(args.event.read_text())
        api = GitHub()
        if "workflow_run" in event:
            run = event["workflow_run"]
            notice = NOTICE.fullmatch(run.get("display_title") or "")
            if notice:
                print(json.dumps(receive_notice(api, run, notice)))
                return 0
            candidates = run.get("pull_requests", [])
            if len(candidates) != 1:
                print(json.dumps({"status": "unverified_pr"}))
                return 0
            print(json.dumps(finalize(api, candidates[0]["number"], run["head_sha"], run["id"], automatic=True)))
            return 0
        elif "pull_request" in event:
            number, head, run_id = event["number"], event["pull_request"]["head"]["sha"], None
        else:
            inputs = event.get("inputs", {})
            number, head, run_id = int(inputs["finalize_pr"]), inputs["finalize_head"], int(inputs["ci_run_id"])
        print(json.dumps(finalize(api, number, head, run_id)))
        return 0
    except PublicationBlocked as exc:
        print(json.dumps(exc.result))
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
                summary.write("### Publication blocked\n\n```json\n"
                              + json.dumps(exc.result, indent=2) + "\n```\n")
        return 1
    except urllib.error.HTTPError as exc:
        print(json.dumps(http_error_report(exc)))
        return 1
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(json.dumps({"status": "unverified", "error": str(exc)[:400]}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
