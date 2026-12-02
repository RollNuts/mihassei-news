import base64
import copy
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError, URLError
from unittest.mock import patch

from scripts import review_release_guard as g

A, B, C = "a" * 40, "b" * 40, "c" * 40


def pr(number, head=A, state="open"):
    return {"number": number, "state": state, "draft": True,
            "head": {"sha": head}, "base": {"sha": B, "ref": "main"}}


class API:
    def __init__(self):
        self.prs = {710: pr(710), 711: pr(711, C)}
        self.files = {n: [{"filename": "content/articles.json"}] for n in self.prs}
        self.docs = {B: [{"slug": "rice", "title": "old"}],
                     A: [{"slug": "rice", "title": "owner"}],
                     C: [{"slug": "rice", "title": "duplicate"}]}
        self.calls = []

    def get(self, path):
        self.calls.append(path)
        if path.startswith("/compare/"):
            return {"merge_base_commit": {"sha": B}}
        return copy.deepcopy(self.prs[int(path.split("/")[2])])

    def pages(self, path):
        self.calls.append(path)
        if path.startswith("/pulls?"):
            return [copy.deepcopy(p) for p in self.prs.values() if p["state"] == "open"]
        return self.files[int(path.split("/")[2])]

    def document(self, path, revision):
        self.calls.append((path, revision))
        return self.docs[revision]


def report():
    return {"checkout_sha": A, "live_checks": {k: "success" for k in ("revision", "articles", "share_cards")},
            "photo_followup": [], "photo_followup_counts": {k: 0 for k in ("pending", "missing", "rejected")},
            "attention": [], "publication_counts": {"generated_jpeg": 2, "editorial_svg": 1, "stock_photo": 0, "generic_fallback": 0},
            "counts": {"accepted": 2, "pending": 0, "missing": 1, "rejected": 0}}


class GitHubReadTests(unittest.TestCase):
    def test_large_ledger_uses_the_blob_from_the_pinned_contents_response(self):
        raw = b'{"review":"accepted"}'
        oid = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
        metadata = {"type": "file", "encoding": "none", "content": "", "sha": oid}
        blob = {"encoding": "base64", "sha": oid, "content": base64.b64encode(raw).decode()}
        path = "content/visual_reviews.json"
        api = g.GitHub()
        with patch.object(api, "get", side_effect=[metadata, blob]) as read:
            self.assertEqual(api.document(path, A), {"review": "accepted"})
            self.assertEqual(api.document(path, A), {"review": "accepted"})
            self.assertEqual([args.args[0] for args in read.call_args_list],
                             ["/contents/" + path + "?ref=" + A, "/git/blobs/" + oid])
        for incorrect in (dict(blob, sha=B), dict(blob, content="e30=")):
            with self.subTest(incorrect=incorrect), patch.object(api, "get", side_effect=[metadata, incorrect]):
                with self.assertRaisesRegex(ValueError, "integrity"):
                    api.document(path, C)

    def test_one_transient_failure_retries_the_same_get_and_closes_the_error(self):
        api = g.GitHub()
        for status in (500, 502, 503, 504):
            error_body = io.BytesIO(b"Bad Gateway")
            error = HTTPError("https://api.github.com/", status, "temporary", {}, error_body)
            with (self.subTest(status=status), patch.object(g.time, "sleep") as sleep,
                  patch.object(api.opener, "open", side_effect=[error, io.BytesIO(b'{"number":1037}')]) as opened):
                self.assertEqual(api.get("/pulls/1037"), {"number": 1037})
                self.assertTrue(error_body.closed)
                self.assertEqual(opened.call_count, 2)
                self.assertEqual(opened.call_args_list[0], opened.call_args_list[1])
                request = opened.call_args.args[0]
                self.assertEqual(request.get_method(), "GET")
                self.assertEqual(request.full_url, "https://api.github.com/repos/RollNuts/mihassei-news/pulls/1037")
                sleep.assert_called_once_with(1)

    def test_permanent_and_unknown_failures_stop_and_repeated_outage_fails_closed(self):
        api = g.GitHub()
        for codes in ((301,), (401,), (403,), (404,), (429,), (None,), (500, 500), (503, 504), (502, 403)):
            errors = [HTTPError("https://api.github.com/", code, "failure", {}, io.BytesIO()) if code
                      else URLError("unavailable") for code in codes]
            with (self.subTest(codes=codes), patch.object(g.time, "sleep") as sleep,
                  patch.object(api.opener, "open", side_effect=errors) as opened,
                  self.assertRaises(URLError) as raised):
                api.get("/pulls/1037")
            self.assertIs(raised.exception, errors[-1])
            self.assertEqual(opened.call_count, len(codes))
            self.assertEqual(sleep.call_count, len(codes) - 1)
            for error in errors:
                if isinstance(error, HTTPError):
                    error.close()

    def test_retry_keeps_the_response_size_and_json_validation(self):
        api = g.GitHub()
        for data, message in ((b" " * (6 * 1024 * 1024 + 1), "exceeded bound"), (b"{", "Expecting")):
            error = HTTPError("https://api.github.com/", 502, "temporary", {}, io.BytesIO())
            with (self.subTest(message=message), patch.object(g.time, "sleep"),
                  patch.object(api.opener, "open", side_effect=[error, io.BytesIO(data)]) as opened,
                  self.assertRaisesRegex(ValueError, message)):
                api.get("/pulls/1037")
            self.assertEqual(opened.call_count, 2)


