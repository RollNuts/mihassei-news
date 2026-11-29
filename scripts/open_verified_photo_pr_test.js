"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const {createHash} = require("node:crypto"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const repo = "RollNuts/mihassei-news", main = "1".repeat(40), head = "2".repeat(40), candidate = "3".repeat(40),
  sourceHead = "4".repeat(40), tree = "5".repeat(40), article = "a".repeat(64), image = "b".repeat(64),
  slug = "snow-story", branch = "photo-recovery/" + slug + "-" + article.slice(0,12);

function fixture() {
  const claim = {version:1,kind:"news",approved_head:sourceHead,authorized_by:"Editor",author_run:"chatgpt:original",
    reviewer_run:"chatgpt:first-read",first_read:"passed",merge_after_ci:true,article_sha256:{[slug]: article}};
  const original = {plan:{repository:repo,slug,articleSha256:article,branch:"native-image-candidate/old"},
    candidate:{branch:"native-image-candidate/old",commit_sha:candidate,jpeg_sha256:image},
    review:{article_sha256:article,image_sha256:image,decision:"accepted",note:"氷の表面を確認した。❄️"}};
  const source = {number:1093,state:"closed",merged:true,base:{ref:"main",repo:{full_name:repo}},
    head:{ref:"news/snow",sha:sourceHead,repo:{full_name:repo}},author_association:"MEMBER",
    body:["<!-- photo-recovery -->","<!-- reviewed-photo-ready -->","```json",JSON.stringify(original),"```",
      "<!-- publication-finalize",JSON.stringify(claim),"-->"].join("\r\n")};
  const proof = createHash("sha256").update(source.body).digest("hex");
  const s = {source,prs:[],refs:[{ref:"refs/heads/"+branch,object:{type:"commit",sha:head}}],
    evidence:{source_pr:1093,source_head:sourceHead,candidate_commit:candidate,candidate_sha256:image,
      article_sha256:article,slug,branch,base_sha:main,jpeg_bytes:150000},
    check:{id:19,name:"Reviewed photo branch",head_sha:head,app:{slug:"github-actions",id:15368},status:"completed",conclusion:"success",
      external_id:"reviewed-photo-v1:1093:"+proof,details_url:"https://github.com/"+repo+"/actions/runs/101",
      output:{title:"Verified reviewed photo branch"}},
    workflow:{id:101,run_attempt:2,status:"completed",conclusion:"success",repository:{full_name:repo},head_repository:{full_name:repo},
      path:".github/workflows/verify-public-photos.yml",event:"pull_request_target",head_sha:sourceHead,head_branch:"news/snow"},
    job:{name:"prepare_reviewed_photo",run_id:101,run_attempt:2,head_sha:sourceHead,status:"completed",conclusion:"success",
      steps:[{name:["Attest reviewed photo",head,proof,main,150000].join(" "),status:"completed",conclusion:"success"}]},
    active:"active",space:2000,actor:"NightDesk",permission:"write",counter:[],creates:0,missingCheck:false,main};
  const github = {
    fetch:async ({url}) => {
      const u = new URL(url), p = u.pathname.slice(("/repos/"+repo).length); s.counter.push(p);
      let result;
      if (p==="/pulls/1093") result=s.source;
      else if (p==="/pulls") { assert.equal(u.searchParams.get("head"),"RollNuts:"+branch); result=s.prs; }
      else if (p==="/commits/refs/heads/"+branch+"/check-runs") {
        assert.equal(u.searchParams.get("app_id"),"15368");
        if (!s.refs.length) return {isError:true,structuredContent:{error_code:"INVALID_ARGUMENT",
          error_data:{status:"422",message:"No commit found for SHA: refs/heads/"+branch}}};
        const runs=s.missingCheck ? [] : [...s.olderChecks || [], {...s.check,output:{...s.check.output,summary:JSON.stringify(s.evidence)}}];
        result={total_count:runs.length,check_runs:runs};
      } else if (p==="/commits/"+s.main+"/check-runs") {
        result=s.missingInventory ? {total_count:0,check_runs:[]} : {total_count:1,check_runs:[{name:"Photograph completion",head_sha:s.main,app:{id:15368,slug:"github-actions"},
          status:"completed",conclusion:"failure",output:{text:JSON.stringify({checkout_sha:s.main,
            photo_followup:s.currentRows || [{slug,article_sha256:article,status:"missing"}]})}}]};
      } else if (p==="/actions/runs/101") result=s.workflow;
      else if (p==="/actions/runs/101/attempts/2/jobs") result={total_count:1,jobs:[s.job]};
      else if (p==="") result={full_name:repo,private:false,visibility:"public"};
      else if (p==="/branches/main") result={name:"main",commit:{sha:s.main,commit:{tree:{sha:tree}}}};
      else if (p==="/git/trees/"+tree) result={sha:tree,truncated:false,tree:[{path:"assets/generated/example.jpg",type:"blob",size:s.space}]};
      else throw Error("Unexpected repository GET: "+p);
      return {structuredContent:{content:JSON.stringify(result)}};
    },
    get_user_login:async () => { s.counter.push("login"); return {login:s.actor}; },
    get_repo_collaborator_permission:async ({username}) => {s.counter.push("permission");assert.equal(username,s.actor);return {permission:s.permission};},
    create_pull_request:async ({head:ref,base,body}) => {
      s.counter.push("create pull");s.creates++;
      assert.equal(ref,branch);assert.equal(base,"main");
      s.prs=[{number:1102,state:"open",draft:false,body,user:{login:s.actor},
        head:{ref:branch,sha:head,repo:{full_name:repo}},base:{ref:"main",repo:{full_name:repo}}}];
      if (s.afterCreate) s.afterCreate(s.prs[0]);
      if (s.lost) throw Error("Response lost");
      return {number:1102};
    }
  };
  function load(file,symbol) {
    s.counter.push("fetch "+file);
    const src=fs.readFileSync(path.join(__dirname,file),"utf8");
    return vm.runInNewContext(src+"\n"+symbol);
  }
  s.call = async () => {
    const opener = load("open_verified_photo_pr.js","VerifiedPhotoPR"), stager=load("native_image_stage.js","NativeImageStage")
      .create({github,repository:repo,controlOnly:true,readCloudWorkflow:async({nonce})=>{
        s.counter.push("fresh stop check");
        return {version:1,repository:repo,checked_at:new Date().toISOString(),nonce,
          state:s.active,path:".github/workflows/free-cpu-scenes.yml"};
      }});
    return opener.openVerifiedPhotoPR({github,stager,sourcePr:1093,slug,articleSha256:article});
  };
  return s;
}

