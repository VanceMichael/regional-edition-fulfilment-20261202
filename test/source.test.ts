import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string) => readFileSync(new URL('../samples/' + file, import.meta.url), 'utf8').trim();
const formats = JSON.parse(read('proofs.json')).editions;
const press = JSON.parse(read('press.json'));
const facts = read('print-facts.ndjson').split('\n').map(line => JSON.parse(line));

test('校样、纸型、占用时段及印厂实物回报可关联', () => {
  for (const fact of facts) {
    const edition = formats.find(row => row.id === fact.edition && row.proof === fact.trialProof);
    const slot = press.slots.find(row => row.id === fact.pressSlot);
    assert(edition && slot && edition.paper === slot.paper);
    assert(press.stock.some(row => row.id === slot.stock && row.paper === slot.paper));
  }
  const contracts = JSON.parse(read('booking.json')).contracts;
  assert(contracts.every(item => formats.some(row => row.id === item.edition && row.slot === item.slot && row.districts.includes(item.district))));
});

test('发行签收对应出厂包而非另区待检包', () => {
  const rows = read('delivery.csv').split('\n').slice(1).map(line => line.split(','));
  for (const [route, bundle, edition, district, , count] of rows) {
    assert(press.routes.some(row => row.id === route && row.district === district));
    assert(facts.some(row => row.bundle === bundle && row.edition === edition && Number(count) <= row.sheets && row.operation === 'RELEASED'));
  }
});

test('内页与不同厂的新版封面有独立的纸张和装订资料', () => {
  const { components, binding, vendorOffers } = JSON.parse(read('components.json'));
  const inner = components.find(row => row.kind === 'inner');
  const cover = components.find(row => row.kind === 'cover');
  assert(inner.plant !== cover.plant);
  assert(inner.compatibleWith.includes(cover.id) && cover.compatibleWith.includes(inner.id));
  assert(facts.some(row => row.bundle === inner.bundle && row.sheets === inner.printed));
  assert(binding.every(row => cover.allowedDistricts.includes(row.district)));
  assert(vendorOffers.every(row => press.stock.some(stock => stock.id === row.lot)));
});
