"""GitHub transient errors around an approved merge. No network requests."""
import copy
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError
from unittest.mock import Mock, patch

from scripts import publication_finalize as finalizer
from tests.test_publication_finalize import API, B, H, M


def outage(status=500):
    return HTTPError("https://api.github.com/", status, "response lost", {}, io.BytesIO())


class PublicationHTTPRecoveryTests(unittest.TestCase):
    def test_repository_and_fixed_attribution_query_retry_read_once(self):
        client = finalizer.GitHub()
        pr = API().pr
        snapshot = {"author": {"login": "RollNuts"}, "lastEditedAt": None, "headRefOid": H, "body": pr["body"]}
        for method, read, response in (
            ("GET", lambda: client.get(""), {"full_name": finalizer.REPO}),
            ("POST", lambda: client.verify_body_editor(pr, "RollNuts"), {"data": {"repository": {"pullRequest": snapshot}}}),
        ):
            with (self.subTest(method=method), patch.dict(os.environ, GH_TOKEN="test-credential"),
                  patch.object(finalizer.time, "sleep") as sleep,
                  patch.object(client.opener, "open", side_effect=[outage(), io.BytesIO(json.dumps(response).encode())]) as opened):
                read()
                self.assertEqual(opened.call_args_list[0], opened.call_args_list[1])
                self.assertEqual(opened.call_args.args[0].get_method(), method)
                sleep.assert_called_once_with(1)

    def test_dispatch_post_is_sent_once_on_server_error(self):
        client = finalizer.GitHub()
        with (patch.dict(os.environ, GH_TOKEN="test-credential"), patch.object(client.opener, "open", side_effect=outage()) as opened,
              self.assertRaises(HTTPError)):
            client.request("POST", finalizer.VERIFY, {"ref": "main", "inputs": {"expected_sha": M}})
        opened.assert_called_once()

    def test_public_failure_log_identifies_the_operation_without_credentials_or_remote_text(self):
        fixed = "https://api.github.com/repos/" + finalizer.REPO
        for method, url, path in (
            ("GET", fixed + "?token=hidden", "/"),
            ("GET", fixed + "/compare/" + B + "..." + H + "?token=hidden", "/compare/" + B + "..." + H),
            ("POST", "https://api.github.com/graphql?token=hidden", "/graphql"),
            ("POST", fixed + finalizer.VERIFY + "?token=hidden", finalizer.VERIFY),
            ("GET", "https://example.com/hidden", None),
            ("GET", "https://api.github.com/repos/other/hidden", None),
            ("GET", "https://api.github.com@other.example/hidden", None),
        ):
            def fail(request, timeout):
                raise HTTPError(url, 500, "hidden response", {"Authorization": "hidden"}, io.BytesIO(b"hidden body"))
            with (self.subTest(url=url), tempfile.TemporaryDirectory() as folder,
                  patch.dict(os.environ, GH_TOKEN="hidden workflow token"), patch.object(finalizer.time, "sleep"),
                  patch.object(finalizer.urllib.request.OpenerDirector, "open", autospec=True,
                               side_effect=lambda opener, request, timeout: fail(request, timeout)) as sent,
                  redirect_stdout(io.StringIO()) as output):
                event = Path(folder) / "event.json"
                event.write_text(json.dumps({"inputs": {"finalize_pr": "1140", "finalize_head": H, "ci_run_id": "123"}}))
                client = finalizer.GitHub()
                if method == "GET":
                    operation = lambda *_: client.get("/pulls/1140")
                elif path == "/graphql":
                    operation = lambda *_: client.verify_body_editor(API().pr, "RollNuts")
                else:
                    operation = lambda *_: client.request("POST", finalizer.VERIFY, {"ref": "main"})
                with patch.object(finalizer, "finalize", side_effect=operation):
                    self.assertEqual(finalizer.main(["--event", str(event)]), 1)
                report = {"status": "unverified", "error": "HTTP 500"}
                if path is not None:
                    report.update(api_path=path, api_method=method)
                self.assertEqual(json.loads(output.getvalue()), report)
                self.assertEqual(sent.call_count, 1 if path == finalizer.VERIFY else 2)

    def test_merge_applied_before_500_continues_to_one_public_verification(self):
        api = API()
        get, request = api.get, api.request
        def read(path):
            if path == "/git/commits/" + M:
                return {"sha": M, "parents": [{"sha": B}, {"sha": H}]}
            return get(path)
        def write(method, path, data):
            result = request(method, path, data)
            if method == "PUT":
                raise outage()
            return result
        api.get, api.request = read, write
        result = finalizer.finalize(api, 819, H, 123, owner=lambda *_: {"status": "clear"}, validate=lambda *_: B)
        self.assertEqual((result["status"], result["merge_sha"]), ("verification_dispatched", M))
        self.assertEqual([(method, path) for method, path, data in api.writes],
                         [("PUT", "/pulls/819/merge"), ("POST", finalizer.VERIFY)])

    def test_unmerged_changed_or_unreadable_snapshot_stops_without_redispatch(self):
        approved = API().pr
        merged = dict(copy.deepcopy(approved), state="closed", merged=True, merge_commit_sha=M)
        commit = {"sha": M, "parents": [{"sha": B}, {"sha": H}]}
        for name, reads in (
            ("open", [approved]),
            ("closed unmerged", [dict(merged, merged=False)]),
            ("different head", [dict(merged, head=dict(merged["head"], sha=B))]),
            ("different base", [dict(merged, base=dict(merged["base"], ref="preview"))]),
            ("different approval", [dict(merged, body="new handoff")]),
            ("different PR", [dict(merged, number=1140)]),
            ("different target repository", [dict(merged, base=dict(merged["base"], repo={"full_name": "other/repo"}))]),
            ("unexpected commit", [merged, dict(commit, sha=H)]),
            ("unexpected parents", [merged, dict(commit, parents=[{"sha": H}, {"sha": B}])]),
            ("commit read failed", [merged, outage(503)]),
            ("PR read failed", [outage(403)]),
        ):
            api = Mock()
            api.request.side_effect = outage()
            api.get.side_effect = reads
            with self.subTest(name=name), self.assertRaises(finalizer.PublicationBlocked) as error:
                finalizer.merge_approved_head(api, approved, H, B)
            self.assertIn("HTTP 500", error.exception.result["error"])
            self.assertEqual(error.exception.result["stage"], "merge_readback")
            self.assertIn("If still open", error.exception.result["next_operation"])
            self.assertEqual(api.get.call_count, len(reads))
            api.request.assert_called_once_with("PUT", "/pulls/819/merge", {"sha": H, "merge_method": "merge"})

    def test_lost_or_incomplete_response_can_use_readback_but_conflict_is_definitive(self):
        approved = API().pr
        for ambiguous in (TimeoutError("sensitive error details"), None, {"merged": True, "sha": "invalid"}):
            api = Mock()
            if isinstance(ambiguous, Exception):
                api.request.side_effect = ambiguous
            else:
                api.request.return_value = ambiguous
            api.get.return_value = approved
            with self.subTest(ambiguous=ambiguous), self.assertRaises(finalizer.PublicationBlocked) as error:
                finalizer.merge_approved_head(api, approved, H, B)
            self.assertNotIn("sensitive", json.dumps(error.exception.result))
            api.get.assert_called_once_with("/pulls/819")
            api.request.assert_called_once()

        api = Mock()
        api.request.side_effect = outage(409)
        with self.assertRaises(HTTPError):
            finalizer.merge_approved_head(api, approved, H, B)
        api.get.assert_not_called()
        api.request.assert_called_once()
