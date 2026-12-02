/**
 * 领域类型：印版校样、厂方承接、车次签收、广告合同与结款资料。
 * 各数据源由不同方分别提供，这里只做结构约定，不做互相改写。
 */

/** 校样登记（proofs.json 的每个地区版）。 */
export interface Edition {
  id: string;
  /** 允许发行的地区；更正一个地区版不会改写其他版本的此清单。 */
  districts: string[];
  /** 刊期（有效发行日）。 */
  date: string;
  paper: string;
  /** 校样编号，内容指纹随校样走。 */
  proof: string;
  /** 内容指纹。 */
  digest: string;
  topic: string;
  slot: string;
  status: 'APPROVED' | 'PULLED' | 'DRAFT';
}

/** 机台时段，左闭右开 [from, until)。 */
export interface PressSlot {
  id: string;
  plant: string;
  paper: string;
  /** 经厂确认可共版的纸型/面数/内容页组；null 表示独立报刊。 */
  groupId: string | null;
  from: string;
  until: string;
  /** 已扣正常调机损耗的最大良品量。 */
  maxGood: number;
  /** 中途改版停机分钟（上下机与复核）。 */
  changeMinutes: number;
  stock: string;
}

export interface PaperStock {
  id: string;
  paper: string;
  maxSheets: number;
}

export interface Route {
  id: string;
  district: string;
  departs: string;
  due: string;
  /** 车次可装/报摊承诺量。 */
  copies: number;
}

/** 印厂实物回报（print-facts.ndjson），只增不改。 */
export interface PrintFact {
  order: string;
  edition: string;
  trialProof: string;
  pressSlot: string;
  bundle: string;
  sheets: number;
  operation: 'ACCEPTED' | 'PRINTED' | 'QUARANTINE' | 'RELEASED' | 'CANCELLED';
  at: string;
}

/** 车次签收（delivery.csv），只增不改；晚到的拒收/错区不改写印刷记录。 */
export interface DeliveryRow {
  route: string;
  bundle: string;
  edition: string;
  district: string;
  outcome: 'DELIVERED' | 'RETURNED' | 'REJECTED';
  copies: number;
  stateAt: string;
}

/** 广告合同（booking.json）。 */
export interface Contract {
  id: string;
  district: string;
  slot: string;
  topic: string;
  edition: string;
  bookedCopies: number;
  /** 按版位与总量分摊的预付，XEN 最小单位。 */
  prepaymentMinor: number;
  /** 允许的补刊选择：其他版本 id 或 "rebate"（折价）。 */
  makeGood: string[];
  /** 可选的有效刊次日期范围。 */
  validFrom?: string;
  validTo?: string;
}

/** 组件登记（components.json）：可配对的新版封面与现有内页。 */
export interface Component {
  id: string;
  edition: string;
  kind: 'inner' | 'cover';
  proof: string;
  printed: number;
  state: 'APPROVED' | 'PRINTED' | 'QUARANTINE' | 'RELEASED';
  plant: string;
  bundle?: string;
  compatibleWith: string[];
  allowedDistricts?: string[];
}

export interface BindingSlot {
  id: string;
  plant: string;
  paper: string;
  starts: string;
  ends: string;
  copies: number;
  district: string;
}

export interface VendorOffer {
  supplier: string;
  lot: string;
  kind: 'scrapReturn';
  minorPerSheet: number;
  currency: 'XEN';
  validTo: string;
}

export interface Feeds {
  editions: Edition[];
  slots: PressSlot[];
  stock: PaperStock[];
  routes: Route[];
  facts: PrintFact[];
  deliveries: DeliveryRow[];
  contracts: Contract[];
  components: Component[];
  binding: BindingSlot[];
  vendorOffers: VendorOffer[];
}

/** 跨厂交接：接收方只接其明确确认的数量。 */
export interface Handover {
  componentId: string;
  fromPlant: string;
  toPlant: string;
  copies: number;
  confirmed: boolean;
  at: string;
}

/** 已确认的替代拼装成品。 */
export interface Assembly {
  id: string;
  innerId: string;
  coverId: string;
  bindingId: string;
  district: string;
  edition: string;
  proof: string;
  copies: number;
  bundle: string;
}

/** 折价/退款与补刊承诺，都挂在原合同上并受未履约额上限约束。 */
export interface Compensation {
  contractId: string;
  kind: 'rebate' | 'makeGood';
  /** rebate 为 XEN 最小单位；makeGood 为份数。 */
  amount: number;
  targetEdition?: string;
  at: string;
}
