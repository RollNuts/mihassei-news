"""One fresh build per process for read-only checks of a dedicated checkout.

Tests that mutate inputs or outputs must keep their own isolated build. This
does not cache media validation or reuse dist from an earlier test process.
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
from scripts.photo_stories import STORY_RECORD_PATHS

_built = False
MARKET_DATA_PATHS = frozenset({
    "content/market_bulletins.json", "content/market_outlooks.json",
    "content/market_outlook.json", "content/market_figures.json",
})
# CI scope only. Publication PRs have a separate path/ownership policy.
EDITORIAL_DOC_PATHS = frozenset({
    "docs/DAILY_EDITORIAL_BRIEF.md", "docs/EDITORIAL_IDEAS.md", "docs/SERIAL_EDITING_GUIDE.md",
    "docs/OPERATIONS.md",
})
WEEKLY_HANDOFF_PATHS = frozenset({
    "scripts/photo_original_handoff.js", "scripts/photo_original_handoff_test.js",
    "docs/NATIVE_IMAGE_BYTES.md",
})
PHOTO_STORY_PATH = "content/photo_stories.json"
# Story data reaches home, weekly indexes and profiles. Retain their reader
# contracts, accepted photo-source schemas and global output/SEO checks.
PHOTO_STORY_MODULES = frozenset({
    "tests.test_site", "tests.test_site_build_fixture", "tests.test_serial_discovery",
    "tests.test_search_indexability", "tests.test_sitemap_freshness",
    "tests.test_photo_stories", "tests.test_photo_story_motion", "tests.test_photo_health_report",
    "tests.test_cast_story_live_delivery",
    "tests.test_photo_model_pages", "tests.test_photo_issue_pages", "tests.test_photo_edition_pages",
    "tests.test_photo_issues", "tests.test_photo_editions", "tests.test_photo_supplied",
    "tests.test_photo_profile_portraits", "tests.test_photo_biographies",
    "tests.test_home_visual", "tests.test_gravure_corner", "tests.test_editorial_positioning",
    "tests.test_editorial_starter", "tests.test_daily_issues", "tests.test_returning_shelf",
    "tests.test_route_scripts", "tests.test_reader_paths", "tests.test_mobile_reading_flow",
    "tests.test_share_cards", "tests.test_image_context", "tests.test_internal_links",
})


def ensure_site_build() -> None:
    global _built
    if not _built:
        subprocess.run([sys.executable, str(ROOT / "scripts/build.py")],
                       cwd=ROOT, check=True)
        _built = True


def built_text(relative_path: str) -> str:
    """Read UTF-8 output from this process's successful clean site build."""
    ensure_site_build()
    return (ROOT / "dist" / relative_path).read_text(encoding="utf-8")


def changed_files(base, event):
    """A complete PR/push diff, or None when narrowing cannot be proved safe."""
    if (event not in ("pull_request", "push") or not isinstance(base, str)
            or not re.fullmatch(r"[0-9a-f]{40}", base) or base == "0" * 40):
        return None
    revision_range = base + ("...HEAD" if event == "pull_request" else "..HEAD")
    try:
        raw = subprocess.run(
            ["git", "diff", "--name-status", "-z", "--no-renames", revision_range, "--"],
            cwd=ROOT, check=True, capture_output=True,
        ).stdout
        if not raw:
            return []
        fields = raw.split(b"\0")
        if fields.pop() != b"" or len(fields) % 2:
            return None
        return [(fields[i].decode("ascii"), fields[i + 1].decode("utf-8"))
                for i in range(0, len(fields), 2)]
    except (OSError, subprocess.CalledProcessError, UnicodeError):
        return None


def market_data_only(changes):
    return bool(changes) and all(status == "M" and path in MARKET_DATA_PATHS
                                 for status, path in changes)


def photo_story_data_only(changes):
    if not changes or len(changes) != 1:
        return False
    status, path = changes[0]
    return status == "M" and (path == PHOTO_STORY_PATH or path in STORY_RECORD_PATHS)


def modified_paths_only(changes, event, allowed_paths):
    return (event in ("pull_request", "push") and bool(changes)
            and all(status == "M" and path in allowed_paths
                    for status, path in changes))


def single_scene_card(changes, event):
    """Only a new raster for one existing scene. Pushes still run full discovery."""
    if event != "pull_request" or not changes or len(changes) != 1:
        return None
    status, path = changes[0]
    match = re.fullmatch(r"assets/editorial-scenes/([a-z0-9]+(?:-[a-z0-9]+)*)[.]png", path)
    return match[1] if status == "A" and match else None


def check_scene_card(slug):
    from scripts.social_cards import reviewed_scene_png
    articles = json.loads((ROOT / "content/articles.json").read_text(encoding="utf-8"))
    matches = [article for article in articles if article["slug"] == slug]
    if len(matches) != 1 or not reviewed_scene_png(matches[0], root=ROOT):
        raise ValueError(f"Missing or invalid social PNG for the reviewed article and SVG: {slug}")