test("a cold no-crypto cell with two helper fetches and real storage/workflow guards opens and reads back one bound PR in 15 callbacks",async()=>{
  const s=fixture(), result=await s.call();
  assert.equal(result.status,"open");assert.equal(result.head,head);assert.equal(result.pr,1102);
  assert.equal(s.counter.length,15);
  assert.deepEqual(s.counter.slice(-3),["fresh stop check","create pull","/pulls"]);
  const a=JSON.parse(s.prs[0].body.match(/<!-- publication-finalize\n([\s\S]+?)\n-->/)[1]);
  assert.equal(a.author_run,"chatgpt:original");assert.equal(a.reviewer_run,"chatgpt:first-read");
  assert.equal(a.authorized_by,s.actor);assert.equal(a.approved_head,head);
  assert.deepEqual(a.article_sha256,{[slug]:article});assert.equal(s.creates,1);
  s.counter=[];assert.equal((await s.call()).pr,1102);assert.equal(s.counter.length,4);assert.equal(s.creates,1);
  s.prs[0].state="closed";s.prs[0].merged_at="2026-11-30T01:00:00Z";assert.equal((await s.call()).status,"merged");
});
test("incomplete preparation waits without writing, and a lost response uses just one readback",async()=>{
  for (const edit of [s=>{s.refs=[];},s=>{s.missingCheck=true;},s=>{s.source.body+="\n追記";},
    s=>{s.check.status="queued";},s=>{s.workflow.status="in_progress";}]) {
    const s=fixture();edit(s);assert.equal((await s.call()).status,"waiting");assert.equal(s.creates,0);
  }
  const s=fixture();s.lost=true;assert.equal((await s.call()).status,"open");assert.equal(s.counter.length,15);assert.equal(s.creates,1);
  const race=fixture();race.afterCreate=p=>{p.head.sha=sourceHead;};await assert.rejects(race.call());assert.equal(race.creates,1);
});
test("an unrelated main publication and repeated attestations retain one guarded PR and at most 16 callbacks",async()=>{
  const s=fixture();s.main="9".repeat(40);
  s.olderChecks=[{...s.check,id:30,external_id:"reviewed-photo-v1:1093:stale"},{...s.check,id:10,conclusion:"failure"}];
  assert.equal((await s.call()).status,"open");assert.equal(s.counter.length,16);
  assert.deepEqual(s.counter.slice(-4),["/commits/"+s.main+"/check-runs","fresh stop check","create pull","/pulls"]);
  for(const rows of [[],[{slug,article_sha256:image,status:"missing"}],[{slug,article_sha256:article,status:"rejected"}]]) {
    const w=fixture();w.main=s.main;w.currentRows=rows;await assert.rejects(w.call());assert.equal(w.creates,0);
  }
  const failed=fixture();failed.olderChecks=[{...failed.check,id:31,conclusion:"failure"}];
  await assert.rejects(failed.call());assert.equal(failed.creates,0);
  const docs=fixture();docs.main=s.main;docs.missingInventory=true;
  assert.equal((await docs.call()).status,"waiting");assert.equal(docs.creates,0);
});
test("the existing bot's verified main dispatch can attest a merged article when its closed event was suppressed",async()=>{
  function dispatch() {
    const s=fixture();
    Object.assign(s.workflow,{event:"workflow_dispatch",head_branch:"main",head_sha:main,actor:{login:"github-actions[bot]"}});
    s.job.head_sha=main;
    return s;
  }
  assert.equal((await dispatch().call()).status,"open");
  for(const edit of [s=>{s.workflow.actor.login="someone";},s=>{s.workflow.head_branch="other";},
    s=>{s.job.head_sha=sourceHead;},s=>{s.job.steps[0].name="Unrelated success";}]) {
    const s=dispatch();edit(s);await assert.rejects(s.call());assert.equal(s.creates,0);
  }
});
test("changed source, foreign checks, different heads, stale attempts, permissions, stop or quota fail closed",async()=>{
  for(const edit of [
    s=>{s.source.merged=false;},s=>{s.source.body=s.source.body.replace("accepted","rejected");},
    s=>{s.check.app.id=42;},s=>{s.check.head_sha=sourceHead;},s=>{s.check.conclusion="skipped";},
    s=>{s.evidence.candidate_commit=head;},s=>{s.evidence.candidate_sha256=article;},s=>{s.evidence.jpeg_bytes=700*1024+1;},
    s=>{s.evidence.branch="main";},s=>{s.check.details_url="https://example.org/actions/runs/101";},
    s=>{s.workflow.path=".github/workflows/check.yml";},s=>{s.workflow.event="push";},s=>{s.workflow.head_sha=head;},
    s=>{s.job.name="other-job";},s=>{s.job.run_attempt=1;},s=>{s.job.steps[0].name="Attest reviewed photo "+head;},
    s=>{s.job.steps[0].conclusion="skipped";},s=>{s.permission="read";},s=>{s.active="disabled_manually";},
    s=>{s.space=1536*1024*1024;},s=>{s.evidence.base_sha=sourceHead;},s=>{s.evidence.jpeg_bytes=1;}
  ]) {
    const s=fixture();edit(s);await assert.rejects(s.call(),undefined,edit.toString());
    assert.equal(s.creates,0,edit.toString());assert(s.counter.length<=16);
  }
});
