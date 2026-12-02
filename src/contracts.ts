/**
 * 广告合同履约：按版面内容与实际地区有效投递认定，
 * 补刊与折价累计不得超过实际未兑现部分。
 */
import { assessQuote } from './capacity.ts';
import type { PressState } from './state.ts';
import type { Contract } from './types.ts';

/** XEN 最小单位下按份额分摊，取整尾差归份额最大的一项。 */
export function allocate(totalMinor: number, shares: number[]): number[] {
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (total <= 0) return shares.map(() => 0);
  const exact = shares.map(share => (totalMinor * share) / total);
  const floored = exact.map(value => Math.floor(value));
  let remainder = totalMinor - floored.reduce((sum, value) => sum + value, 0);
  const order = shares
    .map((share, index) => ({ share, index }))
    .sort((a, b) => b.share - a.share || a.index - b.index);
  for (const { index } of order) {
    if (remainder <= 0) break;
    floored[index] += 1;
    remainder -= 1;
  }
  return floored;
}

export interface ContractFulfilment {
  contractId: string;
  edition: string;
  slot: string;
  district: string;
  bookedCopies: number;
  effectiveCopies: number;
  unfulfilledCopies: number;
  prepaymentMinor: number;
  /** 按履约/未履约份额分摊预付，尾差归份额大的一侧。 */
  earnedMinor: number;
  unfulfilledMinor: number;
  /** 已登记的折价与补刊占用（折算 XEN）。 */
  compensatedMinor: number;
  /** 仍可使用的未兑现额度。 */
  remainingMinor: number;
}

export function contractFulfilment(state: PressState, contract: Contract): ContractFulfilment {
  const effectiveCopies = state.effectiveDelivered(contract.edition, contract.district);
  const unfulfilledCopies = Math.max(0, contract.bookedCopies - effectiveCopies);
  const [earnedMinor, unfulfilledMinor] = allocate(contract.prepaymentMinor, [
    contract.bookedCopies - unfulfilledCopies,
    unfulfilledCopies,
  ]);
  let compensatedMinor = 0;
  for (const comp of state.compensations.filter(row => row.contractId === contract.id)) {
    if (comp.kind === 'rebate') {
      compensatedMinor += comp.amount;
    } else {
      const perCopy = contract.bookedCopies > 0 ? contract.prepaymentMinor / contract.bookedCopies : 0;
      compensatedMinor += Math.round(perCopy * comp.amount);
    }
  }
  return {
    contractId: contract.id,
    edition: contract.edition,
    slot: contract.slot,
    district: contract.district,
    bookedCopies: contract.bookedCopies,
    effectiveCopies,
    unfulfilledCopies,
    prepaymentMinor: contract.prepaymentMinor,
    earnedMinor,
    unfulfilledMinor,
    compensatedMinor,
    remainingMinor: Math.max(0, unfulfilledMinor - compensatedMinor),
  };
}

export interface MakeGoodOption {
  kind: 'rebate' | 'edition';
  target?: string;
  eligible: boolean;
  /** rebate 为可用额度上限；edition 为可补份数上限。 */
  limit: number;
  reasons: string[];
}

/** 合同允许的补刊选择逐项核对：内容、地区、刊期、机台纸路与分发能力。 */
export function makeGoodOptions(state: PressState, contractId: string): MakeGoodOption[] {
  const contract = state.contracts.find(row => row.id === contractId);
  if (!contract) return [];
  const fulfilment = contractFulfilment(state, contract);
  const options: MakeGoodOption[] = [];
  for (const entry of contract.makeGood) {
    if (entry === 'rebate') {
      options.push({
        kind: 'rebate',
        eligible: fulfilment.remainingMinor > 0,
        limit: fulfilment.remainingMinor,
        reasons: fulfilment.remainingMinor > 0 ? [] : ['未履约额已用尽'],
      });
      continue;
    }
    const target = state.edition(entry);
    const reasons: string[] = [];
    if (!target) {
      options.push({ kind: 'edition', target: entry, eligible: false, limit: 0, reasons: [`未知补刊版本 ${entry}`] });
      continue;
    }
    if (target.status !== 'APPROVED') reasons.push(`校样 ${target.proof} 未核定`);
    if (!target.districts.includes(contract.district)) reasons.push(`版本不允许在 ${contract.district} 发行`);
    if (target.slot !== contract.slot) reasons.push(`版位不符：${target.slot} ≠ ${contract.slot}`);
    if (target.topic !== contract.topic) reasons.push(`栏目不符：${target.topic} ≠ ${contract.topic}`);
    if (contract.validFrom && target.date < contract.validFrom) reasons.push(`刊期早于合同有效起点 ${contract.validFrom}`);
    if (contract.validTo && target.date > contract.validTo) reasons.push(`刊期晚于合同有效截止 ${contract.validTo}`);
    const copies = fulfilment.unfulfilledCopies;
    const quote = assessQuote(state, { editionId: target.id, copies });
    if (!quote.acceptable) reasons.push(...quote.reasons);
    options.push({
      kind: 'edition',
      target: entry,
      eligible: reasons.length === 0 && copies > 0,
      limit: copies,
      reasons,
    });
  }
  return options;
}

