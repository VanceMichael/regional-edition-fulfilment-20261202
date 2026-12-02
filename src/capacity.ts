/**
 * 机台、纸路与分发能力核算。
 * 纯印制有效产出 = maxGood 按完整时段比例折算，向下取整到张；
 * 已承诺量继续占机时与纸；中途改版按 changeMinutes 占机时。
 */
import { slotMinutes, type PressState } from './state.ts';
import type { PressSlot } from './types.ts';

export interface SlotCapacity {
  slotId: string;
  plant: string;
  fullMinutes: number;
  committedSheets: number;
  changeoverMinutes: number;
  usedMinutes: number;
  remainingMinutes: number;
  /** 剩余可印良品（向下取整到张）。 */
  remainingGood: number;
  paperRemaining: number;
}

export function slotCapacity(state: PressState, slot: PressSlot): SlotCapacity {
  const fullMinutes = slotMinutes(slot);
  const committed = state.committedSheets(slot.id);
  const editions = state.committedEditions(slot.id);
  const changeoverMinutes = Math.max(0, editions.length - 1) * slot.changeMinutes;
  const rate = slot.maxGood / fullMinutes;
  const printMinutes = committed / rate;
  const usedMinutes = printMinutes + changeoverMinutes;
  const remainingMinutes = Math.max(0, fullMinutes - usedMinutes);
  const stock = state.stock.find(row => row.id === slot.stock);
  const paperRemaining = stock ? stock.maxSheets - state.stockUsed(stock.id) : 0;
  return {
    slotId: slot.id,
    plant: slot.plant,
    fullMinutes,
    committedSheets: committed,
    changeoverMinutes,
    usedMinutes,
    remainingMinutes,
    remainingGood: Math.floor(rate * remainingMinutes),
    paperRemaining,
  };
}

export interface QuoteRequest {
  editionId: string;
  copies: number;
}

export interface QuoteOption {
  slotId: string;
  plant: string;
  feasible: boolean;
  /** 上机前还需一次换版的分钟数。 */
  changeoverNeeded: number;
  printableGood: number;
  paperRemaining: number;
  reasons: string[];
}

export interface QuoteAssessment {
  editionId: string;
  copies: number;
  press: QuoteOption[];
  distribution: {
    routeId: string;
    district: string;
    remaining: number;
    departs: string;
    feasible: boolean;
    reasons: string[];
  }[];
  acceptable: boolean;
  reasons: string[];
}

const sameDay = (iso: string, date: string) => iso.slice(0, 10) === date;

/**
 * 改期或换地区报价的事前评估：
 * 是否还有能印这份有效校样的机台纸路、厂方换版窗口与有效分发能力。
 */
