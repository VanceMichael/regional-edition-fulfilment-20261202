/**
 * 替代拼装：经校样员核定的内页可折进另一地区当天版本的新封面。
 * 纸数、机时与送达截点独立核对；同一实物数量不得被多个成品包重复使用；
 * 跨厂交接只认接收方明确确认的数量。
 */
import type { PressState } from './state.ts';
import type { Assembly, Component } from './types.ts';

export interface AssemblyPlan {
  feasible: boolean;
  copies: number;
  district: string;
  edition: string;
  proof: string;
  limits: {
    innerReleased: number;
    innerHandedOver: number;
    coverQualified: number;
    bindingRemaining: number;
    routeRemaining: number | null;
  };
  reasons: string[];
}

const componentById = (state: PressState, id: string): Component | undefined =>
  state.components.find(row => row.id === id);

/** 内页已释放量：以印厂实物回报为准，扣除已被成品包用掉的部分。 */
function innerAvailable(state: PressState, inner: Component): { released: number; handedOver: number } {
  let released = inner.bundle ? state.releasedSheets(inner.bundle) : 0;
  if (inner.state === 'RELEASED' && released === 0) released = inner.printed;
  const usedByAssemblies = state.assemblies
    .filter(assembly => assembly.innerId === inner.id)
    .reduce((sum, assembly) => sum + assembly.copies, 0);
  // 接收厂只接明确确认的数量。
  const handedOver = state.handovers
    .filter(row => row.componentId === inner.id && row.confirmed)
    .reduce((sum, row) => sum + row.copies, 0);
  return {
    released: Math.max(0, released - usedByAssemblies),
    handedOver: Math.max(0, Math.min(handedOver, released) - usedByAssemblies),
  };
}

function coverAvailable(state: PressState, cover: Component): number {
  const used = state.assemblies
    .filter(assembly => assembly.coverId === cover.id)
    .reduce((sum, assembly) => sum + assembly.copies, 0);
  const qualified = cover.state === 'APPROVED' || cover.state === 'RELEASED' || cover.state === 'PRINTED'
    ? cover.printed
    : 0;
  return Math.max(0, qualified - used);
}

function bindingRemaining(state: PressState, bindingId: string): number {
  const binding = state.binding.find(row => row.id === bindingId);
  if (!binding) return 0;
  const used = state.assemblies
    .filter(assembly => assembly.bindingId === bindingId)
    .reduce((sum, assembly) => sum + assembly.copies, 0);
  return Math.max(0, binding.copies - used);
}

/**
 * 拼装前评估：新版封面须允许对应地区，内页须已登记并实际交接，
 * 装订时段、纸型与车次截点独立核对。
 */
