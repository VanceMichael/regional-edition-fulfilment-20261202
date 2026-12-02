import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocate } from '../src/contracts.ts';
import { FulfilmentService } from '../src/service.ts';

const dir = new URL('../samples', import.meta.url).pathname;

test('预付按履约与未履约份额分摊，尾差归份额大的一侧', () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocate(10, [2, 3]), [4, 6]);
  assert.deepEqual(allocate(148700, [2600, 3200]), [66658, 82042]);
  assert.deepEqual(allocate(0, [5, 7]), [0, 0]);
  assert.deepEqual(allocate(50, [0, 0]), [0, 0]);
});

test('合同履约按版面内容与地区有效投递认定', () => {
  const svc = FulfilmentService.fromDir(dir);
  const a = svc.contractReport('BK-A')!;
  assert.equal(a.effectiveCopies, 2600);
  assert.equal(a.unfulfilledCopies, 3200);
  assert.equal(a.earnedMinor, 66658);
  assert.equal(a.unfulfilledMinor, 82042);
  // E-32 仍待检，East 与 Dock 全部未履约。
  const b = svc.contractReport('BK-B')!;
  assert.equal(b.effectiveCopies, 0);
  assert.equal(b.unfulfilledMinor, 140000);
  const d = svc.contractReport('BK-D')!;
  assert.equal(d.unfulfilledMinor, 86400);
});

test('补刊选择逐项核对内容、地区、版位与机台纸路', () => {
  const svc = FulfilmentService.fromDir(dir);
  const report = svc.contractReport('BK-B')!;
  const e33 = report.makeGood.find(option => option.target === 'E-33')!;
  // E-33 内容合法，但刊期 05-20 没有机台与车次。
  assert.equal(e33.eligible, false);
  assert(e33.reasons.some(reason => reason.includes('机台纸路')));
  const rebate = report.makeGood.find(option => option.kind === 'rebate')!;
  assert.equal(rebate.eligible, true);
  assert.equal(rebate.limit, 140000);
  // 因此补刊承诺登记被拒。
  const granted = svc.grantMakeGood('BK-B', 'E-33', 5300, '2027-05-19T06:00:00Z');
  assert.equal(granted.ok, false);
});

test('折价累计不得超过实际未兑现部分', () => {
  const svc = FulfilmentService.fromDir(dir);
  const over = svc.grantRebate('BK-A', 82043, '2027-05-19T06:00:00Z');
  assert.equal(over.ok, false);
  assert(over.reason!.includes('82042'));
  const ok = svc.grantRebate('BK-A', 80000, '2027-05-19T06:00:00Z');
  assert.equal(ok.ok, true);
  // 已折 80000 后只剩 2042 可折。
  const rest = svc.grantRebate('BK-A', 2043, '2027-05-19T07:00:00Z');
  assert.equal(rest.ok, false);
  assert.equal(svc.grantRebate('BK-A', 2042, '2027-05-19T07:00:00Z').ok, true);
  assert.equal(svc.contractReport('BK-A')!.remainingMinor, 0);
  // 合同未允许折价时一律拒绝。
  const svc2 = FulfilmentService.fromDir(dir);
  svc2.state.contracts.find(row => row.id === 'BK-A')!.makeGood = ['E-33'];
  assert.equal(svc2.grantRebate('BK-A', 1, '2027-05-19T06:00:00Z').ok, false);
});

test('业务接单评估：同版位同地区互斥，最低有效印量需有能力承接', () => {
  const svc = FulfilmentService.fromDir(dir);
  const dup = svc.assessIntake({
    slot: 'front-lower', district: 'East', topic: 'market',
    date: '2027-05-19', minEffectiveCopies: 1000, makeGood: ['E-33', 'rebate'],
  });
  assert.equal(dup.acceptable, false);
  assert(dup.conflicts.some(text => text.includes('BK-B')));
  assert.deepEqual(dup.candidateEditions, ['E-32']);

  // 没有既有合同冲突且能力足够时可接受。
  const clean = FulfilmentService.fromDir(dir);
  clean.state.contracts.length = 0;
  const ok = clean.assessIntake({
    slot: 'front-lower', district: 'East', topic: 'market',
    date: '2027-05-19', minEffectiveCopies: 1000, makeGood: ['rebate'],
  });
  assert.equal(ok.acceptable, true);

  // 补刊选择须是已登记版本。
  const bad = clean.assessIntake({
    slot: 'front-lower', district: 'East', topic: 'market',
    date: '2027-05-19', minEffectiveCopies: 1000, makeGood: ['E-99'],
  });
  assert.equal(bad.acceptable, false);
  assert(bad.reasons.some(reason => reason.includes('E-99')));
});
