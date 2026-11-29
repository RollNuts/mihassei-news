/* One authenticated PR creation for a reviewed branch prepared by trusted Actions.
 * Load alongside NativeImageStage in a plain GPT code-mode cell. */
var VerifiedPhotoPR = (function () {
  "use strict";
  const repo = "RollNuts/mihassei-news", api = "https://api.github.com/repos/" + repo;
  const web = "https://github.com/" + repo, workflow = ".github/workflows/verify-public-photos.yml";
  const checkName = "Reviewed photo branch", sha = /^[a-f0-9]{40}$/, hash = /^[a-f0-9]{64}$/;
  const login = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, runName = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,199}$/;
  const positive = n => Number.isSafeInteger(n) && n > 0;
  function require(ok, message) { if (!ok) throw Error(message); }
  function matches(pattern, value) {
    return typeof value === "string" && !/[\r\n]/.test(value) && pattern.test(value);
  }
  function unpack(reply) {
    let v = reply;
    while (v && typeof v === "object") {
      require(!v.error && !v.isError && !v.error_code && !v.truncated && !v.content_truncated, "Incomplete GitHub response");
      if (v.structuredContent) v = v.structuredContent;
      else if (v.result) v = v.result;
      else if (typeof v.content === "string") v = JSON.parse(v.content);
      else return v;
    }
    throw Error("Unexpected GitHub response");
  }

  // SHA-256 of a GitHub PR's original UTF-8 body. Plain CodeMode lacks
  // WebCrypto, TextEncoder and Node, so this verification needs no extra fetch.
  function bodyDigest(text) {
    const bytes = unescape(encodeURIComponent(text)), length = bytes.length;
    const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
    for (let i = 0; i < length; i++) padded[i] = bytes.charCodeAt(i);
    padded[length] = 128;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 4, length * 8);
    const state = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const k = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    const rotate = (x, n) => x >>> n | x << (32 - n);
    const words = new Uint32Array(64);
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + 4 * i);
      for (let i = 16; i < 64; i++) {
        const x = words[i-15], y = words[i-2];
        words[i] = words[i-16] + (rotate(x,7) ^ rotate(x,18) ^ x >>> 3)
          + words[i-7] + (rotate(y,17) ^ rotate(y,19) ^ y >>> 10);
      }
      let [a,b,c,d,e,f,g,h] = state;
      for (let i = 0; i < 64; i++) {
        const t1 = h + (rotate(e,6) ^ rotate(e,11) ^ rotate(e,25)) + (e & f ^ ~e & g) + k[i] + words[i];
        const t2 = (rotate(a,2) ^ rotate(a,13) ^ rotate(a,22)) + (a & b ^ a & c ^ b & c);
        h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
      }
      [a,b,c,d,e,f,g,h].forEach((v,i) => { state[i] = (state[i]+v) >>> 0; });
    }
    return state.map(n => n.toString(16).padStart(8,"0")).join("");
  }
  function approval(body) {
    const blocks = [...body.matchAll(/^<!-- publication-finalize[ \t]*\r?\n([\s\S]+?)\r?\n-->\r?$/gm)];
    require(blocks.length === 1, "Expected one publication approval");
    const a = JSON.parse(blocks[0][1]);
    require(a.version === 1 && a.kind === "news" && a.merge_after_ci === true && a.first_read === "passed"
      && matches(sha, a.approved_head) && matches(login, a.authorized_by) && matches(runName, a.author_run)
      && matches(runName, a.reviewer_run) && a.reviewer_run !== a.author_run, "Invalid article approval");
    return a;
  }
  async function openVerifiedPhotoPR({github, stager, sourcePr, slug, articleSha256}) {
    require(positive(sourcePr) && matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, slug) && matches(hash, articleSha256),
      "Expected a pinned existing photo handoff");
    const get = async (path, absentRef) => {
      const nonce = Date.now().toString(36) + Math.random().toString(36).slice(2);
      const reply = await github.fetch({url:api + path + (path.includes("?") ? "&" : "?") + "read_nonce=" + nonce});
      const missing = reply?.structuredContent;
      if (absentRef && reply?.isError && missing?.error_code === "INVALID_ARGUMENT"
          && missing.error_data?.message === "No commit found for SHA: " + absentRef
          && String(missing.error_data.status) === "422") return null;
      return unpack(reply);
    };
    const branch = "photo-recovery/" + slug + "-" + articleSha256.slice(0,12);
    const source = await get("/pulls/" + sourcePr);
    require(source.number === sourcePr && source.state === "closed" && source.merged === true
      && source.head?.repo?.full_name === repo && source.base?.repo?.full_name === repo && source.base.ref === "main"
      && ["OWNER","MEMBER","COLLABORATOR"].includes(source.author_association) && typeof source.body === "string"
      && source.body.split(/\r?\n/).filter(l => l === "<!-- reviewed-photo-ready -->").length === 1
      && /^<!-- photo-recovery(?::[1-9]\d*)? -->\r?$/m.test(source.body), "Source photo handoff is missing or withdrawn");
    const original = approval(source.body);
    require(original.approved_head === source.head.sha && original.article_sha256?.[slug] === articleSha256,
      "Article source has another head or fingerprint");
    const records = [...source.body.matchAll(/^```json[ \t]*\r?\n([\s\S]+?)\r?\n```[ \t]*\r?$/gm)]
      .map(m => JSON.parse(m[1])).filter(r => r?.review || r?.candidate?.commit_sha && r.plan);
    require(records.length === 1, "Expected one stored photo decision");
    const {candidate, plan, review} = records[0];
    require(plan?.repository === repo && plan.slug === slug && plan.articleSha256 === articleSha256
      && candidate?.branch === plan.branch && matches(sha, candidate.commit_sha) && matches(hash, candidate.jpeg_sha256)
      && review?.decision === "accepted" && review.article_sha256 === articleSha256 && review.image_sha256 === candidate.jpeg_sha256,
      "Decision and candidate disagree");
    const marker = "<!-- recovered-photo-source:" + sourcePr + ":" + candidate.commit_sha + " -->";
    async function existing(expectedHead, expectedUser) {
      const rows = await get("/pulls?state=all&base=main&head=" + encodeURIComponent("RollNuts:" + branch) + "&per_page=2");
      require(Array.isArray(rows) && rows.length <= 1, "Ambiguous photo PR");
      if (!rows.length) return null;
      const p = rows[0], a = approval(p.body || "");
      require(positive(p.number) && p.base?.ref === "main" && p.base.repo?.full_name === repo && p.head?.ref === branch
        && p.head.repo?.full_name === repo && p.head.sha === a.approved_head && (!expectedHead || p.head.sha === expectedHead)
        && a.authorized_by === p.user?.login && (!expectedUser || p.user.login === expectedUser)
        && p.body.split(/\r?\n/).includes(marker) && a.article_sha256?.[slug] === articleSha256
        && a.reviewer_run === original.reviewer_run && a.author_run === original.author_run && p.draft === false
        && (p.state === "open" || p.state === "closed" && p.merged_at), "Existing recovery PR differs from this handoff");
      return {status:p.state === "open" ? "open" : "merged", pr:p.number, head:p.head.sha, branch};
    }
    const previous = await existing();
    if (previous) return previous;
    // GitHub resolves the fully qualified ref and its checks in one GET.
    const ref = "refs/heads/" + branch, proof = bodyDigest(source.body);
    const list = await get("/commits/" + ref + "/check-runs?check_name=Reviewed%20photo%20branch&app_id=15368&filter=all&per_page=30",ref);
    if (!list) return {status:"waiting", reason:"prepared_branch_missing"};
    require(Number.isSafeInteger(list.total_count) && list.total_count >= 0 && Array.isArray(list.check_runs)
      && list.check_runs.length === list.total_count && list.total_count <= 30, "Incomplete photo preparation checks");
    if (!list.total_count) return {status:"waiting", reason:"preparation_check_missing"};
    const head = list.check_runs[0].head_sha;
    require(matches(sha, head) && list.check_runs.every(c => positive(c.id) && c.app?.id === 15368
      && c.app.slug === "github-actions" && c.head_sha === head && c.name === checkName)
      && new Set(list.check_runs.map(c => c.id)).size === list.total_count, "Invalid preparation check identities");
    const externalId = "reviewed-photo-v1:" + sourcePr + ":" + proof;
    const current = list.check_runs.filter(c => c.external_id === externalId).sort((a,b) => b.id - a.id);
    if (!current.length) return {status:"waiting",reason:"current_source_attestation_missing"};
    const c = current[0];
    if (c.status !== "completed") return {status:"waiting", reason:"preparation_check_pending"};
    require(c.conclusion === "success" && c.output?.title === "Verified reviewed photo branch", "Photo preparation check failed");
    const evidence = JSON.parse(c.output.summary);
    require(evidence.source_pr === sourcePr && evidence.source_head === source.head.sha && evidence.candidate_commit === candidate.commit_sha
      && evidence.candidate_sha256 === candidate.jpeg_sha256 && evidence.article_sha256 === articleSha256 && evidence.slug === slug
      && evidence.branch === branch && matches(sha, evidence.base_sha) && positive(evidence.jpeg_bytes) && evidence.jpeg_bytes <= 700*1024,
      "Prepared photo differs from the source");
    const id = Number(c.details_url?.slice((web + "/actions/runs/").length));
    require(positive(id) && c.details_url === web + "/actions/runs/" + id, "Unexpected verification run URL");
    const run = await get("/actions/runs/" + id);
    const sourceEvent = run.event === "pull_request_target" && run.head_sha === source.head.sha && run.head_branch === source.head.ref;
    // Merges performed by the finalizer use the existing trusted public verification
    // dispatch on main. Its attestation step still binds the exact source and branch.
    const botDispatch = run.event === "workflow_dispatch" && run.head_branch === "main"
      && run.actor?.login === "github-actions[bot]" && matches(sha, run.head_sha);
    require(run.id === id && run.repository?.full_name === repo && run.head_repository?.full_name === repo
      && run.path === workflow && (sourceEvent || botDispatch) && positive(run.run_attempt), "Untrusted preparation run");
    if (run.status !== "completed") return {status:"waiting", reason:"preparation_run_pending"};
    require(run.conclusion === "success", "Preparation run failed");
    const jobs = await get("/actions/runs/" + id + "/attempts/" + run.run_attempt + "/jobs?per_page=100");
    require(Array.isArray(jobs.jobs) && jobs.jobs.length === jobs.total_count && jobs.total_count <= 100, "Incomplete preparation jobs");
    const attest = jobs.jobs.filter(j => j.name === "prepare_reviewed_photo" && j.run_id === id && j.run_attempt === run.run_attempt
      && j.head_sha === run.head_sha && j.status === "completed" && j.conclusion === "success");
    const stepName = ["Attest reviewed photo",head,proof,evidence.base_sha,evidence.jpeg_bytes].join(" ");
    require(attest.length === 1 && attest[0].steps?.some(s => s.name === stepName
      && s.status === "completed" && s.conclusion === "success"), "Run did not attest this branch and source");
    const user = unpack(await github.get_user_login({})).login;
    require(matches(login,user), "Authenticated writer missing");
    const perm = unpack(await github.get_repo_collaborator_permission({repository_full_name:repo, username:user}));
    require(["admin","maintain","write"].includes(perm.permission), "Writer lacks repository write access");
    let verifiedMain, waitingForInventory = false;
    const guard = await stager.cloudStatus(async main => {
      require(matches(sha, main), "Invalid live main");
      if (main !== evidence.base_sha) {
        const current = await get("/commits/" + main + "/check-runs?check_name=Photograph%20completion&app_id=15368&per_page=1");
        const check = current.check_runs?.[0];
        if (current.total_count === 0 && Array.isArray(current.check_runs) && !current.check_runs.length
            || check?.head_sha === main && ["queued","in_progress"].includes(check.status)) {
          waitingForInventory = true;
          return;
        }
        require(current.check_runs?.length === 1 && check?.head_sha === main && check.name === "Photograph completion"
          && check.app?.id === 15368 && check.app.slug === "github-actions" && check.status === "completed"
          && ["success","failure"].includes(check.conclusion), "Current photograph inventory unavailable");
        const report = JSON.parse(check.output.text);
        const rows = report.photo_followup?.filter(r => r.slug === slug);
        require(report.checkout_sha === main && rows?.length === 1
          && rows[0].article_sha256 === articleSha256 && rows[0].status === "missing", "Photo or article changed on main");
      }
      verifiedMain = main;
    });
    if (waitingForInventory) return {status:"waiting", reason:"current_photograph_inventory_unavailable"};
    require(guard.state === "active" && guard.public === true && verifiedMain && guard.main_commit_sha === verifiedMain
      && guard.jpeg_cap_bytes === 1536*1024*1024 && Number.isSafeInteger(guard.jpeg_bytes) && guard.jpeg_bytes >= 0
      && guard.jpeg_bytes + evidence.jpeg_bytes <= guard.jpeg_cap_bytes, "Current main, stop state or JPEG cap changed");
    const consent = {...original, approved_head:head, authorized_by:user, article_sha256:{[slug]:articleSha256}};
    const body = [marker, "slug: " + slug, "", "元PR #" + sourcePr + " の採用済み写真を掲載します。", "",
      "<!-- publication-finalize", JSON.stringify(consent,null,2), "-->"].join("\n");
    // create_pull_request is not retried. Its response may be lost after commit.
    let failure;
    try { unpack(await github.create_pull_request({repository_full_name:repo, head:branch,base:"main",title:"採用写真を掲載 " + slug,body})); }
    catch (err) { failure = err; }
    const opened = await existing(head, failure ? undefined : user);
    if (opened) return opened;
    throw failure || Error("Created photo PR could not be read back");
  }
  return Object.freeze({openVerifiedPhotoPR});
})();
if (typeof module !== "undefined" && module.exports) module.exports = VerifiedPhotoPR;
