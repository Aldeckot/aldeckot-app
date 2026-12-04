import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
const pages = ['index.html', 'login.html', 'inventory.html', 'management.html', 'control.html', 'flux.html', 'nfe.html', 'supplies.html', 'settings.html'];

test('todas as páginas principais possuem monitoramento e carregamento global', () => {
  for (const page of pages) {
    const source = readFileSync(resolve(root, page), 'utf8');
    assert.match(source, /error-monitor\.js/);
    assert.match(source, /loading-indicator\.js/);
  }
});

test('todas as páginas principais usam o ícone oficial na aba do navegador', () => {
  assert.equal(existsSync(resolve(root, 'assets/aldeckot-favicon.png')), true);
  for (const page of pages) {
    const source = readFileSync(resolve(root, page), 'utf8');
    assert.match(source, /rel="icon" type="image\/png" href="assets\/aldeckot-favicon\.png\?v=2\.0\.\d+"/);
  }
});

test('as telas permanecem disponíveis durante consultas e atualizações automáticas', () => {
  const loading = readFileSync(resolve(root, 'loading-indicator.js'), 'utf8');
  const home = readFileSync(resolve(root, 'index.html'), 'utf8');

  assert.match(loading, /const requestMethod = \(input, options\) => String\(/);
  assert.match(loading, /const isReadOnlyRpc = input => \/\\\/rpc\\\//);
  assert.match(loading, /isMarkedBackgroundRequest/);
  assert.match(loading, /x-aldeckot-background/);
  assert.match(loading, /return \['GET', 'HEAD'\]\.includes\(requestMethod\(input, options\)\) \|\| isReadOnlyRpc\(input\) \|\| isMarkedBackgroundRequest\(input, options\);/);
  assert.match(loading, /return isBackgroundRequest\(input, options\) \? request : track\(request\);/);
  assert.ok(home.includes(`loading-indicator.js?v=${appVersion}`));
  for (const page of pages) {
    const source = readFileSync(resolve(root, page), 'utf8');
    assert.ok(source.includes(`loading-indicator.js?v=${appVersion}`));
  }
});

test('os artefatos operacionais essenciais estão presentes', () => {
  for (const artifact of ['README.md', 'docs/OPERATIONS.md', 'supabase/README.md', 'scripts/check-migrations.mjs', 'scripts/verify-rls.mjs', 'scripts/verify-backups.mjs']) {
    assert.equal(existsSync(resolve(root, artifact)), true, `Ausente: ${artifact}`);
  }
});

test('a política de conteúdo permite apenas as bibliotecas externas usadas pelo sistema', () => {
  const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
  const csp = config.headers.flatMap(rule => rule.headers)
    .find(header => header.key === 'Content-Security-Policy').value;
  assert.match(csp, /https:\/\/cdn\.jsdelivr\.net/);
  assert.match(csp, /https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(csp, /connect-src 'self' https:\/\/\*\.supabase\.co wss:\/\/\*\.supabase\.co/);
});

test('tarefas e eventos da agenda mantêm a conclusão visível e persistente', () => {
  const agenda = readFileSync(resolve(root, 'agenda.js'), 'utf8');
  const client = readFileSync(resolve(root, 'supabase-client.js'), 'utf8');
  assert.match(agenda, /data-agenda-complete/);
  assert.match(agenda, /is-completed/);
  assert.match(agenda, /agenda-overdue-reminder/);
  assert.match(agenda, /overdueEntries/);
  assert.match(client, /setAgendaTaskCompletion|set_agenda_(?:task|entry)_completion/);
  assert.equal(existsSync(resolve(root, 'supabase/028_agenda_task_completion.sql')), true);
  assert.equal(existsSync(resolve(root, 'supabase/029_agenda_event_completion.sql')), true);
});

test('Inventário sincroniza as TAGs de periféricos compatíveis com a Gestão TI', () => {
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');
  const client = readFileSync(resolve(root, 'supabase-client.js'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/038_inventory_management_peripheral_sync.sql'), 'utf8');
  const correction = readFileSync(resolve(root, 'supabase/039_fix_inventory_management_peripheral_sync_owner.sql'), 'utf8');
  const reconciliation = readFileSync(resolve(root, 'supabase/040_reconcile_inventory_management_peripherals.sql'), 'utf8');
  const monitorMigration = readFileSync(resolve(root, 'supabase/091_management_monitor_ajmon_assignment.sql'), 'utf8');
  for (const [type, prefix] of [['Impressora', 'IMPR'], ['Leitor', 'EAN'], ['Gaveta', 'GVT'], ['Pin Pad', 'PP'], ['Balança', 'BAL'], ['Monitor', 'MON'], ['Teclado', 'TEC']]) {
    if (type === 'Monitor') continue;
    assert.match(management, new RegExp(type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(management, new RegExp(`/\\^${prefix}\\[0-9\\]\\+\\$/`));
    assert.match(migration, new RegExp(`\\^${prefix}\\[0-9\\]\\+\\$`));
  }
  assert.match(management, /AJMON\|MON/);
  assert.match(client, /AJMON\|MON/);
  assert.match(monitorMigration, /\^\(MON\|AJMON\)\[0-9\]\+\$/);
  assert.match(client, /syncManagementPeripheral/);
  assert.match(client, /sourceItemId/);
  assert.match(migration, /inventory_peripheral_management_sync/);
  assert.match(migration, /management_peripheral_tag_format/);
  assert.match(correction, /p_remove boolean default false\s*\)\s*returns integer/);
  assert.match(correction, /app\.apply_inventory_peripheral_assignment\(null, new\.id/);
  assert.doesNotMatch(correction, /record_item\.owner_id|new\.owner_id|old\.owner_id/);
  assert.match(reconciliation, /jsonb_typeof\(record_row\.payload -> 'peripherals'\) = 'array'/);
  assert.match(reconciliation, /reconcile_inventory_management_peripherals/);
  assert.match(reconciliation, /select app\.reconcile_inventory_management_peripherals\(\)/);
});

test('Gestão TI encaminha manutenções para a última tabela do Controle TI', () => {
  const migration = readFileSync(resolve(root, 'supabase/041_management_control_maintenance_sync.sql'), 'utf8');
  const correction = readFileSync(resolve(root, 'supabase/042_fix_management_control_maintenance_owner.sql'), 'utf8');
  const centralCorrection = readFileSync(resolve(root, 'supabase/043_fix_central_management_control_maintenance_sync.sql'), 'utf8');
  const monthlyRouting = readFileSync(resolve(root, 'supabase/044_route_management_maintenance_to_current_month.sql'), 'utf8');

  assert.match(migration, /add column if not exists management_record_id uuid/);
  assert.match(migration, /create unique index if not exists control_items_management_record_unique/);
  assert.match(migration, /app\.management_requires_control/);
  assert.match(migration, /'em manutenção', 'em manutencao'/);
  assert.match(migration, /where table_row\.module = 'control'\s+order by table_row\.created_at desc, table_row\.id desc/);
  assert.match(migration, /create trigger management_record_control_sync/);
  assert.match(migration, /app\.sync_management_status_from_control/);
  assert.match(migration, /select app\.reconcile_management_control_maintenance\(\)/);
  assert.match(correction, /insert into public\.control_items \(\s*table_id, owner_id, management_record_id/);
  assert.match(correction, /values \(\s*control_item_id, latest_control_owner_id, 'create', sync_message\)/);
  assert.match(correction, /and table_row\.owner_id = management_owner_id/);
  assert.match(correction, /select app\.reconcile_management_control_maintenance\(\)/);
  assert.match(centralCorrection, /create or replace function app\.add_management_control_log/);
  assert.match(centralCorrection, /to_jsonb\(table_row\) ->> 'owner_id'/);
  assert.doesNotMatch(centralCorrection, /record_row\.owner_id/);
  assert.match(centralCorrection, /select app\.reconcile_management_control_maintenance\(\)/);
  assert.match(monthlyRouting, /app\.current_control_maintenance_table_name/);
  assert.match(monthlyRouting, /when 9 then 'SETEMBRO'/);
  assert.match(monthlyRouting, /lower\(btrim\(table_row\.name\)\) = lower\(current_control_table_name\)/);
  assert.match(monthlyRouting, /table_id = case[\s\S]*current_control_table_id/);
});

test('os módulos mantêm a atualização automática sem botões manuais de sincronização', () => {
  const inventory = readFileSync(resolve(root, 'inventory.js'), 'utf8');
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');

  assert.doesNotMatch(inventory, /data-inv-action="sync"|Sincronizar módulo|function synchronizeModule/);
  assert.doesNotMatch(management, /data-management-action="sync"|Sincronizar módulo|function syncModule/);
  assert.doesNotMatch(inventory, /class="inventory-sync"[^>]*>Sincronizado/);
  assert.doesNotMatch(management, /class="management-sync"[^>]*>Sincronizado/);
});

test('os cards de resumo das configurações aparecem apenas na seção geral', () => {
  const settingsPage = readFileSync(resolve(root, 'settings.html'), 'utf8');
  const settings = readFileSync(resolve(root, 'settings.js'), 'utf8');

  assert.match(settingsPage, /id="settingsOverview" class="settings-overview"/);
  assert.match(settings, /overview\.hidden = name !== 'general'/);
});

test('a assinatura visual mantém o subtítulo e a versão somente na Home', () => {
  const headerBrand = readFileSync(resolve(root, 'header-official-logo.js'), 'utf8');
  const homeBrand = readFileSync(resolve(root, 'home-official-logo.js'), 'utf8');
  const home = readFileSync(resolve(root, 'index.html'), 'utf8');
  const settings = readFileSync(resolve(root, 'settings.html'), 'utf8');
  const version = readFileSync(resolve(root, 'system-version.js'), 'utf8');

  assert.match(headerBrand, /<b>Aldeckot<\/b>/);
  assert.doesNotMatch(headerBrand, /Sistema de Gestão/);
  assert.match(homeBrand, /<b>Aldeckot<\/b>/);
  assert.match(homeBrand, /data-aldeckot-brand-subtitle="SISTEMA DE GESTÃO"/);
  assert.match(home, /<div class="brand" aria-label="Aldeckot">/);
  assert.match(home, /<b>Aldeckot<\/b>/);
  assert.match(home, /data-aldeckot-brand-subtitle="SISTEMA DE GESTÃO"/);
  assert.match(version, /const value = '\d+\.\d+\.\d+'/);
  assert.match(settings, /class="settings-brand-mark"/);
  assert.match(settings, /<b>Aldeckot<\/b>/);
  assert.doesNotMatch(settings, /ALDECKOT — Sistema de Gestão/);
  assert.match(version, /aldeckot-brand-subtitle/);

  for (const page of pages) {
    const source = readFileSync(resolve(root, page), 'utf8');
    assert.match(source, /<title>Aldeckot<\/title>/);
  }
});

test('os modais de equipamentos e PCs não fecham ao clicar no fundo', () => {
  const inventory = readFileSync(resolve(root, 'inventory.js'), 'utf8');
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');

  assert.match(inventory, /node\.addEventListener\('click', event => \{\s*if \(event\.target !== node\) return;\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
  assert.doesNotMatch(management, /event\.target === modalNode\) \{ state\.modal = null; renderModal\(\); \}/);
  assert.match(inventory, /data-inv-close/);
  assert.match(management, /data-management-action="close"/);
});

test('os modais de informações dos módulos usam o acabamento corporativo compartilhado', () => {
  const modalStyles = readFileSync(resolve(root, 'item-detail-modals.css'), 'utf8');

  assert.match(modalStyles, /\.inv-dialog:has\(\.inv-detail-grid\)/);
  assert.match(modalStyles, /\.management-modal-dialog:has\(\.management-detail-grid\)/);
  assert.match(modalStyles, /\.nfe-dialog:has\(\.nfe-detail-grid\)/);
  assert.match(modalStyles, /\.inv-detail b \{[\s\S]*font-size: 14px/);
  assert.match(modalStyles, /\.management-detail b \{[\s\S]*font-size: 14px/);
  assert.match(modalStyles, /\.nfe-detail b \{[\s\S]*font-size: 14px/);
  assert.match(modalStyles, /@media \(prefers-reduced-motion: reduce\)/);

  for (const page of ['inventory.html', 'control.html', 'flux.html', 'management.html', 'nfe.html']) {
    const source = readFileSync(resolve(root, page), 'utf8');
    assert.match(source, /item-detail-modals\.css\?v=20260911-3/);
  }
});

test('Gestão TI preserva o nome fixo do terminal durante a edição', () => {
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');

  assert.match(management, /const terminalField = edit\s*\? `<input type="hidden" name="terminal" value="\$\{escape\(current\.terminal\)\}">`/);
  assert.match(management, /terminal: current \? current\.terminal : String\(values\.terminal \|\| ''\)\.trim\(\)/);
});

test('Gestão TI transfere computadores sem bloquear TAG ou série durante a troca atômica', () => {
  const migration = readFileSync(resolve(root, 'supabase/049_fix_management_terminal_transfer_identity.sql'), 'utf8');

  assert.match(migration, /create or replace function app\.prevent_management_identity_duplicate\(\)/);
  assert.match(migration, /current_setting\('app\.management_transfer_in_progress', true\) = 'on'/);
  assert.match(migration, /perform set_config\('app\.management_transfer_in_progress', 'on', true\);/);
  assert.match(migration, /update public\.module_records set payload = source_next where id = source_row\.id;/);
  assert.match(migration, /update public\.module_records set payload = destination_next where id = destination_row\.id;/);
  assert.match(migration, /if not app\.is_admin\(\) then/);
});

test('Gestão TI adia a sincronização enquanto a transferência recompõe as identidades finais', () => {
  const migration = readFileSync(resolve(root, 'supabase/050_defer_management_transfer_sync.sql'), 'utf8');

  assert.match(migration, /create or replace function app\.sync_control_from_management\(\)/);
  assert.match(migration, /if current_setting\('app\.management_transfer_in_progress', true\) = 'on' then\s+return new;/);
  assert.match(migration, /perform set_config\('app\.management_transfer_in_progress', 'on', true\);[\s\S]*?update public\.module_records set payload = destination_next where id = destination_row\.id;/);
  assert.match(migration, /perform set_config\('app\.management_transfer_in_progress', 'off', true\);/);
  assert.match(migration, /perform app\.sync_management_record_to_control\(source_row\.id, source_next\);/);
  assert.match(migration, /perform app\.sync_management_record_to_control\(destination_row\.id, destination_next\);/);
});

test('Gestão TI identifica a TAG e o status diretamente nos cartões dos PCs', () => {
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');
  const computers = readFileSync(resolve(root, 'management-computers.css'), 'utf8');
  const page = readFileSync(resolve(root, 'management.html'), 'utf8');

  assert.match(management, /mini-tag-readout/);
  assert.match(management, /TAG do PC/);
  assert.match(management, /'Escritório': 'building', Estoque: 'warehouse', 'Frente de Loja': 'store'/);
  assert.match(management, /Reserva: \{ color: '#f6bd55', icon: 'reserve' \}/);
  assert.match(computers, /management-alert-glitch/);
  assert.match(computers, /management-service-sweep/);
  assert.match(computers, /mini-computer\.is-fixed-terminal/);
  const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
  assert.ok(page.includes(`management-computers.css?v=${version}`));
  assert.ok(page.includes(`management.js?v=${version}`));
  assert.match(computers, /font-size: 11px !important/);
  assert.match(computers, /width: 34px !important/);
  assert.match(computers, /management-area:has\(\.mini-computer:hover\)/);
  assert.match(computers, /z-index: 14 !important/);
});

test('Fiscal NF-e registra os valores total e pendente com validação financeira', () => {
  const nfe = readFileSync(resolve(root, 'nfe.js'), 'utf8');
  const client = readFileSync(resolve(root, 'supabase-client.js'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/051_nfe_financial_values.sql'), 'utf8');
  const page = readFileSync(resolve(root, 'nfe.html'), 'utf8');
  const metricStyles = readFileSync(resolve(root, 'nfe-metric-icons.css'), 'utf8');

  assert.match(nfe, /name="totalValue" required inputmode="decimal"/);
  assert.match(nfe, /name="pendingValue" required inputmode="decimal"/);
  assert.match(nfe, /\['Valor total', currency\(item\.totalValue\)\]/);
  assert.match(nfe, /\['Valor pendente', currency\(item\.pendingValue\)\]/);
  assert.match(client, /const nfeMoney = \(value, label\) =>/);
  assert.match(client, /pendingValue > totalValue/);
  assert.match(client, /total_value: totalValue/);
  assert.match(client, /pending_value: pendingValue/);
  assert.match(client, /total_value, pending_value/);
  assert.match(migration, /add column if not exists total_value numeric\(14, 2\)/);
  assert.match(migration, /pending_value <= total_value/);
  assert.match(migration, /create or replace function app\.audit_nfe_occurrence\(\)/);
  assert.ok(page.includes(`src="nfe.js?v=${appVersion}"`));
  assert.match(page, /nfe-metric-icons\.css\?v=\d+\.\d+\.\d+/);
  assert.match(page, /nfe-header-layout\.css\?v=\d+\.\d+\.\d+/);
  assert.match(metricStyles, /\.nfe-metric-main\s*\{\s*align-items: center;/);
  assert.match(metricStyles, /\.nfe-metric-icon\s*\{[\s\S]*?place-items: center;[\s\S]*?align-self: center;[\s\S]*?justify-self: center;/);
  assert.match(metricStyles, /\[data-nfe-backup\]\.nfe-icon-button/);
  assert.match(nfe, /inventoryBackup: '<ellipse cx="10"/);
  assert.match(nfe, /nfe-table-search/);
});

test('Fiscal NF-e cria históricos organizados no PC e no Pin Pad correspondente', () => {
  const management = readFileSync(resolve(root, 'management.css'), 'utf8');
  const inventory = readFileSync(resolve(root, 'inventory.css'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/052_nfe_management_inventory_logs.sql'), 'utf8');

  assert.match(migration, /create or replace function app\.sync_nfe_creation_logs\(\)/);
  assert.match(migration, /after insert on public\.nfe_occurrences/);
  assert.match(migration, /record_row\.payload ->> 'equipment'/);
  assert.match(migration, /'Motivo: %s', new\.reason/);
  assert.match(migration, /'Operador: %s', new\.operator/);
  assert.match(migration, /'Fiscal: %s', new\.fiscal/);
  assert.match(migration, /'Valor total: R\$ %s'/);
  assert.match(migration, /'Valor pendente: R\$ %s'/);
  assert.match(migration, /if new\.reason <> 'Erro no cartão' then/);
  assert.match(migration, /'Número do cupom: %s', new\.nfe_number/);
  assert.match(migration, /source_module,[\s\S]*?'nfe',[\s\S]*?source_log_id/);
  assert.match(migration, /sourceModule' = 'nfe'/);
  assert.match(management, /\.management-history-item p\{white-space:pre-line\}/);
  assert.match(inventory, /\.inv-dialog:has\(\.inv-detail-grid\) \.inv-log span\{white-space:pre-line\}/);
  const pinPadReasonMigration = readFileSync(resolve(root, 'supabase/053_nfe_pin_pad_reason_sync.sql'), 'utf8');
  assert.match(pinPadReasonMigration, /new\.reason not in \('Erro no cartão', 'Erro no Pin Pad'\)/);
  assert.match(pinPadReasonMigration, /format\('Motivo: %s', new\.reason\)/);
});

test('os controles do Inventário não acumulam modais em uma mesma ação', () => {
  const inventory = readFileSync(resolve(root, 'inventory.js'), 'utf8');

  assert.match(inventory, /function removeOpenModals\(\) \{\s*document\.querySelectorAll\('\.inv-modal'\)\.forEach\(openModal => openModal\.remove\(\)\);/);
  assert.match(inventory, /function modal\(content, dialogClass = '', statusColor = ''\) \{[\s\S]*?if \(!editingHost\) removeOpenModals\(\);/);
  assert.match(inventory, /if \(type === 'toggle-item-actions'\) \{[\s\S]*?wrap\.outerHTML = itemActionMenu\(item\);/);
  assert.match(inventory, /function closeModal\(\) \{ state\.itemActionMenu = false; removeOpenModals\(\); \}/);
});

test('as notificações dos módulos priorizam equipamentos que exigem ação', () => {
  const notifications = readFileSync(resolve(root, 'module-notifications.js'), 'utf8');
  const styles = readFileSync(resolve(root, 'module-notifications.css'), 'utf8');

  for (const rule of ['inventory-defect', 'control-assessment', 'flux-pending', 'management-defect', 'nfe-recurring-pdv']) {
    assert.match(notifications, new RegExp(rule));
  }
  assert.match(notifications, /Próximo passo/);
  assert.match(notifications, /slice\(0, 5\)/);
  assert.match(notifications, /data-module-notification-dismiss/);
  assert.match(notifications, /\[data-module-notification-toggle\]/);
  assert.match(notifications, /function openNotification\(notification\) \{\s*if \(!notification\) return;\s*closePanel\(\);/);
  assert.match(notifications, /AldeckotInventoryOpenDetails/);
  assert.match(styles, /module-notification-action/);
  assert.match(styles, /module-notification-dismiss/);
});

test('as notas Post-it ficam integradas à agenda e preservam o limite corporativo', () => {
  const home = readFileSync(resolve(root, 'index.html'), 'utf8');
  const agenda = readFileSync(resolve(root, 'agenda.js'), 'utf8');
  const client = readFileSync(resolve(root, 'supabase-client.js'), 'utf8');
  const realtime = readFileSync(resolve(root, 'realtime-sync.js'), 'utf8');
  const notes = readFileSync(resolve(root, 'postit-notes.js'), 'utf8');
  const styles = readFileSync(resolve(root, 'postit-notes.css'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/045_agenda_postit_notes.sql'), 'utf8');
  const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;

  assert.ok(home.includes(`postit-notes.css?v=${version}`));
  assert.ok(home.includes(`postit-notes.js?v=${version}`));
  assert.match(agenda, /aldeckot:agenda-create-request/);
  assert.match(agenda, /aldeckot:agenda-open-entry-form/);
  assert.match(agenda, /data-postit-archive-trigger/);
  assert.match(agenda, /aldeckot:agenda-widget-rendered/);
  assert.match(notes, /const MAX_NOTES = 10/);
  assert.match(notes, /Notas finalizadas/);
  assert.match(notes, /data-postit-archive-trigger/);
  assert.match(notes, /data-postit-archive-open/);
  assert.match(notes, /data-postit-restore/);
  assert.match(notes, /data-postit-confirm-delete/);
  assert.match(notes, /data-postit-task/);
  assert.match(notes, /data-postit-choice="note"/);
  assert.match(notes, /data-postit-resize/);
  assert.match(notes, /data-postit-edit/);
  assert.match(notes, /document\.addEventListener\('dblclick'/);
  assert.match(notes, /data-postit-delete/);
  assert.match(notes, /Excluir Post-it/);
  assert.match(notes, /document\.addEventListener\('pointerdown', startDrag\)/);
  assert.match(notes, /\.postit-note > header/);
  assert.match(notes, /postitTasks/);
  assert.match(styles, /\.postit-board\{position:absolute;z-index:20;inset:0/);
  assert.match(styles, /postit-note header\{[^}]*cursor:grab/);
  assert.match(styles, /postit-note-delete/);
  assert.match(styles, /postit-level-icon/);
  assert.match(styles, /--postit-auto-scale/);
  assert.match(styles, /postit-archive-trigger/);
  assert.match(styles, /postit-archive-dialog/);
  assert.match(styles, /postit-expanded-preview/);
  assert.match(styles, /\.postit-urgent/);
  assert.match(styles, /\.postit-maintenance/);
  assert.match(styles, /\.postit-network/);
  assert.match(styles, /\.postit-note header>div\{min-width:0;flex:1\}/);
  assert.match(styles, /white-space:nowrap/);
  assert.match(client, /postit_level, postit_tasks, postit_layout/);
  assert.match(client, /updatePostitLayout/);
  assert.match(client, /silentPostitLayoutWrites/);
  assert.match(client, /localPostitLayoutUpdates/);
  assert.match(client, /X-Aldeckot-Background/);
  assert.match(realtime, /isLocalPostitLayoutUpdate/);
  assert.match(realtime, /silent/);
  assert.match(agenda, /event\.detail\?\.silent/);
  assert.match(notes, /event\.detail\?\.silent/);
  assert.match(client, /045_agenda_postit_notes\.sql/);
  assert.match(migration, /returns trigger/);
  assert.match(migration, /kind in \('event', 'task', 'note'\)/);
  const revisedLimit = readFileSync(resolve(root, 'supabase/047_postit_free_layout_and_ten_limit.sql'), 'utf8');
  assert.match(revisedLimit, /postit_layout jsonb/);
  assert.match(revisedLimit, /note_count >= 10/);
  assert.match(revisedLimit, /Limite de 10 notas Post-it atingido/);
  assert.match(revisedLimit, /lock_agenda_postit_content/);
  assert.match(revisedLimit, /jsonb_array_elements/);
  assert.match(notes, /Nota finalizada e movida para o histórico/);
  assert.match(migration, /information_schema\.columns/);
  assert.match(migration, /to_jsonb\(new\) ->> 'owner_id'/);
  assert.match(migration, /agenda_entries_note_idx/);
  assert.match(migration, /where kind <> 'note'/);
  const editableNotes = readFileSync(resolve(root, 'supabase/048_allow_agenda_postit_editing.sql'), 'utf8');
  assert.match(editableNotes, /validate_agenda_postit_edit/);
  assert.match(editableNotes, /agenda_entries_lock_postit_content/);
});

test('a tipografia equilibra a leitura em todas as telas', () => {
  const typography = readFileSync(resolve(root, 'typography-balance.css'), 'utf8');

  assert.match(typography, /--aldeckot-text-weight:\s*400/);
  assert.match(typography, /--aldeckot-emphasis-weight:\s*600/);
  assert.match(typography, /h1, h2, h3, h4, h5, h6/);
  assert.match(typography, /\[class\*="status"\]/);

  for (const page of ['index.html', 'inventory.html', 'management.html', 'control.html', 'flux.html', 'nfe.html', 'settings.html', 'login.html']) {
    const markup = readFileSync(resolve(root, page), 'utf8');
    assert.match(markup, /typography-balance\.css\?v=20260914-1/);
  }
});

test('a frequência dos backups automáticos é configurável por módulo', () => {
  const client = readFileSync(resolve(root, 'supabase-client.js'), 'utf8');
  const inventory = readFileSync(resolve(root, 'inventory.js'), 'utf8');
  const management = readFileSync(resolve(root, 'management.js'), 'utf8');
  const nfe = readFileSync(resolve(root, 'nfe.js'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/054_module_backup_frequencies.sql'), 'utf8');

  for (const table of ['inventory_backup_settings', 'management_backup_settings', 'control_backup_settings', 'flux_backup_settings']) {
    assert.match(migration, new RegExp(`alter table public\\.${table}`));
  }
  assert.match(migration, /check \(frequency_days between 1 and 90\)/);
  assert.match(client, /normalizeBackupFrequencyDays/);
  assert.match(client, /setBackupFrequency/);
  assert.match(management, /managementBackups\.setFrequency/);
  assert.match(inventory, /data-inv-backup-frequency/);
  assert.match(management, /data-management-backup-frequency/);
  assert.match(nfe, /data-nfe-backup-frequency/);
});

test('Flux mostra o número de série apenas nos detalhes da movimentação', () => {
  const inventory = readFileSync(resolve(root, 'inventory.js'), 'utf8');
  const list = inventory.split('function fluxTableMarkup(table) {')[1]?.split('const fluxGroups =')[0];

  assert.ok(list);
  assert.doesNotMatch(list, /<th>Nº SÉRIE<\/th>/);
  assert.doesNotMatch(list, /<td>\$\{escape\(item\.serial\)\}<\/td>/);
  assert.match(list, /class="flux-card-list" aria-label="Equipamentos movimentados"/);
  const cards = inventory.split('function fluxCardMarkup(group) {')[1]?.split('function fluxSidebarMarkup(')[0];
  assert.ok(cards);
  assert.doesNotMatch(cards, /escape\(current\.serial\)/);
  assert.match(inventory, /\['serial', 'Nº de série'\]/);
});
