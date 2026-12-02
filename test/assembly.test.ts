import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FulfilmentService } from '../src/service.ts';

const dir = new URL('../samples', import.meta.url).pathname;

/** 走完内页释放、跨厂交接、封面产出到拼装签收的完整链路。 */
const assemble = (svc: FulfilmentService) => {
  svc.recordPrintFact({
    order: 'F-7', edition: 'E-32', trialProof: 'S-46', pressSlot: 'P-A-7',
    bundle: 'B-17', sheets: 2100, operation: 'RELEASED', at: '2027-05-19T03:30:00Z',
  });
  svc.recordHandover({
    componentId: 'I-E-9', fromPlant: 'Amble', toPlant: 'Banner',
    copies: 2100, confirmed: true, at: '2027-05-19T03:35:00Z',
  });
  svc.recordComponentOutput({ id: 'C-E-19', printed: 1900, state: 'PRINTED' });
};

test('内页待检且封面未产出时拼装不可行，原因逐项列出', () => {
  const svc = FulfilmentService.fromDir(dir);
  const plan = svc.planAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-13', routeId: 'J-17' });
  assert.equal(plan.feasible, false);
  assert(plan.reasons.includes('接收厂尚未确认交接内页'));
  assert(plan.reasons.includes('合格封面不足'));
  assert.equal(plan.limits.bindingRemaining, 1900);
  assert.equal(plan.limits.routeRemaining, 6500);
});

test('释放、交接与封面产出后可拼装量取各环节最小值', () => {
  const svc = FulfilmentService.fromDir(dir);
  assemble(svc);
  const plan = svc.planAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-13', routeId: 'J-17' });
  assert.equal(plan.feasible, true);
  // min(内页 2100, 封面 1900, 装订 1900, 车次 6500)。
  assert.equal(plan.copies, 1900);
  assert.equal(plan.district, 'East');
  assert.equal(plan.proof, 'S-46');

  const confirmed = svc.confirmAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-13', copies: 1900, bundle: 'BN-13-PKG' });
  assert.equal(confirmed.ok, true);
  // 同一实物数量不得被重复使用：封面与装订已用尽。
  const again = svc.planAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-13', routeId: 'J-17' });
  assert.equal(again.feasible, false);
  assert.equal(again.limits.innerHandedOver, 200);
  assert.equal(again.limits.coverQualified, 0);
});

test('拼装成品经出厂与正区签收后计入广告有效交付', () => {
  const svc = FulfilmentService.fromDir(dir);
  assemble(svc);
  svc.confirmAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-13', copies: 1900, bundle: 'BN-13-PKG' });
  // 接收厂对自己的成品范围出具出厂回单。
  svc.recordPrintFact({
    order: 'AS-1', edition: 'E-32', trialProof: 'S-46', pressSlot: 'P-B-9',
    bundle: 'BN-13-PKG', sheets: 1900, operation: 'RELEASED', at: '2027-05-19T04:20:00Z',
  });
  svc.recordDelivery({ route: 'J-17', bundle: 'BN-13-PKG', edition: 'E-32', district: 'East', outcome: 'DELIVERED', copies: 1900, stateAt: '2027-05-19T05:00:00Z' });
  const report = svc.contractReport('BK-B')!;
  assert.equal(report.effectiveCopies, 1900);
  assert.equal(report.unfulfilledCopies, 3400);
  // 未履约额按份额重算：140000 按 1900/3400 分摊。
  assert.equal(report.unfulfilledMinor, 89812);
  // Dock 不在封面允许地区，BK-D 仍全靠折价。
  assert.equal(svc.contractReport('BK-D')!.effectiveCopies, 0);
});

test('封面未登记允许的地区不能拼装', () => {
  const svc = FulfilmentService.fromDir(dir);
  assemble(svc);
  // 构造一条 Dock 的装订时段：封面 C-E-19 只允许 East。
  svc.state.binding.push({
    id: 'BN-14', plant: 'Banner', paper: 'P48',
    starts: '2027-05-19T03:37:00Z', ends: '2027-05-19T04:19:00Z',
    copies: 1000, district: 'Dock',
  });
  const plan = svc.planAssembly({ innerId: 'I-E-9', coverId: 'C-E-19', bindingId: 'BN-14' });
  assert.equal(plan.feasible, false);
  assert(plan.reasons.some(reason => reason.includes('Dock')));
});

test('不可用封面退回纸厂：退款凭据独立于广告折价', () => {
  const svc = FulfilmentService.fromDir(dir);
  const ok = svc.scrapReturn({ lot: 'SL-77', sheets: 1000, at: '2027-05-20T10:00:00Z' });
  assert.equal(ok.ok, true);
  assert.equal(ok.refund!.refundMinor, 12000);
  assert.equal(ok.refund!.currency, 'XEN');
  // 报价过期不予受理。
  const late = svc.scrapReturn({ lot: 'SL-77', sheets: 100, at: '2027-05-21T10:00:00Z' });
  assert.equal(late.ok, false);
  // 已领用的纸不在可退范围。
  const tooMuch = svc.scrapReturn({ lot: 'SL-77', sheets: 12901, at: '2027-05-20T10:00:00Z' });
  assert.equal(tooMuch.ok, false);
});