export function assessQuote(state: PressState, req: QuoteRequest): QuoteAssessment {
  const edition = state.edition(req.editionId);
  const reasons: string[] = [];
  if (!edition) {
    return { editionId: req.editionId, copies: req.copies, press: [], distribution: [], acceptable: false, reasons: [`未知版本 ${req.editionId}`] };
  }
  if (edition.status !== 'APPROVED') reasons.push(`校样 ${edition.proof} 状态为 ${edition.status}，不可上机`);

  const press: QuoteOption[] = state.slots.map(slot => {
    const slotReasons: string[] = [];
    const cap = slotCapacity(state, slot);
    let changeoverNeeded = 0;
    if (slot.paper !== edition.paper) slotReasons.push(`纸型不符：机台 ${slot.paper} / 校样 ${edition.paper}`);
    if (!sameDay(slot.from, edition.date)) slotReasons.push(`机台时段 ${slot.from.slice(0, 10)} 不在刊期 ${edition.date}`);
    const editionsOnSlot = state.committedEditions(slot.id);
    if (editionsOnSlot.length > 0 && !editionsOnSlot.includes(edition.id)) {
      changeoverNeeded = slot.changeMinutes;
      if (slot.groupId === null) slotReasons.push('独立报刊机台未确认共版分组');
    }
    const rate = slot.maxGood / slotMinutes(slot);
    const printableGood = Math.floor(rate * Math.max(0, cap.remainingMinutes - changeoverNeeded));
    if (printableGood < req.copies) slotReasons.push(`机时不足：可印 ${printableGood} < 需求 ${req.copies}`);
    if (cap.paperRemaining < req.copies) slotReasons.push(`纸张不足：余 ${cap.paperRemaining} < 需求 ${req.copies}`);
    return {
      slotId: slot.id,
      plant: slot.plant,
      feasible: slotReasons.length === 0,
      changeoverNeeded,
      printableGood,
      paperRemaining: cap.paperRemaining,
      reasons: slotReasons,
    };
  });

  const distribution = state.routes
    .filter(route => edition.districts.includes(route.district))
    .map(route => {
      const routeReasons: string[] = [];
      const remaining = state.routeRemaining(route.id);
      if (!sameDay(route.departs, edition.date)) routeReasons.push(`车次日期 ${route.departs.slice(0, 10)} 不在刊期 ${edition.date}`);
      if (remaining < req.copies) routeReasons.push(`车次余量 ${remaining} < 需求 ${req.copies}`);
      const pressOk = press.some(option => option.feasible);
      if (pressOk) {
        const slot = state.slots.find(row => row.id === press.find(option => option.feasible)!.slotId)!;
        if (Date.parse(slot.until) > Date.parse(route.departs)) routeReasons.push(`机台结束 ${slot.until} 晚于发车 ${route.departs}`);
      }
      return { routeId: route.id, district: route.district, remaining, departs: route.departs, feasible: routeReasons.length === 0, reasons: routeReasons };
    });

  const anyPress = press.some(option => option.feasible);
  const anyRoute = distribution.some(option => option.feasible);
  if (!anyPress) reasons.push('没有可印此校样的机台纸路');
  if (!anyRoute) reasons.push('没有有效分发能力');
  return {
    editionId: req.editionId,
    copies: req.copies,
    press,
    distribution,
    acceptable: reasons.length === 0 && anyPress && anyRoute,
    reasons,
  };
}

export interface ChangeoverAssessment {
  slotId: string;
  /** 拆版后各保留版本是否仍能在同一窗内分开印完。 */
  kept: { edition: string; sheets: number; feasible: boolean }[];
  changeoverMinutes: number;
  remainingMinutes: number;
  feasible: boolean;
  reasons: string[];
}

/**
 * 一个地区版改版后，原拼版其余版段能否先印完：
 * 由拆版换版分钟、可换版时段与合用纸张判定，拆版部分的使用量单列。
 */
export function assessChangeover(
  state: PressState,
  slotId: string,
  droppedEditionIds: string[],
): ChangeoverAssessment {
  const slot = state.slots.find(row => row.id === slotId);
  const reasons: string[] = [];
  if (!slot) {
    return { slotId, kept: [], changeoverMinutes: 0, remainingMinutes: 0, feasible: false, reasons: [`未知机台时段 ${slotId}`] };
  }
  const views = state.bundleView().filter(view => view.pressSlot === slotId && view.operation !== 'CANCELLED');
  const keptSheets = new Map<string, number>();
  for (const view of views) {
    if (droppedEditionIds.includes(view.edition)) continue;
    keptSheets.set(view.edition, (keptSheets.get(view.edition) ?? 0) + view.sheets);
  }
  const fullMinutes = slotMinutes(slot);
  const rate = slot.maxGood / fullMinutes;
  const kept = [...keptSheets.entries()].map(([edition, sheets]) => ({ edition, sheets, feasible: true }));
  // 拆版后每个保留版本段都要一次上下机与复核。
  const changeoverMinutes = kept.length > 0 ? kept.length * slot.changeMinutes : 0;
  const printMinutes = kept.reduce((sum, row) => sum + row.sheets / rate, 0);
  const remainingMinutes = fullMinutes - printMinutes - changeoverMinutes;
  const stock = state.stock.find(row => row.id === slot.stock);
  const keptTotal = kept.reduce((sum, row) => sum + row.sheets, 0);
  if (stock && keptTotal > stock.maxSheets) reasons.push(`合用纸张不足：保留 ${keptTotal} > 纸库 ${stock.maxSheets}`);
  if (remainingMinutes < 0) reasons.push(`换版后机时不足：缺 ${Math.ceil(-remainingMinutes)} 分钟`);
  for (const row of kept) {
    row.feasible = remainingMinutes >= 0 && reasons.length === 0;
  }
  return {
    slotId,
    kept,
    changeoverMinutes,
    remainingMinutes,
    feasible: reasons.length === 0,
    reasons,
  };
}
