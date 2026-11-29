/* Trusted main checkout only. The workflow token can stage a reviewed branch.
 * PR creation and its exact-head consent belong to the authenticated reviewer. */
"use strict";
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const nativeBytes = require("./native_image_bytes.js");
const nativeStage = require("./native_image_stage.js");
const manifestPatch = require("./generated_manifest_patch.js");
const {prepareBranch} = require("./recover_reviewed_photo.js");
const {readPhotoHandoffs} = require("./publication_review_context.js");

const REPO = "RollNuts/mihassei-news", API = "https://api.github.com", BASE = API + "/repos/" + REPO;
const GIT = /^[0-9a-f]{40}$/, MAX_BLOB = 8 * 1024 * 1024, MAX_JSON = 20 * 1024 * 1024;
const digest = (algo, data) => createHash(algo).update(data).digest("hex");
function requireTrue(value, message) { if (!value) throw Error(message); }

function eventProof(event, name, number, env) {
  requireTrue(env.GITHUB_REPOSITORY === REPO && env.GITHUB_REF === "refs/heads/main"
    && event.repository?.full_name === REPO && event.repository.private === false, "Expected the fixed repository and trusted main checkout");
  if (name === "workflow_dispatch") {
    requireTrue((event.ref === "main" || event.ref === "refs/heads/main") && env.GITHUB_ACTOR === "github-actions[bot]"
      && event.inputs?.reviewed_photo_source === String(number) && GIT.test(event.inputs.expected_sha)
      && /^[a-f0-9]{64}$/.test(env.REVIEWED_PHOTO_BODY_SHA256), "Expected an exact merged-source verification dispatch");
    return env.REVIEWED_PHOTO_BODY_SHA256;
  }
  const pr = event.pull_request, old = event.changes?.body?.from;
  requireTrue(name === "pull_request_target" && pr?.number === number && pr.merged === true
    && pr.base?.ref === "main" && pr.base.repo?.full_name === REPO && pr.head?.repo?.full_name === REPO
    && GIT.test(pr.head.sha) && typeof pr.body === "string"
    && (event.action === "closed" || event.action === "edited" && typeof old === "string" && pr.body !== old)
    && pr.body.split(/\r?\n/).includes("<!-- reviewed-photo-ready -->"), "Expected a changed, opted-in merged-source body");
  return digest("sha256", pr.body);
}

async function limited(response, maximum) {
  requireTrue(response.ok, "GitHub request failed (HTTP " + response.status + ")");
  requireTrue(!response.headers.get("content-length") || Number(response.headers.get("content-length")) <= maximum,
    "GitHub response exceeds bound");
  let size = 0;
  const parts = [];
  for await (const part of response.body) {
    size += part.length;
    requireTrue(size <= maximum, "GitHub response exceeds bound");
    parts.push(part);
  }
  return Buffer.concat(parts, size);
}