/** 登记折价，累计不得超过该合同实际未兑现部分。 */
export function grantRebate(state: PressState, contractId: string, minor: number, at: string): { ok: boolean; reason?: string } {
  const contract = state.contracts.find(row => row.id === contractId);
  if (!contract) return { ok: false, reason: `未知合同 ${contractId}` };
  if (!contract.makeGood.includes('rebate')) return { ok: false, reason: `合同 ${contractId} 不允许折价` };
  const fulfilment = contractFulfilment(state, contract);
  if (minor > fulfilment.remainingMinor) {
    return { ok: false, reason: `折价 ${minor} 超出未履约余额 ${fulfilment.remainingMinor}` };
  }
  state.recordCompensation({ contractId, kind: 'rebate', amount: minor, at });
  return { ok: true };
}

/** 登记补刊承诺：目标版本须在合同允许范围内且内容/地区/版位合法。 */
export function grantMakeGood(
  state: PressState,
  contractId: string,
  targetEdition: string,
  copies: number,
  at: string,
): { ok: boolean; reason?: string } {
  const contract = state.contracts.find(row => row.id === contractId);
  if (!contract) return { ok: false, reason: `未知合同 ${contractId}` };
  if (!contract.makeGood.includes(targetEdition)) return { ok: false, reason: `合同 ${contractId} 不允许补到 ${targetEdition}` };
  const option = makeGoodOptions(state, contractId).find(row => row.kind === 'edition' && row.target === targetEdition);
  if (!option || !option.eligible) return { ok: false, reason: `补刊版本 ${targetEdition} 当前不可用：${option?.reasons.join('；') ?? '无此选项'}` };
  if (copies > option.limit) return { ok: false, reason: `补刊 ${copies} 超出未履约份数 ${option.limit}` };
  state.recordCompensation({ contractId, kind: 'makeGood', amount: copies, targetEdition, at });
  return { ok: true };
}

export interface IntakeRequest {
  slot: string;
  district: string;
  topic: string;
  date: string;
  minEffectiveCopies: number;
  makeGood: string[];
}

export interface IntakeAssessment {
  acceptable: boolean;
  candidateEditions: string[];
  conflicts: string[];
  reasons: string[];
}

/**
 * 业务侧接单评估：版位、地区、最低有效印量与可接受补刊。
 * 同一版面不能同时卖给互斥商户（同版本同版位且地区重叠）。
 */
export function assessIntake(state: PressState, req: IntakeRequest): IntakeAssessment {
  const reasons: string[] = [];
  const conflicts: string[] = [];
  const candidates = state.editions.filter(
    edition =>
      edition.slot === req.slot &&
      edition.topic === req.topic &&
      edition.date === req.date &&
      edition.districts.includes(req.district) &&
      edition.status === 'APPROVED',
  );
  if (candidates.length === 0) reasons.push('没有符合版位/栏目/地区/刊期的核定校样');
  for (const edition of candidates) {
    for (const other of state.contracts) {
      if (other.edition === edition.id && other.slot === req.slot && other.district === req.district) {
        conflicts.push(`版位 ${req.slot} 在 ${req.district} 已售给 ${other.id}`);
      }
    }
    const quote = assessQuote(state, { editionId: edition.id, copies: req.minEffectiveCopies });
    if (!quote.acceptable) reasons.push(`版本 ${edition.id} 最低有效印量 ${req.minEffectiveCopies} 不可满足：${quote.reasons.join('；')}`);
  }
  for (const entry of req.makeGood) {
    if (entry !== 'rebate' && !state.edition(entry)) reasons.push(`补刊选择 ${entry} 不是已登记版本`);
  }
  return {
    acceptable: reasons.length === 0 && conflicts.length === 0,
    candidateEditions: candidates.map(edition => edition.id),
    conflicts,
    reasons,
  };
}
