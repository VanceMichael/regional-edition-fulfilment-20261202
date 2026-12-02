/**
 * 分头结账：广告账、印厂结款与纸厂退款分别形成，
 * 实际收款、退款及付款分项不能互相替代或挪用平账。
 * 金额以 XEN 最小单位记。
 */
import { contractFulfilment } from './contracts.ts';
import { slotCapacity } from './capacity.ts';
import { slotMinutes, type PressState } from './state.ts';

export interface AdLedgerLine {
  contractId: string;
  district: string;
  edition: string;
  slot: string;
  /** 已收预付（实际收款分项）。 */
  receivedMinor: number;
  /** 履约部分对应收入。 */
  earnedMinor: number;
  /** 已登记退款/折价（退款分项）。 */
  rebatedMinor: number;
  /** 已承诺补刊折算占用。 */
  makeGoodMinor: number;
  /** 未兑现且未补偿的余额，不得被其他款项挪用。 */
  outstandingMinor: number;
}

export interface PressLedgerLine {
  plant: string;
  slotId: string;
  /** 实际用纸（张）。 */
  sheetsUsed: number;
  /** 实际机时（分钟，含换版）。 */
  machineMinutes: number;
  /** 其中换版占用分钟（拆版部分单列）。 */
  changeoverMinutes: number;
  /** 各版本占用明细。 */
  byEdition: { edition: string; sheets: number }[];
}

export interface PaperLedgerLine {
  supplier: string;
  lot: string;
  sheets: number;
  refundMinor: number;
  currency: 'XEN';
}

/** 代理/车次维度的签收结算：按区域与真实签收，晚到记录仍归原车次原地区。 */
export interface AgentLedgerLine {
  routeId: string;
  district: string;
  delivered: number;
  returned: number;
  rejected: number;
  effective: number;
}

export interface Settlement {
  currency: 'XEN';
  ad: AdLedgerLine[];
  press: PressLedgerLine[];
  paper: PaperLedgerLine[];
  agents: AgentLedgerLine[];
}

export function adLedger(state: PressState): AdLedgerLine[] {
  return state.contracts.map(contract => {
    const fulfilment = contractFulfilment(state, contract);
    let rebatedMinor = 0;
    let makeGoodMinor = 0;
    for (const comp of state.compensations.filter(row => row.contractId === contract.id)) {
      if (comp.kind === 'rebate') {
        rebatedMinor += comp.amount;
      } else {
        const perCopy = contract.bookedCopies > 0 ? contract.prepaymentMinor / contract.bookedCopies : 0;
        makeGoodMinor += Math.round(perCopy * comp.amount);
      }
    }
    return {
      contractId: contract.id,
      district: contract.district,
      edition: contract.edition,
      slot: contract.slot,
      receivedMinor: contract.prepaymentMinor,
      earnedMinor: fulfilment.earnedMinor,
      rebatedMinor,
      makeGoodMinor,
      outstandingMinor: Math.max(0, fulfilment.unfulfilledMinor - rebatedMinor - makeGoodMinor),
    };
  });
}

export function pressLedger(state: PressState): PressLedgerLine[] {
  return state.slots.map(slot => {
    const cap = slotCapacity(state, slot);
    const byEdition = new Map<string, number>();
    for (const view of state.bundleView()) {
      if (view.pressSlot !== slot.id || view.operation === 'CANCELLED') continue;
      byEdition.set(view.edition, (byEdition.get(view.edition) ?? 0) + view.sheets);
    }
    return {
      plant: slot.plant,
      slotId: slot.id,
      sheetsUsed: cap.committedSheets,
      machineMinutes: Math.round(cap.usedMinutes * 100) / 100,
      changeoverMinutes: cap.changeoverMinutes,
      byEdition: [...byEdition.entries()].map(([edition, sheets]) => ({ edition, sheets })),
    };
  }).filter(line => line.sheetsUsed > 0 || line.changeoverMinutes > 0);
}

export function agentLedger(state: PressState): AgentLedgerLine[] {
  const lines = new Map<string, AgentLedgerLine>();
  for (const row of state.deliveries) {
    const route = state.route(row.route);
    const key = `${row.route}|${row.district}`;
    const line = lines.get(key) ?? {
      routeId: row.route,
      district: row.district,
      delivered: 0,
      returned: 0,
      rejected: 0,
      effective: 0,
    };
    if (row.outcome === 'DELIVERED') line.delivered += row.copies;
    if (row.outcome === 'RETURNED') line.returned += row.copies;
    if (row.outcome === 'REJECTED') line.rejected += row.copies;
    // 有效签收以印厂释放与车次时限为准，与上面分项独立推导。
    line.effective = route
      ? state.effectiveDelivered(row.edition, row.district)
      : line.effective;
    lines.set(key, line);
  }
  return [...lines.values()];
}

export function settlement(state: PressState, paper: PaperLedgerLine[]): Settlement {
  return {
    currency: 'XEN',
    ad: adLedger(state),
    press: pressLedger(state),
    paper,
    agents: agentLedger(state),
  };
}

/** 印厂机时利用率参考：完整时段见 slotCapacity。 */
export function slotUtilisation(state: PressState, slotId: string): number {
  const slot = state.slots.find(row => row.id === slotId);
  if (!slot) return 0;
  const full = slotMinutes(slot);
  if (full <= 0) return 0;
  return slotCapacity(state, slot).usedMinutes / full;
}
