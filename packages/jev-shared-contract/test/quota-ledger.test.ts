import { test } from "node:test";
import assert from "node:assert/strict";
import { JevGatewayRouter, QuotaLedger } from "../src/index.js";

const call = {
  request: "hi",
  eligibleRoutes: ["small" as const],
  cacheCandidates: [],
  blocks: [{ id: "x", text: "x", mandatory: true, tokenEstimate: 900 }],
};

test("parallel routes share one budget and stop when it is used up", async () => {
  const quotaLedger = new QuotaLedger(2);
  const routers = [1, 2].map(() => new JevGatewayRouter({ priceMapPer1k: { small: 1 }, quotaLedger }));
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => routers[i % 2].route(call)));

  const admitted = results.filter((r) => r.status === "fulfilled");
  assert.equal(admitted.length, 2);
  for (const r of results) {
    if (r.status === "rejected") assert.match(String(r.reason), /Quota exceeded: required \$0\.9000, available \$0\.2000/);
  }
  assert.ok(Math.abs(quotaLedger.availableUsd - 0.2) < 1e-9);
});

test("a finished call settles its real cost and an abandoned one gives the money back", async () => {
  const quotaLedger = new QuotaLedger(1);
  const router = new JevGatewayRouter({ priceMapPer1k: { small: 1 }, quotaLedger });

  const first = await router.route(call);
  await assert.rejects(router.route(call), /Quota exceeded/);
  first.quotaReservation!.release();
  first.quotaReservation!.release();
  assert.equal(quotaLedger.availableUsd, 1);

  const second = await router.route(call);
  second.quotaReservation!.settle(0.05);
  second.quotaReservation!.release();
  assert.equal(quotaLedger.availableUsd, 0.95);
  assert.equal(quotaLedger.spentUsd, 0.05);
});

test("a cached answer reserves nothing and the per-call limit keeps working", async () => {
  const quotaLedger = new QuotaLedger(5);
  const router = new JevGatewayRouter({ priceMapPer1k: { small: 1 }, quotaLedger });
  await assert.rejects(router.route(call, 0.5), /Quota exceeded: required \$0\.9000, available \$0\.5000/);
  await assert.rejects(router.route(call, NaN), /Quota exceeded/);
  assert.equal(quotaLedger.availableUsd, 5);

  router.setExactCache("free", "cached");
  const plan = await router.route({ ...call, request: "free", blocks: [] });
  assert.equal(plan.cacheHit, true);
  assert.equal(plan.quotaReservation, undefined);
  assert.equal(quotaLedger.availableUsd, 5);
});

test("decimal amounts that add up to the limit are admitted", () => {
  const ledger = new QuotaLedger(0.3);
  ledger.reserve(0.1);
  ledger.reserve(0.2);
  assert.equal(ledger.availableUsd, 0);
});

test("a zero budget admits nothing that costs money", () => {
  const ledger = new QuotaLedger(0);
  ledger.reserve(0);
  assert.throws(() => ledger.reserve(1e-9), /Quota exceeded/);
});

test("invalid limits and amounts are refused instead of disabling the quota", () => {
  for (const bad of [NaN, Infinity, -1]) {
    assert.throws(() => new QuotaLedger(bad), RangeError);
    assert.throws(() => new QuotaLedger(1).reserve(bad), RangeError);
    assert.throws(() => new QuotaLedger(1).reserve(0.1).settle(bad), RangeError);
  }
});