export function planAssembly(
  state: PressState,
  args: { innerId: string; coverId: string; bindingId: string; routeId?: string },
): AssemblyPlan {
  const reasons: string[] = [];
  const inner = componentById(state, args.innerId);
  const cover = componentById(state, args.coverId);
  const binding = state.binding.find(row => row.id === args.bindingId);
  const empty = {
    innerReleased: 0,
    innerHandedOver: 0,
    coverQualified: 0,
    bindingRemaining: 0,
    routeRemaining: null as number | null,
  };
  if (!inner || !cover || !binding) {
    return { feasible: false, copies: 0, district: binding?.district ?? '', edition: inner?.edition ?? '', proof: inner?.proof ?? '', limits: empty, reasons: ['组件或装订时段未登记'] };
  }
  if (inner.kind !== 'inner') reasons.push(`${inner.id} 不是内页`);
  if (cover.kind !== 'cover') reasons.push(`${cover.id} 不是封面`);
  if (!inner.compatibleWith.includes(cover.id) || !cover.compatibleWith.includes(inner.id)) {
    reasons.push('封面与内页未登记为可配对');
  }
  if (inner.proof !== cover.proof) reasons.push(`校样不一致：内页 ${inner.proof} / 封面 ${cover.proof}`);
  const edition = state.edition(inner.edition);
  if (!edition || edition.status !== 'APPROVED') reasons.push('内页校样未核定');
  if (cover.allowedDistricts && !cover.allowedDistricts.includes(binding.district)) {
    reasons.push(`封面未登记允许在 ${binding.district} 发行`);
  }
  if (edition && !edition.districts.includes(binding.district)) {
    reasons.push(`版本 ${edition.id} 不允许在 ${binding.district} 发行`);
  }
  if (edition && binding.paper !== edition.paper) reasons.push(`装订纸型 ${binding.paper} 与版本 ${edition.paper} 不符`);

  const innerAvail = innerAvailable(state, inner);
  // 跨厂拼装时以确认交接量为准；同厂可直接用已释放量。
  const innerUsable = inner.plant === binding.plant ? innerAvail.released : innerAvail.handedOver;
  if (innerUsable <= 0) {
    reasons.push(inner.plant === binding.plant ? '内页尚未释放' : '接收厂尚未确认交接内页');
  }
  const coverQty = coverAvailable(state, cover);
  if (coverQty <= 0) reasons.push('合格封面不足');
  const bindQty = bindingRemaining(state, binding.id);
  if (bindQty <= 0) reasons.push('装订时段余量不足');

  let routeRemaining: number | null = null;
  if (args.routeId) {
    const route = state.route(args.routeId);
    if (!route) {
      reasons.push(`未知车次 ${args.routeId}`);
    } else {
      if (route.district !== binding.district) reasons.push(`车次去向 ${route.district} 与装订地区 ${binding.district} 不符`);
      if (Date.parse(route.departs) < Date.parse(binding.ends)) reasons.push(`装订结束 ${binding.ends} 晚于发车 ${route.departs}`);
      routeRemaining = state.routeRemaining(route.id);
      if (routeRemaining <= 0) reasons.push('车次余量不足');
    }
  }

  const copies = Math.min(
    innerUsable,
    coverQty,
    bindQty,
    routeRemaining ?? Number.POSITIVE_INFINITY,
  );
  const limits = {
    innerReleased: innerAvail.released,
    innerHandedOver: innerAvail.handedOver,
    coverQualified: coverQty,
    bindingRemaining: bindQty,
    routeRemaining,
  };
  if (copies <= 0 && reasons.length === 0) reasons.push('可用实物为零');
  return {
    feasible: reasons.length === 0 && copies > 0,
    copies: Math.max(0, copies),
    district: binding.district,
    edition: inner.edition,
    proof: inner.proof,
    limits,
    reasons,
  };
}

/** 确认拼装：占用内页、封面与装订量，生成可发成品包。 */
export function confirmAssembly(
  state: PressState,
  args: { innerId: string; coverId: string; bindingId: string; copies: number; bundle: string },
): { ok: boolean; assembly?: Assembly; reason?: string } {
  const plan = planAssembly(state, args);
  if (!plan.feasible) return { ok: false, reason: `拼装不可行：${plan.reasons.join('；')}` };
  if (args.copies > plan.copies) return { ok: false, reason: `申请 ${args.copies} 超出可拼装 ${plan.copies}` };
  const assembly: Assembly = {
    id: `AS-${state.assemblies.length + 1}`,
    innerId: args.innerId,
    coverId: args.coverId,
    bindingId: args.bindingId,
    district: plan.district,
    edition: plan.edition,
    proof: plan.proof,
    copies: args.copies,
    bundle: args.bundle,
  };
  state.recordAssembly(assembly);
  return { ok: true, assembly };
}

export interface ScrapReturn {
  supplier: string;
  lot: string;
  sheets: number;
  refundMinor: number;
  currency: 'XEN';
}

/**
 * 不可用封面退回纸厂：按纸厂报价与有效期核退款。
 * 退款凭据独立于广告折价，不做互相抵销。
 */
export function scrapReturn(
  state: PressState,
  args: { lot: string; sheets: number; at: string },
): { ok: boolean; refund?: ScrapReturn; reason?: string } {
  const offer = state.vendorOffers.find(row => row.lot === args.lot && row.kind === 'scrapReturn');
  if (!offer) return { ok: false, reason: `纸厂未对纸批 ${args.lot} 报价` };
  if (Date.parse(args.at) > Date.parse(offer.validTo)) return { ok: false, reason: `报价已于 ${offer.validTo} 失效` };
  const stock = state.stock.find(row => row.id === args.lot);
  if (!stock) return { ok: false, reason: `未知纸批 ${args.lot}` };
  const used = state.stockUsed(args.lot);
  const returnable = stock.maxSheets - used;
  if (args.sheets > returnable) return { ok: false, reason: `可退 ${returnable} < 申请 ${args.sheets}` };
  return {
    ok: true,
    refund: {
      supplier: offer.supplier,
      lot: args.lot,
      sheets: args.sheets,
      refundMinor: args.sheets * offer.minorPerSheet,
      currency: 'XEN',
    },
  };
}
