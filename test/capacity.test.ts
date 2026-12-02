import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FulfilmentService } from '../src/service.ts';

const dir = new URL('../samples', import.meta.url).pathname;

test('机台剩余能力：已承诺量占机时与纸，换版按分钟扣减', () => {
  const svc = FulfilmentService.fromDir(dir);
  const cap = svc.slotCapacity('P-A-7')!;
  // 5900 张已承诺，两个版本一次换版 22 分钟。
  assert.equal(cap.committedSheets, 5900);
  assert.equal(cap.changeoverMinutes, 22);
  // 16100 - 5900 - 16100*22/90 = 6264.22… 向下取整。
  assert.equal(cap.remainingGood, 6264);
  assert.equal(cap.paperRemaining, 18800 - 5900);
  const idle = svc.slotCapacity('P-B-9')!;
  assert.equal(idle.remainingGood, 8300);
  assert.equal(idle.paperRemaining, 9100);
});

test('改期报价评估：E-33 刊期没有机台纸路也没有分发能力', () => {
  const svc = FulfilmentService.fromDir(dir);
  const quote = svc.assessQuote('E-33', 5300);
  assert.equal(quote.acceptable, false);
  assert(quote.reasons.includes('没有可印此校样的机台纸路'));
  assert(quote.reasons.includes('没有有效分发能力'));
  assert(quote.press.every(option => !option.feasible));
  assert(quote.press[0].reasons.some(reason => reason.includes('刊期')));
});

test('加印报价评估：W-31 有机台、纸与车次余量可承接', () => {
  const svc = FulfilmentService.fromDir(dir);
  const quote = svc.assessQuote('W-31', 2000);
  assert.equal(quote.acceptable, true);
  const amble = quote.press.find(option => option.slotId === 'P-A-7')!;
  assert.equal(amble.feasible, true);
  // 同版本续印不需要换版。
  assert.equal(amble.changeoverNeeded, 0);
  const route = quote.distribution.find(option => option.routeId === 'J-10')!;
  assert.equal(route.feasible, true);
  assert.equal(route.remaining, 4200);
});

test('新版本上已占用机台需计换版分钟，独立报刊未确认共版则不可行', () => {
  const svc = FulfilmentService.fromDir(dir);
  // 先在 P-B-9 上承接 W-31，机台不再空闲。
  svc.recordPrintFact({
    order: 'F-9', edition: 'W-31', trialProof: 'S-45', pressSlot: 'P-B-9',
    bundle: 'B-20', sheets: 1000, operation: 'ACCEPTED', at: '2027-05-19T02:50:00Z',
  });
  const quote = svc.assessQuote('E-32', 1000);
  const amble = quote.press.find(option => option.slotId === 'P-A-7')!;
  // E-32 已在 P-A-7 上，续印不换版。
  assert.equal(amble.changeoverNeeded, 0);
  const banner = quote.press.find(option => option.slotId === 'P-B-9')!;
  // P-B-9 已有 W-31，E-32 上机需 34 分钟换版；且该机台未确认共版分组。
  assert.equal(banner.changeoverNeeded, 34);
  assert.equal(banner.feasible, false);
  assert(banner.reasons.some(reason => reason.includes('共版')));
});

test('改版后原拼版其余版段能否先印完由换版分钟与合用纸张判定', () => {
  const svc = FulfilmentService.fromDir(dir);
  const drop = svc.assessChangeover('P-A-7', ['E-32']);
  assert.equal(drop.feasible, true);
  assert.deepEqual(drop.kept, [{ edition: 'W-31', sheets: 3800, feasible: true }]);
  // 保留一个版本段，计一次上下机与复核。
  assert.equal(drop.changeoverMinutes, 22);
  assert(drop.remainingMinutes > 0);
  // 全部撤版则不占换版。
  const dropAll = svc.assessChangeover('P-A-7', ['E-32', 'W-31']);
  assert.equal(dropAll.changeoverMinutes, 0);
  assert.equal(dropAll.kept.length, 0);
});
