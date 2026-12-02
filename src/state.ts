/**
 * 实物状态：印刷事实与车次签收都是只增不改的事件流。
 * 已印合格张、厂方待检包与正确地区签收包作用不同，分开推导；
 * 晚到的拒收/错区签收只追加，不改写已有印刷记录。
 */
import type {
  Assembly,
  BindingSlot,
  Compensation,
  Component,
  Contract,
  DeliveryRow,
  Edition,
  Feeds,
  Handover,
  PaperStock,
  PressSlot,
  PrintFact,
  Route,
  VendorOffer,
} from './types.ts';

export interface BundleView {
  bundle: string;
  edition: string;
  pressSlot: string;
  order: string;
  sheets: number;
  operation: PrintFact['operation'];
  at: string;
}

const minutes = (iso: string) => Date.parse(iso) / 60000;

export class PressState {
  readonly editions: Edition[];
  readonly routes: Route[];
  readonly facts: PrintFact[] = [];
  readonly deliveries: DeliveryRow[] = [];
  readonly handovers: Handover[] = [];
  readonly assemblies: Assembly[] = [];
  readonly compensations: Compensation[] = [];
  readonly slots: PressSlot[];
  readonly stock: PaperStock[];
  readonly contracts: Contract[];
  readonly components: Component[];
  readonly binding: BindingSlot[];
  readonly vendorOffers: VendorOffer[];

  constructor(feeds: Feeds) {
    this.editions = feeds.editions;
    this.slots = feeds.slots;
    this.stock = feeds.stock;
    this.routes = feeds.routes;
    this.contracts = feeds.contracts;
    this.components = feeds.components;
    this.binding = feeds.binding;
    this.vendorOffers = feeds.vendorOffers;
    for (const fact of feeds.facts) this.recordFact(fact);
    for (const row of feeds.deliveries) this.recordDelivery(row);
  }

  /** 追加一条印厂实物回报；历史事实不可改写。 */
  recordFact(fact: PrintFact): void {
    this.facts.push({ ...fact });
  }

  /** 追加一条车次签收；晚到的记录只影响其后的推导。 */
  recordDelivery(row: DeliveryRow): void {
    this.deliveries.push({ ...row });
  }

  recordHandover(handover: Handover): void {
    this.handovers.push({ ...handover });
  }

  recordAssembly(assembly: Assembly): void {
    this.assemblies.push({ ...assembly });
  }

  recordCompensation(comp: Compensation): void {
    this.compensations.push({ ...comp });
  }

  /** 组件生产回报：封面/内页的产量与状态按最新登记生效。 */
  recordComponentOutput(update: { id: string; printed: number; state: Component['state'] }): void {
    const component = this.components.find(row => row.id === update.id);
    if (component) {
      component.printed = update.printed;
      component.state = update.state;
    }
  }

  edition(id: string): Edition | undefined {
    return this.editions.find(row => row.id === id);
  }

  route(id: string): Route | undefined {
    return this.routes.find(row => row.id === id);
  }

  /** 每个包按时间取最新一条事实，得到当前状态。 */
  bundleView(): BundleView[] {
    const latest = new Map<string, PrintFact>();
    for (const fact of this.facts) {
      const prev = latest.get(fact.bundle);
      if (!prev || Date.parse(fact.at) >= Date.parse(prev.at)) latest.set(fact.bundle, fact);
    }
    return [...latest.values()].map(fact => ({
      bundle: fact.bundle,
      edition: fact.edition,
      pressSlot: fact.pressSlot,
      order: fact.order,
      sheets: fact.sheets,
      operation: fact.operation,
      at: fact.at,
    }));
  }

  /** 机台上仍被占用的量：已承诺/已印/待检/已释放都继续占机时和纸。 */
  committedSheets(slotId: string): number {
    return this.bundleView()
      .filter(view => view.pressSlot === slotId && view.operation !== 'CANCELLED')
      .reduce((sum, view) => sum + view.sheets, 0);
  }

  /** 机台上已承诺的版本集合（用于换版次数）。 */
  committedEditions(slotId: string): string[] {
    const seen = new Set<string>();
    for (const view of this.bundleView()) {
      if (view.pressSlot === slotId && view.operation !== 'CANCELLED') seen.add(view.edition);
    }
    return [...seen];
  }

