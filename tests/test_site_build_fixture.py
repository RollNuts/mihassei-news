"""The shared read-only snapshot must be fresh and successfully built."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests import site_build_fixture as fixture


class SiteBuildFixtureTests(unittest.TestCase):
    def test_existing_dist_still_builds_once_for_all_readonly_consumers(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "dist").mkdir()
            (root / "dist" / "stale.html").write_text("Old output is not proof of a fresh build.")
            with patch.object(fixture, "ROOT", root), \
                 patch.object(fixture, "_built", False), \
                 patch.object(fixture.subprocess, "run") as build:
                for _ in range(6):
                    fixture.ensure_site_build()
                build.assert_called_once_with(
                    [sys.executable, str(root / "scripts/build.py")], cwd=root, check=True)

    def test_failed_build_is_not_reused_as_a_successful_snapshot(self):
        failure = subprocess.CalledProcessError(1, ["test-build"])
        with patch.object(fixture, "_built", False), \
             patch.object(fixture.subprocess, "run", side_effect=[failure, None]) as build:
            with self.assertRaises(subprocess.CalledProcessError):
                fixture.ensure_site_build()
            self.assertFalse(fixture._built)
            fixture.ensure_site_build()
            fixture.ensure_site_build()
            self.assertEqual(build.call_count, 2)
            self.assertTrue(fixture._built)


class CISelectionTests(unittest.TestCase):
    def test_native_engine_skips_only_known_exact_pr_scopes(self):
        supported = [[("M", path)] for path in fixture.MARKET_DATA_PATHS]
        supported += [[("M", path) for path in fixture.MARKET_DATA_PATHS],
                      [("M", fixture.PHOTO_STORY_PATH)]]
        for changes in supported:
            with self.subTest(changes=changes):
                self.assertFalse(fixture.native_image_engine_tests_required(changes, "pull_request"))
                for event in ("push", "workflow_dispatch", "", None):
                    self.assertTrue(fixture.native_image_engine_tests_required(changes, event))
        path = fixture.PHOTO_STORY_PATH
        unsafe = [None, []] + [[(status, path)] for status in ("A", "D", "T", "R100", "?")]
        unsafe += [[("M", path + ".backup")], [("M", "./" + path)],
                   [("M", "content/photo_issues.json")],
                   [("M", "content/photo_editions.json")],
                   [("M", path), ("M", "content/market_bulletins.json")],
                   [("M", path), ("M", "assets/generated/manifest.json")],
                   [("M", path), ("M", "scripts/native_image_stage.js")],
                   [("M", path), ("M", "tests/test_photo_stories.py")],
                   [("M", path), ("M", ".github/workflows/check.yml")],
                   [("M", path), ("M", "docs/DAILY_EDITORIAL_BRIEF.md")]]
        for changes in unsafe:
            with self.subTest(changes=changes):
                self.assertTrue(fixture.native_image_engine_tests_required(changes, "pull_request"))
        # A later lightweight Python scope must not silently skip native tests.
        with patch.object(fixture, "python_test_command", return_value=["future-data-scope"]):
            self.assertTrue(fixture.native_image_engine_tests_required(
                [("M", "content/future-data.json")], "pull_request"))

    def test_news_draft_and_single_new_photo_skip_synthetic_engine_only_on_pr(self):
        draft = [("M", "content/articles.json")]
        records = draft + [("M", "assets/generated/manifest.json"), ("M", "content/visual_reviews.json")]
        jpeg = "assets/generated/example-story.jpg"
        photo = records + [("A", jpeg)]
        for changes in (draft, photo):
            self.assertFalse(fixture.native_image_engine_tests_required(changes, "pull_request"))
            self.assertTrue(fixture.image_fallback_browser_required(changes, "pull_request"))
            self.assertIn("discover", fixture.python_test_command(changes, "pull_request"))
            self.assertTrue(fixture.native_image_engine_tests_required(changes, "push"))
        for changes in (records, records[1:] + [("A", jpeg)], records + [("M", jpeg)], records + [("D", jpeg)],
                        records + [("A", "assets/generated/nested/example.jpg")],
                        records + [("A", "assets/generated/example.svg")], photo + [("A", "assets/generated/second.jpg")],
                        photo + [("M", "scripts/native_image_stage.js")], draft + [("M", "docs/OPERATIONS.md")]):
            with self.subTest(changes=changes):
                self.assertTrue(fixture.native_image_engine_tests_required(changes, "pull_request"))

    def test_single_added_social_card_keeps_browser_and_full_push(self):
        card = "assets/editorial-scenes/example-story.png"
        change = [("A", card)]
        self.assertEqual(fixture.single_scene_card(change, "pull_request"), "example-story")
        self.assertTrue(fixture.image_fallback_browser_required(change, "pull_request"))
        self.assertFalse(fixture.native_image_engine_tests_required(change, "pull_request"))
        command = fixture.python_test_command(change, "pull_request")
        for module in ("site", "editorial_social_cards", "visual_review", "photo_health_report",
                       "search_indexability", "reader_share", "site_build_fixture"):
            self.assertIn("tests.test_" + module, command)
        for event, changes in [("push", change), (None, change), ("pull_request", [("M", card)]),
                               ("pull_request", [("A", card.replace(".png", ".svg"))]),
                               ("pull_request", [("A", card.replace("example-", "../"))]),
                               ("pull_request", change + [("M", "content/articles.json")]),
                               ("pull_request", change + [("A", "assets/editorial-scenes/other.png")])]:
            self.assertIn("discover", fixture.python_test_command(changes, event))
            self.assertTrue(fixture.native_image_engine_tests_required(changes, event))

    def test_unverified_scene_card_cannot_pass_via_generic_fallback(self):
        change = [("A", "assets/editorial-scenes/example-story.png")]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "content").mkdir()
            (root / "content/articles.json").write_text('[{"slug":"example-story"}]', encoding="utf-8")
            with patch.object(fixture, "ROOT", root), \
                 patch.object(fixture, "changed_files", return_value=change), \
                 patch("scripts.social_cards.reviewed_scene_png", return_value=None) as check, \
                 patch.object(fixture.subprocess, "run") as runner:
                with self.assertRaisesRegex(ValueError, "invalid social PNG"):
                    fixture.main(["--event", "pull_request"])
                check.assert_called_once_with({"slug":"example-story"}, root=root)
                runner.assert_not_called()

    def test_editorial_doc_scope_requires_only_modifications_to_listed_files(self):
        brief = "docs/DAILY_EDITORIAL_BRIEF.md"
        ideas = "docs/EDITORIAL_IDEAS.md"
        guide = "docs/SERIAL_EDITING_GUIDE.md"
        operations = "docs/OPERATIONS.md"
        expected = {"tests.test_site", "tests.test_site_build_fixture",
                    "tests.test_live_revision_equivalence",
                    "tests.test_publication_finalize", "tests.test_review_release_guard"}
        for changes in ([("M", brief)], [("M", ideas)], [("M", guide)],
                        [("M", operations)], [("M", operations), ("M", brief)],
                        [("M", brief), ("M", ideas)], [("M", brief), ("M", guide)]):
            for event in ("pull_request", "push"):
                with self.subTest(changes=changes, event=event):
                    command = fixture.python_test_command(changes, event)
                    self.assertEqual(command[4], "tests.test_site")
                    self.assertEqual(set(command[4:]), expected)
                    self.assertFalse(fixture.native_image_engine_tests_required(changes, event))
            for event in ("workflow_dispatch", None):
                self.assertIn("discover", fixture.python_test_command(changes, event))
                self.assertTrue(fixture.native_image_engine_tests_required(changes, event))
        other_files = ("content/articles.json", "content/market_bulletins.json", fixture.PHOTO_STORY_PATH,
                       "docs/OPERATIONS.md.bak", "docs/EDITORIAL_LOOP.md", "docs/SERIAL_EDITING_GUIDE.md.bak",
                       "docs/DAILY_EDITORIAL_BRIEF.md.bak",
                       "scripts/build.py", "tests/site_build_fixture.py", ".github/workflows/check.yml")
        unsafe = [None, []]
        unsafe.extend([("M", doc), ("M", path)] for doc in (brief, guide, operations) for path in other_files)
        unsafe.extend([(status, operations)] for status in ("A", "D", "T", "R100", "?"))
        unsafe.extend([(status, guide)] for status in ("A", "D", "T", "R100"))
        unsafe.extend([(status, ideas)] for status in ("A", "D", "T", "R100", "?"))
        for changes in unsafe:
            for event in ("pull_request", "push"):
                with self.subTest(changes=changes, event=event):
                    self.assertIn("discover", fixture.python_test_command(changes, event))
                    self.assertTrue(fixture.native_image_engine_tests_required(changes, event))

    def test_weekly_handoff_scope_keeps_build_photo_contracts_and_native_engine(self):
        helper = "scripts/photo_original_handoff.js"
        helper_test = "scripts/photo_original_handoff_test.js"
        docs = "docs/NATIVE_IMAGE_BYTES.md"
        expected_modules = {"tests.test_site", "tests.test_site_build_fixture", "tests.test_photo_issues",
                            "tests.test_photo_supplied", "tests.test_photo_original_reuse", "tests.test_photo_issue_plan"}
        for paths in ((helper,), (helper_test,), (docs,), (helper, helper_test, docs)):
            changes = [("M", path) for path in paths]
            for event in ("pull_request", "push"):
                with self.subTest(paths=paths, event=event):
                    command = fixture.python_test_command(changes, event)
                    self.assertEqual(command[:5], [sys.executable, "-m", "unittest", "-v", "tests.test_site"])
                    self.assertEqual(set(command[4:]), expected_modules)
                    self.assertTrue(fixture.native_image_engine_tests_required(changes, event))
            for event in ("workflow_dispatch", None):
                self.assertIn("discover", fixture.python_test_command(changes, event))

        unsafe = [None, [], [("M", helper + ".bak")]]
        unsafe.extend([("M", docs), (status, helper)] for status in ("A", "D", "R100", "T", "?"))
        for path in ("scripts/native_image_stage.js", "scripts/photo_issues.py", "content/photo_issues.json",
                     "docs/EDITORIAL_LOOP.md", "docs/OPERATIONS.md", "tests/site_build_fixture.py",
                     "tests/test_site_build_fixture.py", ".github/workflows/check.yml"):
            unsafe.append([("M", helper), ("M", path)])
        for changes in unsafe:
            for event in ("pull_request", "push"):
                with self.subTest(changes=changes, event=event):
                    self.assertIn("discover", fixture.python_test_command(changes, event))
                    self.assertTrue(fixture.native_image_engine_tests_required(changes, event))

    def test_workflow_output_is_explicit_and_missing_output_keeps_native_tests(self):
        cases = [("pull_request", [("M", fixture.PHOTO_STORY_PATH)], "false"),
                 ("pull_request", [("M", "content/market_bulletins.json")], "false"),
                 ("push", [("M", fixture.PHOTO_STORY_PATH)], "true"),
                 ("pull_request", [("M", "docs/DAILY_EDITORIAL_BRIEF.md")], "false"),
                 ("push", [("M", "docs/DAILY_EDITORIAL_BRIEF.md")], "false"),
                 ("push", [("M", "docs/SERIAL_EDITING_GUIDE.md")], "false"),
                 ("pull_request", [("M", "scripts/photo_original_handoff.js")], "true"),
                 ("push", [("M", "docs/NATIVE_IMAGE_BYTES.md")], "true"),
                 ("pull_request", None, "true"), ("pull_request", [], "true")]
        cases = [(event, changes, expected, expected) for event, changes, expected in cases]
        cases.append(("pull_request", [("M", "content/articles.json")], "false", "true"))
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "github-output"
            for event, changes, expected, browser in cases:
                with self.subTest(event=event, changes=changes), \
                     patch.dict(os.environ, {"GITHUB_OUTPUT": str(output)}), \
                     patch.object(fixture, "changed_files", return_value=changes), \
                     patch.object(fixture.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run:
                    output.write_text("another_output=kept\n")
                    self.assertEqual(fixture.main(["--base", "a" * 40, "--event", event]), 0)
                    self.assertEqual(output.read_text(), "another_output=kept\n"
                                     + "run_native_image_engine_tests=" + expected + "\n"
                                     + "run_image_fallback_browser=" + browser + "\n")
                    run.assert_called_once_with(fixture.python_test_command(changes, event), cwd=fixture.ROOT,
                                                env={key: value for key, value in os.environ.items()
                                                     if key != "GITHUB_OUTPUT"})
        workflow = (fixture.ROOT / ".github/workflows/check.yml").read_text()
        self.assertIn("id: python_checks", workflow)
        self.assertIn("if: steps.python_checks.outputs.run_native_image_engine_tests != 'false'", workflow)
        control_step, native_step = workflow.split("      - name: Verify native image bytes", 1)
        self.assertNotIn("run_native_image_engine_tests", control_step)
        self.assertIn("run: node scripts/native_image_ci_test.js", native_step)
        browser_step = workflow.split("      - name: Verify photograph recovery in the runner's real Chrome", 1)[1]
        self.assertIn("if: steps.python_checks.outputs.run_image_fallback_browser != 'false'", browser_step.split("run:", 1)[0])

    def test_child_python_cannot_overwrite_the_parent_native_engine_scope_output(self):
        child = """import os
