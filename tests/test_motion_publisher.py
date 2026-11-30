"""Fail-closed control for the free automatic MP4 workflow (no network)."""
from __future__ import annotations

from contextlib import redirect_stderr, redirect_stdout
import io
from datetime import datetime, timezone
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import motion_clips
from scripts import publish_motion_clips as publisher
from tests.site_build_fixture import ensure_site_build


GOOD = {"version": 1, "enabled": True, "max_per_run": 1, "min_free_gib": 2}
TRUSTED = {
    "GITHUB_ACTIONS": "true",
    "GITHUB_REPOSITORY": "RollNuts/mihassei-news",
    "GITHUB_REF": "refs/heads/main",
}


class MotionPublisherTests(unittest.TestCase):
    def test_verify_staged_clip_checks_history_and_the_actual_export(self):
        from scripts import build
        ensure_site_build()
        article = next(a for a in motion_clips.selected_articles()
                       if motion_clips.preparation_state(a) == "current")
        slug = article["slug"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def git(*args):
                subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)

            def copy(path):
                (root / path).parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(publisher.ROOT / path, root / path)

            git("init", "-q")
            for path in ("content/articles.json", "content/broadcasts.json", "content/visual_reviews.json",
                         "assets/generated/manifest.json", f"assets/generated/{slug}.jpg"):
                copy(path)
            registry = root / "assets/clips/manifest.json"
            copy("assets/clips/manifest.json")
            manifest = json.loads(registry.read_bytes())
            new_record = manifest["clips"].pop(slug)
            registry.write_text(json.dumps(manifest))
            git("add", ".")
            git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "baseline")
            manifest["clips"][slug] = new_record
            registry.write_text(json.dumps(manifest))
            for path in (f"assets/clips/{slug}.mp4", f"dist/clips/{slug}.mp4", f"dist/clips/{slug}.vtt",
                         f"dist/articles/{slug}/index.html"):
                copy(path)
            git("add", "assets/clips")
            with patch.object(build, "BASE", root):
                self.assertEqual(publisher.verify_staged_clip(root), slug)
                (root / f"dist/clips/{slug}.vtt").write_text("WEBVTT")
                with self.assertRaisesRegex(ValueError, "subtitles"):
                    publisher.verify_staged_clip(root)
                other = next(key for key in manifest["clips"] if key != slug)
                del manifest["clips"][other]
                registry.write_text(json.dumps(manifest))
                git("add", "assets/clips")
                with self.assertRaisesRegex(ValueError, "record may change"):
                    publisher.verify_staged_clip(root)
                git("add", "-f", f"dist/clips/{slug}.mp4")
                with self.assertRaisesRegex(ValueError, "exactly one MP4"):
                    publisher.verify_staged_clip(root)

    def _config(self, path: Path, value: dict):
        folder = path / ".github"
        folder.mkdir(exist_ok=True)
        (folder / "motion-clips.json").write_text(json.dumps(value),
                                                   encoding="utf-8")

    def test_real_configuration_limits_one_video_and_has_explicit_off_switch(self):
        current = publisher.load_settings(publisher.ROOT)
        self.assertEqual(current["version"], 1)
        self.assertEqual(current["max_per_run"], 1)
        self.assertGreaterEqual(current["min_free_gib"], 2)
        self.assertLessEqual(current["min_free_gib"], 12)
        self.assertIs(type(current["enabled"]), bool)

    def test_disabled_mode_never_calls_video_encoder(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, {**GOOD, "enabled": False})
            with patch.object(publisher, "generate") as mocked:
                self.assertEqual(publisher.run(root, env={}), [])
                mocked.assert_not_called()

    def test_pending_count_off_does_not_read_articles_or_encode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, {**GOOD, "enabled": False})
            # An OFF pipeline must remain idle even without an article file.
            with patch.object(publisher, "candidates") as scan, \
                 patch.object(publisher, "generate") as encode:
                self.assertEqual(publisher.pending_count(root), 0)
                scan.assert_not_called()
                encode.assert_not_called()

    def test_pending_count_reports_empty_or_full_queue_without_encoding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, GOOD)
            with patch.object(publisher, "candidates") as scan, \
                 patch.object(publisher, "generate") as encode:
                for queued in ([], [{"slug": "first-story"}, {"slug": "second-story"}]):
                    with self.subTest(queued=len(queued)):
                        scan.return_value = queued
                        self.assertEqual(publisher.pending_count(root), len(queued))
                # Generation stays limited to one; planning must expose all
                # remaining work so another run can drain the bounded backlog.
                encode.assert_not_called()

    def test_plan_off_reports_disabled_without_scanning_or_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, {**GOOD, "enabled": False})
            before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
            with patch.object(publisher, "readiness_report") as scan, \
                 patch.object(publisher, "generate") as encode:
                self.assertEqual(publisher.plan(root), {"enabled": False, "pending": 0, "stories": []})
                scan.assert_not_called()
                encode.assert_not_called()
            self.assertEqual({p: p.read_bytes() for p in root.rglob("*") if p.is_file()}, before)

    def test_plan_cli_emits_read_only_json_without_encoding(self):
        expected = {"enabled": True, "pending": 0,
                    "stories": [{"slug": "selected-story", "state": "captions_required"}]}
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(publisher, "plan", return_value=expected), \
             patch.object(publisher, "run") as publish, \
             patch.object(publisher, "generate") as encode, \
             redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(publisher.main(["--plan"]), 0)
        self.assertEqual(json.loads(stdout.getvalue()), expected)
        self.assertEqual(stderr.getvalue(), "")
        publish.assert_not_called()
        encode.assert_not_called()

    def test_pending_cli_prints_only_count_without_running_publisher(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(publisher, "pending_count", return_value=2), \
             patch.object(publisher, "run") as publish, \
             patch.object(publisher, "generate") as encode, \
             redirect_stdout(stdout), redirect_stderr(stderr):
            result = publisher.main(["--pending"])
        self.assertEqual(result, 0)
        self.assertEqual(stdout.getvalue(), "2\n")
        self.assertEqual(stderr.getvalue(), "")
        publish.assert_not_called()
        encode.assert_not_called()

    def test_pending_cli_invalid_config_fails_closed_without_scanning(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, {**GOOD, "enabled": "true"})
            inspect_pending = publisher.pending_count
            stdout, stderr = io.StringIO(), io.StringIO()
            with patch.object(publisher, "pending_count",
                              side_effect=lambda: inspect_pending(root)), \
                 patch.object(publisher, "candidates") as scan, \
                 patch.object(publisher, "generate") as encode, \
                 redirect_stdout(stdout), redirect_stderr(stderr):
                result = publisher.main(["--pending"])
            self.assertEqual(result, 1)
            self.assertEqual(stdout.getvalue(), "")
            self.assertIn("Invalid motion clip", stderr.getvalue())
            scan.assert_not_called()
            encode.assert_not_called()

    def test_pending_plan_counts_only_selected_missing_verified_clips(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, GOOD)
            (root / "content").mkdir()
            article_path = root / "content/articles.json"
            stories = [
                {"slug": "ordinary-story", "broadcast_feature": False},
                {"slug": "first-selected-story", "broadcast_feature": True},
                {"slug": "second-selected-story", "broadcast_feature": True},
                {"slug": "already-published-story", "broadcast_feature": True},
                {"slug": "held-image-story", "broadcast_feature": True},
                {"slug": "unreviewed-story", "broadcast_feature": True},
                {"slug": "captionless-story", "broadcast_feature": True},
            ]
            for article in stories:
                article["published_at"] = "2026-11-04T00:00:00+00:00"
            article_path.write_text(json.dumps(stories), encoding="utf-8")
            before = {path: path.read_bytes() for path in root.rglob("*") if path.is_file()}

            def current_clip(article, *, root):
                if article["slug"] == "already-published-story":
                    return {"motion_style_version": motion_clips.MOTION_STYLE_VERSION}
                return None

            with patch.object(motion_clips, "usable_clip", side_effect=current_clip), \
                 patch.object(motion_clips, "usable_generated_scene",
                              side_effect=lambda article, **_: article["slug"] != "held-image-story"), \
                 patch.object(motion_clips, "reviewed_generated_scene",
                              side_effect=lambda article, **_: article["slug"] != "unreviewed-story"), \
                 patch.object(motion_clips, "story_cues",
                              side_effect=lambda article, **_: [] if article["slug"] == "captionless-story" else [{"text": "Ready"}]), \
                 patch.object(publisher, "generate") as encode:
                # Exercise the real candidate filter, not a mock queue. The
                # selected story, current image, review and captions all gate it.
                self.assertEqual(publisher.pending_count(root), 2)
                report = publisher.plan(root)
                self.assertEqual(report["pending"], 2)
                self.assertIs(report["enabled"], True)
                self.assertEqual({row["slug"]: row["state"] for row in report["stories"]}, {
                    "first-selected-story": "ready", "second-selected-story": "ready",
                    "already-published-story": "current", "held-image-story": "image_required",
                    "unreviewed-story": "visual_review_required", "captionless-story": "captions_required",
                })
                encode.assert_not_called()

            after = {path: path.read_bytes() for path in root.rglob("*") if path.is_file()}
            self.assertEqual(after, before)

    def test_enabled_mode_refuses_untrusted_context_before_work(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._config(root, GOOD)
            with patch.object(publisher, "generate") as mocked:
                for env in ({},
                            {**TRUSTED, "GITHUB_REPOSITORY": "someone/other"},
                            {**TRUSTED, "GITHUB_REF": "refs/heads/topic"},
                            {**TRUSTED, "GITHUB_ACTIONS": "false"}):
                    with self.assertRaisesRegex(RuntimeError, "only runs"):
                        publisher.run(root, env=env)
                mocked.assert_not_called()
                mocked.return_value = ["example-story"]
                self.assertEqual(publisher.run(root, env=TRUSTED), ["example-story"])
                mocked.assert_called_once_with(root, limit=1, min_free_gib=2)

    def test_invalid_config_fails_closed_and_does_not_overwrite(self):
        bad = [
            {"version": 1, "enabled": "true", "max_per_run": 1, "min_free_gib": 2},
            {**GOOD, "max_per_run": 100},
            {**GOOD, "max_per_run": 0},
            {**GOOD, "min_free_gib": 0},
            {**GOOD, "min_free_gib": 13},
            {**GOOD, "version": 3},
        ]
        for config in bad:
            with self.subTest(config=config):
                with tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    self._config(root, config)
                    with self.assertRaisesRegex(RuntimeError, "Invalid motion clip"):
                        publisher.load_settings(root)
                    self.assertEqual(json.loads((root / ".github/motion-clips.json").read_text()),
                                     config)

    def test_symlinked_config_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / ".github"
            folder.mkdir()
            original = root / "settings.json"
            original.write_text(json.dumps(GOOD), encoding="utf-8")
            (folder / "motion-clips.json").symlink_to(original)
            with self.assertRaisesRegex(RuntimeError, "symlink"):
                publisher.load_settings(root)



class NewsroomHealthTests(unittest.TestCase):
    def test_recent_encoding_of_old_article_is_not_fresh_programming(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / ".github"
            folder.mkdir()
            (folder / "motion-clips.json").write_text(json.dumps(GOOD))
            (root / "content").mkdir()
            articles = [
                {"slug": "older-on-air", "published_at": "2026-11-05T07:39:00+09:00",
                 "broadcast_feature": True},
                {"slug": "newer-reviewed", "published_at": "2026-11-08T07:36:00+09:00"},
            ]
            (root / "content/articles.json").write_text(json.dumps(articles))
            def clip(article, *, root):
                return ({"created_at": "2026-11-08T01:00:00+00:00"}
                        if article["slug"] == "older-on-air" else None)
            now = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
            with patch.object(publisher, "usable_clip", side_effect=clip), \
                 patch.object(publisher, "usable_generated_scene", return_value=True), \
                 patch.object(publisher, "reviewed_generated_scene", return_value=True), \
                 patch.object(publisher, "candidates", return_value=[]):
                health = publisher.newsroom_health(root, now=now)
            self.assertEqual(health["status"], "selection_needed")
            self.assertEqual(health["reviewed_unselected_newer"], ["newer-reviewed"])
            self.assertEqual(health["latest_video_generated_at"], "2026-11-08T01:00:00+00:00")
            self.assertEqual(health["latest_video_article_published_at"], "2026-11-05T07:39:00+09:00")
            with patch.object(publisher, "usable_clip", side_effect=clip), \
                 patch.object(publisher, "candidates", return_value=[{"slug": "newer-reviewed"}]):
                self.assertEqual(publisher.newsroom_health(root, now=now)["status"],
                                 "selected_waiting_generation")
            with patch.object(publisher, "usable_clip", side_effect=clip), \
                 patch.object(publisher, "usable_generated_scene", return_value=False), \
                 patch.object(publisher, "candidates", return_value=[]):
                self.assertEqual(publisher.newsroom_health(root, now=now)["status"],
                                 "awaiting_reviewed_source")

    def test_off_does_not_read_articles_or_probe_clips(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".github").mkdir()
            (root / ".github/motion-clips.json").write_text(
                json.dumps({**GOOD, "enabled": False}))
            with patch.object(publisher, "usable_clip") as video, \
                 patch.object(publisher, "candidates") as queued:
                self.assertEqual(publisher.newsroom_health(root),
                                 {"enabled": False, "status": "disabled"})
                video.assert_not_called()
                queued.assert_not_called()

    def test_health_cli_only_prints_diagnostic_json(self):
        expected = {"enabled": True, "status": "selection_needed"}
        output = io.StringIO()
        with patch.object(publisher, "newsroom_health", return_value=expected), \
             patch.object(publisher, "generate") as generate, \
             redirect_stdout(output):
            self.assertEqual(publisher.main(["--health"]), 0)
        self.assertEqual(json.loads(output.getvalue()), expected)
        generate.assert_not_called()


if __name__ == "__main__":
    unittest.main()