function adapter(token, expectedProof, http = fetch, expectedMerge = null) {
  async function request(url, body) {
    const response = await http(url, {method: body === undefined ? "GET" : "POST",
      redirect: "error", signal: AbortSignal.timeout(25_000), headers: {Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token, "User-Agent": "Veripsa-reviewed-photo-branch",
        "X-GitHub-Api-Version": "2022-11-28", ...(body !== undefined && {"Content-Type": "application/json"})},
      ...(body !== undefined && {body: JSON.stringify(body)})});
    return JSON.parse((await limited(response, MAX_JSON)).toString("utf8"));
  }
  function publicRead({url}) {
    const target = new URL(url);
    requireTrue(target.origin === API && !target.username && !target.password && !target.hash
      && (target.pathname === "/repos/" + REPO || target.pathname.startsWith("/repos/" + REPO + "/")
        || target.pathname === "/search/issues" && target.searchParams.get("q")?.startsWith("repo:" + REPO + " ")),
      "Refusing external GitHub request");
    return request(target.href);
  }
  async function fetchFile({repository_full_name, path, ref, encoding}) {
    requireTrue(repository_full_name === REPO && GIT.test(ref) && ["utf-8", "base64"].includes(encoding)
      && typeof path === "string" && path.split("/").every(part => /^[a-zA-Z0-9_.-]+$/.test(part) && part !== "." && part !== ".."),
      "Expected a fixed commit and ordinary repository file path");
    const meta = await request(BASE + "/contents/" + path + "?ref=" + ref);
    requireTrue(meta.type === "file" && meta.path === path && GIT.test(meta.sha)
      && Number.isSafeInteger(meta.size) && meta.size > 0 && meta.size <= MAX_BLOB, "Invalid immutable file metadata");
    const obj = meta.encoding === "base64" ? meta : await request(BASE + "/git/blobs/" + meta.sha);
    requireTrue(obj.sha === meta.sha && obj.encoding === "base64" && obj.size === meta.size && typeof obj.content === "string",
      "Git blob response differs from immutable Contents metadata");
    const bytes = Buffer.from(obj.content, "base64");
    const gitSha = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
    requireTrue(bytes.length === meta.size && gitSha === meta.sha, "Git blob integrity mismatch");
    return {structuredContent: {sha: gitSha, path, encoding, content: bytes.toString(encoding === "utf-8" ? "utf8" : "base64")}};
  }
  async function verifySource(pr) {
    requireTrue(!expectedMerge || pr.merge_commit_sha === expectedMerge, "Source merge differs from the dispatched revision");
    const proof = digest("sha256", pr.body);
    requireTrue(!expectedProof || proof === expectedProof, "Source approval changed since its GitHub event");
    const query = 'query($number:Int!){repository(owner:"RollNuts",name:"mihassei-news"){' +
      "pullRequest(number:$number){body headRefOid author{login} editor{login} lastEditedAt}}}";
    const answer = await request(API + "/graphql", {query, variables: {number: pr.number}});
    const source = answer.data?.repository?.pullRequest;
    requireTrue(!answer.errors && source?.headRefOid === pr.head.sha && source.body === pr.body,
      "Cannot verify the exact source-body editor");
    const actor = source.lastEditedAt ? source.editor : source.author;
    requireTrue(typeof actor?.login === "string", "Missing source-body editor");
    return {login: actor.login, proof};
  }
  return {
    fetch: publicRead, fetch_file: fetchFile, verify_source_approval: verifySource,
    get_repo_collaborator_permission: ({username}) => request(BASE + "/collaborators/" + encodeURIComponent(username) + "/permission"),
    create_tree: ({base_tree_sha, tree_elements}) => request(BASE + "/git/trees", {base_tree: base_tree_sha, tree: tree_elements}),
    create_commit: ({tree_sha, parent_sha, message}) => request(BASE + "/git/commits", {tree: tree_sha, parents: [parent_sha], message}),
    create_branch: ({branch_name, sha}) => {
      requireTrue(/^photo-recovery\/[a-z0-9]+(?:-[a-z0-9]+)*-[a-f0-9]{12}$/.test(branch_name) && GIT.test(sha),
        "Only a create-only photo recovery ref is permitted");
      return request(BASE + "/git/refs", {ref: "refs/heads/" + branch_name, sha});
    },
    create_blob: () => { throw Error("A reviewed candidate must use its existing JPEG blob"); },
  };
}

