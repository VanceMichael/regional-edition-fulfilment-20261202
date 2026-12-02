/**
 * 发行主任工作台：从一次新换版接着查到实印、有效签收与分头结账。
 * 所有外部记录只追加不改写。
 */
import { planAssembly, confirmAssembly, scrapReturn, type AssemblyPlan, type ScrapReturn } from './assembly.ts';
import { assessChangeover, assessQuote, slotCapacity, type ChangeoverAssessment, type QuoteAssessment, type SlotCapacity } from './capacity.ts';
import {
  assessIntake,
  contractFulfilment,
  grantMakeGood,
  grantRebate,
  makeGoodOptions,
  type ContractFulfilment,
  type IntakeAssessment,
  type IntakeRequest,
  type MakeGoodOption,
} from './contracts.ts';
import { loadFeeds } from './load.ts';
import { agentLedger, settlement, type Settlement } from './settlement.ts';
import { PressState, type BundleView } from './state.ts';
import type { DeliveryRow, Feeds, Handover, PrintFact } from './types.ts';

export class FulfilmentService {
  readonly state: PressState;

  constructor(feeds: Feeds) {
    this.state = new PressState(feeds);
  }

  static fromDir(dir: string): FulfilmentService {
    return new FulfilmentService(loadFeeds(dir));
  }

  // ---- 只增不改的外部记录 ----

  recordPrintFact(fact: PrintFact): void {
    this.state.recordFact(fact);
  }

  recordDelivery(row: DeliveryRow): void {
    this.state.recordDelivery(row);
  }

  recordHandover(handover: Handover): void {
    this.state.recordHandover(handover);
  }

  /** 组件厂回报封面/内页产量与状态。 */
  recordComponentOutput(update: { id: string; printed: number; state: 'APPROVED' | 'PRINTED' | 'QUARANTINE' | 'RELEASED' }): void {
    this.state.recordComponentOutput(update);
  }

  // ---- 广告部：还能给客户兑现什么 ----

  contractReport(contractId: string): (ContractFulfilment & { makeGood: MakeGoodOption[] }) | null {
    const contract = this.state.contracts.find(row => row.id === contractId);
    if (!contract) return null;
    return {
      ...contractFulfilment(this.state, contract),
      makeGood: makeGoodOptions(this.state, contractId),
    };
  }

  grantRebate(contractId: string, minor: number, at: string) {
    return grantRebate(this.state, contractId, minor, at);
  }

  grantMakeGood(contractId: string, targetEdition: string, copies: number, at: string) {
    return grantMakeGood(this.state, contractId, targetEdition, copies, at);
  }

  /** 业务侧接单前评估：版位、地区、最低有效印量与可接受补刊。 */
  assessIntake(req: IntakeRequest): IntakeAssessment {
    return assessIntake(this.state, req);
  }

  // ---- 经营侧：改期/换地区报价的事前能力核对 ----

  assessQuote(editionId: string, copies: number): QuoteAssessment {
    return assessQuote(this.state, { editionId, copies });
  }

  assessChangeover(slotId: string, droppedEditionIds: string[]): ChangeoverAssessment {
    return assessChangeover(this.state, slotId, droppedEditionIds);
  }

  slotCapacity(slotId: string): SlotCapacity | null {
    const slot = this.state.slots.find(row => row.id === slotId);
    return slot ? slotCapacity(this.state, slot) : null;
  }

  // ---- 替代拼装与纸厂退回 ----

  planAssembly(args: { innerId: string; coverId: string; bindingId: string; routeId?: string }): AssemblyPlan {
    return planAssembly(this.state, args);
  }

  confirmAssembly(args: { innerId: string; coverId: string; bindingId: string; copies: number; bundle: string }) {
    return confirmAssembly(this.state, args);
  }

  scrapReturn(args: { lot: string; sheets: number; at: string }): { ok: boolean; refund?: ScrapReturn; reason?: string } {
    return scrapReturn(this.state, args);
  }

  // ---- 发行主任：换版溯源 ----

  /**
   * 从一个版本（或一次改版）查到：校样指纹、实印事实、
   * 各地区有效签收与仍可调度的实物。
   */
  traceEdition(editionId: string) {
    const edition = this.state.edition(editionId);
    const facts = this.state.facts.filter(fact => fact.edition === editionId);
    const bundles: BundleView[] = this.state.bundleView().filter(view => view.edition === editionId);
    const deliveries = this.state.deliveries.filter(row => row.edition === editionId);
    const districts = edition?.districts ?? [];
    const effectiveByDistrict = Object.fromEntries(
      districts.map(district => [district, this.state.effectiveDelivered(editionId, district)]),
    );
    const contracts = this.state.contracts
      .filter(contract => contract.edition === editionId)
      .map(contract => this.contractReport(contract.id)!);
    return {
      edition,
      facts,
      bundles,
      deliveries,
      effectiveByDistrict,
      dispatchable: districts.flatMap(district => this.state.dispatchable(district)),
      contracts,
    };
  }

  /** 报摊承诺展望：各车次承诺量、已装量与仍可发往该地区的实物。 */
  newsstandOutlook() {
    return this.state.routes.map(route => ({
      routeId: route.id,
      district: route.district,
      promised: route.copies,
      loaded: this.state.routeLoad(route.id),
      remaining: this.state.routeRemaining(route.id),
      dispatchable: this.state.dispatchable(route.district),
    }));
  }

  // ---- 分头结账 ----

  settlement(paperRefunds: ScrapReturn[] = []): Settlement {
    return settlement(this.state, paperRefunds.map(refund => ({
      supplier: refund.supplier,
      lot: refund.lot,
      sheets: refund.sheets,
      refundMinor: refund.refundMinor,
      currency: refund.currency,
    })));
  }

  agentLedger() {
    return agentLedger(this.state);
  }
}
