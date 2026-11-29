"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {publish} = require("./recover_reviewed_photo.js");

const repository = "RollNuts/mihassei-news", main = "1".repeat(40), commit = "2".repeat(40), candidateCommit = "3".repeat(40),
  tree = "4".repeat(40), baseTree = "5".repeat(40), sourceHead = "6".repeat(40), later = "7".repeat(40);
const repo = {full_name: repository}, plan = {repository, slug: "test-story", articleSha256: "a".repeat(64),
  directory: "maintenance/native-image-candidates/test-story", branch: "native-image-candidate/test-story/test"};
const candidate = {branch: plan.branch, jpeg_path: plan.directory + "/candidate.jpg", receipt_sha256: "b".repeat(64),
  source_sha256: "c".repeat(64), jpeg_sha256: "d".repeat(64), commit_sha: candidateCommit};
const review = {decision: "accepted", article_sha256: plan.articleSha256, image_sha256: candidate.jpeg_sha256};
const approval = {version: 1, kind: "news", authorized_by: "RollNuts", author_run: "author-run", reviewer_run: "reviewer-run",
  article_sha256: {[plan.slug]: plan.articleSha256}, approved_head: sourceHead, first_read: "passed", merge_after_ci: true};
const branch = "photo-recovery/" + plan.slug + "-" + plan.articleSha256.slice(0, 12);
function fixture() {
  const state = {main, tree, permission: "write", active: true, source: {number: 1093, user: {login: "RollNuts"},
    author_association: "OWNER", head: {sha: sourceHead, repo}, base: {ref: "main", repo}, state: "closed", merged: true,
    body: ["<!-- photo-recovery -->", "<!-- reviewed-photo-ready -->", "```json", JSON.stringify({plan, candidate, review}), "```",
      "<!-- publication-finalize", JSON.stringify(approval), "-->"].join("\n")}, writes: [], pr: null, head: null, prepared: []};
  function write(type, cb) { return async args => {
    state.writes.push(type);
    assert.equal(args.repository_full_name, repository);
    if (state.before) state.before(type, args);
    const result = cb(args);
    if (state.disconnect === type) { state.disconnect = null; throw Error("lost response"); }
    return {structuredContent: result};
  }; }
  const github = {
    get_user_login: async () => ({structuredContent: {login: "RecoveryEditor"}}),
    get_repo_collaborator_permission: async () => ({structuredContent: {permission: state.permission}}),
    fetch: async ({url}) => {
      const path = new URL(url).pathname.replace("/repos/" + repository, "");
      let result;
      if (path === "/pulls/1093") result = {...state.source};
      else if (path === "/pulls") result = state.pr ? [state.pr] : [];
      else if (path === "/git/matching-refs/heads/" + branch) result = state.head ? [{ref: "refs/heads/" + branch, object: {type: "commit", sha: state.head}}] : [];
      else if (path === "/git/commits/" + commit) result = {sha: commit, parents: [{sha: main}], tree: {sha: state.tree}};
      else if (path === "/compare/" + main + "..." + later) result = {status: "ahead", base_commit: {sha: main}, merge_base_commit: {sha: main}};
      else throw Error("unexpected read " + path);
      return {structuredContent: {content: JSON.stringify(result)}};
    },
    create_tree: write("tree", () => ({tree_sha: tree})),
    create_commit: write("commit", () => ({sha: commit})),
    create_branch: write("branch", args => {
      assert.equal(args.branch_name, branch);assert.equal(state.head, null);state.head = args.sha;return {};
    }),
    create_pull_request: write("pr", args => {
      assert.equal(args.base, "main");assert.equal(args.head, branch);assert.ok(!state.pr);
      state.pr = {number: 1200, state: "open", user: {login: "RecoveryEditor"}, head: {repo, ref: branch, sha: state.head},
        base: {repo, ref: "main"}, body: args.body};
      return {};
    }),
  };
  const options = {github, sourcePr: 1093,
    stager: {cloudStatus: async () => ({main_commit_sha: state.main, state: state.active ? "active" : "disabled",
      jpeg_bytes: 3000, jpeg_cap_bytes: state.cap ?? 100000}),
    preparePublication: async args => {
      state.prepared.push(args);
      return {status: "prepared_not_published", branch, expectedHeadSha: main, baseTreeSha: baseTree, files: [],
        candidate: {commitSha: candidateCommit, sourcePngSha256: candidate.source_sha256, jpegSha256: candidate.jpeg_sha256,
          receiptSha256: state.receipt ?? candidate.receipt_sha256, jpegBytes: 20000}};
    }},
    readPhotoHandoffs: async () => ({status: "checked", selected: state.otherOwner ? [] : [
      {pr: 1093, head: sourceHead, slug: plan.slug, article_sha256: plan.articleSha256}]})};
  return {options, state};
}

test("one reviewer call opens the read-back, exact-head PR and coalesces closed/merged retries", async () => {
  const {options, state} = fixture();
  const result = await publish(options);
  assert.deepEqual(result, {status: "open", branch, head: commit, pr: 1200});
  assert.deepEqual(state.writes, ["tree", "commit", "branch", "pr"]);
  assert.match(state.pr.body, /"authorized_by": "RecoveryEditor"/);
  assert.match(state.pr.body, /"reviewer_run": "reviewer-run"/);
  assert.deepEqual(await publish(options), result);
  state.pr.state = "closed";
  await assert.rejects(publish(options), /closed without merging/);
  state.pr.merged_at = "2026-11-29T23:00:00Z";state.head = null;
  assert.equal((await publish(options)).status, "merged");
  assert.equal(state.writes.length, 4);
});

test("resume the same branch after main advances; refuse any other tree or owner", async () => {
  const {options, state} = fixture();
  state.head = commit;state.main = later;state.tree = baseTree;
  await assert.rejects(publish(options), /differs from the exact/);
  assert.deepEqual(state.writes, ["tree"]);
  assert.equal(state.prepared[0].existingRecoveryHeadSha, commit);
  assert.equal(state.prepared[0].recoveryMainSha, later);
  assert.equal(state.prepared[0].expectedHeadSha, main);
  state.tree = tree;
  assert.equal((await publish(options)).pr, 1200);
  assert.deepEqual(state.writes, ["tree", "tree", "pr"]);
});

test("source consent, review bytes, competing owner, capacity and live stop all fail closed", async () => {
  for (const setup of [s => {s.source.body = s.source.body.replace("<!-- reviewed-photo-ready -->", "");},
    s => {s.receipt = "f".repeat(64);}, s => {s.otherOwner = true;}, s => {s.cap = 22999;},
    s => {s.active = false;}, s => {s.permission = "read";}]) {
    const {options, state} = fixture();setup(state);
    await assert.rejects(publish(options));assert.deepEqual(state.writes, []);
  }
  const {options, state} = fixture();
  state.before = type => {if (type === "tree") state.active = false;};
  await assert.rejects(publish(options), /guard changed/);assert.deepEqual(state.writes, ["tree"]);
});

test("recover lost create responses without rewriting a ref or duplicating a PR", async () => {
  for (const write of ["branch", "pr"]) {
    const {options, state} = fixture();state.disconnect = write;
    assert.equal((await publish(options)).pr, 1200);
    assert.deepEqual(state.writes, ["tree", "commit", "branch", "pr"]);
  }
});