def image_fallback_browser_required(changes, event):
    """Keep real Chrome on every news change, including newly published photos."""
    if modified_paths_only(changes, event, EDITORIAL_DOC_PATHS):
        return False
    return event != "pull_request" or not (market_data_only(changes) or photo_story_data_only(changes))


def native_image_engine_tests_required(changes, event):
    """The synthetic encoder/staging suite has no article or approved-photo inputs."""
    if not image_fallback_browser_required(changes, event):
        return False
    if event != "pull_request" or not changes:
        return True
    if single_scene_card(changes, event):
        return False
    draft = {("M", "content/articles.json")}
    files = set(changes)
    if files == draft:
        return False
    photo_records = draft | {("M", "content/visual_reviews.json"), ("M", "assets/generated/manifest.json")}
    new_media = files - photo_records
    if not photo_records <= files or len(new_media) != 1:
        return True
    status, path = new_media.pop()
    return status != "A" or not re.fullmatch(r"assets/generated/[a-z0-9]+(?:-[a-z0-9]+)*\.jpg", path)


def python_test_command(changes, event=None):
    """Select checks for a complete, recognized diff, always with a fresh site build."""
    if modified_paths_only(changes, event, EDITORIAL_DOC_PATHS):
        modules = {"tests.test_site", "tests.test_site_build_fixture", "tests.test_live_revision_equivalence",
                   "tests.test_publication_finalize", "tests.test_review_release_guard"}
    elif modified_paths_only(changes, event, WEEKLY_HANDOFF_PATHS):
        # The JS producer writes supplied-photo receipts consumed by the weekly issue validator.
        modules = {"tests.test_site", "tests.test_site_build_fixture", "tests.test_photo_issues",
                   "tests.test_photo_supplied", "tests.test_photo_original_reuse", "tests.test_photo_issue_plan"}
    elif single_scene_card(changes, event):
        modules = {
            "tests.test_site", "tests.test_site_build_fixture", "tests.test_editorial_social_cards",
            "tests.test_editorial_covers", "tests.test_visual_review", "tests.test_photo_health_report",
            "tests.test_share_cards", "tests.test_reader_share", "tests.test_image_context",
            "tests.test_search_indexability", "tests.test_sitemap_freshness", "tests.test_internal_links",
            "tests.test_review_release_assets", "tests.test_scene_publication", "tests.test_article_diagrams",
        }
    elif photo_story_data_only(changes):
        modules = set(PHOTO_STORY_MODULES)
    elif market_data_only(changes):
        modules = {
            "tests.test_site", "tests.test_site_build_fixture", "tests.test_serials",
            "tests.test_serial_history", "tests.test_forecast_ledger",
            "tests.test_search_indexability", "tests.test_sitemap_freshness",
            "tests.test_serial_discovery",
        }
        modules.update("tests." + path.stem for path in (ROOT / "tests").glob("test_market*.py"))
    else:
        return [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"]
    # test_site's existing fixture performs the same clean full site build once;
    # every subsequent output test shares that snapshot in this one process.
    ordered = ["tests.test_site"] + sorted(modules - {"tests.test_site"})
    return [sys.executable, "-m", "unittest", "-v", *ordered]


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run full Python CI or verified data-only checks")
    parser.add_argument("--base", default="")
    parser.add_argument("--event", default="")
    args = parser.parse_args(argv)
    changes = changed_files(args.base, args.event)
    command = python_test_command(changes, args.event)
    if modified_paths_only(changes, args.event, EDITORIAL_DOC_PATHS):
        scope = "editorial documents with fresh full build"
    elif modified_paths_only(changes, args.event, WEEKLY_HANDOFF_PATHS):
        scope = "weekly photo handoff with fresh full build"
    elif slug := single_scene_card(changes, args.event):
        check_scene_card(slug)
        scope = "single reviewed social PNG with fresh full build"
    elif market_data_only(changes):
        scope = "market-data-only with fresh full build"
    elif photo_story_data_only(changes):
        scope = "photo-story-data-only with fresh full build"
    else:
        scope = "full discovery"
    print("Python test scope: " + scope, flush=True)
    if os.environ.get("GITHUB_OUTPUT"):
        required = native_image_engine_tests_required(changes, args.event)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write("run_native_image_engine_tests=" + str(required).lower() + "\n")
            browser = image_fallback_browser_required(changes, args.event)
            output.write("run_image_fallback_browser=" + str(browser).lower() + "\n")
    # A test/build failure is returned unchanged, never retried as a lighter suite.
    # Child tests may call main() for other scopes; only this parent owns the
    # workflow output, while all unrelated test/build environment is retained.
    child_env = {key: value for key, value in os.environ.items() if key != "GITHUB_OUTPUT"}
    return subprocess.run(command, cwd=ROOT, env=child_env).returncode


if __name__ == "__main__":
    raise SystemExit(main())