  /** 纸库实物的已领用量。 */
  stockUsed(stockId: string): number {
    const slotIds = this.slots.filter(slot => slot.stock === stockId).map(slot => slot.id);
    return slotIds.reduce((sum, id) => sum + this.committedSheets(id), 0);
  }

  /** 出厂回单：包已 RELEASED 才允许发车。 */
  releasedAt(bundle: string): string | null {
    const view = this.bundleView().find(row => row.bundle === bundle);
    return view && view.operation === 'RELEASED' ? view.at : null;
  }

  releasedSheets(bundle: string): number {
    const view = this.bundleView().find(row => row.bundle === bundle);
    return view && view.operation === 'RELEASED' ? view.sheets : 0;
  }

  /**
   * 某版本在某地区的有效签收：
   * 只计 RELEASED 包、车次与地区一致、不晚于 due 的 DELIVERED，减去 RETURNED；
   * 错区、晚达、拒收均不计。版本须允许在该地区发行。
   */
  effectiveDelivered(editionId: string, district: string): number {
    const edition = this.edition(editionId);
    if (!edition || !edition.districts.includes(district)) return 0;
    let delivered = 0;
    let returned = 0;
    for (const row of this.deliveries) {
      if (row.edition !== editionId || row.district !== district) continue;
      const route = this.route(row.route);
      if (!route || route.district !== district) continue;
      const releasedAt = this.releasedAt(row.bundle);
      if (!releasedAt || Date.parse(releasedAt) > Date.parse(row.stateAt)) continue;
      if (row.outcome === 'DELIVERED' && Date.parse(row.stateAt) <= Date.parse(route.due)) {
        delivered += row.copies;
      } else if (row.outcome === 'RETURNED') {
        returned += row.copies;
      }
    }
    return Math.max(0, delivered - returned);
  }

  /** 车次已装量（发出即占用，含退回与拒收）。 */
  routeLoad(routeId: string): number {
    return this.deliveries
      .filter(row => row.route === routeId)
      .reduce((sum, row) => sum + row.copies, 0);
  }

  routeRemaining(routeId: string): number {
    const route = this.route(routeId);
    return route ? Math.max(0, route.copies - this.routeLoad(routeId)) : 0;
  }

  /**
   * 某地区当前可继续发车的量：已释放、版本允许在该地区卖、
   * 且尚未被任何车次签收记录占用。各车次独立装车，
   * 一批待检不阻塞其他地区。
   */
  dispatchable(district: string): { bundle: string; edition: string; copies: number }[] {
    const shipped = new Map<string, number>();
    for (const row of this.deliveries) {
      shipped.set(row.bundle, (shipped.get(row.bundle) ?? 0) + row.copies);
    }
    const out: { bundle: string; edition: string; copies: number }[] = [];
    for (const view of this.bundleView()) {
      if (view.operation !== 'RELEASED') continue;
      const edition = this.edition(view.edition);
      if (!edition || !edition.districts.includes(district)) continue;
      const left = view.sheets - (shipped.get(view.bundle) ?? 0);
      if (left > 0) out.push({ bundle: view.bundle, edition: view.edition, copies: left });
    }
    return out;
  }

  /** 订单进度：承诺量、已释放量、已签收量分开看，不把同一批有效张重复再派。 */
  orderProgress(order: string): { committed: number; released: number; delivered: number } {
    const views = this.bundleView().filter(view => view.order === order);
    const committed = views
      .filter(view => view.operation !== 'CANCELLED')
      .reduce((sum, view) => sum + view.sheets, 0);
    const released = views
      .filter(view => view.operation === 'RELEASED')
      .reduce((sum, view) => sum + view.sheets, 0);
    const bundles = new Set(views.map(view => view.bundle));
    const delivered = this.deliveries
      .filter(row => bundles.has(row.bundle) && row.outcome === 'DELIVERED')
      .reduce((sum, row) => sum + row.copies, 0);
    return { committed, released, delivered };
  }
}

export const slotMinutes = (slot: { from: string; until: string }) =>
  minutes(slot.until) - minutes(slot.from);
