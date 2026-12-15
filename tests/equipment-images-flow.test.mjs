import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const source = name => readFileSync(resolve(root, name), 'utf8');
const images = require(resolve(root, 'equipment-images.js'));
const home = require(resolve(root, 'module-home.js'));
const controlBoard = require(resolve(root, 'control-board.js'));

test('imagem segue o vínculo real e dá prioridade ao PC no terminal', () => {
  assert.deepEqual(images.sourceOf({ managementRecordId: 'pc-1', inventoryItemId: 'inv-1' }, 'control'),
    { kind: 'management', id: 'pc-1' });
  assert.deepEqual(images.sourceOf({ inventoryItemId: 'inv-1', supplyUnitId: 'unit-1' }, 'control'),
    { kind: 'inventory', id: 'inv-1' });
  assert.deepEqual(images.sourceOf({ supplyUnitId: 'unit-1' }, 'control'),
    { kind: 'supply', id: 'unit-1' });
  assert.deepEqual(images.sourceOf({ sourceModule: 'management', sourceRecordId: 'pc-2', inventoryItemId: 'inv-2' }, 'flux'),
    { kind: 'management', id: 'pc-2' });
  assert.deepEqual(images.sourceOf({ sourceModule: 'control', sourceRecordId: 'maintenance-1' }, 'flux'),
    { kind: 'control', id: 'maintenance-1' });
  assert.equal(images.sourceOf({ equipment: 'PC sem vínculo', tag: 'TAG123' }, 'control'), null);
});

test('Controle TI e Flux resolvem a mesma foto do PC pela cadeia de IDs', async () => {
  const imagePath = 'management/12345678-1234-1234-1234-123456789abc.webp';
  const rows = {
    module_records: { pc: { payload: { equipment: 'PC instalado', imagePath } } },
    control_items: { maintenance: { management_record_id: 'pc', inventory_item_id: null, supply_unit_id: null } },
    flux_items: { transfer: { source_module: 'control', source_record_id: 'maintenance', inventory_item_id: null } },
    inventory_items: { monitor: { table_id: 'monitors', brand: 'Dell', model: 'E1916Hf' } },
    module_tables: { monitors: { name: 'MONITORES' } },
    supply_units: { unit: { supply_id: 'supply', variant_id: 'variant' } },
    supplies: { supply: { id: 'supply', name: 'MONITORES', category: 'MONITORES',
      inventory_group_key: 'MONITORES', brand: '', model: '', image_path: 'parent.webp' } },
    supply_variants: { variant: { id: 'variant', supply_id: 'supply', inventory_brand: 'Dell',
      inventory_model: 'E1916Hf', inventory_variant_key: 'dell\u001fE1916Hf', image_path: 'monitor.webp' } }
  };
  const db = {
    from(table) {
      return { select() { return this; }, eq(_field, id) { this.id = id; return this; },
        not() { return this; }, order() { return this; },
        async range(start, end) { return { data: Object.values(rows[table] || {}).slice(start, end + 1), error: null }; },
        async maybeSingle() { return { data: rows[table]?.[this.id] || null, error: null }; } };
    },
    storage: { from() { return { async createSignedUrl(path) { return { data: { signedUrl: `signed:${path}` }, error: null }; } }; } }
  };
  const window = { AldeckotSupabase: { async init() { return { client: db }; } },
    AldeckotInventoryImages: require(resolve(root, 'inventory-images.js')) };
  runInNewContext(source('equipment-images.js'), { window });
  const path = await window.AldeckotEquipmentImages.pathForSource(db, { kind: 'management', id: 'pc' });
  assert.equal(path, imagePath);
  const controlUrl = await window.AldeckotEquipmentImages.urlForItem({ managementRecordId: 'pc' }, 'control');
  const fluxUrl = await window.AldeckotEquipmentImages.urlForItem({ sourceModule: 'flux', sourceRecordId: 'transfer' }, 'flux');
  assert.equal(controlUrl, `signed:${imagePath}`);
  assert.equal(fluxUrl, controlUrl);
  assert.equal(await window.AldeckotEquipmentImages.urlForItem({ supplyUnitId: 'unit' }, 'control'), 'signed:monitor.webp');
  assert.equal(await window.AldeckotEquipmentImages.urlForItem({ inventoryItemId: 'monitor' }, 'control'), 'signed:monitor.webp');
});