assert os.environ['VERIPSA_TEST_CHILD_ENV'] == 'kept'
output = os.environ.get('GITHUB_OUTPUT')
if output:
    with open(output, 'a') as stream:
        stream.write('run_native_image_engine_tests=true\\n')
"""
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "github-output"
            with patch.dict(os.environ, {"GITHUB_OUTPUT": str(output), "VERIPSA_TEST_CHILD_ENV": "kept"}), \
                 patch.object(fixture, "changed_files", return_value=[("M", fixture.PHOTO_STORY_PATH)]), \
                 patch.object(fixture, "python_test_command", return_value=[sys.executable, "-c", child]):
                self.assertEqual(fixture.main(["--base", "a" * 40, "--event", "pull_request"]), 0)
                self.assertEqual(output.read_text(), "run_native_image_engine_tests=false\nrun_image_fallback_browser=false\n")

    def test_only_existing_modified_market_data_can_narrow_the_suite(self):
        for path in fixture.MARKET_DATA_PATHS:
            with self.subTest(path=path):
                self.assertTrue(fixture.market_data_only([("M", path)]))
        self.assertTrue(fixture.market_data_only([("M", path) for path in fixture.MARKET_DATA_PATHS]))
        path = "content/market_bulletins.json"
        for changes in (None, [], [("A", path)], [("D", path)], [("T", path)],
                        [("R100", path)], [("M", path + ".backup")],
                        [("M", path), ("M", "docs/DAILY_EDITORIAL_BRIEF.md")],
                        [("M", path), ("M", "scripts/market_bulletins.py")],
                        [("M", path), ("M", ".github/workflows/check.yml")],
                        [("M", path), ("M", "tests/test_market_outlooks.py")]):
            with self.subTest(changes=changes):
                self.assertFalse(fixture.market_data_only(changes))
                self.assertEqual(fixture.python_test_command(changes),
                                 [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"])

    def test_market_suite_keeps_full_build_public_outputs_and_all_market_modules(self):
        command = fixture.python_test_command([("M", "content/market_bulletins.json")])
        self.assertEqual(command[:5], [sys.executable, "-m", "unittest", "-v", "tests.test_site"])
        for module in ("tests.test_site_build_fixture", "tests.test_serials", "tests.test_serial_history",
                       "tests.test_forecast_ledger", "tests.test_search_indexability",
                       "tests.test_sitemap_freshness", "tests.test_serial_discovery"):
            self.assertIn(module, command)
        for path in (fixture.ROOT / "tests").glob("test_market*.py"):
            self.assertIn("tests." + path.stem, command)
        self.assertNotIn("tests.test_cpu_scenes", command)
        self.assertNotIn("tests.test_photo_stories", command)

    def test_only_existing_modified_photo_story_data_can_use_its_own_suite(self):
        path = "content/photo_stories.json"
        self.assertTrue(fixture.photo_story_data_only([("M", path)]))
        self.assertFalse(fixture.market_data_only([("M", path)]))
        for model_path in fixture.STORY_RECORD_PATHS:
            self.assertTrue(fixture.photo_story_data_only([("M", model_path)]))
            self.assertEqual(fixture.python_test_command([("M", model_path)]),
                             fixture.python_test_command([("M", path)]))
        for changes in (None, [], [("A", path)], [("D", path)], [("T", path)],
                        [("R100", path)], [("?", path)], [("M", path + ".backup")],
                        [("M", "./" + path)], [("M", "content/photo_issues.json")],
                        [("M", path), ("M", "content/market_bulletins.json")],
                        [("M", path), ("M", "content/articles.json")],
                        [("M", path), ("M", "scripts/photo_stories.py")],
                        [("M", path), ("M", "tests/test_photo_stories.py")],
                        [("M", path), ("M", ".github/workflows/check.yml")],
                        [("M", path), ("M", "docs/ARCHITECTURE.md")],
                        [("M", path), ("M", "unknown")],
                        [("M", path), ("M", "content/photo_stories/shioba-rio.json")],
                        [("M", "content/photo_stories/nonmember.json")],
                        [("A", "content/photo_stories/shioba-rio.json")],
                        [("M", "content/photo_stories/shioba-rio.json"),
                         ("M", "content/photo_stories/nagino-saya.json")]):
            with self.subTest(changes=changes):
                self.assertFalse(fixture.photo_story_data_only(changes))
                self.assertEqual(fixture.python_test_command(changes),
                                 [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"])

    def test_photo_story_suite_keeps_public_build_source_schema_and_seo_contracts(self):
        command = fixture.python_test_command([("M", "content/photo_stories.json")])
        self.assertEqual(command[:5], [sys.executable, "-m", "unittest", "-v", "tests.test_site"])
        for module in ("photo_stories", "photo_story_motion", "photo_model_pages", "photo_issue_pages",
                       "photo_edition_pages", "photo_issues", "photo_editions", "photo_supplied",
                       "photo_profile_portraits", "photo_biographies", "home_visual", "photo_health_report",
                       "image_context", "share_cards", "reader_paths", "internal_links", "route_scripts",
                       "mobile_reading_flow", "site_build_fixture", "serial_discovery", "search_indexability",
                       "sitemap_freshness"):
            self.assertIn("tests.test_" + module, command)
        for module in ("mac_scene_setup", "mac_scene_resources", "cpu_photo_model", "cpu_scenes",
                       "cpu_publication", "scene_recovery", "news_caster_preview", "daily_metrics",
                       "market_figures", "market_forecast_summary", "market_outlooks", "forecast_ledger"):
            self.assertNotIn("tests.test_" + module, command)
        self.assertEqual(len(command[4:]), len(set(command[4:])))

    def test_pr_uses_complete_merge_base_diff_and_push_uses_before_diff(self):
        base = "a" * 40
        for path in ("content/market_bulletins.json", "content/photo_stories.json"):
            result = subprocess.CompletedProcess([], 0, b"M\0" + path.encode() + b"\0")
            for event, suffix in (("pull_request", "...HEAD"), ("push", "..HEAD")):
                with self.subTest(path=path, event=event), \
                     patch.object(fixture.subprocess, "run", return_value=result) as run:
                    changes = fixture.changed_files(base, event)
                    self.assertEqual(changes, [("M", path)])
                    self.assertNotIn("discover", fixture.python_test_command(changes))
                    self.assertIn(base + suffix, run.call_args.args[0])
                    self.assertIn("--no-renames", run.call_args.args[0])

    def test_unknown_refs_events_failed_diffs_and_empty_changes_stay_full(self):
        with patch.object(fixture.subprocess, "run") as run:
            for base, event in (("", "push"), ("0" * 40, "push"), ("main", "push"),
                                ("a" * 40, "workflow_dispatch"), ("HEAD;echo bad", "pull_request")):
                self.assertIsNone(fixture.changed_files(base, event))
            run.assert_not_called()
        for output in (b"", b"M\0content/market_bulletins.json", b"M\0\xff\0"):
            with patch.object(fixture.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, output)):
                changes = fixture.changed_files("a" * 40, "push")
                self.assertFalse(fixture.market_data_only(changes))
                self.assertFalse(fixture.photo_story_data_only(changes))
        with patch.object(fixture.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["git"])):
            self.assertIsNone(fixture.changed_files("a" * 40, "pull_request"))

    def test_ci_returns_failures_without_success_fallback_or_second_attempt(self):
        with tempfile.TemporaryDirectory() as folder, \
             patch.dict(os.environ, {"GITHUB_OUTPUT": str(Path(folder) / "github-output")}):
            for changes in (None, [("M", "content/market_outlooks.json")],
                            [("M", "content/photo_stories.json")]):
                with patch.object(fixture, "changed_files", return_value=changes), \
                     patch.object(fixture.subprocess, "run", return_value=subprocess.CompletedProcess([], 9)) as run:
                    self.assertEqual(fixture.main(["--base", "a" * 40, "--event", "push"]), 9)
                    run.assert_called_once_with(fixture.python_test_command(changes), cwd=fixture.ROOT,
                                                env={key: value for key, value in os.environ.items()
                                                     if key != "GITHUB_OUTPUT"})


if __name__ == "__main__":
    unittest.main()