class OwnershipTests(unittest.TestCase):
    def test_earlier_draft_owner_blocks_later_pr(self):
        result = g.owner_check(API(), 711, C)
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["existing_owners"][0]["pr"], 710)
        self.assertEqual(result["slugs"], ["rice"])

    def test_original_owner_is_not_blocked_by_later_duplicate(self):
        self.assertEqual(g.owner_check(API(), 710, A)["status"], "clear")

    def test_closed_owner_is_not_an_open_conflict(self):
        api = API(); api.prs[710]["state"] = "closed"
        self.assertEqual(g.owner_check(api, 711, C)["status"], "clear")

    def test_different_article_in_same_json_does_not_conflict(self):
        api = API(); api.docs[C] = api.docs[B] + [{"slug": "kitchen", "title": "new"}]
        self.assertEqual(g.owner_check(api, 711, C)["status"], "clear")

    def test_unrelated_code_pr_does_not_read_all_articles(self):
        api = API(); api.files[711] = [{"filename": "scripts/test.py"}]
        self.assertEqual(g.owner_check(api, 711, C)["status"], "clear")
        self.assertFalse(any(isinstance(x, tuple) for x in api.calls))

    def test_image_only_pr_is_same_article_work(self):
        api = API(); api.files[711] = [{"filename": "assets/generated/rice.jpg"}]
        self.assertEqual(g.owner_check(api, 711, C)["status"], "blocked")

    def test_renamed_image_keeps_old_owner(self):
        api = API(); api.files[711] = [{"filename": "assets/generated/new.jpg", "previous_filename": "assets/generated/rice.jpg"}]
        self.assertEqual(g.owner_check(api, 711, C)["status"], "blocked")

    def test_stale_head_fails_before_any_content_read(self):
        api = API()
        with self.assertRaisesRegex(ValueError, "head changed"):
            g.owner_check(api, 711, A)
        self.assertEqual(len(api.calls), 1)

    def test_own_head_change_during_check_is_not_clear(self):
        api = API(); original = api.get; count = 0
        def read(path):
            nonlocal count
            if path == "/pulls/711":
                count += 1
                if count == 2:
                    api.prs[711]["head"]["sha"] = A
            return original(path)
        api.get = read
        with self.assertRaisesRegex(ValueError, "changed during"):
            g.owner_check(api, 711, C)

    def test_earlier_inventory_change_is_not_clear(self):
        api = API(); original = api.pages; count = 0
        def read(path):
            nonlocal count
            if path.startswith("/pulls?"):
                count += 1
                if count == 2:
                    api.prs[710]["head"]["sha"] = C
            return original(path)
        api.pages = read
        with self.assertRaisesRegex(ValueError, "inventory changed"):
            g.owner_check(api, 711, C)

    def test_failed_listing_is_not_no_owner(self):
        api = API(); api.pages = lambda path: (_ for _ in ()).throw(OSError("network unavailable"))
        with self.assertRaises(OSError):
            g.owner_check(api, 711, C)

    def test_article_order_is_not_a_change_but_scene_is(self):
        rows = [{"slug": "rice", "scene_prompt": "one"}, {"slug": "kitchen"}]
        self.assertEqual(g.changed_slugs("content/articles.json", rows, rows[::-1]), set())
        changed = copy.deepcopy(rows); changed[0]["scene_prompt"] = "two"
        self.assertEqual(g.changed_slugs("content/articles.json", rows, changed), {"rice"})

    def test_media_decisions_and_large_integer_seed_are_preserved(self):
        old = {"images": {"rice": {"seed": 5318895560765377914}}, "rejected": {}}
        new = copy.deepcopy(old); new["rejected"]["rice"] = {"decision": "rejected"}
        self.assertEqual(g.changed_slugs("assets/generated/manifest.json", old, new), {"rice"})
        self.assertEqual(old["images"]["rice"]["seed"], 5318895560765377914)

    def test_invalid_and_duplicate_articles_are_not_empty(self):
        for value in ({}, [{"slug": "rice"}, {"slug": "rice"}]):
            with self.assertRaises(ValueError):
                g.records("content/articles.json", value)

    def test_pagination_requires_the_terminal_page(self):
        api = g.GitHub(); api.get = lambda path: [{}] * 100
        with self.assertRaisesRegex(ValueError, "Listing limit"):
            api.pages("/pulls?state=open")


