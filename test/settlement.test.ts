import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FulfilmentService } from '../src/service.ts';

const dir = new URL('../samples', import.meta.url).pathname;

test('广告账、印厂账与纸厂退款分头形成，互不挪用', () => {
  const svc = FulfilmentService.fromDir(dir);
  svc.grantRebate('BK-A', 82042, '2027-05-19T06:00:00Z');
  const scrap = svc.scrapReturn({ lot: 'SL-77', sheets: 500, at: '2027-05-20T09:00:00Z' });
  const books = svc.settlement(scrap.ok && scrap.refund ? [scrap.refund] : []);

  const adA = books.ad.find(line => line.contractId === 'BK-A')!;
  // 实际收款、收入认定与退款分项并列，不互相抵销。
  assert.equal(adA.receivedMinor, 148700);
  assert.equal(adA.earnedMinor, 66658);
  assert.equal(adA.rebatedMinor, 82042);
  assert.equal(adA.outstandingMinor, 0);
  const adB = books.ad.find(line => line.contractId === 'BK-B')!;
  assert.equal(adB.outstandingMinor, 140000);

  // 印厂按实际用纸与机时计，换版分钟单列。
  const amble = books.press.find(line => line.slotId === 'P-A-7')!;
  assert.equal(amble.sheetsUsed, 5900);
  assert.equal(amble.changeoverMinutes, 22);
  assert.deepEqual(amble.byEdition, [
    { edition: 'W-31', sheets: 3800 },
    { edition: 'E-32', sheets: 2100 },
  ]);
  assert(Math.abs(amble.machineMinutes - 54.98) < 0.01);

  // 纸厂退款独立成行。
  assert.deepEqual(books.paper, [{
    supplier: 'Paper-C', lot: 'SL-77', sheets: 500, refundMinor: 6000, currency: 'XEN',
  }]);
});

test('代理按区域与真实签收结算，晚到记录仍归原车次原地区', () => {
  const svc = FulfilmentService.fromDir(dir);
  svc.recordDelivery({ route: 'J-10', bundle: 'B-16', edition: 'W-31', district: 'Willow', outcome: 'DELIVERED', copies: 800, stateAt: '2027-05-19T04:44:00Z' });
  const agents = svc.agentLedger();
  const line = agents.find(row => row.routeId === 'J-10' && row.district === 'Willow')!;
  assert.equal(line.delivered, 3500);
  assert.equal(line.returned, 100);
  assert.equal(line.effective, 3400);
});

test('从换版版本溯源：实印、有效签收与合同后果一并对上', () => {
  const svc = FulfilmentService.fromDir(dir);
  const trace = svc.traceEdition('E-32');
  assert.equal(trace.edition!.proof, 'S-46');
  assert.equal(trace.bundles.length, 1);
  assert.equal(trace.bundles[0].operation, 'QUARANTINE');
  assert.deepEqual(trace.effectiveByDistrict, { East: 0, Dock: 0 });
  assert.deepEqual(
    trace.contracts.map(report => [report.contractId, report.unfulfilledCopies]),
    [['BK-B', 5300], ['BK-D', 3300]],
  );
  // 更正 E-32 不改写同版组其他版本的校样指纹。
  const willow = svc.traceEdition('W-31');
  assert.equal(willow.edition!.digest, '1234567890abcdef');
  assert.equal(willow.edition!.proof, 'S-45');
});