async function loadRuntime(http = fetch) {
  const sources = await Promise.all(Object.entries(nativeBytes.SOURCES).map(async ([name, source]) => {
    const url = "https://raw.githubusercontent.com/" + source.repository_full_name + "/" + source.ref + "/" + source.path;
    const bytes = await limited(await http(url, {redirect: "error", signal: AbortSignal.timeout(20_000)}), 1024 * 1024);
    requireTrue(digest("sha256", bytes) === source.sha256, "Pinned codec hash mismatch");
    return [name, bytes.toString("utf8")];
  }));
  return nativeBytes.initialize(Object.fromEntries(sources));
}
// A content merge can reach main before its public Photograph completion
// check. Poll that exact check only; never retry a competing owner, rejected
// candidate, malformed check or general GitHub error.
async function ownerAfterLiveCheck(options, control, readOwner = readPhotoHandoffs,
    delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const owner = await readOwner(options);
  const waiting = ["Incomplete or non-docs photograph-check history",
    "Revision-bound photograph check unavailable; use the same revision's live-photo-health artifact"];
  if (owner.status !== "unverified" || !waiting.includes(owner.reason)) return owner;
  const url = BASE + "/commits/" + options.ref + "/check-runs?check_name=Photograph%20completion&per_page=1";
  const deadline = Date.now() + 90_000;
  for (let attempt = 0; attempt <= 6; attempt++) {
    const data = await options.fetchRepository({url});
    const empty = data.total_count === 0 && Array.isArray(data.check_runs) && data.check_runs.length === 0;
    const check = data.check_runs?.[0];
    if (!empty) {
      if (!(Number.isSafeInteger(data.total_count) && data.total_count > 0 && Array.isArray(data.check_runs) && data.check_runs.length === 1
        && check?.name === "Photograph completion" && check.head_sha === options.ref && check.app?.slug === "github-actions")) return owner;
      if (check.status === "completed") {
        if (!["success", "failure"].includes(check.conclusion) || typeof check.output?.text !== "string") return owner;
        return readOwner(options);
      }
      if (!["queued", "in_progress"].includes(check.status)) return owner;
    }
    if (attempt === 6) break;
    const state = await control.cloudStatus();
    requireTrue(state.state === "active" && state.main_commit_sha === options.ref, "Stop or main changed while waiting for the exact photograph check");
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await delay(Math.min(15_000, remaining));
  }
  return {...owner, reason: "Exact current-main Photograph completion has not arrived within 90 seconds"};
}
async function main() {
  const [flag, arg, ...extra] = process.argv.slice(2);
  requireTrue(flag === "--source-pr" && /^[1-9][0-9]{0,8}$/.test(arg) && extra.length === 0,
    "Expected --source-pr NUMBER");
  const env = process.env, sourcePr = Number(arg);
  requireTrue(env.GITHUB_ACTIONS === "true" && env.GH_TOKEN && env.GITHUB_OUTPUT && env.GITHUB_EVENT_PATH, "Missing trusted Actions context");
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH));
  const expected = eventProof(event, env.GITHUB_EVENT_NAME, sourcePr, env);
  if (env.REVIEWED_PHOTO_BODY_SHA256) requireTrue(/^[0-9a-f]{64}$/.test(env.REVIEWED_PHOTO_BODY_SHA256)
    && (!expected || expected === env.REVIEWED_PHOTO_BODY_SHA256), "Workflow and source body proof differ");
  const github = adapter(env.GH_TOKEN, expected || env.REVIEWED_PHOTO_BODY_SHA256, fetch,
    env.GITHUB_EVENT_NAME === "workflow_dispatch" ? event.inputs.expected_sha : null);
  const disk = fs.statfsSync(".");
  requireTrue(disk.bavail * disk.bsize >= 12 * 1024 ** 3, "Runner has less than 12 GiB free");
  const control = nativeStage.create({github, repository: REPO, controlOnly: true});
  const stager = {cloudStatus: control.cloudStatus, async preparePublication(input) {
    const service = nativeStage.create({github, repository: REPO, manifestPatch, runtime: await loadRuntime()});
    return service.preparePublication(input);
  }};
  const result = await prepareBranch({github, stager, readPhotoHandoffs: options => ownerAfterLiveCheck(options, control), sourcePr});
  const fields = ["status", "source_pr", "source_head", "proof", "candidate_commit", "candidate_sha256",
    "article_sha256", "slug", "branch", "head", "base_sha", "jpeg_bytes", "pr"];
  for (const key of fields) if (result[key] !== undefined) {
    requireTrue(/^[A-Za-z0-9_/-]+$/.test(String(result[key])), "Unsafe workflow output");
    fs.appendFileSync(env.GITHUB_OUTPUT, key + "=" + result[key] + "\n");
  }
  console.log("Photo source #%d: %s at %s", sourcePr, result.status, result.head);
}
if (require.main === module) main().catch(error => {
  // Bodies, image data and action tokens must never be included in runner logs.
  const message = error instanceof SyntaxError ? "Invalid JSON in GitHub source or response"
    : String(error.message || "verification failed").split(/\r?\n/)[0].slice(0, 180);
  console.error("Photo branch preparation failed: %s", message);
  process.exitCode = 1;
});
module.exports = {adapter, eventProof, loadRuntime, ownerAfterLiveCheck};
