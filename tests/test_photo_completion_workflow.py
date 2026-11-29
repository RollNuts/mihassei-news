"""Keep real delivery checks token-free; isolate check-recording permissions."""
from pathlib import Path
import json
import re
import subprocess
import textwrap
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PhotoCompletionWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.markup = (ROOT / '.github/workflows/verify-public-photos.yml').read_text()
        self.common, jobs = self.markup.split('\njobs:\n', 1)
        # Sibling jobs do not inherit the delivery job's token-free restrictions.
        sections = dict(re.findall(
            r'(?ms)^  ([A-Za-z_][\w-]*):\n(.*?)(?=^  [A-Za-z_][\w-]*:\n|\Z)', jobs))
        self.delivery = sections['check']
        self.mobile = sections['mobile_capture']
        self.recorder = sections['photo_completion']
        self.finalizer = sections['finalize']
        self.preparer = sections['prepare_reviewed_photo']

    def test_existing_delivery_job_keeps_read_only_permissions_and_no_api_write(self):
        permissions = re.search(r'(?ms)^permissions:\n(.*?)(?=^\S|\Z)', self.common).group(1)
        self.assertEqual(permissions, '  contents: read')
        for forbidden in ('GH_TOKEN:', 'checks: write', 'contents: write',
                          'github-script', 'gh api', '--method POST'):
            self.assertNotIn(forbidden, self.common + '\n' + self.delivery)
        for command in ('wait_for_live_revision.py --allow-docs-only', 'check_live.py',
                        'check_share_cards.py', 'report_photo_health.py'):
            self.assertIn(command, self.delivery)
        self.assertNotIn('GH_TOKEN:', self.recorder)

    def test_mobile_capture_keeps_read_only_permissions_and_api_methods(self):
        permissions = self.mobile.split('    permissions:\n', 1)[1].split('    steps:', 1)[0]
        self.assertEqual(permissions, '      contents: read\n      pull-requests: read\n      actions: read\n')
        for forbidden in ('GH_TOKEN:', 'checks: write', 'contents: write',
                          'pull-requests: write', 'actions: write', 'gh api', '--method POST'):
            self.assertNotIn(forbidden, self.mobile)
        self.assertEqual(set(re.findall(r'github\.rest\.([A-Za-z]+\.[A-Za-z]+)\(', self.mobile)), {
            'repos.get', 'repos.getCollaboratorPermissionLevel', 'repos.compareCommitsWithBasehead',
            'pulls.get', 'actions.listWorkflowRuns', 'actions.listJobsForWorkflowRun', 'git.getRef',
        })

    def allowed(self, result='success', ref='refs/heads/main', repo='RollNuts/mihassei-news', private=False, cancelled=False):
        expression = re.search(r'(?m)^    if: \$\{\{ (.+) \}\}$', self.recorder).group(1)
        expression = expression.replace('!cancelled()', 'not was_cancelled').replace('&&', 'and').replace('false', 'False')
        return eval(expression, {'__builtins__': {}}, {
            'was_cancelled': cancelled, 'needs': SimpleNamespace(check=SimpleNamespace(result=result)),
            'github': SimpleNamespace(ref=ref, repository=repo,
                event=SimpleNamespace(repository=SimpleNamespace(private=private)))})

    def test_recording_waits_for_successful_live_verification_of_public_main(self):
        self.assertIn('    needs: check\n', self.recorder)
        self.assertTrue(self.allowed())
        for result in ('failure', 'skipped', 'cancelled', None):
            self.assertFalse(self.allowed(result=result))
        self.assertFalse(self.allowed(ref='refs/heads/other'))
        self.assertFalse(self.allowed(repo='someone/fork'))
        self.assertFalse(self.allowed(private=True))
        self.assertFalse(self.allowed(cancelled=True))

    def test_only_the_two_attestation_jobs_have_check_permission(self):
        permissions = self.recorder.split('    permissions:\n', 1)[1].split('    steps:', 1)[0]
        self.assertEqual(permissions, '      contents: read\n      checks: write\n')
        self.assertEqual(self.markup.count('checks: write'), 2)
        self.assertIn('checks: write', self.preparer)
        self.assertNotIn('contents: write', self.common + self.delivery + self.mobile + self.recorder)
        self.assertNotIn('pull-requests: write', self.common + self.delivery + self.mobile + self.recorder)
        self.assertIn('timeout-minutes: 3', self.recorder)
        self.assertIn('persist-credentials: false', self.recorder)

    def test_preparation_only_handles_trusted_merged_source_edits(self):
        for guard in ("github.event_name == 'pull_request_target'", "github.event.action == 'edited'",
                      "github.event.pull_request.merged == true", "github.event.repository.private == false",
                      "github.event.pull_request.head.repo.full_name == github.repository", "github.event.changes.body",
                      "github.triggering_actor == github.actor", "github.ref == 'refs/heads/main'"):
            self.assertIn(guard, self.preparer)
        self.assertIn("continue-on-error: ${{ github.event_name == 'workflow_dispatch' }}", self.preparer)
        self.assertNotIn("continue-on-error", self.preparer.split("    steps:\n", 1)[1])
        self.assertIn("needs: photo_completion", self.preparer)
        self.assertIn("needs.photo_completion.result == 'success'", self.preparer)
        self.assertIn("github.actor == 'github-actions[bot]'", self.preparer)
        self.assertIn("ref: refs/heads/main", self.preparer)
        self.assertIn("persist-credentials: false", self.preparer)
        self.assertIn("pull-requests: read", self.preparer)
        self.assertIn("if: steps.prepare.outputs.status == 'branch_ready'", self.preparer)
        self.assertNotIn("pull-requests: write", self.preparer)
        self.assertNotIn("actions: write", self.preparer)
        self.assertNotIn("download-artifact", self.preparer)

    def test_source_proof_and_prepared_head_are_bound_to_live_reads(self):
        scripts = re.findall(r"(?m)^          script: \|\n((?:            [^\n]*\n)+)", self.preparer)
        self.assertEqual(len(scripts), 2)
        harness = r"""
            const assert = require('node:assert/strict');
            const AsyncFunction = (async () => {}).constructor;
            const [authorize, attest] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
              .map(code => new AsyncFunction('context','github','core','require',code));
            (async () => {
              const old = '<!-- reviewed-photo-ready -->';
              const payload = {number: 10, action:'edited', pull_request: {number:10, body: old}, changes: {body: {from: 'pending'}}};
              const context = {repo:{owner:'RollNuts', repo:'mihassei-news'}, runId:31, payload, actor:'reviewer'};
              const pr = {merged:true, body:old, head:{sha:'1'.repeat(40)}};
              const branch = {object:{type:'commit',sha:'2'.repeat(40)}};
              const flow = {path:'.github/workflows/free-cpu-scenes.yml',state:'active'};
              const data = o => async () => ({data:o});
              let permission = {permission:'write'}, proof, check;
              const github = {rest:{repos:{getCollaboratorPermissionLevel:data(permission)},pulls:{get:data(pr)},
                git:{getRef:data(branch)},actions:{getWorkflow:data(flow)},checks:{create:async x=>{check=x;}}}};
              const core = {setOutput:(name,val)=>{if (name==='proof') proof=val; else assert.equal(val,'10');}};
              const gate = () => authorize(context,github,core,require);
              const submit = () => attest(context,github,core,require);
              await gate();
              assert.match(proof,/^[a-f0-9]{64}$/);
              payload.changes.body.from = old;
              proof=undefined; await gate(); assert.equal(proof,undefined);
              payload.action='closed';await gate();assert.match(proof,/^[0-9a-f]{64}$/);
              payload.action='edited';
              payload.pull_request.body += '\nUpdated review';
              permission.permission='read'; await assert.rejects(gate,/write access/);
              permission.permission='write'; await gate();
              pr.body=payload.pull_request.body;
              const p={source_pr:'10',jpeg_bytes:'8192',source_head:pr.head.sha,head:branch.object.sha,
                candidate_commit:'3'.repeat(40),base_sha:'4'.repeat(40),article_sha256:'5'.repeat(64),
                candidate_sha256:'6'.repeat(64),slug:'fixture-photo',proof};
              p.branch='photo-recovery/fixture-photo-'+p.article_sha256.slice(0,12);
              process.env.SOURCE_PROOF=proof; process.env.PREPARATION=JSON.stringify(p);
              await submit();
              assert.equal(check.head_sha,p.head);
              assert.equal(check.external_id,'reviewed-photo-v1:10:'+proof);
              assert.equal(JSON.parse(check.output.summary).jpeg_bytes,8192);
              assert.equal(check.details_url,'https://github.com/RollNuts/mihassei-news/actions/runs/31');
              for (const [o,key,bad] of [[pr,'body',old],[branch.object,'sha',p.base_sha],[flow,'state','disabled_manually']]) {
                const prior=o[key];o[key]=bad;check=undefined;await assert.rejects(submit,/changed/);
                assert.equal(check,undefined);o[key]=prior;
              }
              const repo={full_name:'RollNuts/mihassei-news'};pr.number=10;pr.head.repo=repo;
              pr.base={ref:'main',repo};pr.merge_commit_sha='7'.repeat(40);
              context.eventName='workflow_dispatch';context.actor='github-actions[bot]';
              context.payload={inputs:{reviewed_photo_source:'10',expected_sha:pr.merge_commit_sha}};
              proof=undefined;await gate();assert.equal(proof,p.proof);await submit();assert.equal(check.head_sha,p.head);
              context.payload.inputs.expected_sha='8'.repeat(40);await assert.rejects(gate,/revision/);
              context.actor='anyone';await assert.rejects(gate,/dispatch/);
            })().catch(e=>{console.error(e);process.exitCode=1;});
        """
        subprocess.run(['node', '-e', harness], input=json.dumps([textwrap.dedent(s) for s in scripts]),
                       text=True, check=True, timeout=10)

    def test_exact_current_run_artifact_cannot_overwrite_checkout(self):
        self.assertIn('name: live-photo-health-${{ github.run_id }}', self.recorder)
        self.assertIn('path: ${{ runner.temp }}/photo-health', self.recorder)
        self.assertIn('ref: ${{ needs.check.outputs.sha }}', self.recorder)
        self.assertIn('EXPECTED_SHA: ${{ needs.check.outputs.sha }}', self.recorder)
        self.assertIn('--expected-sha "$EXPECTED_SHA"', self.recorder)
        self.assertIn('--report "$RUNNER_TEMP/photo-health/live-photo-health.json"', self.recorder)
        self.assertNotIn('continue-on-error', self.recorder)
        self.assertLess(self.recorder.index('photo-check-payload'), self.recorder.index('github.rest.checks.create'))

    def test_api_mutation_only_records_one_revision_bound_check(self):
        self.assertEqual(self.recorder.count('github.rest.'), 1)
        self.assertIn('github.rest.checks.create({', self.recorder)
        self.assertIn('payload.head_sha !== process.env.VERIFIED_SHA', self.recorder)
        self.assertIn("payload.name !== 'Photograph completion'", self.recorder)
        self.assertIn('payload.details_url !== expectedUrl', self.recorder)
        self.assertIn('head_sha: process.env.VERIFIED_SHA', self.recorder)
        self.assertIn("!['success', 'failure'].includes(payload.conclusion)", self.recorder)
        self.assertIn('retries: 0', self.recorder)
        self.assertNotIn('core.setFailed', self.recorder)  # A legitimate backlog is a separate red check, not a delivery failure.

    def test_publication_handoff_cannot_cancel_or_run_as_a_delivery_check(self):
        self.assertIn("github.event_name == 'push' || github.event_name == 'workflow_dispatch'", self.delivery)
        self.assertIn("inputs.finalize_pr == ''", self.delivery)
        self.assertIn("format('publication-finalize-{0}', github.run_id)", self.common)
        self.assertIn('ref: refs/heads/main', self.finalizer)
        self.assertIn('persist-credentials: false', self.finalizer)
        self.assertNotIn('actions/download-artifact', self.finalizer)
        self.assertNotIn('github.event.pull_request.head.sha', self.finalizer)
        self.assertEqual(self.markup.count('contents: write'), 2)
        self.assertIn('contents: write', self.preparer)
        self.assertIn('actions: write', self.finalizer)


if __name__ == '__main__':
    unittest.main()
