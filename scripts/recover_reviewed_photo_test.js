"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {publish} = require("./recover_reviewed_photo.js");

const repository = "RollNuts/mihassei-news", main = "1".repeat(40), commit = "2".repeat(40), candidateCommit = "3".repeat(40),
  tree = "4".repeat(40), baseTree = "5".repeat(40), sourceHead = "6".repeat(40), later = "7".repeat(40);
const repo = {full_name: repository, private: false}, plan = {repository, slug: "test-story", articleSha256: "a".repeat(64),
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

test("trusted runner stages only the exact ref; an interrupted run resumes without PR credentials", async () => {
  const {prepareBranch} = require("./recover_reviewed_photo.js");
  const {options, state} = fixture();
  delete options.github.create_pull_request;
  delete options.github.get_user_login;
  const proof = "9".repeat(64);
  options.github.verify_source_approval = async source => {
    assert.equal(source.number, 1093);
    return {login: "SourceEditor", proof};
  };
  const result = await prepareBranch(options);
  assert.equal(result.status, "branch_ready");assert.equal(result.base_sha, main);
  assert.equal(result.source_pr, 1093);assert.equal(result.head, commit);assert.equal(result.proof, proof);
  assert.equal(result.jpeg_bytes, 20000);assert.equal(result.candidate_sha256, candidate.jpeg_sha256);
  assert.deepEqual(state.writes, ["tree", "commit", "branch"]);
  assert.deepEqual(await prepareBranch(options), result);
  assert.deepEqual(state.writes, ["tree", "commit", "branch", "tree"]);
  const failed = fixture();let reads = 0;
  failed.options.github.verify_source_approval = async () => ({login:"Editor", proof: ++reads === 1 ? proof : candidate.jpeg_sha256});
  await assert.rejects(prepareBranch(failed.options), /editor or contents changed/);
  assert.deepEqual(failed.state.writes, ["tree", "commit"]);
});

test("runner retrieves a large Contents file by pinned Git blob and verifies its bytes", async () => {
  const {adapter} = require("./prepare_reviewed_photo_branch.cjs");
  const {createHash} = require("node:crypto");
  const bytes = Buffer.alloc(1024 * 1024 + 1, 99), path = "content/visual_reviews.json";
  const sha = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  let corrupt = false;const urls = [];
  const mock = async (url, opts) => {
    assert.equal(opts.redirect, "error");assert.equal(opts.headers.Authorization, "Bearer mock");
    urls.push(url);
    if (url.endsWith("/contents/" + path + "?ref=" + main)) return Response.json({type:"file", path, sha, size:bytes.length, encoding:"none"});
    assert.ok(url.endsWith("/git/blobs/" + sha));
    return Response.json({sha, size:bytes.length, encoding:"base64", content: (corrupt ? Buffer.alloc(bytes.length) : bytes).toString("base64")});
  };
  const service = adapter("mock", null, mock), input = {repository_full_name:repository, path, ref:main, encoding:"base64"};
  assert.equal((await service.fetch_file(input)).structuredContent.sha, sha);
  corrupt = true;await assert.rejects(service.fetch_file(input), /Git blob integrity mismatch/);
  assert.throws(() => service.fetch({url:"https://example.com/secret"}), /external GitHub/);
  assert.throws(() => service.create_branch({branch_name:"main",sha:main}), /create-only/);
  assert.equal(urls.length,4);
  const dispatched = adapter("mock", null, mock, main);
  await assert.rejects(dispatched.verify_source_approval({merge_commit_sha: commit, body:"source"}), /merge differs/);
  assert.equal(urls.length,4);
});

test("event proof binds a trusted-main merged source body and rejects stale or unrelated events", () => {
  const {eventProof} = require("./prepare_reviewed_photo_branch.cjs");
  const {state} = fixture();
  const env = {GITHUB_REPOSITORY:repository, GITHUB_REF:"refs/heads/main"};
  const event = {repository:repo, action:"edited", pull_request:state.source, changes:{body:{from:"old text"}}};
  assert.match(eventProof(event,"pull_request_target",1093,env),/^[0-9a-f]{64}$/);
  assert.equal(eventProof({...event,action:"closed",changes:undefined},"pull_request_target",1093,env),
    eventProof(event,"pull_request_target",1093,env));
  const manual = {repository:repo, ref:"main", inputs:{expected_sha:main, reviewed_photo_source:"1093"}};
  const bot = {...env,GITHUB_ACTOR:"github-actions[bot]",REVIEWED_PHOTO_BODY_SHA256:"b".repeat(64)};
  assert.equal(eventProof(manual,"workflow_dispatch",1093,bot), bot.REVIEWED_PHOTO_BODY_SHA256);
  assert.throws(() => eventProof(manual,"workflow_dispatch",1094,bot));
  assert.throws(() => eventProof(manual,"workflow_dispatch",1093,{...bot,GITHUB_ACTOR:"OtherOwner"}));
  for (const args of [[event,"pull_request",1093,env], [event,"pull_request_target",1020,env],
    [{...event,changes:{body:{from:state.source.body}}},"pull_request_target",1093,env],
    [event,"pull_request_target",1093,{...env,GITHUB_REF:"refs/heads/foreign"}]]) {
    assert.throws(() => eventProof(...args));
  }
});

test("wait briefly for the exact live check only, then repeat ownership without reading photos again", async () => {
  const {ownerAfterLiveCheck} = require("./prepare_reviewed_photo_branch.cjs");
  const absent = {total_count:0, check_runs:[]};
  const check = {name:"Photograph completion", head_sha:main, app:{slug:"github-actions"}, status:"in_progress"};
  const pending = {total_count:1, check_runs:[check]};
  const ready = {total_count:1, check_runs:[{...check,status:"completed",conclusion:"failure",output:{text:"{}"}}]};
  const missing = {status:"unverified",reason:"Incomplete or non-docs photograph-check history"};
  const good = {status:"checked",selected:[]};
  const guards = {cloudStatus:async () => ({state:"active",main_commit_sha:main})};
  let reads=0, waits=0, observations=0;
  const options = {ref:main,fetchRepository:async ({url}) => {
    assert.ok(url.includes("/commits/"+main+"/check-runs"));return [absent,pending,ready][observations++];
  }};
  assert.deepEqual(await ownerAfterLiveCheck(options,guards,async () => reads++ ? good : missing,async () => {waits++;}),good);
  assert.deepEqual([reads,waits,observations],[2,2,3]);
  const owner = {status:"unverified",reason:"Open photograph owners changed during lookup"};
  assert.equal(await ownerAfterLiveCheck(options,guards,async () => owner),owner);
  assert.equal(observations,3);
  let polls=0;
  const unresolved = await ownerAfterLiveCheck({ref:main,fetchRepository:async () => {polls++;return absent;}},
    guards,async () => missing,async () => {});
  assert.equal(polls,7);assert.match(unresolved.reason,/within 90 seconds/);
});
