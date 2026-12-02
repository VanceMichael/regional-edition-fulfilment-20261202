import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FulfilmentService } from '../src/service.ts';

const dir = new URL('../samples', import.meta.url).pathname;

test('有效签收只计已释放、正区、准时的包，并减去退回', () => {
  const svc = FulfilmentService.fromDir(dir);
  // W-31 Willow：DELIVERED 2700 - RETURNED 100 = 2600。
  assert.equal(svc.state.effectiveDelivered('W-31', 'Willow'), 2600);
  // E-32 的包 B-17 仍在待检，East 与 Dock 都计 0。
  assert.equal(svc.state.effectiveDelivered('E-32', 'East'), 0);
  assert.equal(svc.state.effectiveDelivered('E-32', 'Dock'), 0);
});

test('错区、晚达、拒收与未出厂的包均不计有效交付', () => {
  const svc = FulfilmentService.fromDir(dir);
  svc.recordPrintFact({
    order: 'F-8', edition: 'E-32', trialProof: 'S-46', pressSlot: 'P-A-7',
    bundle: 'B-17', sheets: 2100, operation: 'RELEASED', at: '2027-05-19T03:30:00Z',
  });
  // 错区：车次 J-17 去向 East，签收写成 Dock。
  svc.recordDelivery({ route: 'J-17', bundle: 'B-17', edition: 'E-32', district: 'Dock', outcome: 'DELIVERED', copies: 500, stateAt: '2027-05-19T05:00:00Z' });
  assert.equal(svc.state.effectiveDelivered('E-32', 'Dock'), 0);
  // 晚达：超过 J-17 的 due 05:25。
  svc.recordDelivery({ route: 'J-17', bundle: 'B-17', edition: 'E-32', district: 'East', outcome: 'DELIVERED', copies: 400, stateAt: '2027-05-19T05:40:00Z' });
  assert.equal(svc.state.effectiveDelivered('E-32', 'East'), 0);
  // 准时正区才计入。
  svc.recordDelivery({ route: 'J-17', bundle: 'B-17', edition: 'E-32', district: 'East', outcome: 'DELIVERED', copies: 1600, stateAt: '2027-05-19T05:10:00Z' });
  assert.equal(svc.state.effectiveDelivered('E-32', 'East'), 1600);
  // 拒收不计入也不冲减。
  svc.recordDelivery({ route: 'J-17', bundle: 'B-17', edition: 'E-32', district: 'East', outcome: 'REJECTED', copies: 200, stateAt: '2027-05-19T05:12:00Z' });
  assert.equal(svc.state.effectiveDelivered('E-32', 'East'), 1600);
});

test('签收早于出厂回单时不计，晚到的退回只追加不改写印刷记录', () => {
  const svc = FulfilmentService.fromDir(dir);
  // B-17 在 03:30 才 RELEASED，03:10 的签收不被承认。
  svc.recordDelivery({ route: 'J-17', bundle: 'B-17', edition: 'E-32', district: 'East', outcome: 'DELIVERED', copies: 300, stateAt: '2027-05-19T03:10:00Z' });
  svc.recordPrintFact({
    order: 'F-8', edition: 'E-32', trialProof: 'S-46', pressSlot: 'P-A-7',
    bundle: 'B-17', sheets: 2100, operation: 'RELEASED', at: '2027-05-19T03:30:00Z',
  });
  assert.equal(svc.state.effectiveDelivered('E-32', 'East'), 0);
  // 晚到的报摊退回只追加，印刷事实保持两条不变。
  const factsBefore = svc.state.facts.length;
  svc.recordDelivery({ route: 'J-10', bundle: 'B-16', edition: 'W-31', district: 'Willow', outcome: 'RETURNED', copies: 50, stateAt: '2027-05-19T06:00:00Z' });
  assert.equal(svc.state.facts.length, factsBefore);
  assert.equal(svc.state.effectiveDelivered('W-31', 'Willow'), 2550);
});

test('订单进度区分承诺、已释放与已签收，不把同批有效张重复再派', () => {
  const svc = FulfilmentService.fromDir(dir);
  assert.deepEqual(svc.state.orderProgress('F-7'), { committed: 5900, released: 3800, delivered: 2700 });
  // 待检包不阻塞其他车次独立装车：Willow 仍有可发实物。
  const outlook = svc.newsstandOutlook();
  const willow = outlook.find(row => row.routeId === 'J-10')!;
  assert.equal(willow.remaining, 4200);
  assert.deepEqual(willow.dispatchable, [{ bundle: 'B-16', edition: 'W-31', copies: 1000 }]);
  const east = outlook.find(row => row.routeId === 'J-17')!;
  assert.deepEqual(east.dispatchable, []);
});
