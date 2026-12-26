import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  ContextBlock,
  GatewayDecisionInput,
  JevGatewayRouter,
  JevSkillPruner,
  TwoTierPersistentCache,
} from "../src/index.js";

const REQUEST = "Summarise the attached contract";
const contractA: ContextBlock = { id: "doc", text: "Contract A: rent is 10", mandatory: true };
const contractB: ContextBlock = { id: "doc", text: "Contract B: rent is 99", mandatory: true };

function input(overrides: Partial<GatewayDecisionInput> = {}): GatewayDecisionInput {
  return {
    request: REQUEST,
    eligibleRoutes: ["small", "reasoning"],
    cacheCandidates: [],
    blocks: [],
    ...overrides,
  };
}

function withTempHome(run: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jev-home-"));
  const previous = process.env.HOME;
  process.env.HOME = home;
  return run(home).finally(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });
}

test("a cached answer is returned to the caller, not only announced", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(REQUEST, "answer without context");
  const plan = await router.route(input());
  assert.equal(plan.cacheHit, true);
  assert.equal(plan.cachedAnswer, "answer without context");
});

test("an empty cached answer still counts as a hit", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(REQUEST, "");
  const plan = await router.route(input());
  assert.equal(plan.cacheHit, true);
  assert.equal(plan.cachedAnswer, "");
});

test("an answer about one document is never served for another", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(REQUEST, "rent is 10", { blocks: [contractA] });

  const same = await router.route(input({ blocks: [{ ...contractA, id: "renamed" }] }));
  assert.equal(same.cachedAnswer, "rent is 10");

  const other = await router.route(input({ blocks: [contractB] }));
  assert.equal(other.cacheHit, false);
  assert.equal(other.cachedAnswer, undefined);
  assert.deepEqual(other.retainedBlockIds, ["doc"]);
});

test("an answer stored without context does not match a request that has context", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(REQUEST, "answer without context");
  const plan = await router.route(input({ blocks: [contractB] }));
  assert.equal(plan.cacheHit, false);
});

test("scope, policy version and bound routes separate cached answers", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(REQUEST, "tenant A", { scopeHash: "tenant-a", policyVersion: "v1" });
  assert.equal((await router.route(input({ scopeHash: "tenant-a", policyVersion: "v1" }))).cachedAnswer, "tenant A");
  assert.equal((await router.route(input({ scopeHash: "tenant-b", policyVersion: "v1" }))).cacheHit, false);
  assert.equal((await router.route(input({ scopeHash: "tenant-a", policyVersion: "v2" }))).cacheHit, false);
  assert.equal((await router.route(input())).cacheHit, false);

  router.setExactCache("bound", "from review", { eligibleRoutes: ["review", "small"] });
  assert.equal((await router.route(input({ request: "bound", eligibleRoutes: ["small", "review"] }))).cacheHit, true);
  assert.equal((await router.route(input({ request: "bound", eligibleRoutes: ["small"] }))).cacheHit, false);
});

test("a precomputed prompt hash still works as a cache key", async () => {
  const router = new JevGatewayRouter();
  router.setExactCache(`hash_${router.hashString(REQUEST)}`, "by hash");
  assert.equal((await router.route(input())).cachedAnswer, "by hash");
});

test("block boundaries cannot be shifted to forge the same key", async () => {
  const router = new JevGatewayRouter();
  const block = (text: string): ContextBlock => ({ id: "x", text, mandatory: false });
  router.setExactCache(REQUEST, "two blocks", { blocks: [block("ab"), block("c")] });
  assert.equal((await router.route(input({ blocks: [block("a"), block("bc")] }))).cacheHit, false);
  assert.equal((await router.route(input({ blocks: [block("c"), block("ab")] }))).cacheHit, false);
});

test("routers and pruners without a disk cache leave ~/.jev alone", () =>
  withTempHome(async (home) => {
    const seed = new JevGatewayRouter({ enableDiskCache: true });
    seed.setExactCache(REQUEST, "answer from another project");
    const file = path.join(home, ".jev", "cache.json");
    const before = fs.readFileSync(file, "utf-8");

    for (const router of [new JevGatewayRouter(), new JevGatewayRouter({ enableDiskCache: false })]) {
      assert.equal((await router.route(input())).cacheHit, false);
      router.setExactCache("other", "x");
    }
    const skills = { prompt: "hi there", availableSkills: [{ name: "a", description: "b" }] };
    await new JevSkillPruner({ enableDiskCache: true }).prune(skills);
    const afterPruner = fs.readFileSync(file, "utf-8");
    assert.notEqual(afterPruner, before);
    assert.equal((await new JevSkillPruner().prune(skills)).cacheHit, false);

    const memoryOnly = new TwoTierPersistentCache<string>({ enableDisk: false });
    memoryOnly.set("k", "v");
    memoryOnly.clear();
    assert.equal(fs.readFileSync(file, "utf-8"), afterPruner);
  }));
