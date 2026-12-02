/**
 * 数据源装载：各家分别提供的印版、厂方承接、车次签收与结款资料。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  DeliveryRow,
  Feeds,
  PrintFact,
} from './types.ts';

const readJson = (dir: string, file: string) =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

const readNdjson = <T>(dir: string, file: string): T[] =>
  readFileSync(join(dir, file), 'utf8')
    .trim()
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => JSON.parse(line) as T);

const readCsv = (dir: string, file: string): string[][] =>
  readFileSync(join(dir, file), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map(line => line.split(','));

export function loadFeeds(dir: string): Feeds {
  const proofs = readJson(dir, 'proofs.json');
  const press = readJson(dir, 'press.json');
  const booking = readJson(dir, 'booking.json');
  const components = readJson(dir, 'components.json');

  const facts = readNdjson<PrintFact>(dir, 'print-facts.ndjson');
  const deliveries: DeliveryRow[] = readCsv(dir, 'delivery.csv').map(
    ([route, bundle, edition, district, outcome, copies, stateAt]) => ({
      route,
      bundle,
      edition,
      district,
      outcome: outcome as DeliveryRow['outcome'],
      copies: Number(copies),
      stateAt,
    }),
  );

  return {
    editions: proofs.editions,
    slots: press.slots,
    stock: press.stock,
    routes: press.routes,
    facts,
    deliveries,
    contracts: booking.contracts,
    components: components.components,
    binding: components.binding,
    vendorOffers: components.vendorOffers,
  };
}