test('Flux e Controle TI usam apenas marca e modelo inequívocos sem vínculo', async () => {
  const catalog = require(resolve(root, 'inventory-images.js'));
  const supplies = [
    { id: 'a', category: 'Máquinas de cartão', brand: 'Gertec', model: 'PPC 930', image_path: 'ppc.webp' },
    { id: 'b', category: '', brand: 'APC', model: 'BX 600', image_path: 'apc.webp' }
  ];
  const db = {
    from(table) {
      return { select() { return this; }, not() { return this; }, order() { return this; },
        async range(from, to) { return { data: (table === 'supplies' ? supplies : []).slice(from, to + 1), error: null }; } };
    },
    storage: { from() { return { async createSignedUrl(path) {
      return { data: { signedUrl: `signed:${path}` }, error: null };
    } }; } }
  };
  const window = { AldeckotSupabase: { async init() { return { client: db }; } },
    AldeckotInventoryImages: catalog };
  runInNewContext(source('equipment-images.js'), { window });
  const service = window.AldeckotEquipmentImages;
  assert.equal(await service.urlForItem({ brand: ' GERTEC ', model: 'PPC930' }, 'flux'), 'signed:ppc.webp');
  assert.equal(await service.urlForItem({ brand: 'Gertec', model: 'PPC-930' }, 'control'), 'signed:ppc.webp');
  assert.equal(await service.urlForItem({ brand: 'Gertec', model: 'unknown' }, 'control'), '');
  assert.equal(await service.urlForItem({ brand: '', model: 'PPC 930' }, 'control'), '');
  assert.equal(await service.urlForItem({ brand: 'APC', model: 'BX600' }, 'flux'), 'signed:apc.webp');
  supplies[0].image_path = 'ppc-new.webp';
  service.invalidateCatalog();
  assert.equal(await service.urlForItem({ brand: 'Gertec', model: 'PPC 930' }, 'flux'), 'signed:ppc-new.webp');
  supplies.push({ id: 'c', category: 'Máquinas de cartão', brand: 'Gertec', model: 'PPC930', image_path: 'other.webp' });
  service.invalidateCatalog();
  assert.equal(await service.urlForItem({ brand: 'Gertec', model: 'PPC930' }, 'flux'), '');
});

test('modais de equipamentos seguem os limites reais do modal de Suprimentos', () => {
  const supplies = source('supplies-rebuild.css');
  const equipment = source('equipment-detail-view.css');
  const management = source('management-detail-dashboard.css');
  for (const rule of ['width:min(1230px,calc(100vw - 36px))', 'height:min(940px,92vh)', 'max-height:92vh']) {
    const compact = text => text.replaceAll(/\s/g, '');
    assert.ok(compact(supplies).includes(compact(rule)));
    assert.ok(compact(equipment).includes(compact(rule)));
    assert.ok(compact(management).includes(compact(rule)));
  }
  assert.match(equipment, /overflow-y:auto/);
  assert.match(management, /overflow-x: hidden/);
});

test('foto do PC permanece no payload do computador e não no terminal fixo', () => {
  const api = source('supabase-client.js');
  const transfer = source('supabase/049_fix_management_terminal_transfer_identity.sql');
  assert.match(api, /imagePath: payload\.imagePath \|\| ''/);
  assert.match(api, /imagePath: String\(item\.imagePath \|\| ''\)\.trim\(\)/);
  assert.match(api, /async setComputerImage\(id, file, expected = \{\}\)/);
  assert.match(api, /\.eq\('updated_at', record\.updated_at\)/);
  assert.match(transfer, /source_computer := source_row\.payload - array\['terminal', 'area', 'sector', 'location', 'isFixed', 'logs', 'lastActivity'\]/);
  assert.doesNotMatch(transfer, /source_computer :=[^;]*'imagePath'/);
  assert.match(source('management.js'), /if \(state\.modal\?\.type === 'details'\) mountComputerPhoto\(activeItem\(\)\)/);
  assert.ok(source('management.html').indexOf('equipment-images.js') < source('management.html').indexOf('management.js'));
});

test('Homes de Controle TI e Flux buscam e paginam em todas as tabelas', () => {
  const tables = [
    { id: 'a', name: 'Manutenção', items: [{ id: '1', equipment: 'Computador', tag: 'PC001', date: '2026-10-16' }] },
    { id: 'b', name: 'Devoluções', items: [{ id: '2', equipment: 'Monitor', tag: 'MON001', date: '2026-10-15' }] }
  ];
  assert.deepEqual(home.listing(tables, { query: '', view: 'recent', page: 1, pageSize: 1 }).rows.map(row => row.id), ['1', '2']);
  assert.deepEqual(home.listing(tables, { query: 'mon001', view: 'recent', page: 1, pageSize: 1 }).rows.map(row => row.id), ['2']);
  assert.deepEqual(home.listing(tables, { query: '', view: 'all', page: 2, pageSize: 1 }).rows.map(row => row.id), ['2']);
  assert.match(home.markup(tables, { query: '', view: 'recent', page: 1, pageSize: 25 }, 'flux', 'Flux'), /data-inv-module-search/);
  for (const module of ['flux', 'control']) {
    assert.doesNotMatch(home.markup(tables, { query: '', view: 'recent', page: 1, pageSize: 25 }, module, module), /inventory-global-view-button|Ver todos|Ver recentes/);
  }
  const controlHome = home.markup(tables, { query: '', view: 'recent', page: 1, pageSize: 25 }, 'control', 'Controle TI');
  assert.ok(controlHome.includes(controlBoard.tableHead()));
  assert.match(controlHome, /data-inv-table-id="a"/);
  assert.match(controlHome, /control-board-row-period/);
  assert.match(source('inventory.js'), /data-inv-module-home/);
});
