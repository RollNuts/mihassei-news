/* Independent, pure-JS candidate-staging tests. Every GitHub call is an in-memory
 * fake; these tests never contact GitHub, publish an image, or generate imagery.
 * Pass NativeImageStage and an initialized NativeImageBytes runtime. The PNG is
 * pngjs/PngSuite's 32x32 fixture, not an ImageGen output or provider receipt.
 */
var NativeImageStageTests = async function (stageAPI, runtime, coldSources) {
  "use strict";
  const checks = [];
  function assert(condition, label) {
    if (!condition) throw Error("FAIL: " + label);
    checks.push(label);
  }
  function demand(condition, message) {
    if (!condition) throw Error("Mock contract: " + message);
  }
  function utf8Text(bytes) {
    let encoded = "";
    for (const byte of bytes) encoded += "%" + byte.toString(16).padStart(2, "0");
    return decodeURIComponent(encoded);
  }
  function equalBytes(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }
  async function failure(fn, label) {
    try {
      const value = await fn();
      throw Error("FAIL: " + label + " unexpectedly returned " + JSON.stringify(value));
    } catch (error) {
      if (String(error.message || error).startsWith("FAIL:")) throw error;
      checks.push(label);
      return error;
    }
  }
  const repository = "fixture-owner/native-stage-tests";
  const slug = "native-stage-fixture";
  const baseCommitSha = "1".repeat(40);
  const baseTreeSha = "2".repeat(40);
  const hugeSeed = "9085058054470321079";
  const article = {
    slug,
    title: "新しい写真の保存テスト",
    summary: "候補だけを保存し、公開済みの記録は維持する。",
    category: "社会",
    paragraphs: ["これは実APIを呼ばない保存処理のテストです。"],
    scene_prompt: "Unsigned synthetic staging fixture."
  };
  const fingerprintFields = {};
  for (const key of ["category", "paragraphs", "scene_prompt", "slug", "summary", "title"])
    fingerprintFields[key] = article[key];
  const articleSha256 = runtime.sha256(runtime.utf8(JSON.stringify(fingerprintFields)));
  const protectedRaw = {
    "content/articles.json": "[\n  " + JSON.stringify(article) + "\n]\n",
    "assets/generated/manifest.json":
      '{ "version": 1, "images": { "' + slug + '": {"article_sha256":"' +
      articleSha256 + '","seed":' + hugeSeed + ',"sha256":"' + "a".repeat(64) +
      '","origin":"github-cpu-sd15"} }, "rejected": {} }\n',
    "content/visual_reviews.json":
      '{"version":1,"reviews":{"' + slug + '":{"decision":"accepted",' +
      '"article_sha256":"' + articleSha256 + '","image_sha256":"' +
      "a".repeat(64) + '","note":"Existing review must remain byte-for-byte intact."}}}\n'
  };
  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAABGdBTUEAAYagMeiWXwAAAEhJREFUeJzt1cEJADAMAkCF7JH9t3ITO0Qr9KH4zuErtA0EO4AKFPgcoO3kfUx4QIECD0qHH8KEBxQo8KB0OCOpQIG7cHejwAGCsfleD0DPSwAAAABJRU5ErkJggg==";
  const pngBytes = runtime.fromBase64(pngBase64);
  const pngDataURL = "data:image/png;base64," + pngBase64;
  const observedAt = "2026-11-11T07:00:00.123Z";
  const prompt = "Synthetic candidate-storage fixture; no provider generation claimed.";
  const prefix = "maintenance/native-image-candidates/" + slug + "/";
  const receiptPath = prefix + "receipt.json";
  const jpegPath = prefix + "candidate.jpg";
  const preflightBranch = "native-image-preflight/transport";
  const preflightPrefix = "maintenance/native-image-preflight/";
  const readyBranch = p => p.branch+"-ready-"+p.identity;
  const claimBranchPrefix = "native-image-generation-claim/";
  const claimPrefix = "maintenance/native-image-generation-claims/";

  function makeMock(options) {
    const faults = Object.assign({}, options || {});
    const calls = [];
    const blobs = new Map();
    const trees = new Map();
    const commits = new Map();
    const branches = new Map();
    const files = new Map();
    const cloud = {
      repository: {full_name: repository, private: false, visibility: "public"},
      workflow: {path: ".github/workflows/free-cpu-scenes.yml", state: "active"},
      mainSha: baseCommitSha,
      commit: {sha: baseCommitSha, tree: {sha: baseTreeSha}},
      tree: {sha: baseTreeSha, truncated: false, tree: [
        {path: "assets/generated/existing.jpg", type: "blob", size: 4096},
        {path: "assets/generated/archive/existing.JPEG", type: "blob", size: 1024},
        {path: "assets/generated/manifest.json", type: "blob", size: 3000},
        {path: "assets/other.jpg", type: "blob", size: 999999}
      ]}
    };
    let sequence = 0;
    function newSha(kind) { return runtime.sha256(kind + ":" + (++sequence)).slice(0, 40); }
    function ok(content) { return {isError: false, structuredContent: content}; }
    function apiError(code, message) {
      return {isError: true, structuredContent: {error_code: code, error_data: {message}}};
    }
    for (const [path, text] of Object.entries({...protectedRaw, ...faults.protectedRaw})) {
      const sha = newSha("base-blob");
      const blob = {sha, bytes: runtime.utf8(text)};
      blobs.set(sha, blob);
      files.set(path, blob);
    }
    trees.set(baseTreeSha, files);
    commits.set(baseCommitSha, {tree: baseTreeSha, parent: null});
    function log(name, args) {
      demand(args.repository_full_name === repository || (name === "fetch" &&
        (args.url === "https://api.github.com/repos/" + repository ||
        args.url.startsWith("https://api.github.com/repos/" + repository + "/"))),
        "repository must be explicit");
      calls.push({name, args});
    }
    function resolve(ref) {
      const commitSha = branches.get(ref) || ref;
      const commit = commits.get(commitSha);
      return commit ? trees.get(commit.tree) : null;
    }
    const github = {
      async fetch_file(args) {
        log("fetch_file", args);
        const tree = resolve(args.ref);
        if (!tree) {
          if (faults.ambiguous404) return apiError("NOT_FOUND", "Not Found");
          if (faults.foreignRef404) return apiError("NOT_FOUND", "No commit found for the ref unrelated-branch");
          return apiError("NOT_FOUND", "No commit found for the ref " + args.ref);
        }
        if (branches.has(args.ref) && args.path.startsWith(prefix) && faults.readbackOnce) {
          faults.readbackOnce = false;
          return apiError("SERVICE_UNAVAILABLE", "Injected candidate readback failure");
        }
        const blob = tree.get(args.path);
        if (!blob) return apiError("NOT_FOUND", "Repository path does not exist");
        const encoding = args.encoding || "utf-8";
        if(faults.corruptCreatedClaim && args.path.startsWith(claimPrefix) &&
          [...branches].some(([ref,sha])=>ref.startsWith(claimBranchPrefix)&&sha===args.ref))
          return ok({content:"unrelated receipt",encoding,sha:blob.sha});
        if (faults.preflightCorrupt && args.ref === preflightBranch && args.path === preflightPrefix + "probe.png")
          return ok({content: "AAAA", encoding, sha: blob.sha});
        // Reproduce the Contents API/connector's observed large-file empty result.
        if (encoding === "base64" && blob.bytes.length > 1024 * 1024)
          return ok({content: "", encoding, sha: blob.sha, size: blob.bytes.length});
        return ok({
          content: encoding === "base64" ? runtime.toBase64(blob.bytes) : utf8Text(blob.bytes),
          encoding, sha: blob.sha, size: blob.bytes.length
        });
      },
      async create_blob(args) {
        log("create_blob", args);
        demand(typeof args.content === "string", "blob content must be a string");
        const bytes = args.encoding === "base64"
          ? runtime.fromBase64(args.content) : runtime.utf8(args.content);
        const sha = newSha("blob");
        blobs.set(sha, {sha, bytes});
        return ok({sha});
      },
      async create_tree(args) {
        log("create_tree", args);
        const probeBase=trees.get(args.base_tree_sha)?.has(preflightPrefix+"receipt.json");
        demand(args.base_tree_sha === baseTreeSha || (probeBase && args.tree_elements.length===1 &&
          args.tree_elements[0].path.startsWith(claimPrefix)), "only a recovered claim may inherit the probe tree");
        demand(Array.isArray(args.tree_elements), "tree_elements must be an array");
        if (faults.treeOnce) {
          faults.treeOnce = false;
          return apiError("SERVICE_UNAVAILABLE", "Injected tree creation failure");
        }
        const tree = new Map(trees.get(args.base_tree_sha));
        for (const entry of args.tree_elements) {
          demand(entry.path.startsWith(prefix) || entry.path.startsWith(preflightPrefix) || entry.path.startsWith(claimPrefix),
            "tree must only add isolated candidate, transport-probe or generation-claim files");
          demand(entry.mode === "100644" && entry.type === "blob", "regular file entries only");
          demand(blobs.has(entry.sha), "tree must reference a created blob SHA");
          tree.set(entry.path, blobs.get(entry.sha));
        }
        const sha = newSha("tree");
        trees.set(sha, tree);
        return ok({sha});
      },
      async create_commit(args) {
        log("create_commit", args);
        const probeParent=trees.get(commits.get(args.parent_sha)?.tree)?.has(preflightPrefix+"receipt.json");
        demand(args.parent_sha === baseCommitSha || args.parent_sha === branches.get(preflightBranch) ||
          (probeParent && /^(Reserve native image generation|Check native image transport): /.test(args.message)),
          "commit must parent the immutable base or advance the isolated preflight branch");
        demand(trees.has(args.tree_sha), "commit must reference a created tree");
        demand(!args.additional_parent_shas || args.additional_parent_shas.length === 0,
          "candidate commit must not introduce unrelated parents");
        const sha = newSha("commit");
        commits.set(sha, {tree: args.tree_sha, parent: args.parent_sha});
        return ok({sha});
      },
      async create_branch(args) {
        log("create_branch", args);
        demand(typeof args.branch_name === "string" && (args.branch_name.startsWith("native-image-candidate/")
          || args.branch_name === preflightBranch || args.branch_name.startsWith(claimBranchPrefix)),
          "only isolated candidate/preflight/claim branches may be created");
        demand(commits.has(args.sha), "branch must point to an existing commit SHA");
        if (faults.branchOnce) {
          faults.branchOnce = false;
          return apiError("SERVICE_UNAVAILABLE", "Injected branch creation failure");
        }
        if (branches.has(args.branch_name)) return apiError("ALREADY_EXISTS", "Reference already exists");
        branches.set(args.branch_name, args.sha);
        if (args.branch_name.startsWith(claimBranchPrefix) && faults.claimLostResponse)
          return apiError("SERVICE_UNAVAILABLE", "Injected lost generation-claim response");
        if (args.branch_name.startsWith(claimBranchPrefix) && faults.claimBadResponse)
          return ok({branch: "unrelated-claim"});
        if (faults.lostBranchResponseOnce) {
          faults.lostBranchResponseOnce = false;
          return apiError("SERVICE_UNAVAILABLE", "Injected lost response after branch was created");
        }
        // The real connector confirms only the branch name; GET ref supplies SHA.
        return ok({branch: args.branch_name});
      },
      async fetch(args) {
        log("fetch", args);
        const root = "https://api.github.com/repos/" + repository;
        function cloudResult(name) {
          if (cloud.error === name) return apiError("SERVICE_UNAVAILABLE", "Injected " + name + " lookup failure");
          if (cloud.malformed === name) return ok({content: "{unreadable"});
          return ok({content: JSON.stringify(cloud[name])});
        }
        if (args.url === root) return cloudResult("repository");
        if (args.url === root + "/branches/main") {
          if (cloud.error === "main") return apiError("SERVICE_UNAVAILABLE", "Injected main lookup failure");
          return ok({content: JSON.stringify({name:cloud.branchName??"main",
            commit:{sha:cloud.mainSha, commit:{tree:cloud.commit.tree}}})});
        }
        if (args.url === root + "/actions/workflows/free-cpu-scenes.yml") return cloudResult("workflow");
        if (args.url === root + "/git/commits/" + cloud.mainSha) return cloudResult("commit");
        if (args.url === root + "/git/commits/" + baseCommitSha)
          return ok({content: JSON.stringify({sha: baseCommitSha, tree: {sha: baseTreeSha}})});
        if (args.url === root + "/git/trees/" + cloud.commit.tree.sha + "?recursive=1") return cloudResult("tree");
        const commitSha=args.url.split("/git/commits/")[1], commit=commits.get(commitSha);
        if(commit)return ok({content:JSON.stringify({sha:commitSha,tree:{sha:commit.tree},parents:[{sha:commit.parent}]})});
        const matchPrefix = args.url.split("?")[0].split("/git/matching-refs/heads/")[1];
        if (matchPrefix) {
          const refs = Array.from(branches).filter(([name]) => name.startsWith(matchPrefix))
            .map(([name, sha]) => ({ref:"refs/heads/"+name,object:{type:"commit",sha}}));
          return ok({content: JSON.stringify(refs)});
        }
        const branch = args.url.split("?")[0].split("/git/ref/heads/")[1];
        let sha = branch === "main" ? cloud.mainSha : branches.get(branch);
        if (branch === "main" && cloud.error === "main") return apiError("SERVICE_UNAVAILABLE", "Injected main lookup failure");
        if (!sha) return apiError("NOT_FOUND", "Not Found");
        if (branch.startsWith(claimBranchPrefix) && faults.claimWrongHead) sha = "f".repeat(40);
        return ok({content: JSON.stringify({ref: "refs/heads/" + branch, object: {sha}})});
      },
      async update_ref(args) {
        log("update_ref", args);
        demand(args.branch_name === preflightBranch && args.force === false,
          "only the transport probe may be advanced, never force pushed");
        demand(branches.get(args.branch_name) === args.expected_sha, "preflight update needs the observed head");
        demand(commits.get(args.sha)?.parent === args.expected_sha, "preflight update must fast-forward");
        branches.set(args.branch_name, args.sha);
        return ok({ref: "refs/heads/" + args.branch_name, object: {sha: args.sha}});
      }
    };
    return {
      github, calls, branches, resolve, cloud,
      writes: () => calls.filter(call => call.name.startsWith("create_") || call.name === "update_ref"),
      count: name => calls.filter(call => call.name === name).length,
      readText: (ref, path) => utf8Text(resolve(ref).get(path).bytes)
    };
  }

  async function scenario(run, faults, createOptions) {
    const mock = makeMock(faults);
    let conversions = 0;
    const measuredRuntime = Object.assign({}, runtime, {
      convert(input) { conversions++; return runtime.convert(input); }
    });
    const service = await stageAPI.create({runtime: measuredRuntime, github: mock.github, repository, ...createOptions});
    const args = {slug, articleSha256, baseCommitSha, baseTreeSha, prompt, logicalRunId: run};
    const plan = await service.prepare(args);
    const branch = "native-image-candidate/" + slug + "/" +
      articleSha256.slice(0, 16) + "-" + runtime.sha256(runtime.utf8(run)).slice(0, 12);
    const input = {imageGenResult: {image_url: pngDataURL}, observedAt};
    return {mock, service, plan, branch, input, args, measuredRuntime, conversions: () => conversions};
  }
  function protectedUnchanged(context, label) {
    const tree = context.mock.resolve(context.branch);
    assert(!!tree, label + ": candidate branch resolves");
    for (const [path, text] of Object.entries(protectedRaw))
      assert(utf8Text(tree.get(path).bytes) === text, label + ": exact raw " + path);
    assert(context.mock.readText(context.branch, "assets/generated/manifest.json").includes(hugeSeed),
      label + ": 64-bit seed literal preserved");
  }

  // A fresh operation stages bytes only after the isolated branch was probed.
  const normal = await scenario("normal");
  assert((await normal.service.probe(normal.plan)).status === "absent", "exact missing-ref response is absent");
  assert(normal.mock.writes().length === 0, "prepare and absent probe perform no writes");
  const saved = await normal.service.stage(normal.plan, normal.input);
  assert(saved.status === "saved" && saved.branch === normal.branch, "normal stage returns verified saved branch");
  const receipt = JSON.parse(normal.mock.readText(normal.branch, receiptPath));
  assert(receipt.status === "awaiting_visual_review", "staging does not mark a candidate accepted");
  assert(receipt.source.c2pa === null, "absent source metadata does not invent a generation receipt");
  assert(Array.isArray(receipt.source.parts) && receipt.source.parts.length === 1, "small source uses one PNG part");
  assert(receipt.source.parts[0].path === prefix + "source.png.part000", "source part path is deterministic");
  assert(equalBytes(normal.mock.resolve(normal.branch).get(receipt.source.parts[0].path).bytes, pngBytes),
    "stored original PNG bytes are exact");
  assert(normal.mock.resolve(normal.branch).has(jpegPath), "candidate JPEG is stored alongside receipt");
  protectedUnchanged(normal, "normal stage");

  // A new invocation can find the candidate before any image generation/conversion.
  const writesBeforeReuse = normal.mock.writes().length;
  const freshService = await stageAPI.create({runtime: normal.measuredRuntime, github: normal.mock.github, repository});
  const freshPlan = await freshService.prepare(normal.args);
  const reused = await freshService.probe(freshPlan);
  assert(reused.status === "saved" && reused.branch === normal.branch, "fresh invocation reuses an existing candidate");
  assert(normal.mock.writes().length === writesBeforeReuse, "reuse does not create Git objects or branches");
  assert(!!reused.receipt && reused.receipt.source.sha256 === runtime.sha256(pngBytes),
    "reuse verifies stored bytes without a fresh ImageGen result");

  const wrongArticle = await scenario("wrong-article-fingerprint");
  await failure(() => wrongArticle.service.prepare(Object.assign({}, wrongArticle.args, {
    articleSha256: "0".repeat(64)
  })), "prepare rejects a fingerprint that does not match the base article");
  assert(wrongArticle.mock.writes().length === 0, "wrong article fingerprint causes no writes");

  // The normal path derives immutable article inputs instead of asking a worker
  // to recalculate hashes or invent a new identity for every scheduled run.
  function articleContext(articles = [article], records = {}) {
    const mock = makeMock({protectedRaw: {
      "content/articles.json": JSON.stringify(articles),
      "assets/generated/manifest.json": JSON.stringify({version: 1, images: {}, rejected: {}}),
      "content/visual_reviews.json": JSON.stringify({version: 1, reviews: {}}),
      ...records
    }});
    return {mock, service: stageAPI.create({runtime, github: mock.github, repository})};
  }
  const automatic = articleContext();
  const automaticArgs = {slug, baseCommitSha};
  const automaticPlan = await automatic.service.prepareArticle(automaticArgs);
  assert(automaticPlan.articleSha256 === articleSha256 && automaticPlan.baseTreeSha === baseTreeSha &&
    automaticPlan.prompt === article.scene_prompt && automaticPlan.logicalRunId === "news-photo-v1:" + articleSha256,
    "normal article preparation derives fingerprint, exact scene prompt, tree and stable identity");
  assert(automatic.mock.calls.length === 4 && automatic.mock.count("fetch") === 1 &&
    automatic.mock.count("fetch_file") === 3 && automatic.mock.writes().length === 0,
    "normal article preparation uses exactly four read callbacks and no writes");
  assert(automatic.mock.calls[0].args.url.endsWith("/git/commits/" + baseCommitSha) &&
    automatic.mock.calls.filter(call => call.name === "fetch_file").every(call => call.args.ref === baseCommitSha),
    "normal article snapshots come from the verified immutable commit");
  const automaticAgain = stageAPI.create({runtime, github: automatic.mock.github, repository});
  assert(JSON.stringify(await automaticAgain.prepareArticle(automaticArgs)) === JSON.stringify(automaticPlan),
    "fresh workers derive the same plan without a clock or task-slot identity");
  const manualEquivalent = await automatic.service.prepare({slug, baseCommitSha, baseTreeSha, articleSha256,
    prompt: article.scene_prompt, logicalRunId: "news-photo-v1:" + articleSha256});
  assert(JSON.stringify(manualEquivalent) === JSON.stringify(automaticPlan),
    "manual prepare retains the same plan representation and checks");
  const automaticSaved = await automatic.service.stage(automaticPlan, {imageGenResult: {image_url: pngDataURL}, observedAt});
  const automaticWrites = automatic.mock.writes().length;
  assert((await automaticAgain.probe(await automaticAgain.prepareArticle(automaticArgs))).status === "saved" &&
    automatic.mock.writes().length === automaticWrites && automaticSaved.receipt.status === "awaiting_visual_review",
    "normal preparation reuses a saved candidate without changing its unaccepted receipt or branch");
  const unpublished = articleContext();
  unpublished.mock.cloud.mainSha = "e".repeat(40);
  assert((await unpublished.service.prepareArticle(automaticArgs)).baseCommitSha === baseCommitSha &&
    unpublished.mock.calls.length === 4,
    "normal preparation can bind an unpublished PR commit instead of the current main commit");
  for (const [label, input] of [
    ["prompt override", {...automaticArgs, prompt: "different scene"}],
    ["logical ID override", {...automaticArgs, logicalRunId: "another-slot"}],
    ["tree override", {...automaticArgs, baseTreeSha}],
    ["branch name instead of immutable commit", {...automaticArgs, baseCommitSha: "main"}]
  ]) {
    const context = articleContext();
    await failure(() => context.service.prepareArticle(input), "normal preparation rejects " + label);
    assert(context.mock.calls.length === 0, label + " is rejected before connector access");
  }
  for (const [label, articles] of [
    ["unknown slug", []], ["duplicate slug", [article, article]],
    ["illustration strategy", [{...article, visual_strategy: "illustration"}]],
    ["unknown strategy", [{...article, visual_strategy: "unknown"}]],
    ["empty scene prompt", [{...article, scene_prompt: "   "}]],
    ["missing scene prompt", [{...article, scene_prompt: undefined}]]
  ]) {
    const context = articleContext(articles);
    await failure(() => context.service.prepareArticle(automaticArgs), "normal preparation rejects " + label);
    assert(context.mock.writes().length === 0, label + " does not write Git objects");
  }
  const cpuPhoto = articleContext([{...article, visual_strategy: "cpu-photo"}]);
  assert((await cpuPhoto.service.prepareArticle(automaticArgs)).articleSha256 === articleSha256,
    "explicit cpu-photo strategy remains eligible without changing the article fingerprint");
  for (const [label, commit] of [
    ["mismatching commit", {sha: "f".repeat(40), tree: {sha: baseTreeSha}}],
    ["invalid tree", {sha: baseCommitSha, tree: {sha: "not-a-tree"}}]
  ]) {
    const context = articleContext();
    context.mock.cloud.commit = commit;
    await failure(() => context.service.prepareArticle(automaticArgs), "normal preparation rejects " + label);
    assert(context.mock.calls.length === 1 && context.mock.writes().length === 0,
      label + " stops before article snapshot reads");
  }
  for (const decision of ["accepted", "hold", "rejected"]) {
    const context = articleContext([article], {"content/visual_reviews.json": JSON.stringify({version: 1,
      reviews: {[slug]: {article_sha256: articleSha256, decision}}})});
    await failure(() => context.service.prepareArticle(automaticArgs),
      "normal preparation cannot bypass a current " + decision + " review");
    assert(context.mock.writes().length === 0, "current " + decision + " review remains untouched");
  }
  const recordedPhoto = articleContext([article], {"assets/generated/manifest.json": JSON.stringify({version: 1,
    images: {[slug]: {article_sha256: articleSha256, sha256: "a".repeat(64)}}})});
  await failure(() => recordedPhoto.service.prepareArticle(automaticArgs),
    "normal preparation sends an existing current photo to inspection/recovery");
  const malformedRecords = articleContext([article], {"content/visual_reviews.json": "[]"});
  await failure(() => malformedRecords.service.prepareArticle(automaticArgs),
    "normal preparation rejects malformed current review records");

  for (const [name, result] of [
    ["missing image_url", {}],
    ["remote URL instead of image bytes", {image_url: "https://example.invalid/source.png"}],
    ["malformed PNG data", {image_url: "data:image/png;base64,AAAA"}]
  ]) {
    const context = await scenario("invalid-" + name);
    await failure(() => context.service.stage(context.plan, {imageGenResult: result, observedAt}),
      "invalid result rejected: " + name);
    assert(context.mock.writes().length === 0, "invalid result causes no writes: " + name);
  }

  for (const key of ["expectedSourcePngSha256", "expectedJpegSha256"]) {
    const context = await scenario("mismatch-" + key);
    await failure(() => context.service.stage(context.plan, Object.assign({}, context.input, {[key]: "0".repeat(64)})),
      key + " mismatch rejected");
    assert(context.mock.writes().length === 0, key + " mismatch causes no writes");
  }

  for (const [label, faults] of [
    ["branch creation", {branchOnce: true}],
    ["post-commit readback", {readbackOnce: true}]
  ]) {
    const context = await scenario("recover-" + label, faults);
    const error = await failure(() => context.service.stage(context.plan, context.input),
      label + " failure does not report saved");
    assert(!!error.checkpoint, label + " failure exposes a resumable checkpoint");
    const checkpointJSON = JSON.stringify(error.checkpoint);
    assert(!checkpointJSON.includes(pngBase64) && !checkpointJSON.includes("data:image/png;base64,"),
      label + " checkpoint does not expose captured image data");
    const blobsBeforeResume = context.mock.count("create_blob");
    const restarted = await stageAPI.create({runtime: context.measuredRuntime, github: context.mock.github, repository});
    const resumed = await restarted.resume(context.plan, JSON.parse(checkpointJSON));
    assert(resumed.status === "saved" && resumed.branch === context.branch,
      label + " checkpoint resumes to verified saved");
    assert(context.mock.count("create_blob") === blobsBeforeResume,
      label + " resume reuses uploaded blobs");
    protectedUnchanged(context, label + " recovery");
  }

  // Nested stage -> resume must propagate its newest state, not the outer copy.
  const nested = await scenario("nested-checkpoint", {treeOnce: true, branchOnce: true});
  const treeFailure = await failure(() => nested.service.stage(nested.plan, nested.input),
    "initial tree failure exposes completed-file checkpoint");
  assert(treeFailure.checkpoint.filesComplete === true &&
    !treeFailure.checkpoint.treeSha && !treeFailure.checkpoint.commitSha,
    "tree failure checkpoint retains files without inventing tree or commit");
  const nestedService = await stageAPI.create({runtime: nested.measuredRuntime, github: nested.mock.github, repository});
  const branchFailure = await failure(() => nestedService.stage(nested.plan, Object.assign({}, nested.input, {
    checkpoint: JSON.parse(JSON.stringify(treeFailure.checkpoint))
  })), "nested resume preserves a subsequent branch failure");
  const commitCall = nested.mock.calls.filter(call => call.name === "create_commit").slice(-1)[0];
  const branchCall = nested.mock.calls.filter(call => call.name === "create_branch").slice(-1)[0];
  assert(!!commitCall && !!branchCall &&
    branchFailure.checkpoint.treeSha === commitCall.args.tree_sha &&
    branchFailure.checkpoint.commitSha === branchCall.args.sha,
    "nested failure checkpoint retains newly created tree and commit SHAs");
  const finalService = await stageAPI.create({runtime: nested.measuredRuntime, github: nested.mock.github, repository});
  const nestedSaved = await finalService.resume(nested.plan,
    JSON.parse(JSON.stringify(branchFailure.checkpoint)));
  assert(nestedSaved.status === "saved" && nestedSaved.branch === nested.branch,
    "new stager finishes from the latest checkpoint alone");

  // A transport error can occur after the server has committed the branch.
  const lost = await scenario("lost-branch-response", {lostBranchResponseOnce: true});
  const lostSaved = await lost.service.stage(lost.plan, lost.input);
  assert(lostSaved.status === "saved" && lostSaved.ref === lost.branch && lost.mock.branches.has(lost.branch),
    "lost branch-create response is recovered by verified branch readback");
  assert(lost.mock.count("create_branch") === 1,
    "lost-response recovery does not attempt another branch write");
  assert(!Object.prototype.hasOwnProperty.call(lostSaved, "commitSha"),
    "readback-only rescue does not claim an unverified commit SHA");

  for (const [label, faults] of [
    ["generic NOT_FOUND", {ambiguous404: true}],
    ["missing-ref response for another branch", {foreignRef404: true}]
  ]) {
    const ambiguous = await scenario("ambiguous-404-" + label, faults);
    let probeResult;
    try { probeResult = await ambiguous.service.probe(ambiguous.plan); }
    catch (error) { probeResult = {status: "error"}; }
    assert(probeResult.status !== "absent" && probeResult.status !== "saved",
      label + " cannot establish requested branch absence");
    await failure(() => ambiguous.service.stage(ambiguous.plan, ambiguous.input),
      label + " blocks staging");
    assert(ambiguous.mock.writes().length === 0, label + " causes no writes");
  }

  // A >1 MiB valid PNG exercises the actual large-Contents-response boundary.
  function concat() {
    const parts = Array.from(arguments);
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  function u32(n) { return new Uint8Array([n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]); }
  function crc(bytes) {
    let c = 0xffffffff;
    for (const byte of bytes) { c ^= byte; for (let i = 0; i < 8; i++) c = c >>> 1 ^ ((c & 1) ? 0xedb88320 : 0); }
    return (c ^ 0xffffffff) >>> 0;
  }
  const padding = new Uint8Array(1024 * 1024 + 257);
  const ancillaryBody = concat(runtime.utf8("npAD"), padding);
  const ancillaryChunk = concat(u32(padding.length), ancillaryBody, u32(crc(ancillaryBody)));
  const largePng = concat(pngBytes.subarray(0, pngBytes.length - 12), ancillaryChunk,
    pngBytes.subarray(pngBytes.length - 12));
  const multipart = await scenario("multipart");
  const largeSaved = await multipart.service.stage(multipart.plan, {
    imageGenResult: {image_url: "data:image/png;base64," + runtime.toBase64(largePng)},
    observedAt,
    expectedSourcePngSha256: runtime.sha256(largePng),
    expectedJpegSha256: "fed04331a8d183970996abc287bcbde743a3e7acacac05d4a9c732bdc0598331"
  });
  assert(largeSaved.status === "saved", "large PNG saves through chunked source storage");
  const largeReceipt = JSON.parse(multipart.mock.readText(multipart.branch, receiptPath));
  assert(largeReceipt.source.parts.length >= 3, "source larger than 1 MiB is split into 512 KiB parts");
  const storedParts = largeReceipt.source.parts.map((part, index) => {
    assert(part.path === prefix + "source.png.part" + String(index).padStart(3, "0"),
      "multipart order and path " + index);
    const stored = multipart.mock.resolve(multipart.branch).get(part.path);
    assert(stored.bytes.length <= 512 * 1024 && stored.bytes.length === part.bytes,
      "multipart byte size " + index);
    assert(runtime.sha256(stored.bytes) === part.sha256 && stored.sha === part.blob_sha,
      "multipart SHA and blob identity " + index);
    return stored.bytes;
  });
  assert(equalBytes(concat.apply(null, storedParts), largePng), "multipart reconstructs every original PNG byte");
  const largeWrites = multipart.mock.writes().length;
  assert((await multipart.service.probe(multipart.plan)).status === "saved", "multipart probe verifies saved candidate");
  assert(multipart.mock.writes().length === largeWrites, "multipart probe is read-only");
  protectedUnchanged(multipart, "multipart stage");

  // The new entry point tests the real configured transport before invoking its
  // generator. This source remains explicitly synthetic test data in the fake.
  function gateOptions(context, counters) {
    const existingFile = {path: "/synthetic-existing/probe.png"};
    return {
      probeSource: existingFile, probeSourceRef: existingFile.path,
      expectedProbeSha256: runtime.sha256(pngBytes), route: "fixture file callback → code runtime → fake GitHub",
      async readBytes(source) {
        counters.reads++;
        if (source === existingFile) return {image_url: pngDataURL};
        demand(source === context.input.imageGenResult, "both sources must use the same actual transfer callback");
        return source;
      },
      async generate(args) {
        counters.generated++;
        demand(args.prompt === context.plan.prompt && args.transparent_background === false,
          "generator must receive the planned prompt");
        demand(context.mock.calls.slice(-1)[0].name === "readCloudWorkflow" || context.mock.calls.slice(-1)[0].args.url ===
          "https://api.github.com/repos/" + repository + "/actions/workflows/free-cpu-scenes.yml",
          "generator must immediately follow a live workflow check");
        const receipt = JSON.parse(context.mock.readText(preflightBranch, preflightPrefix + "receipt.json"));
        demand(receipt.kind === "native_image_transport_preflight", "generation follows a saved isolated preflight");
        return context.input.imageGenResult;
      }
    };
  }

  async function callbackScenario(run, change) {
    let context;
    const requests = [];
    context = await scenario(run, {}, {readCloudWorkflow: async ({nonce}) => {
      requests.push(nonce);
      context.mock.calls.push({name: "readCloudWorkflow", args: {nonce}});
      const response = {version: 1, repository, path: context.mock.cloud.workflow.path,
        state: context.mock.cloud.workflow.state, nonce, checked_at: new Date().toISOString()};
      return change ? change(response) : response;
    }});
    // Reproduce the connector allowlist: no workflow URL can be fetched through
    // github.fetch in this runtime. Repository/ref/commit/tree reads still work.
    const fetchAllowed = context.mock.github.fetch;
    context.mock.github.fetch = async args => {
      if (args.url.includes("/actions/workflows/")) throw Error("Workflow URL is not allowed by connector");
      return fetchAllowed(args);
    };
    return {...context, requests};
  }
  const callbackReady = await callbackScenario("callback-success"), callbackCounts = {reads: 0, generated: 0};
  assert((await callbackReady.service.cloudStatus()).state === "active",
    "a verified read-only workflow callback supports a connector without workflow URL access");
  const callbackSaved = await callbackReady.service.generateAndStage(callbackReady.plan, gateOptions(callbackReady, callbackCounts));
  assert(callbackSaved.status === "saved" && callbackCounts.generated === 1 &&
    callbackReady.requests.length > callbackReady.mock.writes().length &&
    new Set(callbackReady.requests).size === callbackReady.requests.length &&
    callbackReady.requests.every(nonce => /^[0-9a-f]{64}$/.test(nonce)),
    "workflow callbacks receive a new nonce on every live check through generation and all writes");
  assert(callbackReady.mock.calls.every((call, index) => !(call.name.startsWith("create_") || call.name === "update_ref") ||
    callbackReady.mock.calls[index - 1]?.name === "readCloudWorkflow"),
    "every callback-protected mutation immediately follows its live workflow response");
  callbackReady.mock.cloud.workflow.state = "disabled_manually";
  const callbackWrites = callbackReady.mock.writes().length;
  await failure(() => callbackReady.service.cloudStatus(), "callback workflow stops are read live after a successful invocation");
  assert((await callbackReady.service.load(callbackReady.plan)).status === "saved" &&
    callbackReady.mock.writes().length === callbackWrites,
    "stopped callback workers retain read-only access to verified existing candidates");

  const callbackWrapped = await callbackScenario("callback-wrapped", response =>
    ({structuredContent: {content: JSON.stringify(response)}}));
  assert((await callbackWrapped.service.cloudStatus()).state === "active",
    "workflow callback can return the existing connector JSON envelope");

  const actualNow = Date.now, fixedNow = Date.now();
  try {
    Date.now = () => fixedNow;
    const withClockOffset = offset => response =>
      ({...response, checked_at: new Date(fixedNow + offset).toISOString()});
    const smallSkew = await callbackScenario("callback-clock-skew", withClockOffset(43));
    const skewCounts = {reads: 0, generated: 0};
    const skewSaved = await smallSkew.service.generateAndStage(smallSkew.plan, gateOptions(smallSkew, skewCounts));
    assert(skewSaved.status === "saved" && skewCounts.generated === 1,
      "a proxy clock 43 ms ahead does not block verified generation and candidate storage");
    for (const offset of [2200, 5000, -10000]) {
      const boundary = await callbackScenario("callback-clock-boundary-" + offset, withClockOffset(offset));
      assert((await boundary.service.cloudStatus()).state === "active",
        "verified workflow time accepts the inclusive clock boundary " + offset + " ms");
    }
    for (const offset of [5001, -10001]) {
      const outside = await callbackScenario("callback-clock-outside-" + offset, withClockOffset(offset));
      const counts = {reads: 0, generated: 0};
      await failure(() => outside.service.generateAndStage(outside.plan, gateOptions(outside, counts)),
        "workflow time outside the clock boundary stops generation at " + offset + " ms");
      assert(counts.generated === 0 && counts.reads === 0 && outside.mock.writes().length === 0,
        "out-of-window clock responses cannot read image bytes, generate or write");
    }
  } finally {
    Date.now = actualNow;
  }

  for (const [label, change] of [
    ["disabled state", response => ({...response, state: "disabled_manually"})],
    ["unknown state", response => ({...response, state: "unknown"})],
    ["callback failure", () => { throw Error("Read-only proxy unavailable"); }],
    ["provider error", () => ({isError: true, structuredContent: {error_code: "UNAVAILABLE"}})],
    ["unknown version", response => ({...response, version: 2})],
    ["wrong repository", response => ({...response, repository: "other/repository"})],
    ["wrong workflow", response => ({...response, path: ".github/workflows/other.yml"})],
    ["wrong nonce", response => ({...response, nonce: "stale-request"})],
    ["missing checked_at", response => ({...response, checked_at: undefined})],
    ["unqualified checked_at", response => ({...response, checked_at: "2026-11-16T12:00:00"})],
    ["stale checked_at", response => ({...response, checked_at: new Date(Date.now() - 10001).toISOString()})],
    ["future checked_at", response => ({...response, checked_at: new Date(Date.now() + 60000).toISOString()})],
    ["malformed JSON", () => ({content: "{unreadable"})]
  ]) {
    const context = await callbackScenario("callback-block-" + label, change), counts = {reads: 0, generated: 0};
    const error = await failure(() => context.service.generateAndStage(context.plan, gateOptions(context, counts)),
      label + " blocks the callback generation route");
    assert(error.message.includes("Cloud image operations stopped: image control connector:") && counts.generated === 0 &&
      counts.reads === 0 && context.mock.writes().length === 0 && context.requests.length === 1 &&
      !context.mock.calls.some(call => call.name === "fetch" && call.args.url.includes("/actions/workflows/")),
      label + " permits neither generator/writes nor a fallback after callback failure");
    await failure(() => context.service.stage(context.plan, context.input), label + " also blocks callback recovery writes");
    assert(context.mock.writes().length === 0, label + " cannot bypass callback verification via stage");
  }

  const inspection = await scenario("weekly-photo-guard");
  const guard = stageAPI.create({controlOnly:true, repository,
    runtime:{sha256:runtime.sha256, utf8:runtime.utf8}, github:{fetch:inspection.mock.github.fetch}});
  const inspectionStatus = await guard.cloudStatus();
  assert(Object.keys(guard).join(",") === "cloudStatus" && inspectionStatus.state === "active" &&
    inspectionStatus.jpeg_bytes === 5120 && inspectionStatus.main_commit_sha === baseCommitSha,
    "weekly photo inspection runs the existing guard with read-only dependencies");
  const cloudReady = await scenario("cloud-status");
  const readyStatus = await cloudReady.service.cloudStatus();
  assert(readyStatus.state === "active" && readyStatus.public === true &&
    readyStatus.main_commit_sha === baseCommitSha && readyStatus.jpeg_bytes === 5120 &&
    readyStatus.jpeg_cap_bytes === 1536 * 1024 * 1024 && cloudReady.mock.writes().length === 0,
    "cloud status reads authoritative public metadata, workflow and generated JPEG sizes without writes");
  await cloudReady.service.cloudStatus();
  const cloudURLs = () => cloudReady.mock.calls.filter(call => call.name === "fetch").map(call => call.args.url);
  assert(cloudURLs().filter(url => url.includes("/git/trees/")).length === 1 &&
    cloudURLs().filter(url => url.endsWith("/actions/workflows/free-cpu-scenes.yml")).length === 2 &&
    cloudURLs().filter(url => url.endsWith("/branches/main")).length === 2 &&
    cloudURLs().filter(url => url === "https://api.github.com/repos/" + repository).length === 2,
    "only immutable main JPEG totals are cached; visibility, main ref and stop authority are live");
  cloudReady.mock.cloud.mainSha = "3".repeat(40);
  cloudReady.mock.cloud.commit = {sha: cloudReady.mock.cloud.mainSha, tree: {sha: "4".repeat(40)}};
  cloudReady.mock.cloud.tree = {sha: "4".repeat(40), truncated: false,
    tree: [{path: "assets/generated/new.jpg", type: "blob", size: 8192}]};
  assert((await cloudReady.service.cloudStatus()).jpeg_bytes === 8192 &&
    cloudURLs().filter(url => url.includes("/git/trees/")).length === 2,
    "a changed main ref invalidates the JPEG snapshot and reads its immutable tree");

  for (const [label, change] of [
    ["disabled workflow", cloud => { cloud.workflow.state = "disabled_manually"; }],
    ["unknown workflow", cloud => { cloud.workflow.state = "unknown"; }],
    ["missing workflow state", cloud => { delete cloud.workflow.state; }],
    ["wrong workflow path", cloud => { cloud.workflow.path = ".github/workflows/other.yml"; }],
    ["private repository", cloud => { cloud.repository.private = true; cloud.repository.visibility = "private"; }],
    ["unknown publicity", cloud => { delete cloud.repository.private; }],
    ["unknown visibility", cloud => { delete cloud.repository.visibility; }],
    ["wrong repository", cloud => { cloud.repository.full_name = "other/repository"; }],
    ["wrong main branch", cloud => { cloud.branchName = "unrelated"; }],
    ["missing main commit", cloud => { delete cloud.mainSha; }],
    ["invalid main tree", cloud => { cloud.commit.tree = {sha:"unknown"}; }],
    ["JPEG cap exceeded", cloud => { cloud.tree.tree[0].size = 1536 * 1024 * 1024; }],
    ["unknown JPEG size", cloud => { delete cloud.tree.tree[0].size; }],
    ["invalid JPEG size", cloud => { cloud.tree.tree[0].size = -1; }],
    ["truncated tree", cloud => { cloud.tree.truncated = true; }],
    ["unknown tree completeness", cloud => { delete cloud.tree.truncated; }],
    ...["repository", "main", "tree", "workflow"].map(name =>
      [name + " API failure", cloud => { cloud.error = name; }]),
    ["malformed workflow response", cloud => { cloud.malformed = "workflow"; }]
  ]) {
    const context = await scenario("cloud-block-" + label), counts = {reads: 0, generated: 0};
    change(context.mock.cloud);
    const options = gateOptions(context, counts);
    const error = await failure(() => context.service.generateAndStage(context.plan, options),
      label + " blocks new generation");
    assert(error.message.includes("Cloud image operations stopped:") &&
      counts.generated === 0 && counts.reads === 0 && context.mock.writes().length === 0,
      label + " stops before the byte callback, generator and remote writes");
    await failure(() => context.service.stage(context.plan, context.input), label + " blocks recovery writes");
    await failure(() => context.service.checkTransport(context.plan, options), label + " blocks transport diagnostic writes");
    assert(context.mock.writes().length === 0 && counts.reads === 0,
      label + " cannot write through stage or checkTransport");
  }
  const capBoundary = await scenario("cloud-cap-boundary");
  capBoundary.mock.cloud.tree.tree[0].size = 1536 * 1024 * 1024 - 1024;
  assert((await capBoundary.service.cloudStatus()).jpeg_bytes === 1536 * 1024 * 1024,
    "the existing inclusive 1.5 GiB JPEG cap permits its exact boundary");

  const stopBetweenWrites = await scenario("stop-between-writes");
  const writeBlob = stopBetweenWrites.mock.github.create_blob;
  stopBetweenWrites.mock.github.create_blob = async args => {
    const result = await writeBlob(args);
    stopBetweenWrites.mock.cloud.workflow.state = "disabled_manually";
    return result;
  };
  const stoppedWrite = await failure(() => stopBetweenWrites.service.stage(stopBetweenWrites.plan, stopBetweenWrites.input),
    "a stop arriving after the first blob blocks the next remote write");
  assert(stopBetweenWrites.mock.writes().length === 1 && stoppedWrite.checkpoint.identity === stopBetweenWrites.plan.identity,
    "mid-upload stop retains the original checkpoint and makes no further writes");

  const stoppedResume = await scenario("stop-before-resume", {treeOnce: true});
  const resumeCheckpoint = (await failure(() => stoppedResume.service.stage(stoppedResume.plan, stoppedResume.input),
    "resume fixture retains uploaded files")).checkpoint;
  const writesBeforeStop = stoppedResume.mock.writes().length;
  stoppedResume.mock.cloud.workflow.state = "disabled_manually";
  const stoppedResumeError = await failure(() => stoppedResume.service.resume(stoppedResume.plan, resumeCheckpoint),
    "resume enforces live workflow stop before its next mutation");
  assert(stoppedResume.mock.writes().length === writesBeforeStop && stoppedResumeError.checkpoint.filesComplete &&
    stoppedResumeError.checkpoint.identity === stoppedResume.plan.identity,
    "stopped resume preserves its original complete-file checkpoint without writes");

  const stoppedBeforeGenerate = await scenario("stop-after-claim"), stoppedCounts = {reads: 0, generated: 0};
  const fetchBeforeStop = stoppedBeforeGenerate.mock.github.fetch;
  stoppedBeforeGenerate.mock.github.fetch = async args => {
    const result = await fetchBeforeStop(args);
    if (args.url.split("?")[0].endsWith("/git/ref/heads/" + claimBranchPrefix + stoppedBeforeGenerate.plan.identity))
      stoppedBeforeGenerate.mock.cloud.workflow.state = "disabled_manually";
    return result;
  };
  const stoppedClaim = await failure(() => stoppedBeforeGenerate.service.generateAndStage(stoppedBeforeGenerate.plan,
    gateOptions(stoppedBeforeGenerate, stoppedCounts)), "live stop after claim ownership blocks the generator");
  assert(stoppedCounts.generated === 0 && stoppedClaim.generationClaim.branch ===
    claimBranchPrefix + stoppedBeforeGenerate.plan.identity && stoppedBeforeGenerate.mock.branches.has(stoppedClaim.generationClaim.branch),
    "pre-generation stop preserves the existing claim without replacing its identity");

  const stoppedAfterGenerate = await scenario("stop-after-generation"), outputCounts = {reads: 0, generated: 0};
  const outputOptions = gateOptions(stoppedAfterGenerate, outputCounts), generateOutput = outputOptions.generate;
  let writesBeforeOutputStop;
  outputOptions.generate = async args => {
    const output = await generateOutput(args);
    writesBeforeOutputStop = stoppedAfterGenerate.mock.writes().length;
    stoppedAfterGenerate.mock.cloud.workflow.state = "disabled_manually";
    return output;
  };
  const outputStop = await failure(() => stoppedAfterGenerate.service.generateAndStage(stoppedAfterGenerate.plan, outputOptions),
    "a stop after generation blocks all candidate uploads");
  assert(outputCounts.generated === 1 && stoppedAfterGenerate.mock.writes().length === writesBeforeOutputStop &&
    outputStop.imageGenResult === stoppedAfterGenerate.input.imageGenResult &&
    outputStop.checkpoint.identity === stoppedAfterGenerate.plan.identity && !stoppedAfterGenerate.mock.branches.has(stoppedAfterGenerate.branch),
    "post-generation stop retains real output, claim and checkpoint without more writes or generation");

  for (const [label, faults, brokenReader] of [
    ["unavailable byte bridge", {}, true],
    ["failed GitHub save", {treeOnce: true}, false],
    ["mismatched branch readback", {preflightCorrupt: true}, false]
  ]) {
    const context = await scenario("gate-" + label, faults);
    const counters = {reads: 0, generated: 0}, options = gateOptions(context, counters);
    if (brokenReader) options.readBytes = async () => { throw Error("No executor-to-connector byte bridge"); };
    await failure(() => context.service.generateAndStage(context.plan, options), label + " blocks the generating entry point");
    assert(counters.generated === 0, label + " leaves generator calls at zero");
    assert(!context.mock.branches.has(context.branch), label + " cannot create an article candidate");
  }
  const gated = await scenario("gated-save"), counters = {reads: 0, generated: 0};
  const gatedSaved = await gated.service.generateAndStage(gated.plan, gateOptions(gated, counters));
  assert(gatedSaved.status === "saved" && counters.generated === 1 && counters.reads === 2,
    "successful gate reads probe and generated output through one callback and generates once");
  assert(gated.mock.calls.every((call, index) => !(call.name.startsWith("create_") || call.name === "update_ref") ||
    gated.mock.calls[index - 1]?.args.url === "https://api.github.com/repos/" + repository + "/actions/workflows/free-cpu-scenes.yml"),
    "every successful remote mutation immediately follows a live workflow state response");
  const probeReceipt = JSON.parse(gated.mock.readText(preflightBranch, preflightPrefix + "receipt.json"));
  const gatedReceipt = JSON.parse(gated.mock.readText(gated.branch, receiptPath));
  const claimBranch = claimBranchPrefix + gated.plan.identity;
  const claimReceipt = JSON.parse(gated.mock.readText(claimBranch, claimPrefix + gated.plan.identity + ".json"));
  assert(probeReceipt.kind === "native_image_transport_preflight" &&
    probeReceipt.status === "probe_only_not_an_article_candidate" && !probeReceipt.generation,
    "preflight fixture is never labelled a generated article image");
  assert(gatedReceipt.kind === "native_image_candidate" && gatedReceipt.status === "awaiting_visual_review" &&
    gatedReceipt.generation.transport_preflight.status === "passed" &&
    gatedReceipt.generation.generation_claim.branch === claimBranch,
    "actual candidate remains unapproved and records its transport check and durable generation claim");
  assert(claimReceipt.kind === "native_image_generation_claim" &&
    claimReceipt.status === "reserved_generation_unconfirmed" && !claimReceipt.generation,
    "reservation is not a generated image or proof of generation completion");
  assert(!gated.mock.resolve(gated.branch).has(preflightPrefix + "probe.png") &&
    !gated.mock.resolve(gated.branch).has(claimPrefix + gated.plan.identity + ".json"),
    "transport fixture and claim remain outside the article candidate tree");
  protectedUnchanged(gated, "gated save");
  const beforeReuse = gated.mock.writes().length;
  gated.mock.cloud.workflow.state = "disabled_manually";
  const reusedGate = await gated.service.generateAndStage(gated.plan, {});
  assert(reusedGate.status === "saved" && counters.generated === 1 && gated.mock.writes().length === beforeReuse,
    "saved candidate reuse remains read-only while stopped without generating a second image");
  assert((await gated.service.load(gated.plan)).status === "saved" && gated.mock.writes().length === beforeReuse,
    "stopped workers can still load verified existing candidate bytes");
  gated.mock.cloud.workflow.state = "active";

  const secondPlan = await gated.service.prepare({...gated.args, logicalRunId: "another-generating-invocation"});
  const nextContext = {...gated, plan: secondPlan}, secondCounters = {reads: 0, generated: 0};
  await gated.service.generateAndStage(secondPlan, gateOptions(nextContext, secondCounters));
  assert(secondCounters.reads === 2 && secondCounters.generated === 1 && gated.mock.count("update_ref") === 1,
    "next invocation repeats real transport rather than caching the earlier pass");
  assert([...gated.mock.branches.keys()].filter(name => name.startsWith("native-image-preflight/")).length === 1,
    "repeated transport checks advance one preflight branch without branch proliferation");

  // Some connector sessions reuse a prior response for the same URL. A mutable
  // shared ref needs fresh reads before and after a non-forced advance.
  const cachedRef = await scenario("cached-transport-head");
  const rawFetch = cachedRef.mock.github.fetch;
  const refCache = new Map();
  cachedRef.mock.github.fetch = async args => {
    if (!args.url.includes("/git/ref/heads/" + preflightBranch)) return rawFetch(args);
    if (!refCache.has(args.url)) refCache.set(args.url, await rawFetch(args));
    return refCache.get(args.url);
  };
  const checkOptions = gateOptions(cachedRef, {reads: 0, generated: 0});
  delete checkOptions.generate;
  const firstProbe = await cachedRef.service.checkTransport(cachedRef.plan, checkOptions);
  const nextProbe = await cachedRef.service.checkTransport(cachedRef.plan, checkOptions);
  assert(nextProbe.commit_sha !== firstProbe.commit_sha &&
    nextProbe.commit_sha === cachedRef.mock.branches.get(preflightBranch),
    "verify a second transport on the shared ref even when the connector caches URLs");
  const actualUpdate = cachedRef.mock.github.update_ref;
  cachedRef.mock.github.update_ref = async args => {
    const result = await actualUpdate(args);
    cachedRef.mock.branches.set(preflightBranch, firstProbe.commit_sha);
    return result;
  };
  const moved = await failure(() => cachedRef.service.checkTransport(cachedRef.plan, checkOptions),
    "reject a genuine shared head change after the write");
  assert(moved.stage === "preflight_branch_readback" && moved.message.includes("observed " + firstProbe.commit_sha) &&
    cachedRef.mock.branches.size === 1,
    "a fresh lookup cannot bless bytes from a different head or create a generation claim");

  const transportOnly = await scenario("transport-only"), transportCounters = {reads: 0, generated: 0};
  const transportOptions = gateOptions(transportOnly, transportCounters);
  delete transportOptions.generate;
  const transportProof = await transportOnly.service.checkTransport(transportOnly.plan, transportOptions);
  assert(transportProof.status === "passed" && transportCounters.reads === 1 && transportCounters.generated === 0 &&
    [...transportOnly.mock.branches.keys()].join() === preflightBranch,
    "standalone transport check requires no generator and creates neither a claim nor an article candidate");

  const completedDuringProbe = await scenario("candidate-saved-during-preflight"), completedCounters = {reads: 0, generated: 0};
  const completedOptions = gateOptions(completedDuringProbe, completedCounters), completedRead = completedOptions.readBytes;
  completedOptions.readBytes = async source => {
    await completedDuringProbe.service.stage(completedDuringProbe.plan, completedDuringProbe.input);
    return await completedRead(source);
  };
  const completed = await completedDuringProbe.service.generateAndStage(completedDuringProbe.plan, completedOptions);
  assert(completed.status === "saved" && completed.reused && completedCounters.generated === 0 &&
    !completedDuringProbe.mock.branches.has(claimBranchPrefix + completedDuringProbe.plan.identity),
    "candidate completed during preflight is re-probed and recovered without generation or reservation");

  const parallel = await scenario("two-workers-one-plan"), firstCounters = {reads: 0, generated: 0}, otherCounters = {reads: 0, generated: 0};
  const firstOptions = gateOptions(parallel, firstCounters), firstGenerate = firstOptions.generate;
  let announceGeneration, releaseGeneration;
  const generationStarted = new Promise(resolve => { announceGeneration = resolve; });
  const generationHeld = new Promise(resolve => { releaseGeneration = resolve; });
  firstOptions.generate = async args => {
    const output = await firstGenerate(args);
    announceGeneration();
    await generationHeld;
    return output;
  };
  const firstWorker = parallel.service.generateAndStage(parallel.plan, firstOptions);
  await Promise.race([generationStarted, firstWorker.then(() => { throw Error("First worker unexpectedly completed before release"); })]);
  const otherWorker = stageAPI.create({runtime: parallel.measuredRuntime, github: parallel.mock.github, repository});
  let conflict;
  try {
    conflict = await failure(() => otherWorker.generateAndStage(parallel.plan, gateOptions(parallel, otherCounters)),
      "independent worker cannot generate while the owner is generating the same plan");
  } finally { releaseGeneration(); }
  const parallelSaved = await firstWorker;
  assert(parallelSaved.status === "saved" && firstCounters.generated + otherCounters.generated === 1 &&
    conflict.generationClaim.branch === claimBranchPrefix + parallel.plan.identity,
    "durable create-only claim permits exactly one generator across independent workers");

  for (const [label, faults] of [
    ["lost claim response", {claimLostResponse: true}],
    ["invalid claim response", {claimBadResponse: true}],
    ["mismatched immutable receipt after creation", {corruptCreatedClaim: true}],
    ["mismatched claim ref SHA", {claimWrongHead: true}]
  ]) {
    const context = await scenario(label, faults), counts = {reads: 0, generated: 0};
    const error = await failure(() => context.service.generateAndStage(context.plan, gateOptions(context, counts)),
      label + " cannot establish generation ownership");
    assert(counts.generated === 0 && error.generationClaim.branch === claimBranchPrefix + context.plan.identity &&
      context.mock.branches.has(error.generationClaim.branch) && !context.mock.branches.has(context.branch),
      label + " keeps its reservation reference without generating or creating a candidate");
  }

  const interruptedGate = await scenario("generated-transfer-interruption"), interruptedCounters = {reads: 0, generated: 0};
  const interruptedOptions = gateOptions(interruptedGate, interruptedCounters), readNormally = interruptedOptions.readBytes;
  interruptedOptions.readBytes = async source => {
    if (source === interruptedGate.input.imageGenResult) throw Error("Generated result transfer interrupted");
    return await readNormally(source);
  };
  const interruption = await failure(() => interruptedGate.service.generateAndStage(interruptedGate.plan, interruptedOptions),
    "post-generation transfer interruption retains recovery evidence");
  assert(interruption.imageGenResult === interruptedGate.input.imageGenResult && interruption.transportPreflight.status === "passed",
    "failed save exposes the actual generated result without relabelling the fixture");
  await failure(() => interruptedGate.service.generateAndStage(interruptedGate.plan, interruptedOptions),
    "same-execution retry must recover the prior output");
  assert(interruptedCounters.generated === 1, "transfer failure cannot cause a duplicate generation in the same execution");
  const freshInterrupted = stageAPI.create({runtime: interruptedGate.measuredRuntime, github: interruptedGate.mock.github, repository});
  await failure(() => freshInterrupted.generateAndStage(interruptedGate.plan, interruptedOptions),
    "fresh runtime must recover a failed generated transfer instead of claiming it again");
  assert(interruptedCounters.generated === 1, "durable reservation prevents regeneration after a fresh runtime loses transient state");

  let claimRead = false;
  const lookupFailure = stageAPI.create({runtime: interruptedGate.measuredRuntime, repository,
    github: {...interruptedGate.mock.github, async fetch_file(args) {
      if (claimRead && args.ref === interruptedGate.branch)
        throw Error("Candidate lookup interrupted after observing the existing claim");
      if (args.ref === claimBranchPrefix + interruptedGate.plan.identity) claimRead = true;
      return await interruptedGate.mock.github.fetch_file(args);
    }}
  });
  const lookupError = await failure(() => lookupFailure.generateAndStage(interruptedGate.plan, interruptedOptions),
    "lookup failure after an existing claim stops generation");
  assert(interruptedCounters.generated === 1 &&
    lookupError.generationClaim.branch === claimBranchPrefix + interruptedGate.plan.identity,
    "claim reference survives a candidate-recovery lookup failure");

  // External tools run outside this JavaScript callback runtime. Reservation
  // grants one handoff only after the same real transport and durable claim.
  const external = await scenario("external-two-phase"), externalCounts = {reads: 0, generated: 0};
  const externalOptions = gateOptions(external, externalCounts);
  delete externalOptions.generate;
  const reserved = await external.service.reserveExternalGeneration(external.plan, externalOptions);
  assert(reserved.status === "reserved" && reserved.plan.identity === external.plan.identity &&
    reserved.transportPreflight.status === "passed" && externalCounts.reads === 1 && externalCounts.generated === 0,
    "external reservation runs the real byte preflight without requiring or invoking a generator");
  const externalClaim = reserved.generationClaim;
  const externalClaimReceipt = JSON.parse(external.mock.readText(externalClaim.branch, externalClaim.receipt_path));
  assert(externalClaim.branch === claimBranchPrefix + external.plan.identity &&
    external.mock.branches.get(externalClaim.branch) === externalClaim.commit_sha &&
    runtime.sha256(runtime.utf8(external.mock.readText(externalClaim.commit_sha, externalClaim.receipt_path))) ===
      externalClaim.receipt_sha256 && externalClaimReceipt.identity === external.plan.identity &&
    externalClaimReceipt.article_sha256 === external.plan.articleSha256 &&
    externalClaimReceipt.prompt_sha256 === runtime.sha256(runtime.utf8(external.plan.prompt)) &&
    externalClaimReceipt.baseline.commit_sha === external.plan.baseCommitSha &&
    externalClaimReceipt.baseline.tree_sha === external.plan.baseTreeSha &&
    JSON.stringify(externalClaimReceipt.transport_preflight) === JSON.stringify(reserved.transportPreflight),
    "external reservation verifies an immutable and live claim bound to the plan, prompt, baseline and transport proof");
  assert(external.mock.calls.slice(-1)[0].args.url ===
    "https://api.github.com/repos/" + repository + "/actions/workflows/free-cpu-scenes.yml" &&
    !external.mock.branches.has(external.branch),
    "external handoff immediately follows the final live cloud guard and creates no article candidate");
  const claimCreates = () => external.mock.calls.filter(call => call.name === "create_branch" &&
    call.args.branch_name.startsWith(claimBranchPrefix)).length;
  await failure(() => external.service.reserveExternalGeneration(external.plan, gateOptions(external, externalCounts)),
    "same service cannot reserve the same external generation again");
  const existingClaimWrites = external.mock.writes().length, existingProbeReads = externalCounts.reads;
  const externalFresh = stageAPI.create({runtime: external.measuredRuntime, github: external.mock.github, repository});
  await failure(() => externalFresh.reserveExternalGeneration(external.plan, gateOptions(external, externalCounts)),
    "fresh service cannot acquire the existing external generation claim");
  assert(claimCreates() === 1 && externalCounts.generated === 0 && !external.mock.branches.has(external.branch),
    "repeated external reservations neither replace the durable claim nor invoke a supplied generator");

  assert(external.mock.writes().length === existingClaimWrites && externalCounts.reads === existingProbeReads,
    "an existing external claim stops before probe I/O and Git writes");

  const externalInput = {...external.input, observedAt: new Date().toISOString(),
    transportPreflight: reserved.transportPreflight, generationClaim: externalClaim};
  const alternatePlan = await externalFresh.prepare({...external.args, logicalRunId: "external-other-plan"});
  for (const [label, plan, input] of [
    ["cross-plan reservation", alternatePlan, externalInput],
    ["altered prompt", {...external.plan, prompt: external.plan.prompt + " altered"}, externalInput],
    ["altered article", {...external.plan, articleSha256: "f".repeat(64)}, externalInput],
    ["altered baseline", {...external.plan, baseTreeSha: "4".repeat(40)}, externalInput],
    ["altered protected hash", {...external.plan, protectedHashes: {...external.plan.protectedHashes,
      "content/articles.json": "f".repeat(64)}}, externalInput],
    ["tampered transport proof", external.plan, {...externalInput,
      transportPreflight: {...reserved.transportPreflight, receipt_sha256: "0".repeat(64)}}],
    ["tampered claim receipt", external.plan, {...externalInput,
      generationClaim: {...externalClaim, receipt_sha256: "0".repeat(64)}}],
    ["tampered claim commit", external.plan, {...externalInput,
      generationClaim: {...externalClaim, commit_sha: "f".repeat(40)}}]
  ]) {
    const writes = external.mock.writes().length;
    await failure(() => externalFresh.stageReserved(plan, input), label + " cannot stage reserved output");
    assert(external.mock.writes().length === writes && !external.mock.branches.has(external.branch),
      label + " is rejected before every remote write");
  }
  const writesBeforeClaimMove = external.mock.writes().length;
  external.mock.branches.set(externalClaim.branch, "f".repeat(40));
  try {
    await failure(() => externalFresh.stageReserved(external.plan, externalInput),
      "a changed live claim ref invalidates an otherwise intact external reservation");
    assert(external.mock.writes().length === writesBeforeClaimMove,
      "changed live claim ownership is rejected before any candidate write");
  } finally {
    external.mock.branches.set(externalClaim.branch, externalClaim.commit_sha);
  }
  const writesBeforeReservedStop = external.mock.writes().length;
  external.mock.cloud.workflow.state = "disabled_manually";
  const stoppedExternal = await failure(() => externalFresh.stageReserved(external.plan, externalInput),
    "live cloud stop between external reservation and output blocks staging");
  assert(stoppedExternal.observedAt === externalInput.observedAt &&
    stoppedExternal.imageGenResult === externalInput.imageGenResult &&
    stoppedExternal.generationClaim.branch === externalClaim.branch && stoppedExternal.checkpoint.identity === external.plan.identity,
    "external failure retains the original PNG, first observation, claim and checkpoint without retimestamping");
  assert(external.mock.writes().length === writesBeforeReservedStop,
    "stopped external staging preserves its reservation without candidate writes");
  external.mock.cloud.workflow.state = "active";
  const externalSaved = await externalFresh.stageReserved(external.plan, externalInput);
  const externalReceipt = JSON.parse(external.mock.readText(external.branch, receiptPath));
  assert(externalSaved.status === "saved" && externalReceipt.identity === external.plan.identity &&
    externalReceipt.generation.observed_at === externalInput.observedAt &&
    JSON.stringify(externalReceipt.generation.transport_preflight) === JSON.stringify(reserved.transportPreflight) &&
    JSON.stringify(externalReceipt.generation.generation_claim) === JSON.stringify(externalClaim) &&
    equalBytes(external.mock.resolve(external.branch).get(externalReceipt.source.parts[0].path).bytes, pngBytes),
    "fresh service stages the exact original external PNG with its original reservation evidence and observation time");
  protectedUnchanged(external, "external two-phase stage");
  const externalSavedWrites = external.mock.writes().length;
  external.mock.cloud.workflow.state = "disabled_manually";
  const externalReused = await externalFresh.reserveExternalGeneration(external.plan, {});
  const externalStageReused = await externalFresh.stageReserved(external.plan, externalInput);
  assert(externalReused.status === "saved" && externalStageReused.status === "saved" &&
    externalReused.receipt.identity === external.plan.identity && externalCounts.generated === 0 &&
    external.mock.writes().length === externalSavedWrites,
    "verified saved external candidate short-circuits both phases without new writes or generation while stopped");

  const callbackExternal = await scenario("external-ignores-generator"), callbackExternalCounts = {reads: 0, generated: 0};
  const callbackExternalOptions = gateOptions(callbackExternal, callbackExternalCounts);
  callbackExternalOptions.generate = async () => { callbackExternalCounts.generated++; throw Error("External reserve invoked generate"); };
  const callbackReservation = await callbackExternal.service.reserveExternalGeneration(callbackExternal.plan, callbackExternalOptions);
  assert(callbackReservation.status === "reserved" && callbackExternalCounts.generated === 0,
    "external reservation never calls a generator callback even when one is supplied");

  for (const [label, faults, change] of [
    ["missing byte callback", {}, (_context, options) => { delete options.readBytes; }],
    ["unavailable byte transfer", {}, (_context, options) => {
      options.readBytes = async () => { throw Error("No external PNG byte bridge"); };
    }],
    ["failed transport readback", {preflightCorrupt: true}, () => {}],
    ["stopped cloud workflow", {}, context => { context.mock.cloud.workflow.state = "disabled_manually"; }]
  ]) {
    const context = await scenario("external-block-" + label, faults), counts = {reads: 0, generated: 0};
    const options = gateOptions(context, counts);
    change(context, options);
    await failure(() => context.service.reserveExternalGeneration(context.plan, options),
      label + " cannot grant an external generation reservation");
    assert(counts.generated === 0 && !context.mock.branches.has(context.branch) &&
      ![...context.mock.branches.keys()].some(branch => branch.startsWith(claimBranchPrefix)),
      label + " leaves no external generation claim or article candidate");
  }
  const lostExternal = await scenario("external-lost-claim", {claimLostResponse: true});
  const lostExternalCounts = {reads: 0, generated: 0};
  const lostExternalError = await failure(() => lostExternal.service.reserveExternalGeneration(lostExternal.plan,
    gateOptions(lostExternal, lostExternalCounts)), "lost external claim response cannot grant generation ownership");
  assert(lostExternalCounts.generated === 0 && lostExternalError.generationClaim.branch ===
    claimBranchPrefix + lostExternal.plan.identity &&
    lostExternal.mock.branches.has(lostExternalError.generationClaim.branch) &&
    !lostExternal.mock.branches.has(lostExternal.branch),
    "lost external claim response retains the durable claim without allowing generation or candidate staging");
  const freshLostExternal = stageAPI.create({runtime: lostExternal.measuredRuntime, github: lostExternal.mock.github, repository});
  await failure(() => freshLostExternal.reserveExternalGeneration(lostExternal.plan, gateOptions(lostExternal, lostExternalCounts)),
    "fresh service cannot replace the uncertain external reservation");
  assert(lostExternalCounts.generated === 0 && lostExternal.mock.calls.filter(call => call.name === "create_branch" &&
    call.args.branch_name.startsWith(claimBranchPrefix)).length === 1,
    "uncertain external ownership remains create-only across fresh services");

  const lateExternalStop = await scenario("external-stop-after-claim"), lateExternalCounts = {reads: 0, generated: 0};
  const lateExternalFetch = lateExternalStop.mock.github.fetch;
  lateExternalStop.mock.github.fetch = async args => {
    const result = await lateExternalFetch(args);
    if (args.url.split("?")[0].endsWith("/git/ref/heads/" + claimBranchPrefix + lateExternalStop.plan.identity))
      lateExternalStop.mock.cloud.workflow.state = "disabled_manually";
    return result;
  };
  const lateExternalError = await failure(() => lateExternalStop.service.reserveExternalGeneration(lateExternalStop.plan,
    gateOptions(lateExternalStop, lateExternalCounts)), "stop after external claim creation blocks the external handoff");
  assert(lateExternalCounts.generated === 0 && lateExternalError.generationClaim.branch ===
    claimBranchPrefix + lateExternalStop.plan.identity &&
    lateExternalStop.mock.branches.has(lateExternalError.generationClaim.branch) &&
    !lateExternalStop.mock.branches.has(lateExternalStop.branch),
    "final external cloud guard preserves the claim without returning generation permission after a stop");

  // Count actual connector/transfer callbacks independently of the step API's
  // counters. Each invocation gets a cold service and JSON-restored checkpoint.
  const boundedJpeg = runtime.convert(pngBytes);
  const boundedRuntime = {...runtime, convert(input) {
    const source = typeof input === "string" ? runtime.fromBase64(input) : new Uint8Array(input);
    return {...boundedJpeg, source_png_sha256: runtime.sha256(source), receipt: null};
  }};
  const fourMiBPadding = new Uint8Array(4 * 1024 * 1024 - pngBytes.length - 12);
  const fourMiBBody = concat(runtime.utf8("npAD"), fourMiBPadding);
  const fourMiBPng = concat(pngBytes.subarray(0, pngBytes.length - 12),
    u32(fourMiBPadding.length), fourMiBBody, u32(crc(fourMiBBody)), pngBytes.subarray(pngBytes.length - 12));
  const restored = value => JSON.parse(JSON.stringify(value));
  function plainJSON(value) {
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(plainJSON);
    return value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype &&
      Object.values(value).every(plainJSON);
  }
  async function boundedContext(run, faults) {
    const context = await scenario(run, faults);
    context.measuredRuntime = boundedRuntime;
    context.stepCounters = {reads: 0, generated: 0};
    context.stepOptions = gateOptions(context, context.stepCounters);
    context.stepOptions.generate = async () => {
      context.stepCounters.generated++;
      throw Error("A bounded external reservation must not invoke a generator");
    };
    return context;
  }
  async function boundedCall(context, method, input, checkpoint) {
    const service = stageAPI.create({runtime: context.measuredRuntime, github: context.mock.github, repository});
    const beforeCalls = context.mock.calls.length, beforeReads = context.stepCounters.reads;
    let result;
    try {
      result = await service[method](context.plan, input, checkpoint === undefined ? undefined : restored(checkpoint));
      return result;
    } finally {
      const calls = context.mock.calls.slice(beforeCalls);
      const toolCalls = calls.length + context.stepCounters.reads - beforeReads;
      const mutations = calls.filter(call => call.name.startsWith("create_") || call.name === "update_ref").length;
      assert(toolCalls <= 15, method + " uses at most 15 actual callbacks in one cold invocation (actual " + toolCalls + ")");
      assert(mutations <= 2, method + " performs at most two mutation callbacks per invocation");
      if (method === "stageReservedStep" && checkpoint?.phase !== "reservation_verify")
        assert(calls.filter(call => call.name === "fetch_file").length <= 2,
          "bounded candidate staging reads at most two immutable/source files per invocation");
      if (result) {
        assert(result.tool_calls === toolCalls && result.mutations === mutations,
          method + " reports the independently measured callback and mutation counts");
        if (result.status === "pending") {
          assert(typeof result.phase === "string" && !!result.phase && plainJSON(result.checkpoint),
            method + " returns a plain JSON checkpoint and explicit pending phase");
          assert(JSON.stringify(restored(result.checkpoint)) === JSON.stringify(result.checkpoint),
            method + " checkpoint survives JSON serialization without typed arrays or dropped values");
        }
      }
    }
  }
  async function boundedDrive(context, method, input, checkpoint, onPending) {
    let previous;
    for (let step = 0; step < 256; step++) {
      const result = await boundedCall(context, method, input, checkpoint);
      if (result.status !== "pending") {
        assert(result.status === "reserved" || result.status === "saved", method + " ends with verified reservation or saved bytes");
        return {result, checkpoint, steps: step + 1};
      }
      const serialized = JSON.stringify(result.checkpoint);
      assert(serialized !== previous, method + " advances its persisted checkpoint on every pending step");
      previous = serialized;
      checkpoint = restored(result.checkpoint);
      if (onPending) await onPending(checkpoint, result);
    }
    assert(false, method + " completes within 256 explicit invocations");
  }
  const boundedCases = [];
  for (const [label, source, parts] of [["one-part", pngBytes, 1], ["four-MiB-eight-parts", fourMiBPng, 8]]) {
    const context = await boundedContext("bounded-" + label);
    const reservationRun = await boundedDrive(context, "reserveExternalGenerationStep", context.stepOptions);
    const reservation = reservationRun.result;
    assert(reservation.status === "reserved" && context.stepCounters.generated === 0 && context.stepCounters.reads === 1 &&
      !context.mock.branches.has(context.branch), label + " reserves once without generator calls or an article candidate");
    assert(!!reservationRun.checkpoint, label + " reaches its final reservation through serialized checkpoints");
    await failure(() => boundedCall(context, "reserveExternalGenerationStep", context.stepOptions, reservationRun.checkpoint),
      label + " cannot replay the final claim checkpoint to regain generation permission");
    const firstObservedAt = new Date().toISOString();
    const stageInput = {imageGenResult: {image_url: "data:image/png;base64," + runtime.toBase64(source)},
      observedAt: firstObservedAt, transportPreflight: reservation.transportPreflight,
      generationClaim: reservation.generationClaim};
    const originalStageInput = {...stageInput};
    let firstStageCheckpoint;
    const staged = await boundedDrive(context, "stageReservedStep", stageInput, undefined, checkpoint => {
      if (!firstStageCheckpoint) {
        firstStageCheckpoint = restored(checkpoint);
        delete stageInput.imageGenResult;
        delete stageInput.observedAt;
      }
    });
    const candidate = staged.result.receipt;
    const sourceParts = candidate.source.parts.map(part => context.mock.resolve(context.branch).get(part.path).bytes);
    assert(staged.result.status === "saved" && candidate.source.parts.length === parts &&
      equalBytes(concat.apply(null, sourceParts), source) && candidate.generation.observed_at === firstObservedAt &&
      candidate.identity === context.plan.identity,
      label + " confirms every original PNG byte and the first observation time only after full staged readback");
    assert(context.stepCounters.generated === 0 && context.mock.calls.every((call, index) =>
      !(call.name.startsWith("create_") || call.name === "update_ref") ||
      context.mock.calls[index - 1]?.args.url ===
        "https://api.github.com/repos/" + repository + "/actions/workflows/free-cpu-scenes.yml"),
    label + " keeps a live stop guard immediately before every write across cold steps");
    protectedUnchanged(context, "bounded " + label);
    boundedCases.push({context, reservation, reservationCheckpoint: reservationRun.checkpoint,
      stageInput: originalStageInput, firstStageCheckpoint, source});
  }

  const boundedOne = boundedCases[0], boundedOneContext = boundedOne.context;
  const wrongBoundedPlan = await boundedOneContext.service.prepare({...boundedOneContext.args,
    logicalRunId: "bounded-checkpoint-other-plan"});
  for (const [label, context, input, checkpoint] of [
    ["changed checksum", boundedOneContext, boundedOne.stageInput,
      {...boundedOne.firstStageCheckpoint, checksum: "0".repeat(64)}],
    ["checkpoint from another plan", {...boundedOneContext, plan: wrongBoundedPlan},
      boundedOne.stageInput, boundedOne.firstStageCheckpoint],
    ["changed original PNG", boundedOneContext,
      {...boundedOne.stageInput, imageGenResult: {image_url: "data:image/png;base64,AAAA"}}, boundedOne.firstStageCheckpoint],
    ["changed first observation time", boundedOneContext,
      {...boundedOne.stageInput, observedAt: new Date(Date.parse(boundedOne.stageInput.observedAt) + 1000).toISOString()},
      boundedOne.firstStageCheckpoint]
  ]) {
    const calls = context.mock.calls.length;
    await failure(() => boundedCall(context, "stageReservedStep", input, checkpoint),
      "bounded resume rejects " + label);
    assert(context.mock.calls.length === calls, label + " is rejected before all connector calls");
  }
  const writesBeforeBoundedProof = boundedOneContext.mock.writes().length;
  await failure(() => boundedDrive(boundedOneContext, "stageReservedStep", {...boundedOne.stageInput,
    transportPreflight: {...boundedOne.reservation.transportPreflight, receipt_sha256: "0".repeat(64)}}),
  "bounded stage rejects a tampered proof even when a saved candidate exists");
  assert(boundedOneContext.mock.writes().length === writesBeforeBoundedProof,
    "tampered bounded reservation proof never causes writes");
  const boundedClaim = boundedOne.reservation.generationClaim;
  boundedOneContext.mock.branches.set(boundedClaim.branch, "f".repeat(40));
  try {
    await failure(() => boundedDrive(boundedOneContext, "stageReservedStep", boundedOne.stageInput),
      "bounded stage rejects a changed live generation claim");
    assert(boundedOneContext.mock.writes().length === writesBeforeBoundedProof,
      "changed live bounded claim cannot create or replace candidate files");
  } finally {
    boundedOneContext.mock.branches.set(boundedClaim.branch, boundedClaim.commit_sha);
  }

  const boundedStopped = await boundedContext("bounded-stop-before-preflight");
  const beforeStoppedStep = await boundedCall(boundedStopped, "reserveExternalGenerationStep", boundedStopped.stepOptions);
  boundedStopped.mock.cloud.workflow.state = "disabled_manually";
  const stoppedBoundedWrites = boundedStopped.mock.writes().length;
  await failure(() => boundedDrive(boundedStopped, "reserveExternalGenerationStep", boundedStopped.stepOptions,
    beforeStoppedStep.checkpoint), "bounded reservation rechecks a live stop in a fresh service");
  assert(boundedStopped.mock.writes().length === stoppedBoundedWrites && boundedStopped.stepCounters.generated === 0 &&
    !boundedStopped.mock.branches.has(claimBranchPrefix + boundedStopped.plan.identity),
    "stopped bounded reservation grants neither a claim nor generation permission");

  const boundedLost = await boundedContext("bounded-lost-claim", {claimLostResponse: true});
  let beforeLostClaim;
  const lostBoundedError = await failure(() => boundedDrive(boundedLost, "reserveExternalGenerationStep",
    boundedLost.stepOptions, undefined, checkpoint => { beforeLostClaim = restored(checkpoint); }),
  "lost bounded claim creation response never returns generation permission");
  assert(boundedLost.mock.branches.has(claimBranchPrefix + boundedLost.plan.identity) &&
    !boundedLost.mock.branches.has(boundedLost.branch) && boundedLost.stepCounters.generated === 0,
    "uncertain bounded claim remains durable without generating or saving an image");
  await failure(() => boundedCall(boundedLost, "reserveExternalGenerationStep", boundedLost.stepOptions,
    lostBoundedError.checkpoint || beforeLostClaim), "uncertain bounded claim cannot be replayed into permission");
  assert(boundedLost.stepCounters.generated === 0, "bounded lost-response recovery never invokes a generator");

  const boundedRecovery = await boundedContext("bounded-stopped-upload");
  const recoveryReservation = (await boundedDrive(boundedRecovery, "reserveExternalGenerationStep",
    boundedRecovery.stepOptions)).result;
  const recoveryInput = {...boundedRecovery.input, observedAt: new Date().toISOString(),
    transportPreflight: recoveryReservation.transportPreflight, generationClaim: recoveryReservation.generationClaim};
  const boundedCreateBlob = boundedRecovery.mock.github.create_blob;
  let injectedBoundedStop = false;
  boundedRecovery.mock.github.create_blob = async args => {
    const result = await boundedCreateBlob(args);
    if (!injectedBoundedStop) {
      injectedBoundedStop = true;
      boundedRecovery.mock.cloud.workflow.state = "disabled_manually";
    }
    return result;
  };
  const blobsBeforeBoundedStop = boundedRecovery.mock.count("create_blob");
  const boundedUploadStop = await failure(() => boundedDrive(boundedRecovery, "stageReservedStep", recoveryInput),
    "a live stop between two bounded upload writes retains the original checkpoint");
  assert(boundedRecovery.mock.count("create_blob") === blobsBeforeBoundedStop + 1 &&
    boundedUploadStop.imageGenResult.image_url === recoveryInput.imageGenResult.image_url &&
    boundedUploadStop.observedAt === recoveryInput.observedAt && plainJSON(boundedUploadStop.checkpoint),
    "bounded upload stop retains first PNG/time and exactly one successful blob write");
  boundedRecovery.mock.cloud.workflow.state = "active";
  const boundedRecovered = (await boundedDrive(boundedRecovery, "stageReservedStep", {},
    restored(boundedUploadStop.checkpoint))).result;
  assert(boundedRecovered.status === "saved" &&
    boundedRecovery.mock.count("create_blob") === blobsBeforeBoundedStop + 3 &&
    boundedRecovered.receipt.generation.observed_at === recoveryInput.observedAt &&
    boundedRecovery.stepCounters.generated === 0,
    "fresh bounded recovery uses its retained bytes/time and skips the already uploaded source blob");

  const boundedCorrupt = await boundedContext("bounded-corrupt-final-readback");
  const corruptReservation = (await boundedDrive(boundedCorrupt, "reserveExternalGenerationStep", boundedCorrupt.stepOptions)).result;
  let corruptedBoundedSource = false;
  await failure(() => boundedDrive(boundedCorrupt, "stageReservedStep", {...boundedCorrupt.input,
    observedAt: new Date().toISOString(), transportPreflight: corruptReservation.transportPreflight,
    generationClaim: corruptReservation.generationClaim}, undefined, (_checkpoint, result) => {
    if (result.phase === "saved_readback" && !corruptedBoundedSource) {
      const stored = boundedCorrupt.mock.resolve(boundedCorrupt.branch).get(prefix + "source.png.part000");
      stored.bytes = stored.bytes.slice();stored.bytes[stored.bytes.length - 1] ^= 1;
      corruptedBoundedSource = true;
    }
  }), "bounded staging cannot report saved after source readback bytes change");
  assert(corruptedBoundedSource && boundedCorrupt.stepCounters.generated === 0,
    "bounded final verification checks the actual saved source SHA without generating a replacement");

  // The scheduled connector wraps payloads in .result rather than
  // .structuredContent. Apply that shape to every callback, not just reads.
  function resultWrappedMock(faults, decorate) {
    const mock = makeMock(faults), wrappedNames = new Set();
    for (const [name, callback] of Object.entries(mock.github)) mock.github[name] = async args => {
      wrappedNames.add(name);
      const response = await callback(args);
      const wrapped = {result: response.structuredContent ?? response};
      return decorate ? decorate(wrapped, name) : wrapped;
    };
    return {...mock, wrappedNames};
  }
  const wrappedMock = resultWrappedMock();
  const wrappedService = stageAPI.create({runtime, github: wrappedMock.github, repository});
  const wrappedArgs = {slug, articleSha256, baseCommitSha, baseTreeSha, prompt, logicalRunId: "result-wrapper-save"};
  const wrappedPlan = await wrappedService.prepare(wrappedArgs);
  assert((await wrappedService.probe(wrappedPlan)).status === "absent" && wrappedMock.writes().length === 0,
    "result-wrapped precise NOT_FOUND still establishes the exact missing candidate ref without writes");
  const wrappedSaved = await wrappedService.stage(wrappedPlan, {imageGenResult: {image_url: pngDataURL}, observedAt});
  const wrappedReceipt = wrappedSaved.receipt;
  assert(wrappedSaved.status === "saved" && wrappedReceipt.source.sha256 === runtime.sha256(pngBytes) &&
    equalBytes(wrappedMock.resolve(wrappedPlan.branch).get(wrappedReceipt.source.parts[0].path).bytes, pngBytes),
    "result-wrapped prepare, cloud guards and Git object writes preserve the exact original PNG");
  assert(["fetch_file", "fetch", "create_blob", "create_tree", "create_commit", "create_branch"]
    .every(name => wrappedMock.wrappedNames.has(name)),
  "result-wrapped staging exercises reads, guard fetches and every candidate mutation callback");
  protectedUnchanged({mock: wrappedMock, branch: wrappedPlan.branch}, "result-wrapped stage");

  for (const [location, field, value] of [
    ["outer", "isError", true], ["outer", "error_code", "UNAVAILABLE"], ["outer", "error", "Outer wrapper failure"],
    ["inner", "isError", true], ["inner", "error_code", "UNAVAILABLE"], ["inner", "error", "Inner wrapper failure"]
  ]) {
    const errorMock = resultWrappedMock({}, (response, name) => {
      if (name !== "fetch") return response;
      if (location === "outer") return {...response, [field]: value};
      return {result: {...response.result, [field]: value}};
    });
    const service = stageAPI.create({runtime, github: errorMock.github, repository});
    const plan = await service.prepare({...wrappedArgs, logicalRunId: "result-wrapper-" + location + "-" + field});
    const error = await failure(() => service.stage(plan, {imageGenResult: {image_url: pngDataURL}, observedAt}),
      "result wrapper rejects " + location + " " + field + " before candidate writes");
    assert(error.message.includes("Cloud image operations stopped:") && errorMock.writes().length === 0,
      location + " " + field + " cannot authorize a write through an otherwise valid wrapped guard payload");
  }
  const ambiguousWrapped = resultWrappedMock({ambiguous404: true});
  const ambiguousWrappedService = stageAPI.create({runtime, github: ambiguousWrapped.github, repository});
  const ambiguousWrappedPlan = await ambiguousWrappedService.prepare({...wrappedArgs, logicalRunId: "result-wrapper-ambiguous-missing"});
  await failure(() => ambiguousWrappedService.stage(ambiguousWrappedPlan,
    {imageGenResult: {image_url: pngDataURL}, observedAt}),
  "result-wrapped generic NOT_FOUND is not mistaken for exact missing-ref evidence");
  assert(ambiguousWrapped.writes().length === 0, "ambiguous wrapped missing-ref errors remain fail-closed without writes");

  // Compact checkpoints contain references/hashes, with a fresh original-file
  // reader on every cold invocation instead of any cross-cell byte store.
  async function compactContext(run, faults) {
    const context = await boundedContext(run, faults);
    context.probeRef = "/synthetic-existing/" + run + "-transport.png";
    context.originalRef = "/synthetic-existing/" + run + "-original.png";
    context.originalBytes = fourMiBPng;
    context.refsRead = [];
    context.compactMax = {reserveExternalGenerationStep: 0, stageReservedStep: 0};
    return context;
  }
  function compactInput(context, metadata) {
    return {...restored(metadata), async readBytes(reference) {
      context.stepCounters.reads++;context.refsRead.push(reference);
      demand(reference === context.probeRef || reference === context.originalRef,
        "compact reads must use the actual provided original/probe reference");
      const bytes = reference === context.probeRef ? pngBytes : context.originalBytes;
      if (context.readerReply) return context.readerReply(bytes, reference);
      return {image_url: "data:image/png;base64," + runtime.toBase64(bytes)};
    }};
  }
  function receiverReply(bytes, reference) {
    const metadata = {status:"read", mime_type:"image/png", width:32, height:32,
      bytes:bytes.length, sha256:runtime.sha256(bytes), file_id_sha256:runtime.sha256(reference)};
    return {content:[{type:"text", text:JSON.stringify(metadata)}], isError:false,
      structuredContent:{...metadata, image_url:"data:image/png;base64," + runtime.toBase64(bytes)}};
  }
  function compactReservationOptions(context) {
    return {compact: true, probeSource: context.probeRef, probeSourceRef: context.probeRef,
      expectedProbeSha256: runtime.sha256(pngBytes), route: "synthetic original-file read to bounded fake GitHub"};
  }
  function historicalCheckpoint(body) {
    delete body.checksum;
    const canonical=JSON.stringify(body,(_k,v)=>v&&typeof v==="object"&&!Array.isArray(v)
      ?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
    return {...body,checksum:runtime.sha256(runtime.utf8(canonical))};
  }
  async function sharedCompactCheckpoint(context){
    // The former compact wire format contains the v1 shared proof with its bytes stripped.
    const options={...compactInput(context,compactReservationOptions(context)),compact:false};
    const initial=await context.service.reserveExternalGenerationStep(context.plan,options);
    const {checkpoint}=await context.service.reserveExternalGenerationStep(context.plan,options,initial.checkpoint);
    const files=checkpoint.files.map(file=>{
      const copy={...file};if(copy.encoding==="base64")delete copy.content;return copy;
    });
    return historicalCheckpoint({...checkpoint,version:2,compact:true,probeSource:context.probeRef,files});
  }
  function checkCompactCheckpoint(context, method, checkpoint) {
    assert(checkpoint.version === 2 && plainJSON(checkpoint), "compact checkpoint is version two with only JSON values");
    const text = JSON.stringify(checkpoint), size = runtime.utf8(text).length;
    context.compactMax[method] = Math.max(context.compactMax[method], size);
    assert(size <= 50 * 1024, "compact checkpoint stays within 50 KiB (actual " + size + " bytes)");
    assert(!/data:image\//i.test(text) && !text.includes(pngBase64.slice(0, 80)) &&
      !text.includes(boundedJpeg.base64.slice(0, 80)) && !text.includes("A".repeat(128)),
    "compact checkpoint contains no PNG/JPEG data URL or base64 image payload");
    assert(JSON.stringify(restored(checkpoint)) === text, "compact checkpoint serializes without callbacks or typed arrays");
  }
  async function compactCall(context, method, metadata, checkpoint) {
    const beforeCalls = context.mock.calls.length, beforeReads = context.stepCounters.reads;
    let result, imports=0;
    const retained = checkpoint === undefined ? undefined : restored(checkpoint);
    try {
      // The synthetic 4 MiB source uses a fixture converter, but all helper
      // sources and pinned dependencies go through the production cold loader.
      if(coldSources){
        const readSource = async args => {
          imports++;
          let content;
          if(args.ref===baseCommitSha && args.path==="scripts/native_image_bytes.js")content=coldSources.byteHelperSource;
          else if(args.ref===baseCommitSha && args.path==="scripts/native_image_stage.js")content=coldSources.stageHelperSource;
          else{
            const dep=Object.entries(B.SOURCES).find(([,source])=>source.path===args.path&&
              source.ref===args.ref&&source.repository_full_name===args.repository_full_name);
            demand(dep,"Only a pinned dependency may be fetched");
            content=coldSources.sources[dep[0]];
          }
          return {result:{encoding:"utf-8",content}};
        };
        const load = async(path,name)=>new Function((await readSource({ref:baseCommitSha,path})).result.content+"\nreturn "+name+";")();
        const B=await load("scripts/native_image_bytes.js","NativeImageBytes");
        const S=await load("scripts/native_image_stage.js","NativeImageStage");
        const bytes={...B,initialize(sources){return {...B.initialize(sources),convert:context.measuredRuntime.convert};}};
        const readCloudWorkflow=async ({nonce})=>{
          const response=await context.mock.github.fetch({url:"https://api.github.com/repos/"+repository+"/actions/workflows/free-cpu-scenes.yml"});
          const raw=response.result??response.structuredContent;
          return {result:{...JSON.parse(raw.content),version:1,repository,nonce,checked_at:new Date().toISOString()}};
        };
        const step=await S.compactStep({bytes,fetchFile:readSource,repository,github:context.mock.github,readCloudWorkflow},method,retained);
        result=await step(context.plan,compactInput(context,metadata));
      }else{
        const service=stageAPI.create({runtime:context.measuredRuntime,github:context.mock.github,repository});
        result=await service[method](context.plan,compactInput(context,metadata),retained);
      }
      if (result.status === "pending") checkCompactCheckpoint(context, method, result.checkpoint);
      return result;
    } catch (error) {
      if (error.checkpoint) checkCompactCheckpoint(context, method, error.checkpoint);
      throw error;
    } finally {
      const calls = context.mock.calls.slice(beforeCalls), toolCalls = calls.length + context.stepCounters.reads - beforeReads;
      const mutations = calls.filter(call => call.name.startsWith("create_") || call.name === "update_ref").length;
      const newReservation=retained?.separateStart && ["ready_publish","ready_verify","ready_transport","claim_final"].includes(retained.phase);
      assert(toolCalls+imports <= (newReservation?15:16) && mutations <= 2,
        "compact "+method+"/"+(retained?.phase||"lookup")+" cold cell used "+imports+" imports + "+toolCalls+" calls, "+mutations+" mutations");
      if (result && result.phase!=="preflight_verify_commit" &&
        ["preflight_verify_commit", "preflight_verify_branch"].includes(checkpoint?.phase)) {
        const onBranch = checkpoint.phase === "preflight_verify_branch";
        const ref = onBranch ? preflightBranch : checkpoint.commitSha;
        const paths = ["probe.png", "probe.jpg", "receipt.json"].map(file => preflightPrefix + file)
          .concat(Object.keys(protectedRaw)).slice(checkpoint.verifyIndex);
        const reads = calls.filter(call => call.name === "fetch_file").map(call => call.args);
        assert(reads.length === paths.length && reads.every((args, i) => args.ref === ref && args.path === paths[i]) &&
          mutations === 0 && toolCalls === paths.length + Number(onBranch) &&
          result.phase === (onBranch || checkpoint.proof.branch.startsWith(claimBranchPrefix) ? "claim_prepare" : "preflight_publish"),
          "one read-only cell verifies all remaining probe and protected paths on the expected ref");
      }
      if (result) assert(result.tool_calls === toolCalls && result.mutations === mutations,
        "compact counters include actual connector and original-file rehydration callbacks");
    }
  }
  async function compactDrive(context, method, firstInput, checkpoint) {
    let previous;
    for (let step = 0; step < 256; step++) {
      const metadata = step === 0 && checkpoint === undefined ? firstInput :
        method === "reserveExternalGenerationStep" ? compactReservationOptions(context) :
          {compact: true, originalSourceRef: context.originalRef};
      const result = await compactCall(context, method, metadata, checkpoint);
      if (result.status !== "pending") {
        assert(result.status === "reserved" || result.status === "saved", "compact steps finish with verified reservation or candidate");
        return {result, checkpoint, steps: step + 1};
      }
      const serialized = JSON.stringify(result.checkpoint);
      assert(serialized !== previous, "compact step advances its restored metadata checkpoint");
      previous = serialized;checkpoint = restored(result.checkpoint);
    }
    assert(false, "compact operation finishes within 256 explicit invocations");
  }
  const compact = await compactContext("compact-four-MiB");
  // The file adapter returns the MCP tool result to code mode. A transport
  // reading JSON-RPC directly sees the same result nested under 'result'.
  compact.readerReply = (bytes, reference) => reference === compact.probeRef ? receiverReply(bytes, reference) :
    {jsonrpc:"2.0", id:1, result:receiverReply(bytes, reference)};
  const namedClaim=claimBranchPrefix+compact.plan.identity;
  const normalContents=compact.mock.github.fetch_file;
  compact.mock.github.fetch_file=async args=>{
    if(args.ref===compact.branch && compact.mock.branches.has(namedClaim) && !compact.mock.branches.has(compact.branch))
      throw {code:"OPAQUE_CONTENTS_404"};
    if(args.ref===namedClaim && compact.mock.branches.has(namedClaim))
      return {isError:true,structuredContent:{error_code:"NOT_FOUND",error_data:{message:"No commit found for the ref "+namedClaim}}};
    return normalContents(args);
  };
  const createCompactBranch = compact.mock.github.create_branch;
  const nextMain = "a".repeat(40), nextMainTree = "b".repeat(40);
  compact.mock.github.create_branch = async args => {
    const response = await createCompactBranch(args);
    if (args.branch_name === claimBranchPrefix + compact.plan.identity) {
      compact.mock.cloud.mainSha = nextMain;
      compact.mock.cloud.commit = {sha: nextMain, tree: {sha: nextMainTree}};
      compact.mock.cloud.tree = {...compact.mock.cloud.tree, sha: nextMainTree};
    }
    return response;
  };
  const createCompactBlob = compact.mock.github.create_blob;
  let mainRevisions=0;
  compact.mock.github.create_blob = async args => {
    const response=await createCompactBlob(args);
    const current=(++mainRevisions).toString(16).padStart(40,"0"),tree=runtime.sha256(current).slice(0,40);
    compact.mock.cloud.mainSha=current;
    compact.mock.cloud.commit={sha:current,tree:{sha:tree}};
    compact.mock.cloud.tree={...compact.mock.cloud.tree,sha:tree};
    return response;
  };
  const compactReserved = await compactDrive(compact, "reserveExternalGenerationStep", compactReservationOptions(compact));
  compact.mock.github.fetch_file=normalContents;
  const claimCommit=compactReserved.result.generationClaim.commit_sha;
  const afterCreate=compact.mock.calls.slice(compact.mock.calls.findLastIndex(call=>
    call.name==="create_branch" && call.args.branch_name===namedClaim)+1);
  assert(compact.mock.calls.slice(0,compact.mock.calls.length-afterCreate.length-1).some(call=>call.name==="fetch_file" && call.args.ref===claimCommit &&
    call.args.path===compactReserved.result.generationClaim.receipt_path) &&
    afterCreate.some(call=>call.name==="fetch" && call.args.url.includes("/git/ref/heads/"+namedClaim+"?read_nonce=")) &&
    afterCreate.some(call=>call.name==="fetch" && call.args.url.includes("/git/matching-refs/heads/"+compact.branch+"?read_nonce=")) &&
    afterCreate.every(call=>call.name!=="fetch_file"||![namedClaim,compact.branch].includes(call.args.ref)),
    "newly created claim survives cached branch-name 404 only with immutable receipt and positive fresh ref readback");
  assert(compactReserved.steps === 11 && compactReserved.result.transportPreflight.branch===namedClaim &&
    !compact.mock.branches.has(preflightBranch), "compact reservation uses eleven bounded cells and its own create-only preparation and claim");
  assert(compactReserved.result.status === "reserved" && compact.mock.calls.some(call =>
    call.name === "fetch" && call.args.url.endsWith("/git/trees/" + nextMainTree + "?recursive=1")) &&
    compact.mock.calls.at(-1).args.url.endsWith("/actions/workflows/free-cpu-scenes.yml"),
    "claim final rechecks the changed main tree and live workflow within its callback budget");
  assert(compactReserved.result.status === "reserved" && !compact.mock.branches.has(compact.branch),
    "compact reservation tests synthetic transport without saving an article candidate");
  await failure(() => compactCall(compact, "reserveExternalGenerationStep", compactReservationOptions(compact),
    compactReserved.checkpoint), "compact final-claim replay cannot regain generation permission");

  const duplicateCalls = compact.mock.calls.length, duplicateReads = compact.stepCounters.reads;
  const duplicate = await failure(() => compactCall(compact, "reserveExternalGenerationStep", compactReservationOptions(compact)),
    "fresh compact reservation detects the existing claim in its first step");
  const duplicateLookups = compact.mock.calls.slice(duplicateCalls);
  assert(duplicate.stage === "bounded_lookup" && duplicate.message.includes("already reserved") &&
    duplicateReads === compact.stepCounters.reads && duplicateLookups.length === 3 &&
    duplicateLookups.every(call => call.name === "fetch_file") &&
    duplicateLookups[1].args.ref === claimBranchPrefix + compact.plan.identity,
    "an uncertain generation is recovery-only with no second byte probe, shared branch change, or generation");
  const stale=await compactContext("resume-retained-probe");
  const probeOptions=gateOptions(stale,stale.stepCounters), reserveMethod="reserveExternalGenerationStep";
  const alt={...article,slug:"second-independent-article",title:"別の記事の写真",scene_prompt:"A different article's own synthetic probe."};
  const secondSha=runtime.sha256(runtime.utf8(JSON.stringify(Object.fromEntries(
    Object.keys(fingerprintFields).map(k=>[k,alt[k]])))));
  const concurrent=await compactContext("two-articles", {protectedRaw:{"content/articles.json":JSON.stringify([article,alt])}});
  const plans=[concurrent.plan,await concurrent.service.prepare({...concurrent.args,slug:alt.slug,articleSha256:secondSha,
    logicalRunId:"second-independent-run",prompt:alt.scene_prompt})];
  const firstCalls=concurrent.mock.calls.length;
  const claims=await Promise.all(plans.map(async plan=>{
    let checkpoint;
    for(let n=0;n<12;n++){
      const service=stageAPI.create({repository,github:concurrent.mock.github,runtime:concurrent.measuredRuntime});
      const result=await service.reserveExternalGenerationStep(plan,compactInput(concurrent,compactReservationOptions(concurrent)),checkpoint);
      if(result.status==="reserved")return result;
      demand(result.status==="pending","parallel article must progress toward its own reservation");
      checkpoint=restored(result.checkpoint);
    }
    throw Error("Parallel article exceeded its fixture step bound");
  }));
  const work=concurrent.mock.calls.slice(firstCalls);
  assert(!work.some(({args})=>args.ref===preflightBranch||args.branch_name===preflightBranch||args.url?.includes(preflightBranch)) &&
    concurrent.mock.branches.size===4 && plans.every(p=>concurrent.mock.branches.has(readyBranch(p))) && new Set(claims.map(r=>r.transportPreflight.commit_sha)).size===2 &&
    claims.every(({plan,generationClaim:claim,transportPreflight:proof})=>{
      const receipt=JSON.parse(concurrent.mock.readText(claim.branch,proof.receipt_path));
      return claim.branch===claimBranchPrefix+plan.identity && proof.branch===claim.branch && receipt.candidate_identity===plan.identity &&
        receipt.logical_run_id===plan.logicalRunId && receipt.source.sha256===proof.source_sha256;
    }), "two articles reserve concurrently, each with its own immutable PNG proof and no shared ref reads or writes");
  const oldLookup=await compactCall(stale,reserveMethod,compactReservationOptions(stale));
  const historicHead="f".repeat(40);
  const early=historicalCheckpoint({...oldLookup.checkpoint,probeSource:stale.probeRef,previousSha:historicHead});
  const earlyWrites=stale.mock.writes().length, earlyReads=stale.stepCounters.reads;
  await failure(()=>compactCall(stale,reserveMethod,{...compactReservationOptions(stale),probeSource:"/some-other.png"},early),
    "old capture without proof refuses another source path");
  await failure(()=>compactCall(stale,reserveMethod,{...compactReservationOptions(stale),expectedProbeSha256:"f".repeat(64)},early),
    "the old shared head cannot turn mismatching real bytes into a completed capture");
  const fixed=await compactCall(stale,reserveMethod,compactReservationOptions(stale),early);
  assert(stale.mock.writes().length===earlyWrites && stale.stepCounters.reads===earlyReads+2 && fixed.phase==="preflight_blobs" &&
    fixed.checkpoint.proof.branch===claimBranchPrefix+stale.plan.identity && !("previousSha" in fixed.checkpoint) &&
    !fixed.checkpoint.claim, "legacy capture without a proof re-reads the real source and resumes read-only into the article's own probe");
  const prior=await stale.service.prepare({...stale.args,logicalRunId:"prior-shared-probe"});
  const originalProof=await stale.service.checkTransport(prior,probeOptions);
  const createCommit=stale.mock.github.create_commit;
  const legacyShared=await sharedCompactCheckpoint(stale);
  stale.mock.github.create_commit=async ()=>{throw Error("Interrupted before probe commit");};
  const interrupted=await failure(()=>compactDrive(stale,reserveMethod,compactReservationOptions(stale),legacyShared),
    "interrupted compact preflight retains the exact tree before publishing");
  stale.mock.github.create_commit=createCommit;
  const previous=interrupted.checkpoint;
  assert(previous.phase==="preflight_commit" && previous.treeSha && !previous.commitSha &&
    previous.previousSha===originalProof.commit_sha, "retained tree precedes its commit");
  const newer=await stale.service.prepare({...stale.args,logicalRunId:"newer-shared-probe"});
  const newerProof=await stale.service.checkTransport(newer,probeOptions);
  const readsBefore=stale.stepCounters.reads, writesBefore=stale.mock.writes().length;
  const selected=await compactCall(stale,reserveMethod,{},previous);
  assert(selected.phase==="preflight_recover_commit" && selected.mutations===0 &&
    selected.checkpoint.previousSha===previous.previousSha && selected.checkpoint.treeSha===previous.treeSha,
    "a stale shared head selects a read-only recovery without rebasing the probe");
  const immutable=await compactCall(stale,reserveMethod,{},selected.checkpoint);
  const fetchFile=stale.mock.github.fetch_file;
  stale.mock.github.fetch_file=async args=>{
    const result=await fetchFile(args);
    if(args.path===preflightPrefix+"probe.jpg" && args.ref===immutable.checkpoint.commitSha)
      result.structuredContent.sha="0".repeat(40);
    return result;
  };
  const wrongBlob=await failure(()=>compactCall(stale,reserveMethod,{},immutable.checkpoint),
    "different Git blob id blocks recovery even with identical returned JPEG bytes");
  assert(!stale.mock.branches.has(claimBranchPrefix+stale.plan.identity),"no claim exists after a failed retained probe readback");
  stale.mock.github.fetch_file=fetchFile;
  const verified=await compactCall(stale,reserveMethod,{},wrongBlob.checkpoint);
  const createTree=stale.mock.github.create_tree;
  stale.mock.github.create_tree=async ()=>{throw Error("Claim tree unavailable");};
  const partialClaim=await failure(()=>compactCall(stale,reserveMethod,{},verified.checkpoint),"claim tree failure preserves its confirmed receipt blob");
  stale.mock.github.create_tree=createTree;
  const recovery=await compactDrive(stale,reserveMethod,{},partialClaim.checkpoint), reservation=recovery.result;
  const recoveryWrites=stale.mock.writes().slice(writesBefore);
  const claimName=claimBranchPrefix+stale.plan.identity;
  assert(reservation.status==="reserved" && reservation.transportPreflight.branch===claimName &&
    stale.mock.branches.get(preflightBranch)===newerProof.commit_sha &&
    recoveryWrites.filter(item=>item.name==="create_blob").length===1 &&
    recoveryWrites.filter(item=>item.name==="create_branch").length===1 &&
    recoveryWrites.every(item=>item.name!=="update_ref" && (!item.args.branch_name||item.args.branch_name===claimName)) &&
    stale.stepCounters.reads===readsBefore && stale.stepCounters.generated===0,
    "recovery reuses all three saved blobs and publishes only the create-only claim, preserving the newer shared probe");
  const proof=reservation.transportPreflight, claim=reservation.generationClaim;
  assert(recoveryWrites.some(item=>item.name==="create_commit" && item.args.tree_sha===previous.treeSha &&
    item.args.parent_sha===previous.previousSha) && recoveryWrites.some(item=>item.name==="create_commit" &&
    item.args.parent_sha===proof.commit_sha) && stale.mock.readText(claim.branch,proof.receipt_path)===previous.files[2].content,
    "claim anchors the unchanged original probe tree and its read-back receipt");
  await failure(()=>compactCall(stale,reserveMethod,{},previous),"stale checkpoint cannot obtain another permission after its own claim exists");
  const observed=new Date().toISOString();
  const imageInput={compact:true,transportPreflight:proof,generationClaim:claim,observedAt:observed,
    originalSourceRef:stale.originalRef};
  const staging=await compactCall(stale,"stageReservedStep",imageInput);
  const goodFetch=stale.mock.github.fetch;
  stale.mock.github.fetch=async args=>{
    const result=await goodFetch(args);
    if(args.url.endsWith("/git/commits/"+claim.commit_sha))
      result.structuredContent.content=JSON.stringify({sha:claim.commit_sha,parents:[{sha:newerProof.commit_sha}]});
    return result;
  };
  await failure(()=>compactCall(stale,"stageReservedStep",{},staging.checkpoint),
    "staging rejects a recovered receipt pinned to another probe parent");
  stale.mock.github.fetch=goodFetch;
  const staged=await compactCall(stale,"stageReservedStep",{},staging.checkpoint);
  assert(staged.phase==="candidate_lookup","staging accepts the verified claim with its own immutable probe parent");
  const interleaved=await compactContext("preflight-readback-after-advance");
  let shared={checkpoint:await sharedCompactCheckpoint(interleaved)};
  do{
    shared=await compactCall(interleaved,reserveMethod,compactReservationOptions(interleaved),shared?.checkpoint);
  }while(shared.phase!=="preflight_verify_branch");
  const otherPlan=await interleaved.service.prepare({...interleaved.args,logicalRunId:"interleaved-probe"});
  const otherProof=await interleaved.service.checkTransport(otherPlan,gateOptions(interleaved,interleaved.stepCounters));
  const afterAdvance=await compactCall(interleaved,reserveMethod,{},shared.checkpoint);
  assert(afterAdvance.phase==="preflight_verify_commit" && afterAdvance.checkpoint.verifyIndex===0 &&
    afterAdvance.checkpoint.commitSha===shared.checkpoint.commitSha && afterAdvance.mutations===0 &&
    interleaved.mock.branches.get(preflightBranch)===otherProof.commit_sha,
    "a competing publication during named-ref readback restarts all checks on the original immutable probe without writes");
  const interruptedRead = await compactContext("resume-partial-preflight");
  const readOptions = compactReservationOptions(interruptedRead);
  const readFile = interruptedRead.mock.github.fetch_file;
  let corruptReceipt, preflightCheckpoint=await sharedCompactCheckpoint(interruptedRead);
  interruptedRead.mock.github.fetch_file = async args => {
    const response = await readFile(args);
    if (corruptReceipt && args.path === preflightPrefix + "receipt.json" && response.structuredContent.content)
      response.structuredContent.content += "changed";
    return response;
  };
  for (const phase of ["preflight_verify_commit", "preflight_verify_branch"]) {
    corruptReceipt = true;
    const error = await failure(() => compactDrive(interruptedRead, "reserveExternalGenerationStep",
      readOptions, preflightCheckpoint), phase + " rejects changed bytes midway through readback");
    assert(error.message.includes("readback mismatch") && error.checkpoint.phase === phase &&
      error.checkpoint.verifyIndex === 2 && !interruptedRead.mock.branches.has(claimBranchPrefix + interruptedRead.plan.identity),
      phase + " retains the same two-file checkpoint used by earlier reservations before granting a claim");
    corruptReceipt = false;
    const resumed = await compactCall(interruptedRead, "reserveExternalGenerationStep", readOptions, error.checkpoint);
    preflightCheckpoint = resumed.checkpoint;
  }
  const recoveredPreflight = await compactDrive(interruptedRead, "reserveExternalGenerationStep", readOptions, preflightCheckpoint);
  assert(recoveredPreflight.result.status === "reserved" && interruptedRead.stepCounters.generated === 0,
    "resumed preflight readbacks reach the guarded claim without generating");

  const compactFirstTime = new Date().toISOString();
  const compactStageInput = {compact: true, originalSourceRef: compact.originalRef,
    imageGenResult: {image_url: "data:image/png;base64," + runtime.toBase64(fourMiBPng)}, observedAt: compactFirstTime,
    transportPreflight: compactReserved.result.transportPreflight, generationClaim: compactReserved.result.generationClaim};
  const compactFirst = await compactCall(compact, "stageReservedStep", compactStageInput);
  const realReader = compact.readerReply, receiver = receiverReply(pngBytes, compact.originalRef);
  const writesBeforeCapture = compact.mock.writes().length;
  for (const [label, reply, message] of [
    ["bare data URL", receiver.structuredContent.image_url, "full read_candidate_png response"],
    ["metadata summary", {content:receiver.content}, "full read_candidate_png response"],
    ["ambiguous envelopes", {result:receiver, structuredContent:receiver.structuredContent}, "Ambiguous PNG"],
    ["outer error", {error:"private value", result:receiver}, "error or truncated"],
    ["tool error", {result:{...receiver, isError:true}}, "error or truncated"],
    ["inner error", {structuredContent:{...receiver.structuredContent, error_code:"ERROR"}}, "error or truncated"],
    ["truncated result", {result:{...receiver, truncated:true}}, "error or truncated"],
    ["missing metadata", {structuredContent:{image_url:receiver.structuredContent.image_url}}, "Invalid read_candidate_png"],
    ["wrong MIME", {...receiver.structuredContent, mime_type:"image/jpeg"}, "Invalid read_candidate_png"],
    ["wrong size", {...receiver.structuredContent, bytes:1}, "Invalid read_candidate_png"],
    ["oversize dimension", {...receiver.structuredContent, width:8193}, "Invalid read_candidate_png"],
    ["wrong SHA", {...receiver.structuredContent, sha256:"0".repeat(64)}, "transfer size or SHA mismatch"],
    ["wrong dimensions", {...receiver.structuredContent, height:17}, "transfer dimensions mismatch"],
  ]) {
    compact.readerReply = () => reply;
    const error = await failure(() => compactCall(compact, "stageReservedStep", {}, compactFirst.checkpoint),
      "compact save rejects " + label);
    assert(error.message.includes(message) && !error.message.includes(pngBase64) &&
      error.checkpoint.phase === "reservation_verify" && compact.mock.writes().length === writesBeforeCapture,
      label + " keeps the original checkpoint and stops before writes without printing bytes");
  }
  compact.readerReply = realReader;
  const compactCaptured = await compactCall(compact, "stageReservedStep", {compact: true, originalSourceRef: compact.originalRef},
    compactFirst.checkpoint);
  assert(compactCaptured.status === "pending" && !!compactCaptured.checkpoint.sourceSha,
    "compact stage pins the original PNG hash before candidate writes");
  for (const [label, metadata] of [
    ["original reference", {compact: true, originalSourceRef: compact.originalRef + "-changed"}],
    ["first observation time", {compact: true, originalSourceRef: compact.originalRef,
      observedAt: new Date(Date.parse(compactFirstTime) + 1000).toISOString()}]
  ]) {
    const calls = compact.mock.calls.length, reads = compact.stepCounters.reads;
    await failure(() => compactCall(compact, "stageReservedStep", metadata, compactCaptured.checkpoint),
      "compact retry rejects a changed " + label);
    assert(compact.mock.calls.length === calls && compact.stepCounters.reads === reads,
      "changed compact " + label + " is rejected before connector or original-file reads");
  }
  const beforeChangedCompactSource = compact.mock.writes().length;
  compact.originalBytes = pngBytes;
  await failure(() => compactDrive(compact, "stageReservedStep", {}, compactCaptured.checkpoint),
    "compact rehydration rejects changed original PNG bytes");
  assert(compact.mock.writes().length === beforeChangedCompactSource, "changed compact original SHA is rejected before writes");
  compact.originalBytes = fourMiBPng;
  const originalCompactRuntime = compact.measuredRuntime;
  compact.measuredRuntime = {...boundedRuntime, convert(input) {
    const converted = boundedRuntime.convert(input), bytes = converted.bytes.slice();bytes[bytes.length - 1] ^= 1;
    return {...converted, bytes, base64: runtime.toBase64(bytes), sha256: runtime.sha256(bytes)};
  }};
  await failure(() => compactDrive(compact, "stageReservedStep", {}, compactCaptured.checkpoint),
    "compact rehydration rejects a JPEG differing from its pinned conversion SHA");
  assert(compact.mock.writes().length === beforeChangedCompactSource, "changed compact JPEG correspondence is rejected before writes");
  compact.measuredRuntime = originalCompactRuntime;
  const compactSaved = (await compactDrive(compact, "stageReservedStep", {}, compactCaptured.checkpoint)).result;
  const compactParts = compactSaved.receipt.source.parts.map(part => compact.mock.resolve(compact.branch).get(part.path).bytes);
  assert(compactSaved.status === "saved" && compactSaved.receipt.source.parts.length === 8 &&
    equalBytes(concat.apply(null, compactParts), fourMiBPng) && compactSaved.receipt.generation.observed_at === compactFirstTime,
    "compact cold JSON resumes preserve exactly 4 MiB of original PNG and its first time across eight parts");
  assert(compact.refsRead.includes(compact.probeRef) && compact.refsRead.includes(compact.originalRef) &&
    compact.stepCounters.generated === 0, "compact resumes reread provided file references without generating or cross-cell bytes");
  for (const [method, maximum] of Object.entries(compact.compactMax))
    assert(maximum > 0 && maximum <= 50 * 1024, "compact " + method + " checkpoint maximum: " + maximum + " bytes");
  protectedUnchanged(compact, "compact four-MiB stage");
  const immutableService = stageAPI.create({runtime: compact.measuredRuntime, github: compact.mock.github, repository});
  const immutableImages = await immutableService.load(compact.plan, compactSaved.commitSha);
  assert(immutableImages.receipt_sha256 === compactSaved.receipt_sha256 &&
    runtime.sha256(runtime.fromBase64(immutableImages.sourcePngDataUrl)) === runtime.sha256(fourMiBPng),
    "separate visual loading reads the verified immutable candidate commit and exact original bytes");
  const beforeInvalidLoad = compact.mock.calls.length;
  await failure(() => immutableService.load(compact.plan, "https://untrusted.invalid/image"),
    "immutable visual loader rejects a URL as a candidate ref");
  assert(compact.mock.calls.length === beforeInvalidLoad, "invalid visual ref is rejected before connector calls");
  const writesBeforeCompactCap = compact.mock.writes().length;
  compact.originalBytes = concat(fourMiBPng, new Uint8Array([0]));
  await failure(() => compactDrive(compact, "stageReservedStep", {...compactStageInput,
    imageGenResult: {image_url: "data:image/png;base64," + runtime.toBase64(compact.originalBytes)}}),
  "compact original PNG larger than 4 MiB is rejected");
  assert(compact.mock.writes().length === writesBeforeCompactCap, "compact source cap rejects before writes even with a saved identity");
  const readExisting=()=>compactCall(compact,"reserveExternalGenerationStep",compactReservationOptions(compact));
  const savedCheck=(await readExisting()).checkpoint;
  const savedTree=compact.mock.resolve(compact.branch), savedJpeg=savedTree.get(prefix+"candidate.jpg");
  savedTree.set(prefix+"candidate.jpg",{...savedJpeg,bytes:Uint8Array.of(0)});
  await failure(()=>compactCall(compact,"reserveExternalGenerationStep",{},savedCheck),"compact JPEG readback detects corrupt bytes before saving a witness");
  savedTree.set(prefix+"candidate.jpg",savedJpeg);
  const sourceCheck=(await compactCall(compact,"reserveExternalGenerationStep",{},savedCheck)).checkpoint;
  const firstPart=compactSaved.receipt.source.parts[0],goodPart=savedTree.get(firstPart.path);
  savedTree.set(firstPart.path,{...goodPart,bytes:Uint8Array.of(0)});
  await failure(()=>compactCall(compact,"reserveExternalGenerationStep",{},sourceCheck),"split readback verifies each immutable source after the JPEG");
  savedTree.set(firstPart.path,goodPart);

  for(const outcome of ["present", "during", "ambiguous", "truncated", "malformed", "unknown"]) {
    const ctx=await compactContext("late-candidate-"+outcome);
    const method="reserveExternalGenerationStep", options=compactReservationOptions(ctx);
    let checkpoint;
    do {checkpoint=(await compactCall(ctx,method,options,checkpoint)).checkpoint;}
    while (checkpoint.phase!=="claim_final");
    if(outcome==="present"||outcome==="during"){
      const saved=await ctx.service.stage(ctx.plan,ctx.input);
      if(outcome==="during"){
        ctx.mock.branches.delete(ctx.branch);
        const create=ctx.mock.github.create_branch;
        ctx.mock.github.create_branch=async args=>{
          const response=await create(args);
          if(args.branch_name===claimBranchPrefix+ctx.plan.identity)ctx.mock.branches.set(ctx.branch,saved.commitSha);
          return response;
        };
      }
      const result=await compactCall(ctx,method,options,checkpoint);
      assert(result.status==="pending" && result.phase==="saved_readback" &&
        result.checkpoint.saved.commitSha===saved.commitSha &&
        ctx.mock.branches.has(claimBranchPrefix+ctx.plan.identity)===(outcome==="during"),
        "a candidate published before or during the claim is recovered at its exact SHA instead of granting generation");
    }else{
      const original=ctx.mock.github.fetch;
      ctx.mock.github.fetch=async args=>{
        if (!args.url.includes("/git/matching-refs/"))return original(args);
        if(outcome==="unknown")throw {};
        const ref={ref:"refs/heads/"+ctx.branch+"-other",object:{type:"commit",sha:baseCommitSha}};
        const content=JSON.stringify(outcome==="ambiguous"?[ref]:outcome==="malformed"?{}:[]);
        return {structuredContent:{content,truncated:outcome==="truncated"}};
      };
      const error=await failure(()=>compactCall(ctx,method,options,checkpoint),"uncertain final candidate ref search: "+outcome);
      assert(error.stage==="bounded_claim_final" && error.message.includes("check the candidate ref") &&
        !ctx.mock.branches.has(claimBranchPrefix+ctx.plan.identity) && ctx.mock.branches.has(readyBranch(ctx.plan)),"uncertain candidate lookup preserves a recoverable preparation");
    }
  }
  const recoverable=await compactContext("lost-preparation");
  const preparation=readyBranch(recoverable.plan), started=claimBranchPrefix+recoverable.plan.identity;
  const method="reserveExternalGenerationStep", options=()=>compactReservationOptions(recoverable);
  const issue=()=>compactDrive(recoverable,method,options());
  const createReady=recoverable.mock.github.create_branch;
  recoverable.mock.github.create_branch=async args=>{
    const reply=await createReady(args);
    if(args.branch_name===preparation)throw Error("lost preparation response");
    return reply;
  };
  const lostReady=await failure(issue,"a lost preparation response issues no permission");
  assert(lostReady.stage==="bounded_ready_publish" && recoverable.mock.branches.has(preparation)
    && !recoverable.mock.branches.has(started),"the unconsumed reservation survives on its own ref");
  recoverable.mock.github.create_branch=createReady;
  const preparedSha=recoverable.mock.branches.get(preparation),startWrites=recoverable.mock.writes().length;
  const recovered=(await compactCall(recoverable,method,options())).checkpoint;
  assert(recovered.phase==="ready_transport" && recovered.claim.commit_sha===preparedSha,"a fresh executor finds the exact prepared commit");
  const differentBase=await failure(()=>recoverable.service.reserveExternalGenerationStep(
    {...recoverable.plan,baseCommitSha:"e".repeat(40)},compactInput(recoverable,options())),
    "a newly pinned main cannot replace the original plan with the same identity");
  assert(differentBase.message.includes(recoverable.plan.baseCommitSha),"recovery returns the original article commit to its owner");
  const oldPath=recoverable.probeRef;
  recoverable.probeRef="/synthetic-existing/next-run-fixture.png";
  const resume=()=>compactCall(recoverable,method,options(),recovered);
  const originalProbeReply=recoverable.readerReply;
  recoverable.readerReply=()=>({image_url:"data:image/png;base64,"+runtime.toBase64(fourMiBPng)});
  await failure(resume,"a different fixture result cannot satisfy the retained PNG/JPEG hashes");
  recoverable.readerReply=originalProbeReply;
  await failure(()=>compactCall(recoverable,method,{...options(),route:"other adapter"},recovered),
    "a different adapter cannot reuse the prepared transport");
  recoverable.mock.cloud.workflow.state="disabled_manually";
  const beforeReads=recoverable.stepCounters.reads;
  await failure(resume,"a stopped workflow cannot rerun the preparation transfer");
  assert(beforeReads===recoverable.stepCounters.reads,"the live stop check precedes the file read");
  recoverable.mock.cloud.workflow.state="active";
  const readyVerify=(await resume()).checkpoint;
  assert(readyVerify.phase==="ready_verify" && recoverable.refsRead.at(-1)===recoverable.probeRef &&
    JSON.parse(recoverable.mock.readText(preparedSha,readyVerify.proof.receipt_path)).probe_source_ref===oldPath,
    "a new temporary path to the same verified probe works without relabeling the immutable receipt");
  const beforeStart=(await compactCall(recoverable,method,options(),readyVerify)).checkpoint;
  assert(beforeStart.phase==="claim_final" && recoverable.mock.writes().length===startWrites,
    "prepared recovery revalidates its protected data with no new uploads");
  recoverable.mock.branches.set(preparation,baseCommitSha);
  await failure(()=>compactCall(recoverable,method,options(),beforeStart),"a changed ready SHA blocks activation");
  recoverable.mock.branches.set(preparation,preparedSha);
  assert(!recoverable.mock.branches.has(started),"a changed ready SHA leaves the exclusive start unconsumed");
  const finalReader=()=>stageAPI.create({runtime:recoverable.measuredRuntime,github:recoverable.mock.github,repository})
    .reserveExternalGenerationStep(recoverable.plan,compactInput(recoverable,options()),restored(beforeStart));
  const raced=await Promise.allSettled([finalReader(),finalReader()]);
  assert(raced.filter(v=>v.status==="fulfilled"&&v.value.status==="reserved").length===1
    && raced.filter(v=>v.status==="rejected").length===1 && recoverable.mock.branches.get(started)===preparedSha,
    "two executors racing the same prepared plan obtain exactly one confirmed start");
  await failure(issue,"a fresh executor seeing the consumed preparation remains recovery-only");
  const stopOnClaim=await compactContext("compact-stop-after-claim");
  const stopCreate=stopOnClaim.mock.github.create_branch;
  stopOnClaim.mock.github.create_branch=async args=>{
    const response=await stopCreate(args);
    if(args.branch_name.startsWith(claimBranchPrefix))stopOnClaim.mock.cloud.workflow.state="disabled_manually";
    return response;
  };
  const stoppedCompactClaim=await failure(()=>compactDrive(stopOnClaim,"reserveExternalGenerationStep",compactReservationOptions(stopOnClaim)),
    "a stop after claim creation blocks the final generation grant");
  assert(stoppedCompactClaim.stage==="bounded_claim_final"&&stopOnClaim.mock.branches.has(claimBranchPrefix+stopOnClaim.plan.identity),
    "the stopped claim remains available for recovery without a new permit");
  stopOnClaim.mock.cloud.workflow.state="active";
  await failure(()=>compactCall(stopOnClaim,"reserveExternalGenerationStep",compactReservationOptions(stopOnClaim),stoppedCompactClaim.checkpoint),
    "a resumed workflow cannot generate again from a stopped final grant");
  const compactLost = await compactContext("compact-lost-claim", {claimLostResponse: true});
  const compactLostError = await failure(() => compactDrive(compactLost, "reserveExternalGenerationStep",
    compactReservationOptions(compactLost)), "lost compact claim response cannot grant generation permission");
  assert(compactLostError.stage === "bounded_claim_final" &&
    compactLostError.message.includes("Injected lost generation-claim response"),
    "claim final preserves the connector's specific failure message with its phase and checkpoint");
  const lostReport=JSON.parse(JSON.stringify(compactLostError));
  assert(lostReport.phase==="bounded_claim_final"&&lostReport.message===compactLostError.message&&
    lostReport.checkpoint.phase==="claim_final","a serialized catch preserves the actual failure without granting ownership");
  assert(compactLost.mock.branches.has(claimBranchPrefix + compactLost.plan.identity) &&
    !compactLost.mock.branches.has(compactLost.branch), "lost compact claim stays create-only and unconfirmed");
  await failure(() => compactCall(compactLost, "reserveExternalGenerationStep", compactReservationOptions(compactLost),
    compactLostError.checkpoint), "lost compact claim checkpoint cannot be replayed into permission");

  // Match the connector's observed primitive-string Contents error narrowly.
  const thrownRefPrefix = "NOT_FOUND: Error code: NOT_FOUND; Error: GitHub API error 404: ";
  const thrownRefBody = ref => ({message: "No commit found for the ref " + ref,
    documentation_url: "https://docs.github.com/v3/repos/contents/", status: "404"});
  const thrownRefString = (ref, change) => thrownRefPrefix + JSON.stringify({...thrownRefBody(ref), ...change});
  const thrownMissing = await compactContext("thrown-exact-missing-ref"), normalizedRefs = new Set();
  const originalThrownFetch = thrownMissing.mock.github.fetch_file;
  thrownMissing.mock.github.fetch_file = async args => {
    const response = await originalThrownFetch(args), body = response.structuredContent;
    if (body?.error_code === "NOT_FOUND" && body.error_data?.message === "No commit found for the ref " + args.ref) {
      normalizedRefs.add(args.ref);throw thrownRefString(args.ref);
    }
    return response;
  };
  const thrownLookup = await compactCall(thrownMissing, "reserveExternalGenerationStep", compactReservationOptions(thrownMissing));
  assert(thrownLookup.status === "pending" && thrownLookup.phase === "capture" && thrownMissing.mock.writes().length === 0,
    "exact thrown Contents missing-ref string establishes candidate absence in bounded lookup without writes");
  const thrownReserved = await compactDrive(thrownMissing, "reserveExternalGenerationStep", {}, thrownLookup.checkpoint);
  assert(thrownReserved.result.status === "reserved" &&
    [thrownMissing.branch, claimBranchPrefix + thrownMissing.plan.identity].every(ref => normalizedRefs.has(ref)) &&
    !normalizedRefs.has(preflightBranch) &&
    thrownMissing.stepCounters.generated === 0 && !thrownMissing.mock.branches.has(thrownMissing.branch),
    "exact thrown candidate and claim misses support bounded reservation without querying the shared probe");

  for (const [label, makeThrown] of [
    ["another ref", ref => thrownRefString(ref + "-other")],
    ["missing file", ref => thrownRefString(ref, {message: "Not Found"})],
    ["authentication failure", () => 'UNAUTHORIZED: Error code: UNAUTHORIZED; Error: GitHub API error 401: {"message":"Bad credentials","status":"401"}'],
    ["rate limit", () => 'RATE_LIMITED: Error code: RATE_LIMITED; Error: GitHub API error 403: {"message":"API rate limit exceeded","status":"403"}'],
    ["network failure", () => "TypeError: fetch failed"],
    ["malformed JSON", ref => thrownRefPrefix + JSON.stringify(thrownRefBody(ref)).slice(0, -1)],
    ["wrong status", ref => thrownRefString(ref, {status: "403"})],
    ["numeric status", ref => thrownRefString(ref, {status: 404})],
    ["wrong documentation URL", ref => thrownRefString(ref, {documentation_url: "https://docs.github.com/rest/repos/contents"})],
    ["unexpected JSON key", ref => thrownRefString(ref, {retryable: true})],
    ["missing JSON key", ref => {
      const body = thrownRefBody(ref);delete body.documentation_url;return thrownRefPrefix + JSON.stringify(body);
    }],
    ["wrong prefix", ref => "NOT_FOUND: " + JSON.stringify(thrownRefBody(ref))],
    ["trailing response text", ref => thrownRefString(ref) + " trailing"],
    ["Error object instead of primitive string", ref => Error(thrownRefString(ref))]
  ]) {
    const context = await compactContext("thrown-reject-" + label), fetchFile = context.mock.github.fetch_file;
    const thrown = makeThrown(context.plan.branch);
    context.mock.github.fetch_file = async args => { await fetchFile(args);throw thrown; };
    const error = await failure(() => compactCall(context, "reserveExternalGenerationStep", compactReservationOptions(context)),
      "bounded lookup rejects thrown " + label);
    assert(error.message === (thrown instanceof Error ? thrown.message : thrown) && context.mock.writes().length === 0 &&
      context.stepCounters.generated === 0, "unrecognized thrown " + label + " retains the original failure and cannot authorize writes");
  }
  const wrongCallback = await compactContext("thrown-other-callback"), originalCloudFetch = wrongCallback.mock.github.fetch;
  const otherCallbackError = thrownRefString(wrongCallback.plan.branch);
  wrongCallback.mock.github.fetch = async args => { await originalCloudFetch(args);throw otherCallbackError; };
  const wrongCallbackService = stageAPI.create({runtime: wrongCallback.measuredRuntime, github: wrongCallback.mock.github, repository});
  const otherError = await failure(() => wrongCallbackService.cloudStatus(),
    "an identical thrown string from a non-Contents callback is not normalized as missing-ref evidence");
  assert(otherError.message.includes(otherCallbackError) && wrongCallback.mock.writes().length === 0,
    "non-fetch_file thrown errors preserve their original message and fail before writes");

  return {passed: checks.length, checks};
};
if (typeof module !== "undefined" && module.exports) module.exports = NativeImageStageTests;