class PhotoTests(unittest.TestCase):
    def test_intentional_svg_is_not_an_unfinished_photo(self):
        self.assertEqual(g.photo_check(report(), A)["status"], "backlog_empty")

    def test_green_delivery_does_not_hide_missing_pending_or_rejected_photo(self):
        for state in ("pending", "missing", "rejected"):
            value = report(); value["photo_followup"] = [{"slug": "rice", "status": state, "next_action": "recover saved candidate"}]
            value["photo_followup_counts"][state] = 1
            self.assertEqual(g.photo_check(value, A)["status"], "recovery_required")

    def test_generic_fallback_cannot_be_reported_complete(self):
        value = report(); value["publication_counts"]["generated_jpeg"] = 1; value["publication_counts"]["generic_fallback"] = 1
        self.assertEqual(g.photo_check(value, A)["status"], "recovery_required")

    def test_unverified_delivery_never_passes(self):
        for state in ("failure", "skipped", "not_run", "cancelled"):
            value = report(); value["live_checks"]["revision"] = state
            with self.assertRaises(ValueError):
                g.photo_check(value, A)

    def test_old_revision_never_passes(self):
        with self.assertRaises(ValueError):
            g.photo_check(report(), B)

    def test_missing_counts_inventory_or_unknown_status_never_passes(self):
        for key in ("photo_followup", "photo_followup_counts", "attention", "publication_counts", "counts"):
            value = report(); value.pop(key)
            with self.assertRaises(ValueError):
                g.photo_check(value, A)
        value = report(); value["photo_followup"] = [{"slug": "rice", "status": "unknown"}]
        with self.assertRaises(ValueError):
            g.photo_check(value, A)

    def test_false_zero_and_boolean_counts_never_pass(self):
        value = report(); value["photo_followup_counts"]["pending"] = 1
        with self.assertRaises(ValueError):
            g.photo_check(value, A)
        value = report(); value["photo_followup_counts"]["pending"] = False
        with self.assertRaises(ValueError):
            g.photo_check(value, A)

    def test_diagram_defect_not_hidden_by_accepted_photo(self):
        value = report(); value["attention"] = [{"slug": "rice", "reason": "stale_diagram", "next_action": "review SVG"}]
        self.assertEqual(g.photo_check(value, A)["status"], "recovery_required")

    def test_cli_missing_report_exits_unverified(self):
        with tempfile.TemporaryDirectory() as folder, patch("sys.stdout", new_callable=io.StringIO) as out:
            self.assertEqual(g.main(["photos", "--report", str(Path(folder) / "absent.json"), "--expected-sha", A]), 2)
            self.assertEqual(json.loads(out.getvalue())["status"], "unverified")

    def test_check_payload_is_separate_from_delivery_and_marks_recovery_failed(self):
        value = report(); value["photo_followup"] = [{"slug": "rice", "status": "pending", "next_action": "review PNG/JPEG"}]
        value["photo_followup_counts"]["pending"] = 1
        payload = g.photo_payload(value, A, "https://github.com/RollNuts/mihassei-news/actions/runs/123")
        self.assertEqual(payload["conclusion"], "failure")
        self.assertIn("rice", payload["output"]["summary"])
        self.assertEqual(payload["head_sha"], A)

    def test_photograph_check_exposes_only_revision_bound_recovery_inputs_for_chat(self):
        value = report()
        row = {"slug": "rice", "article_sha256": "3" * 64, "status": "missing", "next_action": "read source"}
        value["photo_followup"] = [row]
        value["photo_followup_counts"]["missing"] = 1
        output = g.photo_payload(value, A, "https://github.com/RollNuts/mihassei-news/actions/runs/123")["output"]
        self.assertEqual(json.loads(output["text"]), {"checkout_sha": A, "photo_followup": [
            {"slug": "rice", "article_sha256": "3" * 64, "status": "missing"}]})

    def test_each_desk_can_read_its_verified_item_only_for_the_exact_served_revision(self):
        value = report()
        url = "https://github.com/RollNuts/mihassei-news/actions/runs/123"
        targets = {"served_sha": A, "news": ["new-article"], "market": ["market-close"],
                   "stories": ["rena-post-1"], "photo_issues": ["winter-issue"]}
        value["verified_targets"] = targets
        def output():
            return json.loads(g.photo_payload(value, A, url)["output"]["text"])

        self.assertEqual(output()["verified_targets"], targets)
        value["verified_targets"] = {**targets, "served_sha": B}
        self.assertNotIn("verified_targets", output())
        for invalid in (["rena-post-1"] * 2, [""], list(map(str, range(8)))):
            value["verified_targets"] = {**targets, "stories": invalid}
            with self.assertRaises(ValueError):
                output()

    def test_dated_editorial_guidance_preserves_the_existing_photo_and_delivery_check(self):
        value = report()
        row = {"slug": "rice", "status": "pending", "article_sha256": "3" * 64, "next_action": "inspect"}
        value["photo_followup"] = [row]
        value["photo_followup_counts"]["pending"] = 1
        value["verified_targets"] = {"served_sha": A, "news": ["rice"], "market": [], "stories": [], "photo_issues": []}
        url = "https://github.com/RollNuts/mihassei-news/actions/runs/123"
        legacy = g.photo_payload(value, A, url)
        baseline = json.loads(legacy["output"]["text"])
        self.assertNotIn("editorial_guidance", baseline)
        self.assertEqual(legacy["conclusion"], "failure")

        guidance = {day: day + ": published=0; tracked=0; normal_target=2; next=quality-first\n題材比較（直近7本）\n- " + "記事" * 3000
                    for day in ("2026-11-27", "2026-11-28")}
        value["content_operations"] = {"news": {"status": "observed", "editorial_guidance": guidance},
                                       "market": {"private": "never copy other channels"}}
        payload = g.photo_payload(value, A, url)
        text = payload["output"].pop("text")
        legacy["output"].pop("text")
        self.assertEqual(payload, legacy)
        self.assertEqual(json.loads(text), {**baseline, "editorial_guidance": guidance})
        self.assertLessEqual(len(text.encode("utf-8")), 64_000)

    def test_oversized_or_invalid_editorial_guidance_does_not_displace_existing_evidence(self):
        value = report()
        # This verified item fits by itself. With Japanese text the joint evidence exceeds 64 kB.
        value["verified_targets"] = {"served_sha": A, "news": ["x" * 1000], "market": [], "stories": [], "photo_issues": []}
        url = "https://github.com/RollNuts/mihassei-news/actions/runs/123"
        legacy = g.photo_payload(value, A, url)
        day = "2026-11-27"
        line = day + ": published=2; tracked=2; normal_target=2; next=stop\n題材比較（直近7本）\n- "
        reports = ({day: line + "海" * 21_100}, {day: line + chr(0xD800)}, {day: 5},
                   {day: day + ": published=0; tracked=0; no comparison"},
                   {"2026-02-30": line}, {"2026-11-28": line}, [], {},
                   {day: line, "2026-11-28": line, "2026-11-29": line})
        for i, guidance in enumerate(reports):
            with self.subTest(case=i):
                value["content_operations"] = {"news": {"status": "observed", "editorial_guidance": guidance}}
                self.assertEqual(g.photo_payload(value, A, url), legacy)
        value["content_operations"] = {"news": {"status": "unavailable", "editorial_guidance": {day: line}}}
        self.assertEqual(g.photo_payload(value, A, url), legacy)

    def test_check_payload_rejects_foreign_details_url(self):
        with self.assertRaises(ValueError):
            g.photo_payload(report(), A, "https://example.org/123")


if __name__ == "__main__":
    unittest.main()
