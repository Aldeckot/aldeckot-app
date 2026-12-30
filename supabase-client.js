/* global supabase */
(() => {
  let client;
  let bootPromise;
  let silentPostitLayoutWrites = 0;
  const localPostitLayoutUpdates = new Map();

  const rememberLocalPostitLayoutUpdate = id => {
    const key = String(id || '');
    if (!key) return;
    const now = Date.now();
    for (const [pendingKey, expiresAt] of localPostitLayoutUpdates) {
      if (expiresAt <= now) localPostitLayoutUpdates.delete(pendingKey);
    }
    localPostitLayoutUpdates.set(key, now + 5000);
  };

  const consumeLocalPostitLayoutUpdate = payload => {
    if (payload?.table !== 'agenda_entries') return false;
    const key = String(payload?.new?.id || payload?.record?.id || '');
    const expiresAt = localPostitLayoutUpdates.get(key);
    if (!expiresAt) return false;
    localPostitLayoutUpdates.delete(key);
    return expiresAt > Date.now();
  };

  const configured = configuration => Boolean(
    configuration?.url && configuration?.publishableKey &&
    !configuration.url.includes('SEU-PROJETO') &&
    !configuration.publishableKey.includes('COLE_AQUI')
  );

  const fail = message => { throw new Error(message); };
  const backgroundAwareFetch = (input, options = {}) => {
    if (!silentPostitLayoutWrites) return window.fetch(input, options);
    const inheritedHeaders = options?.headers || ((typeof Request !== 'undefined' && input instanceof Request) ? input.headers : undefined);
    const headers = new Headers(inheritedHeaders || {});
    headers.set('X-Aldeckot-Background', 'postit-layout');
    return window.fetch(input, { ...options, headers });
  };
  const check = ({ error, data }) => {
    if (error) fail(error.message);
    return data;
  };
  const priorityMarker = /^\[\[aldeckot:priority:(urgent|periodic|normal)\]\]\r?\n?/;
  const missingPriorityColumn = error => /(?:priority.*(?:column|schema cache)|column.*priority)/i.test(error?.message || '');
  const missingAgendaCompletionColumn = error => /(?:is_completed|completed_at).*?(?:column|schema cache)|(?:column|schema cache).*?(?:is_completed|completed_at)/i.test(error?.message || '');
  const missingAgendaCompletionFunction = error => /(?:set_agenda_(?:task|entry)_completion|function.*does not exist|schema cache)/i.test(error?.message || '');
  const missingAgendaPostitColumns = error => /(?:postit_level|postit_tasks).*?(?:column|schema cache)|(?:column|schema cache).*?(?:postit_level|postit_tasks)/i.test(error?.message || '');
  const missingAgendaPostitLayoutColumn = error => /postit_layout.*?(?:column|schema cache)|(?:column|schema cache).*?postit_layout/i.test(error?.message || '');
  const splitLegacyPriority = notes => {
    const match = String(notes || '').match(priorityMarker);
    return { priority: match?.[1] || null, notes: String(notes || '').replace(priorityMarker, '') };
  };
  const storeLegacyPriority = (notes, priority) => `[[aldeckot:priority:${priority}]]\n${notes || ''}`;
  const itemPriorityMarker = /^\[\[aldeckot:item-priority:(alta|media|estavel)\]\]\r?\n?/i;
  const itemPriorityKey = value => ({ Alta: 'alta', 'Média': 'media', 'Estável': 'estavel' })[value] || 'estavel';
  const itemPriorityValue = value => ({ alta: 'Alta', media: 'Média', estavel: 'Estável' })[String(value || '').toLowerCase()] || 'Estável';
  const splitItemPriority = notes => {
    const text = String(notes || '');
    const match = text.match(itemPriorityMarker);
    return { priority: itemPriorityValue(match?.[1]), notes: text.replace(itemPriorityMarker, '') };
  };
  const storeItemPriority = (notes, priority) => `[[aldeckot:item-priority:${itemPriorityKey(priority)}]]\n${splitItemPriority(notes).notes}`;
  const hasOwn = (source, key) => Object.prototype.hasOwnProperty.call(source || {}, key);
  const withoutDuplicateItems = items => {
    const seen = new Set();
    return items.filter((item, index) => {
      const key = String(item?.id || `record:${index}`);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const normalizedText = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const managementPeripheralRules = [
    { type: 'Impressora', pattern: /^IMPR[0-9]+$/ },
    { type: 'Leitor', pattern: /^EAN[0-9]+$/ },
    { type: 'Gaveta', pattern: /^GVT[0-9]+$/ },
    { type: 'Pin Pad', pattern: /^PP[0-9]+$/ },
    { type: 'Balança', pattern: /^BAL[0-9]+$/ },
    { type: 'Monitor', pattern: /^(?:AJMON|MON)[0-9]+$/ },
    { type: 'Teclado', pattern: /^TEC[0-9]+$/ }
  ];
  const inventoryPeripheralAssignment = item => {
    const tag = String(item?.tag || '').trim().toUpperCase();
    const location = String(item?.location || '').trim();
    if (!tag || ['-', '***'].includes(tag)) return { state: 'no-tag' };
    const rule = managementPeripheralRules.find(entry => entry.pattern.test(tag));
    if (!rule) return { state: 'unsupported-tag', tag, location };
    if (!location) return { state: 'no-location', type: rule.type, tag };
    return { state: 'ready', type: rule.type, tag, location };
  };
  const isPdvLocation = value => /^PDV\s+[0-9]+$/i.test(String(value || '').trim());
  // A associação patrimonial é feita apenas pelos gatilhos transacionais do banco.
  const dateLabel = value => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const activityPage = module => ({ inventory: 'inventory.html', management: 'management.html', control: 'control.html', flux: 'flux.html', nfe: 'nfe.html' })[module] || '';
  const activityTarget = (module, tableId, itemId, operation) => {
    const page = activityPage(module);
    if (!page || !tableId) return '';
    const query = new URLSearchParams({ table: tableId });
    if (itemId && operation !== 'delete') query.set('item', itemId);
    return `${page}?${query.toString()}`;
  };
  const itemActivityContext = async (module, itemId) => {
    const source = ({ inventory: 'inventory_items', control: 'control_items', flux: 'flux_items' })[module] || 'inventory_items';
    const row = check(await client.from(source)
      .select('id, table_id, equipment, brand, serial, tag, status, module_tables(name)')
      .eq('id', itemId).single());
    const table = Array.isArray(row.module_tables) ? row.module_tables[0] : row.module_tables;
    return { ...row, tableName: table?.name || 'Tabela sem nome' };
  };
  const recordItemActivity = async ({ module, itemId, operation, description, context }) => {
    try {
      const item = context || await itemActivityContext(module, itemId);
      await events.record(module, operation, {
        itemId: item.id,
        tableId: item.table_id,
        tableName: item.tableName,
        equipment: item.equipment,
        brand: item.brand || '',
        serial: item.serial || '',
        tag: item.tag || '',
        status: item.status || '',
        description: description || 'Registro atualizado.',
        targetUrl: activityTarget(module, item.table_id, item.id, operation)
      });
    } catch (error) {
      console.warn('Não foi possível registrar a atividade recente.', error);
    }
  };
  const itemFromRow = row => ({
    id: row.id,
    branchId: row.branch_id || null,
    equipment: row.equipment,
    model: row.model,
    brand: row.brand,
    serial: row.serial,
    tag: row.tag,
    sector: row.sector,
    location: row.location,
    status: row.status,
    situation: row.situation,
    cleaning: row.cleaning_type || 'Não realizada',
    priority: splitItemPriority(row.notes).priority,
    notes: splitItemPriority(row.notes).notes,
    date: row.updated_at ? row.updated_at.slice(0, 10) : '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || row.created_at || '',
    logs: (row.inventory_item_logs || [])
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map(log => ({ id: log.id, at: dateLabel(log.created_at), createdAt: log.created_at, text: log.message, eventId: log.event_id || '', sourceModule: log.source_module || '', sourceLogId: log.source_log_id || '' }))
  });

  async function init() {
    if (bootPromise) return bootPromise;
    bootPromise = (async () => {
      await (window.ALDECKOT_SUPABASE_CONFIG_READY || Promise.resolve());
      const configuration = window.ALDECKOT_SUPABASE_CONFIG || {};
      if (!configured(configuration)) {
        const reason = window.ALDECKOT_SUPABASE_CONFIG_ERROR;
        fail(reason ? `Supabase não configurado. ${reason}` : 'Supabase não configurado. Verifique as variáveis públicas do Supabase no Vercel.');
      }
      if (!window.supabase?.createClient) fail('Não foi possível carregar a biblioteca do Supabase. Verifique sua conexão com a internet.');

      client = window.supabase.createClient(configuration.url, configuration.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
        global: { fetch: backgroundAwareFetch }
      });
      return { client };
    })();
    try { return await bootPromise; }
    catch (error) { bootPromise = null; throw error; }
  }

  let inventoryBranchSchema = null;
  let inventorySharingSchema = null;
  const inventory = {
    async operationalPending(itemId) {
      await init();
      return check(await client.rpc('inventory_operational_pending', {
        p_item_id: itemId
      }));
    },
    async previewLocalRegularization(itemId, values) {
      await init();
      return check(await client.rpc('preview_local_regularization', {
        p_item_id: itemId,
        p_target_location: String(values.location || '').trim(),
        p_target_sector: String(values.sector || '').trim(),
        p_status: values.status,
        p_intent: values.intent
      }));
    },
    async confirmLocalRegularization(itemId, values, previewToken, requestId) {
      await init();
      return check(await client.rpc('confirm_local_regularization', {
        p_item_id: itemId,
        p_target_location: String(values.location || '').trim(),
        p_target_sector: String(values.sector || '').trim(),
        p_status: values.status,
        p_intent: values.intent,
        p_reason: String(values.reason || '').trim(),
        p_review_token: previewToken,
        p_request_id: requestId
      }));
    },
    async previewLocalReplacement(incomingId, outgoingId, values) {
      await init();
      return check(await client.rpc('preview_local_replacement', {
        p_incoming_id: incomingId, p_outgoing_id: outgoingId,
        p_removed_status: values.removedStatus,
        p_removed_location: String(values.removedLocation || '').trim(),
        p_removed_sector: String(values.removedSector || '').trim()
      }));
    },
    async confirmLocalReplacement(incomingId, outgoingId, values, previewToken, requestId) {
      await init();
      return check(await client.rpc('confirm_local_replacement', {
        p_incoming_id: incomingId, p_outgoing_id: outgoingId,
        p_removed_status: values.removedStatus,
        p_removed_location: String(values.removedLocation || '').trim(),
        p_removed_sector: String(values.removedSector || '').trim(),
        p_reason: String(values.reason || '').trim(),
        p_review_token: previewToken, p_request_id: requestId
      }));
    },
    async peripheralInstallation(itemId) {
      await init();
      const tables = check(await client.from('module_tables').select('id').eq('module', 'management'));
      if (!tables.length) return null;
      const records = check(await client.from('module_records')
        .select('id, payload, management_computer_id')
        .in('table_id', tables.map(table => table.id)));
      const matches = records.filter(record => Array.isArray(record.payload?.peripherals)
        && record.payload.peripherals.some(peripheral => peripheral.sourceModule === 'inventory'
          && String(peripheral.sourceItemId || '') === String(itemId)));
      if (matches.length > 1) throw new Error('Este periférico aparece em mais de uma posição da Gestão TI.');
      if (!matches.length) return null;
      const record = matches[0];
      return {
        positionId: record.id,
        terminal: String(record.payload?.terminal || '').trim(),
        computer: record.management_computer_id ? String(record.payload?.equipment || '').trim() : '',
        computerTag: record.management_computer_id ? String(record.payload?.tag || '').trim() : ''
      };
    },
    async replaceEquipment(values) {
      await init();
      return check(await client.rpc('inventory_replace_equipment', values));
    },
    async load(tableId = null) {
      await init();
      let branches = [];
      if (inventoryBranchSchema !== false) {
        let branchQuery = client.from('inventory_branches')
          .select('id,table_id,name,classification_key,position').order('position', { ascending: true }).order('created_at');
        if (tableId) branchQuery = branchQuery.eq('table_id', tableId);
        const branchResponse = await branchQuery;
        if (branchResponse.error && /inventory_branches|42P01|PGRST205/i.test(`${branchResponse.error.code || ''} ${branchResponse.error.message || ''}`)) {
          inventoryBranchSchema = false;
        } else {
          branches = check(branchResponse);
          inventoryBranchSchema = true;
        }
      }
      let memberships = [];
      if (inventoryBranchSchema && inventorySharingSchema !== false) {
        let offset = 0;
        while (true) {
          let query = client.from('inventory_branch_memberships')
            .select('item_id,branch_id')
            .order('item_id', { ascending: true }).order('branch_id', { ascending: true })
            .range(offset, offset + 999);
          if (tableId) query = query.eq('table_id', tableId);
          const response = await query;
          if (response.error && /inventory_branch_memberships|42P01|PGRST205/i.test(`${response.error.code || ''} ${response.error.message || ''}`)) {
            inventorySharingSchema = false;
            memberships = [];
            break;
          }
          const page = check(response);
          memberships.push(...page);
          inventorySharingSchema = true;
          if (page.length < 1000) break;
          offset += 1000;
        }
      }
      const sharesByItem = new Map();
      for (const link of memberships) {
        if (!sharesByItem.has(link.item_id)) sharesByItem.set(link.item_id, []);
        sharesByItem.get(link.item_id).push(link.branch_id);
      }
      const itemColumns = `id, equipment, model, brand, serial, tag, sector, location, status, situation, cleaning_type, notes, position, created_at, updated_at${inventoryBranchSchema ? ', branch_id' : ''}`;
      let query = client
        .from('module_tables')
        .select(`id, name, icon, position, created_at, inventory_items(${itemColumns}, inventory_item_logs(id, message, created_at, event_id, source_module, source_log_id))`)
        .eq('module', 'inventory');
      if (tableId) query = query.eq('id', tableId);
      let response = await query
        .order('position', { ascending: true })
        .order('created_at', { ascending: false });
      if (response.error && /source_module|source_log_id/i.test(response.error.message || '')) {
        let fallback = client
          .from('module_tables')
          .select(`id, name, icon, position, created_at, inventory_items(${itemColumns}, inventory_item_logs(id, message, created_at, event_id))`)
          .eq('module', 'inventory');
        if (tableId) fallback = fallback.eq('id', tableId);
        response = await fallback
          .order('position', { ascending: true })
          .order('created_at', { ascending: false });
      }
      const rows = check(response);
      return {
        tables: rows.map(table => ({
          id: table.id,
          name: table.name,
          icon: table.icon,
          itemsLoaded: true,
          branches: branches.filter(branch => branch.table_id === table.id).map(branch => ({ id: branch.id, name: branch.name, classificationKey: branch.classification_key || null })),
          items: withoutDuplicateItems(
            (table.inventory_items || [])
              .sort((a, b) => (a.position - b.position) || String(b.updated_at).localeCompare(String(a.updated_at)))
              .map(row => ({ ...itemFromRow(row), sharedBranchIds: sharesByItem.get(row.id) || [] })),
            ['equipment', 'model', 'brand', 'sector', 'location', 'status', 'situation', 'cleaning', 'notes']
          )
        }))
      };
    },

    async globalCategories() {
      await init();
      return check(await client.from('module_tables').select('id,name,icon,position,created_at')
        .eq('module', 'inventory').order('position', { ascending: true })
        .order('created_at', { ascending: false }));
    },
    async globalOverview() {
      await init();
      return check(await client.rpc('inventory_global_overview'));
    },
    async globalPage(filters) {
      await init();
      return check(await client.rpc('inventory_global_page', {
        p_query: filters.query || '', p_category: filters.category || null,
        p_status: filters.status || null, p_situation: filters.situation || null,
        p_page: filters.page || 1, p_page_size: filters.pageSize || 25,
        p_order: filters.order || 'recent'
      }));
    },
    async categoryBranches(tableId) {
      await init();
      return check(await client.from('inventory_branches')
        .select('id,table_id,name,classification_key,position')
        .eq('table_id', tableId).order('position', { ascending: true }).order('id'))
        .map(row => ({ id: row.id, name: row.name, classificationKey: row.classification_key || null }));
    },
    async categoryPage(filters) {
      await init();
      const parameters = {
        p_category: filters.category, p_query: filters.query || '',
        p_status: filters.status || null, p_situation: filters.situation || null,
        p_page: filters.page || 1, p_page_size: filters.pageSize || 25,
        p_order: filters.order || 'recent'
      };
      let page;
      if (filters.branchId) {
        const response = await client.rpc('inventory_branch_page', { ...parameters, p_branch: filters.branchId });
        if (response.error && /PGRST202|42883|inventory_branch_page/i.test(`${response.error.code || ''} ${response.error.message || ''}`)) {
          // Preserve branch navigation until migration 081 is applied. The normal path remains server-paginated.
          const table = (await inventory.load(filters.category)).tables[0];
          const branches = window.AldeckotInventoryBranches;
          const query = String(filters.query || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const filtered = (table?.items || []).filter(item => branches.inBranch(table, item, filters.branchId)
            && (!filters.status || item.status === filters.status)
            && (!filters.situation || item.situation === filters.situation)
            && (!query || [item.tag, item.serial, item.equipment, item.brand, item.model, item.sector, item.location]
              .some(value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query))));
          filtered.sort((a, b) => branches.lastChangedAt(b) - branches.lastChangedAt(a) || String(a.id).localeCompare(String(b.id)));
          const size = Math.max(1, Math.min(100, Number(filters.pageSize) || 25));
          const number = Math.max(1, Number(filters.page) || 1);
          return { items: filtered.slice((number - 1) * size, number * size), total: filtered.length, page: number, pageSize: size };
        }
        page = check(response);
      } else page = check(await client.rpc('inventory_global_page', parameters));
      const ids = (page.items || []).map(row => row.id);
      if (!ids.length) return { ...page, items: [] };
      const columns = 'id,equipment,model,brand,serial,tag,sector,location,status,situation,cleaning_type,notes,position,created_at,updated_at,branch_id';
      let response = await client.from('inventory_items')
        .select(`${columns},inventory_item_logs(id,message,created_at,event_id,source_module,source_log_id)`).in('id', ids);
      if (response.error && /source_module|source_log_id/i.test(response.error.message || '')) {
        response = await client.from('inventory_items')
          .select(`${columns},inventory_item_logs(id,message,created_at,event_id)`).in('id', ids);
      }
      const itemsById = new Map(check(response).map(row => [row.id, row]));
      const memberships = check(await client.from('inventory_branch_memberships')
        .select('item_id,branch_id').in('item_id', ids));
      const sharesById = new Map();
      for (const link of memberships) {
        if (!sharesById.has(link.item_id)) sharesById.set(link.item_id, []);
        sharesById.get(link.item_id).push(link.branch_id);
      }
      return { ...page, items: ids.filter(id => itemsById.has(id)).map(id => ({
        ...itemFromRow(itemsById.get(id)), sharedBranchIds: sharesById.get(id) || []
      })) };
    },
    async shareAdd(itemId, branchId) {
      await init();
      return check(await client.rpc('inventory_branch_share_add', { p_item_id: itemId, p_branch_id: branchId }));
    },
    async shareRemove(itemId, branchId) {
      await init();
      return check(await client.rpc('inventory_branch_share_remove', { p_item_id: itemId, p_branch_id: branchId }));
    },

    async createTable(values) {
      await init();
      return check(await client.from('module_tables').insert({
        module: 'inventory', name: values.name.trim(), icon: values.icon || '📁', position: 0
      }).select().single());
    },

    async createBranch(tableId, name, classificationKey = null) {
      await init();
      return check(await client.rpc('inventory_branch_create', { p_table_id: tableId, p_name: name, p_classification_key: classificationKey }));
    },
    async renameBranch(id, name) {
      await init();
      return check(await client.rpc('inventory_branch_rename', { p_branch_id: id, p_name: name }));
    },
    async previewSectorRetirement(id) {
      await init();
      return check(await client.rpc('preview_inventory_sector_retirement', { p_branch_id: id }));
    },
    async retireSector(id, token, operationId) {
      await init();
      return check(await client.rpc('retire_inventory_sector', {
        p_branch_id: id, p_preview_token: token, p_operation_id: operationId
      }));
    },
    async deleteBranch(id) {
      await init();
      return check(await client.rpc('inventory_branch_delete', { p_branch_id: id }));
    },
    async swapLocations(first, second, operationId, expected, reason) {
      await init();
      const args = {
        p_first: first, p_second: second, p_operation_id: operationId,
        p_first_sector: expected.first.sector, p_first_location: expected.first.location,
        p_second_sector: expected.second.sector, p_second_location: expected.second.location
      };
      const result = await client.rpc('inventory_swap_locations_with_reason', {
        ...args, p_reason: reason
      });
      if (result.error?.code === 'PGRST202') {
        // A 090 ainda é um rascunho: não remove a função existente na produção.
        check(await client.rpc('inventory_swap_locations', args));
        return { legacy: true };
      }
      check(result);
      return { legacy: false };
    },

    async updateTable(id, values) {
      await init();
      return check(await client.from('module_tables').update({
        name: values.name.trim()
      }).eq('id', id).select().single());
    },

    async deleteTable(id) {
      await init();
      check(await client.from('module_tables').delete().eq('id', id));
    },

    async moveTableToTop(id) {
      await init();
      const tables = check(await client
        .from('module_tables')
        .select('id')
        .eq('module', 'inventory')
        .order('position', { ascending: true })
        .order('created_at', { ascending: false }));
      const selected = tables.find(table => table.id === id);
      if (!selected) return;

      const ordered = [selected, ...tables.filter(table => table.id !== id)];
      await Promise.all(ordered.map((table, position) =>
        client.from('module_tables').update({ position }).eq('id', table.id).then(check)
      ));
    },

    async startVerification(itemId, reason, expectedUpdatedAt, requestId) {
      await init();
      const response = await client.rpc('start_inventory_verification', {
        p_item_id: itemId, p_reason: reason, p_request_id: requestId,
        p_expected_updated_at: expectedUpdatedAt
      });
      if (response.error?.code === 'PGRST202') {
        throw new Error('A migração 096 é necessária para iniciar verificações com motivo.');
      }
      check(response);
      return check(await client.from('inventory_items').select('*').eq('id', itemId).single());
    },

    async saveItem(tableId, values, existingId, logMessage, movementContext = null) {
      await init();
      const payload = {
        table_id: tableId,
        equipment: values.equipment.trim(),
        model: values.model.trim(),
        brand: values.brand || '',
        sector: values.sector || '',
        location: values.location || '',
        status: values.status,
        situation: values.situation,
        cleaning_type: values.cleaning || 'Não realizada',
        notes: storeItemPriority(values.notes, values.priority),
        position: 0
      };
      if (!existingId || hasOwn(values, 'serial')) payload.serial = values.serial || '';
      if (!existingId || hasOwn(values, 'tag')) payload.tag = values.tag || '';
      if (inventoryBranchSchema && hasOwn(values, 'branchId')) payload.branch_id = values.branchId || null;
      const saveParams = {
        p_table_id: tableId, p_item_id: existingId || null,
        p_values: payload,
        p_expected_updated_at: values.expectedUpdatedAt || movementContext?.expectedUpdatedAt || null,
        p_log_message: logMessage || (existingId ? 'Equipamento atualizado.' : 'Equipamento adicionado ao Inventário.'),
        p_cleaning: values.pendingCleaning || null,
        p_movement_reason: movementContext?.reason || null,
        p_verification_reason: values.verificationReason || null,
        p_request_id: values.saveRequestId || movementContext?.operationId || crypto.randomUUID()
      };
      const response = values.caseOpening
        ? await client.rpc('save_inventory_edit_with_case', {
          ...saveParams, p_opening: values.caseOpening
        })
        : await client.rpc('save_inventory_edit_unified', saveParams);
      if (response.error?.code === 'PGRST202') {
        fail('A edição unificada requer a migração 153. Nenhuma alteração foi salva.');
      }
      const saved = check(response).item;
      try { await this.moveTableToTop(tableId); }
      catch (error) { console.warn('Equipamento salvo; não foi possível reordenar a categoria.', error); }
      return saved;
    },

    async syncManagementPeripheral(item) {
      await init();
      const nextAssignment = inventoryPeripheralAssignment(item);
      // O gatilho do Inventário grava o vínculo no registro da posição.
      // Resolver novamente pelo nome do PC após o commit faria o periférico
      // acompanhá-lo indevidamente em uma transferência.
      return { ...nextAssignment, state: 'server-managed' };
    },

    async addLog(itemId, message) {
      await init();
      const saved = check(await client.from('inventory_item_logs').insert({
        inventory_item_id: itemId,
        action: 'update',
        message: message.trim()
      }).select().single());
      await recordItemActivity({ module: 'inventory', itemId, operation: 'log', description: message.trim() });
      return saved;
    },

    async updateLog(id, message) {
      await init();
      const saved = check(await client.from('inventory_item_logs').update({
        message: message.trim()
      }).eq('id', id).select('id, inventory_item_id').single());
      await recordItemActivity({ module: 'inventory', itemId: saved.inventory_item_id, operation: 'log', description: `Log editado: ${message.trim()}` });
      return saved;
    },

    async deleteLog(id) {
      await init();
      const log = check(await client.from('inventory_item_logs').select('inventory_item_id').eq('id', id).single());
      const deleted = check(await client.from('inventory_item_logs').delete().eq('id', id).select('id'));
      if (!deleted?.length) fail('O registro não foi excluído. Atualize a página e tente novamente.');
      await recordItemActivity({ module: 'inventory', itemId: log.inventory_item_id, operation: 'log', description: 'Log excluído.' });
    },

    async deleteItem(id) {
      await init();
      let context;
      try { context = await itemActivityContext('inventory', id); }
      catch (error) { console.warn('Não foi possível preparar o histórico da exclusão.', error); }
      check(await client.from('inventory_items').delete().eq('id', id));
      if (context) await recordItemActivity({ module: 'inventory', itemId: id, operation: 'delete', description: 'Equipamento excluído do Inventário.', context });
    },

    async replace(snapshot) {
      fail('Backup preservado. Restauração do Inventário indisponível: o formato atual não garante transação, vínculos e histórico completos. Nenhum registro foi alterado.');
    }
  };

  const controlItemFromRow = row => ({
    id: row.id,
    followUpKind: row.followup_kind || 'maintenance',
    verificationInventoryItemId: row.verification_inventory_item_id || null,
    verificationComputerId: row.verification_computer_id || null,
    verificationStartedAt: row.verification_started_at || '',
    verificationCompletedAt: row.verification_completed_at || '',
    inventoryItemId: row.inventory_item_id || null,
    managementRecordId: row.management_record_id || null,
    supplyUnitId: row.supply_unit_id || null,
    equipment: row.equipment,
    model: row.model,
    brand: row.brand,
    serial: row.serial,
    tag: row.tag,
    sector: row.sector,
    entryDate: row.entry_date || '',
    exitDate: row.exit_date || '',
    status: row.status,
    situation: row.cleaning_type,
    operationalStatus: row.operational_status || '',
    operationalSituation: row.operational_situation || '',
    priority: splitItemPriority(row.notes).priority,
    notes: splitItemPriority(row.notes).notes,
    date: row.updated_at ? row.updated_at.slice(0, 10) : '',
    updatedAt: row.updated_at || row.created_at || '',
    logs: (row.control_item_logs || [])
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map(log => ({ id: log.id, at: dateLabel(log.created_at), createdAt: log.created_at, text: log.message, eventId: log.event_id || '' }))
  });

  const control = {
    async caseDetail(caseId) {
      await init();
      const detail = check(await client.rpc('get_control_case_detail', { p_case_id: caseId }));
      const durationRows = check(await client.rpc('control_case_duration_summary', { p_case_id: caseId }));
      let enriched = { ...detail, duration: durationRows[0] || null };
      try {
        const recurrence = check(await client.rpc('control_case_recurrence', { p_case_id: caseId }));
        enriched = { ...enriched, recurrence, recurrenceAvailable: true };
      } catch (error) {
        if (!/42883|PGRST202/.test(String(error?.code || ''))
          && !/control_case_recurrence.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, recurrence: null, recurrenceAvailable: false };
      }
      try {
        const resolutions = check(await client.from('control_case_resolutions')
          .select('id,case_id,final_diagnosis,solution,tests,final_condition,observations,actor_id,created_at')
          .eq('case_id', caseId).order('created_at', { ascending: false }).order('id', { ascending: false }));
        enriched = { ...enriched, resolutions, resolutionsAvailable: true };
      } catch (error) {
        if (!/42P01|PGRST205/.test(String(error?.code || ''))
          && !/control_case_resolutions.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, resolutions: [], resolutionsAvailable: false };
      }
      if (enriched.case?.followup_kind === 'maintenance') {
        try {
          const target = check(await client.rpc('control_case_operational_target', {
            p_case_id: caseId
          }));
          const pending = check(await client.rpc('control_case_operational_pending', {
            p_case_id: caseId
          }));
          enriched = { ...enriched, operationalTarget: target, operationalPending: pending };
        } catch (error) {
          if (!/42883|PGRST202/.test(String(error?.code || ''))) throw error;
          enriched = { ...enriched, operationalPending: [] };
        }
      }
      try {
        const priorityChanges = check(await client.from('control_case_priority_changes')
          .select('id,case_id,previous_priority,next_priority,actor_id,created_at')
          .eq('case_id', caseId).order('created_at', { ascending: true }).order('id', { ascending: true }));
        enriched = { ...enriched, priorityChanges };
      } catch (error) {
        if (!/42P01|PGRST205/.test(String(error?.code || ''))
          && !/control_case_priority_changes.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, priorityChanges: [] };
      }
      try {
        const interventions = check(await client.from('control_case_interventions')
          .select('id,case_id,occurred_at,intervention_type,description,result,contextual_state,technical_author,reference_note,recorded_by,recorded_at')
          .eq('case_id', caseId).order('occurred_at', { ascending: true })
          .order('id', { ascending: true }));
        enriched = { ...enriched, interventions, interventionsAvailable: true };
      } catch (error) {
        if (!/42P01|PGRST205/.test(String(error?.code || ''))
          && !/control_case_interventions.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, interventions: [], interventionsAvailable: false };
      }
      try {
        const components = check(await client.from('control_case_components')
          .select('id,case_id,inventory_item_id,supply_unit_id,component_name,brand,model,tag,serial,recorded_at')
          .eq('case_id', caseId).order('recorded_at', { ascending: true }).order('id', { ascending: true }));
        const componentIds = components.map(component => component.id);
        const events = componentIds.length ? check(await client.from('control_case_component_events')
          .select('id,case_id,component_id,action,occurred_at,result,notes,supplier,reason,protocol,expected_return_at,service_status,replacement_supply_unit_id,stock_destination')
          .in('component_id', componentIds).order('occurred_at', { ascending: true }).order('id', { ascending: true })) : [];
        const inventoryOptions=check(await client.from('inventory_items')
          .select('id,equipment,brand,model,tag,serial,status').order('equipment').limit(500));
        const units=check(await client.from('supply_units')
          .select('id,supply_id,code,serial_number,status').order('code').limit(500));
        const supplyIds=[...new Set(units.map(unit=>unit.supply_id))];
        const supplies=supplyIds.length ? check(await client.from('supplies')
          .select('id,name,brand,model,category').in('id',supplyIds)) : [];
        const supplyById=new Map(supplies.map(supply=>[supply.id,supply]));
        const supplyOptions=units.map(unit=>({...unit,...(supplyById.get(unit.supply_id)||{})}));
        const unitById=new Map(supplyOptions.map(unit=>[unit.id,unit]));
        enriched = { ...enriched, components: components.map(component => ({
          ...component, events: events.filter(event => event.component_id === component.id)
            .map(event=>({...event,replacementUnit:unitById.get(event.replacement_supply_unit_id)||null}))
        })), inventoryOptions, supplyOptions, componentsAvailable: true };
      } catch (error) {
        if (!/42P01|PGRST205/.test(String(error?.code || ''))
          && !/control_case_component(?:_events)?.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, components: [], inventoryOptions: [], supplyOptions: [], componentsAvailable: false };
      }
      try {
        const tasks = check(await client.from('control_case_tasks')
          .select('id,case_id,description,due_at,priority,task_state,completion_note,notes,completed_at,revision,created_at,updated_at')
          .eq('case_id', caseId).order('created_at', { ascending: true })
          .order('id', { ascending: true }));
        const taskEvents = check(await client.from('control_case_task_events')
          .select('id,case_id,task_id,action,before_snapshot,after_snapshot,created_at')
          .eq('case_id', caseId).order('created_at', { ascending: true })
          .order('id', { ascending: true }));
        return { ...enriched, tasks, taskEvents, tasksAvailable: true };
      } catch (error) {
        if (!/42P01|PGRST205/.test(String(error?.code || ''))
          && !/(?:control_case_tasks|control_case_task_events).*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        return { ...enriched, tasks: [], taskEvents: [], tasksAvailable: false };
      }
    },

    async appendCaseDiagnostic(caseId, payload, requestId) {
      await init();
      return check(await client.rpc('append_control_case_diagnostic', {
        p_case_id: caseId, p_payload: payload, p_request_id: requestId
      }));
    },

    async setCasePriority(caseId, priority, requestId) {
      await init();
      return check(await client.rpc('set_control_case_priority', {
        p_case_id: caseId, p_priority: priority, p_request_id: requestId
      }));
    },

    async reopenCase(caseId, reason, requestId) {
      await init();
      return check(await client.rpc('reopen_control_case', {
        p_case_id: caseId, p_reason: reason, p_request_id: requestId
      }));
    },

    async resolveCase(caseId, payload, requestId) {
      await init();
      return check(await client.rpc('resolve_control_case', {
        p_case_id: caseId, p_payload: payload, p_request_id: requestId
      }));
    },

    async appendCaseIntervention(caseId, payload, requestId) {
      await init();
      return check(await client.rpc('append_control_case_intervention', {
        p_case_id: caseId, p_payload: payload, p_request_id: requestId
      }));
    },

    async appendCaseComponentEvent(caseId, component, event, requestId) {
      await init();
      return check(await client.rpc('append_control_case_component_event', {
        p_case_id: caseId, p_component: component, p_event: event, p_request_id: requestId
      }));
    },

    async createCaseTask(caseId, payload, requestId) {
      await init();
      return check(await client.rpc('create_control_case_task', {
        p_case_id: caseId, p_payload: payload, p_request_id: requestId
      }));
    },

    async updateCaseTask(taskId, payload, requestId) {
      await init();
      return check(await client.rpc('update_control_case_task', {
        p_task_id: taskId, p_payload: payload, p_request_id: requestId
      }));
    },

    async closeCaseWithTasks(caseId, reason, requestId, openTaskIds, decision) {
      await init();
      return check(await client.rpc('close_control_case_with_tasks', {
        p_case_id: caseId, p_reason: reason, p_request_id: requestId,
        p_open_task_ids: openTaskIds, p_decision: decision
      }));
    },

    async closeCaseOperational(caseId, values, requestId, openTaskIds, decision) {
      await init();
      return check(await client.rpc('close_control_case_operational', {
        p_case_id: caseId, p_reason: values.reason, p_request_id: requestId,
        p_open_task_ids: openTaskIds, p_decision: decision,
        p_final_status: values.finalStatus,
        p_target_location: values.targetLocation,
        p_target_sector: values.targetSector,
        p_destination_reason: values.destinationReason
      }));
    },

    async closeCaseIrreparable(caseId, reason, requestId, openTaskIds, decision) {
      await init();
      return check(await client.rpc('close_control_case_irreparable', {
        p_case_id: caseId, p_reason: reason, p_request_id: requestId,
        p_open_task_ids: openTaskIds, p_decision: decision
      }));
    },

    async regularizeClosedInventory(caseId, reason, requestId) {
      await init();
      return check(await client.rpc('regularize_closed_control_inventory', {
        p_case_id: caseId, p_reason: reason, p_request_id: requestId
      }));
    },

    async operationalOverview(periodStart = null, year = null) {
      await init();
      if (year != null) return check(await client.rpc('control_year_snapshot', { p_year: year }));
      const overview = check(await client.rpc('control_operational_overview', {
        p_period_start: periodStart
      }));
      let enriched = overview;
      try {
        const interventions = check(await client.rpc('recent_control_case_interventions'));
        enriched = { ...enriched, interventions, interventionsAvailable: true };
      } catch (error) {
        if (!/42883|PGRST202/.test(String(error?.code || ''))
          && !/recent_control_case_interventions.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        enriched = { ...enriched, interventions: [], interventionsAvailable: false };
      }
      try {
        const overdue = check(await client.rpc('control_overdue_case_tasks'));
        return { ...enriched, overdueTasks: overdue.items || [], tasksAvailable: true,
          metrics: { ...enriched.metrics, overdue: overdue.count } };
      } catch (error) {
        if (!/42883|PGRST202/.test(String(error?.code || ''))
          && !/control_overdue_case_tasks.*(?:does not exist|schema cache)/i.test(error?.message || '')) throw error;
        return { ...enriched, overdueTasks: [], tasksAvailable: false };
      }
    },

    async operationalCases(filters = {}) {
      await init();
      return check(await client.rpc(filters.year == null ? 'list_control_cases' : 'list_control_cases_for_year', {
        ...(filters.year == null ? {} : { p_year: filters.year }),
        p_tab: filters.tab || 'all',
        p_query: filters.query || '',
        p_state: filters.status || '',
        p_priority: filters.priority || '',
        p_page: filters.page || 1,
        p_page_size: filters.pageSize || 25
      }));
    },

    async controlCaseReport(filters = {}) {
      await init();
      return check(await client.rpc('control_case_report', { p_filters: filters }));
    },

    async listCases(controlItemId) {
      await init();
      const fields = 'id,control_item_id,source_module,source_id,followup_kind,ticket_state,legacy_status,requires_review,equipment,tag,serial,sector,priority,solution,related_case_id,opened_at,resolved_at,closed_at,updated_at';
      const own = check(await client.from('control_cases').select(fields)
        .eq('control_item_id', controlItemId).order('opened_at', { ascending: false }));
      const source = own[0];
      if (!source) return [];
      return check(await client.from('control_cases').select(fields)
        .eq('source_module', source.source_module).eq('source_id', source.source_id)
        .order('opened_at', { ascending: false }));
    },

    async transitionCase(caseId, nextState, reason, requestId) {
      await init();
      return check(await client.rpc('transition_control_case', {
        p_case_id: caseId, p_next_state: nextState,
        p_reason: reason, p_request_id: requestId
      }));
    },

    async promoteVerification(itemId, reason, requestId) {
      await init();
      return check(await client.rpc('promote_inventory_verification_to_maintenance', {
        p_control_item_id: itemId, p_reason: String(reason).trim(), p_request_id: requestId
      }));
    },

    async load() {
      await init();
      const loadRows = (extra, logExtra = ', event_id') => client.from('module_tables')
        .select('id, name, icon, position, created_at, control_items(id, inventory_item_id, management_record_id, supply_unit_id, equipment, model, brand, serial, tag, sector, entry_date, exit_date, status, cleaning_type, notes, position, created_at, updated_at' + extra + ', control_item_logs(id, message, created_at' + logExtra + '))')
        .eq('module', 'control').order('position', { ascending: true }).order('created_at', { ascending: false });
      const verification = ',followup_kind,verification_inventory_item_id,verification_computer_id,verification_started_at,verification_completed_at';
      const missing = (response, columns) => response.error && /42703|PGRST204/.test(String(response.error.code || ''))
        && columns.test(response.error.message || '');
      let response = await loadRows(verification + ',operational_status,operational_situation');
      const controlBoardReady = !response.error;
      if (missing(response, /operational_status|operational_situation|followup_kind|verification_|event_id/))
        response = await loadRows(verification);
      if (missing(response, /followup_kind|verification_|event_id/)) response = await loadRows('', '');
      const rows = check(response);
      const linked = rows.flatMap(table => (table.control_items || []).filter(row =>
        row.inventory_item_id || row.management_record_id || row.verification_computer_id || row.verification_inventory_item_id));
      const conditions = new Map();
      if (linked.length && window.AldeckotEquipmentCleaning) {
        for (let start = 0; start < linked.length; start += 100) {
          const state = await client.rpc('control_source_equipment_state', {
            p_ticket_ids: linked.slice(start, start + 100).map(row => row.id)
          });
          if (state.error) {
            if (state.error.code !== 'PGRST202') console.warn('Situação física indisponível no Controle TI.', state.error);
            break;
          }
          for (const row of state.data || []) conditions.set(row.ticket_id, row);
        }
      }
      return {
        controlBoardReady,
        tables: rows.map(table => ({
          id: table.id,
          name: table.name,
          icon: table.icon,
          items: withoutDuplicateItems(
            (table.control_items || [])
              .sort((a, b) => (a.position - b.position) || String(b.updated_at).localeCompare(String(a.updated_at)))
              .map(row => ({ ...controlItemFromRow(row), equipmentState: conditions.get(row.id) })),
            ['equipment', 'model', 'brand', 'sector', 'entryDate', 'exitDate', 'status', 'situation', 'notes', 'followUpKind', 'verificationInventoryItemId', 'verificationComputerId']
          )
        }))
      };
    },

    async createTable(values) {
      await init();
      const table = check(await client.from('module_tables').insert({
        module: 'control', name: values.name.trim(), icon: values.icon || '📁', position: 0
      }).select().single());
      await this.moveTableToTop(table.id);
      return table;
    },

    async updateTable(id, values) {
      await init();
      const table = check(await client.from('module_tables').update({ name: values.name.trim() }).eq('id', id).select().single());
      await this.moveTableToTop(id);
      return table;
    },

    async deleteTable(id) {
      await init();
      check(await client.from('module_tables').delete().eq('id', id));
    },

    async moveTableToTop(id) {
      await init();
      const tables = check(await client.from('module_tables').select('id').eq('module', 'control').order('position', { ascending: true }).order('created_at', { ascending: false }));
      const selected = tables.find(table => table.id === id);
      if (!selected) return;
      const ordered = [selected, ...tables.filter(table => table.id !== id)];
      await Promise.all(ordered.map((table, position) => client.from('module_tables').update({ position }).eq('id', table.id).then(check)));
    },

    async completeVerification(itemId, values, requestId) {
      await init();
      const result = check(await client.rpc('complete_control_verification', {
        p_control_item_id: itemId, p_request_id: requestId, p_solution: String(values.notes || '').trim(),
        p_control_fields: { equipment: values.equipment.trim(), model: values.model.trim(),
          brand: values.brand || '', sector: values.sector || '',
          cleaningType: values.situation, notes: storeItemPriority(values.notes, values.priority) }
      }));
      return { id: itemId, eventId: result?.eventId, alreadyApplied: Boolean(result?.alreadyApplied) };
    },
    async previewPeripheralCompletion(itemId, values) {
      await init();
      return check(await client.rpc('preview_control_peripheral_completion', {
        p_control_item_id: itemId,
        p_equipment_status: values.status,
        p_target_location: values.location,
        p_target_sector: values.sector
      }));
    },
    async completeMaintenance(itemId, values, equipmentStatus, requestId) {
      await init();
      const fields = {
        equipment: values.equipment.trim(), model: values.model.trim(),
        brand: values.brand || '', sector: values.sector || '',
        entryDate: values.entryDate || null, exitDate: values.exitDate || null,
        cleaningType: values.situation, notes: storeItemPriority(values.notes, values.priority),
        ...(hasOwn(values, 'tag') ? { tag: values.tag || '' } : {}),
        ...(hasOwn(values, 'serial') ? { serial: values.serial || '' } : {})
      };
      const peripheral = equipmentStatus && typeof equipmentStatus === 'object';
      const result = check(await client.rpc(peripheral
        ? 'complete_control_peripheral_with_destination' : 'complete_control_maintenance', peripheral ? {
        p_control_item_id: itemId,
        p_equipment_status: equipmentStatus.status,
        p_target_location: equipmentStatus.location,
        p_target_sector: equipmentStatus.sector,
        p_reason: equipmentStatus.reason,
        p_review_token: equipmentStatus.token,
        p_request_id: requestId,
        p_control_fields: fields
      } : {
        p_control_item_id: itemId,
        p_equipment_status: equipmentStatus,
        p_request_id: requestId,
        p_control_fields: fields
      }));
      return { id: itemId, eventId: result?.eventId,
        equipmentStatus: peripheral ? equipmentStatus.status : equipmentStatus };
    },

    async saveItem(tableId, values, existingId, logMessage) {
      await init();
      const payload = {
        table_id: tableId,
        equipment: values.equipment.trim(),
        model: values.model.trim(),
        brand: values.brand || '',
        sector: values.sector || '',
        entry_date: values.entryDate || null,
        exit_date: values.exitDate || null,
        status: values.status,
        cleaning_type: values.situation,
        notes: storeItemPriority(values.notes, values.priority),
        position: 0
      };
      if (hasOwn(values, 'inventoryItemId')) payload.inventory_item_id = values.inventoryItemId || null;
      if (hasOwn(values, 'managementRecordId')) payload.management_record_id = values.managementRecordId || null;
      if (hasOwn(values, 'supplyUnitId')) payload.supply_unit_id = values.supplyUnitId || null;
      if (hasOwn(values, 'operationalStatus')) payload.operational_status = values.operationalStatus || null;
      if (hasOwn(values, 'operationalSituation')) payload.operational_situation = values.operationalSituation || null;
      if (!existingId || hasOwn(values, 'serial')) payload.serial = values.serial || '';
      if (!existingId || hasOwn(values, 'tag')) payload.tag = values.tag || '';
      const result = await client.rpc('save_control_item_atomic', {
        p_table_id: tableId, p_item_id: existingId || null,
        p_values: payload, p_expected_updated_at: values.expectedUpdatedAt || null,
        p_log_message: logMessage || (existingId ? 'Equipamento atualizado.' : 'Equipamento adicionado ao Controle TI.'),
        p_request_id: values.saveRequestId || crypto.randomUUID()
      });
      if (result.error?.code === 'PGRST202') fail('A edição do Controle TI requer a migração 154. Nenhuma alteração foi salva.');
      const saved = check(result).item;
      try { await this.moveTableToTop(tableId); }
      catch (error) { console.warn('Registro salvo; não foi possível reordenar a tabela.', error); }
      return saved;
    },

    async saveBoardClassification(item, values) {
      await init();
      const row = check(await client.from('control_items').update({
        operational_status: values.operationalStatus || null,
        operational_situation: values.operationalSituation || null
      }).eq('id', item.id).eq('updated_at', item.updatedAt).select('id').maybeSingle());
      if (!row) fail('O registro mudou. Reabra os detalhes para conferir a classificação atual.');
      return row;
    },

    async recordBoardActivity(itemId, kind, fields, requestId) {
      await init();
      return check(await client.rpc('control_record_board_activity', {
        p_item_id: itemId, p_kind: kind, p_fields: fields, p_request_id: requestId
      }));
    },

    async boardTimeline(itemId) {
      await init();
      return check(await client.rpc('control_board_timeline', { p_item_id: itemId }));
    },

    async addLog(itemId, message) {
      await init();
      const saved = check(await client.from('control_item_logs').insert({ control_item_id: itemId, action: 'update', message: message.trim() }).select().single());
      const context = await itemActivityContext('control', itemId);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'control', itemId, operation: 'log', description: message.trim(), context });
      return saved;
    },

    async updateLog(id, message) {
      await init();
      const saved = check(await client.from('control_item_logs').update({ message: message.trim() }).eq('id', id).select('id, control_item_id').single());
      const context = await itemActivityContext('control', saved.control_item_id);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'control', itemId: saved.control_item_id, operation: 'log', description: `Log editado: ${message.trim()}`, context });
      return saved;
    },

    async deleteLog(id) {
      await init();
      const log = check(await client.from('control_item_logs').select('control_item_id').eq('id', id).single());
      const deleted = check(await client.from('control_item_logs').delete().eq('id', id).select('id'));
      if (!deleted?.length) fail('O registro não foi excluído. Atualize a página e tente novamente.');
      const context = await itemActivityContext('control', log.control_item_id);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'control', itemId: log.control_item_id, operation: 'log', description: 'Log excluído.', context });
    },

    async deleteItem(id) {
      await init();
      let context;
      try { context = await itemActivityContext('control', id); }
      catch (error) { console.warn('Não foi possível preparar o histórico da exclusão.', error); }
      check(await client.from('control_items').delete().eq('id', id));
      if (context) {
        await this.moveTableToTop(context.table_id);
        await recordItemActivity({ module: 'control', itemId: id, operation: 'delete', description: 'Equipamento excluído do Controle TI.', context });
      }
    },

    async replace(snapshot) {
      fail('Backup preservado. Restauração do Controle TI indisponível: o formato atual não garante transação, vínculos e histórico completos. Nenhum registro foi alterado.');
    }
  };

  const fluxItemFromRow = row => ({
    id: row.id,
    sourceModule: row.source_module || null,
    sourceRecordId: row.source_record_id || null,
    inventoryItemId: row.inventory_item_id || null,
    equipmentUid: row.equipment_uid || null,
    managementComputerId: row.management_computer_id || null,
    returnOf: row.return_of || null,
    deliveredAt: row.delivered_at || null,
    deliveredBy: row.delivered_by || '',
    deliveryCarrier: row.delivery_carrier || '',
    deliveryNote: row.delivery_note || '',
    receiptCarrier: row.receipt_carrier || '',
    receiptReason: row.receipt_reason || '',
    receiptCondition: row.receipt_condition || '',
    receivedAt: row.received_at || null,
    returnReason: row.return_reason || '',
    postReceiptStatus: row.post_receipt_status || null,
    resolutionState: row.resolution_state || null,
    movement: row.movement,
    equipment: row.equipment,
    model: row.model,
    brand: row.brand,
    serial: row.serial,
    tag: row.tag,
    sector: row.sector || '',
    location: row.location || '',
    senderCompany: row.sender_company,
    destinationCompany: row.destination_company,
    senderResponsible: row.sender_responsible,
    receiverResponsible: row.receiver_responsible,
    sendDate: row.send_date || '',
    receivedDate: row.received_date || '',
    shippingType: row.shipping_type,
    situation: row.reason,
    status: row.status,
    priority: splitItemPriority(row.notes).priority,
    notes: splitItemPriority(row.notes).notes,
    date: row.updated_at ? row.updated_at.slice(0, 10) : '',
    updatedAt: row.updated_at || row.created_at || '',
    logs: (row.flux_item_logs || [])
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map(log => ({ id: log.id, at: dateLabel(log.created_at), createdAt: log.created_at, text: log.message, eventId: log.event_id || null }))
  });

  const managementItemFromRow = row => {
    const payload = row.payload || {};
    const logs = Array.isArray(payload.logs) ? payload.logs : [];
    const peripherals = Array.isArray(payload.peripherals) ? payload.peripherals : [];
    const metrics = payload.monitoring && typeof payload.monitoring === 'object' ? payload.monitoring : {};
    return {
      id: row.id,
      computerId: row.management_computer_id || '',
      tableId: row.table_id,
      terminal: payload.terminal || '',
      equipment: payload.equipment || payload.name || '',
      imagePath: payload.imagePath || '',
      tag: payload.tag || '', brand: payload.brand || '', model: payload.model || '', serial: payload.serial || '',
      ip: payload.ip || '', gateway: payload.gateway || payload.gatway || '', subnetMask: payload.subnetMask || payload.mask || payload.mascara || '', hostname: payload.hostname || '', operatingSystem: payload.operatingSystem || '', osVersion: payload.osVersion || '',
      processor: payload.processor || '', memory: payload.memory || '', storage: payload.storage || '',
      type: payload.type || 'Escritório', category: payload.category || (payload.equipment ? 'Computador' : ''), company: payload.company || '', sector: payload.sector || '', location: payload.location || '',
      responsible: payload.responsible || '', user: payload.user || '', notes: payload.notes || '', status: payload.status || 'Ativo', priority: payload.priority || 'Estável',
      situation: payload.situation || 'Em Uso', cleaning: globalThis.AldeckotEquipmentCleaning?.canonicalType(payload.cleaning) || payload.cleaning || 'Não realizada', area: payload.area || 'Escritório',
      isFixed: Boolean(payload.isFixed), peripherals, monitoring: {
        cpu: Number(metrics.cpu) || 0, ram: Number(metrics.ram) || 0, disk: Number(metrics.disk) || 0,
        network: Number(metrics.network) || 0, temperature: Number(metrics.temperature) || 0, ping: Number(metrics.ping) || 0
      },
      registeredAt: payload.registeredAt || row.created_at?.slice(0, 10) || '', updatedAt: row.updated_at || row.created_at || '',
      logs: logs.map((log, index) => {
        const at = log.at || log.createdAt || log.timestamp || row.updated_at || row.created_at;
        // A função app.management_movement_log gravou "at" em UTC sem o sufixo de fuso.
        const legacyUtc = log.sourceModule === 'management' && log.eventId
          && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(log.at);
        return {
          id: log.id || `${row.id}-${index}`,
          at: legacyUtc ? `${at}Z` : at,
          text: log.text || log.action || 'Registro atualizado.',
          eventId: log.eventId || '',
          sourceModule: log.sourceModule || (log.controlLogId ? 'control' : ''),
          sourceLogId: log.sourceLogId || log.controlLogId || ''
        };
      }).sort((first, second) => String(second.at).localeCompare(String(first.at)))
    };
  };

  const managementRecordPayload = (item = {}, activityDescription = '') => ({
    terminal: String(item.terminal || '').trim(), equipment: String(item.equipment || '').trim(), tag: String(item.tag || '').trim(), brand: String(item.brand || '').trim(), model: String(item.model || '').trim(), serial: String(item.serial || '').trim(),
    imagePath: String(item.imagePath || '').trim(),
    ip: String(item.ip || '').trim(), gateway: String(item.gateway || '').trim(), subnetMask: String(item.subnetMask || '').trim(), hostname: String(item.hostname || '').trim(), operatingSystem: String(item.operatingSystem || '').trim(), osVersion: String(item.osVersion || '').trim(),
    processor: String(item.processor || '').trim(), memory: String(item.memory || '').trim(), storage: String(item.storage || '').trim(),
    type: item.type || 'Escritório', category: String(item.category || '').trim(), company: String(item.company || '').trim(), sector: String(item.sector || '').trim(), location: String(item.location || '').trim(),
    responsible: String(item.responsible || '').trim(), user: String(item.user || '').trim(), notes: String(item.notes || '').trim(), status: item.status || 'Ativo', priority: item.priority || 'Estável',
    situation: item.situation || 'Em Uso', cleaning: item.cleaning || 'Não realizada', area: item.area || 'Escritório', isFixed: Boolean(item.isFixed),
    peripherals: Array.isArray(item.peripherals) ? item.peripherals : [], monitoring: item.monitoring || {}, registeredAt: item.registeredAt || new Date().toISOString().slice(0, 10),
    logs: Array.isArray(item.logs) ? item.logs : [], lastActivity: String(activityDescription || '').trim()
  });

  const cleaning = {
    async summary(itemId) {
      await init();
      const response = await client.rpc('inventory_cleaning_summary', { p_item: itemId });
      if (response.error?.code === 'PGRST202') return null;
      return check(response);
    },
    async recordOnDate({ item, type, performedOn, observations = '', id }) {
      await init();
      const args = {
        p_source: item.id, p_expected_updated_at: item.updatedAt,
        p_type: type, p_performed_on: performedOn || null, p_request_id: id
      };
      const result = await client.rpc('record_inventory_cleaning_with_observation', {
        ...args, p_observations: String(observations || '').trim()
      });
      if (result.error?.code !== 'PGRST202') return check(result);
      if (String(observations || '').trim())
        throw new Error('A atualização do banco para registrar observações de limpeza ainda não foi aplicada. O registro não foi salvo.');
      return check(await client.rpc('record_inventory_cleaning_on_date', args));
    },
    async peripherals(positionId) {
      await init();
      return this.requireMigration(await client.rpc('management_cleaning_peripherals', { p_position: positionId }));
    },
    async record({ module, item, type, selected, id }) {
      await init();
      return this.requireMigration(await client.rpc('record_equipment_cleaning', {
        p_module: module, p_source: item.id, p_expected_updated_at: item.updatedAt,
        p_type: type, p_selected: selected, p_request_id: id
      }));
    },
    async alerts() {
      await init();
      const response = await client.rpc('equipment_cleaning_alerts');
      return response.error?.code === 'PGRST202' ? [] : check(response);
    },
    requireMigration(response) {
      if (response.error?.code === 'PGRST202') fail('O registro automatizado de limpeza requer a migração 129.');
      return check(response);
    }
  };

  const management = {
    async ensureTable() {
      await init();
      const existing = check(await client.from('module_tables').select('id, name').eq('module', 'management').order('created_at', { ascending: true }).limit(1));
      if (existing[0]) return existing[0];
      const created = await client.from('module_tables').insert({ module: 'management', name: 'Infraestrutura ALDECKOT', icon: '🖥️', position: 0 }).select('id, name').single();
      if (!created.error) return created.data;
      const concurrent = check(await client.from('module_tables').select('id, name').eq('module', 'management').order('created_at', { ascending: true }).limit(1));
      if (concurrent[0]) return concurrent[0];
      fail(created.error.message);
    },

    async load() {
      const table = await this.ensureTable();
      const [records, cases] = await Promise.all([
        client.from('module_records').select('*').eq('table_id', table.id).order('position', { ascending: true }).order('updated_at', { ascending: false }),
        client.rpc('active_equipment_case_situations')
      ]);
      const rows = check(records);
      const active = check(cases);
      return {
        table,
        items: withoutDuplicateItems(
          rows.map(row => {
            const item = managementItemFromRow(row);
            item.activeCase = active.find(entry => entry.managementRecordId === item.id
              || (item.computerId && entry.managementComputerId === item.computerId)) || null;
            item.activePeripheralCases = active.filter(entry => entry.inventoryItemId &&
              item.peripherals.some(peripheral => peripheral.sourceModule === 'inventory'
                && peripheral.sourceItemId === entry.inventoryItemId));
            return item;
          }),
          ['terminal', 'equipment', 'model', 'brand', 'ip', 'hostname', 'area', 'sector', 'status', 'situation', 'cleaning', 'notes']
        )
      };
    },

    async peripheralInventoryStatuses({ ids = [], tags = [] } = {}) {
      await init();
      const sourceIds = [...new Set(ids.map(String).filter(id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))];
      const sourceTags = [...new Set(tags.map(tag => String(tag || '').trim().toUpperCase()).filter(Boolean))];
      const batches = (values, size = 80) => Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
      const queries = [
        ...batches(sourceIds).map(batch => client.from('inventory_items').select('id, tag, equipment, status, situation, cleaning_type').in('id', batch).then(check)),
        ...batches(sourceTags).map(batch => client.from('inventory_items').select('id, tag, equipment, status, situation, cleaning_type').in('tag', batch).then(check))
      ];
      const rows = (await Promise.all(queries)).flat();
      return [...new Map(rows.map(row => [row.id, row])).values()];
    },

    async save(item, existingId, activityDescription, caseOpening = null) {
      const table = await this.ensureTable();
      const payload = managementRecordPayload(item, activityDescription);
      let result;
      if (caseOpening) {
        const rows = existingId ? [] : check(await client.from('module_records').select('position')
          .eq('table_id', table.id).order('position', { ascending: false }).limit(1));
        result = await client.rpc('save_management_with_case', {
          p_table_id: table.id, p_existing_id: existingId || null,
          p_payload: payload, p_position: Number(rows[0]?.position || 0) + 1,
          p_expected_updated_at: existingId ? item.updatedAt : null,
          p_opening: caseOpening, p_request_id: crypto.randomUUID()
        });
      } else if (existingId) {
        // Um terminal fixo nunca muda de posição ao receber manutenção ou uma edição.
        result = await client.from('module_records').update({ payload }).eq('id', existingId).select('*').single();
      } else {
        const rows = check(await client.from('module_records').select('position').eq('table_id', table.id).order('position', { ascending: false }).limit(1));
        const position = Number(rows[0]?.position || 0) + 1;
        result = await client.from('module_records').insert({ table_id: table.id, payload, position }).select('*').single();
      }
      const saved = check(result);
      return managementItemFromRow(saved);
    },

    async setComputerImage(id, file, expected = {}) {
      await init();
      if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 5242880)
        fail('Escolha um PNG, JPG ou WebP válido de até 5 MB.');
      const table = await this.ensureTable();
      const record = check(await client.from('module_records')
        .select('*').eq('id', id).maybeSingle());
      if (!record || record.table_id !== table.id || !String(record.payload?.equipment || '').trim())
        fail('Este terminal não possui um computador válido para receber a imagem.');
      if (['equipment', 'tag', 'serial'].some(key => String(record.payload?.[key] || '').trim() !== String(expected[key] || '').trim()))
        fail('O computador deste terminal mudou. Abra as informações novamente antes de enviar a imagem.');
      if (expected.updatedAt && record.updated_at !== expected.updatedAt)
        fail('O registro foi atualizado. Abra as informações novamente antes de enviar a imagem.');
      const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const path = `management/${crypto.randomUUID()}.${extension}`;
      const uploaded = await client.storage.from('supply-images').upload(path, file,
        { upsert: false, contentType: file.type });
      if (uploaded.error) throw uploaded.error;
      const log = { id: crypto.randomUUID(), at: new Date().toISOString(), text: 'Imagem do computador atualizada.' };
      const updated = await client.from('module_records').update({ payload: {
        ...record.payload, imagePath: path,
        logs: [...(Array.isArray(record.payload?.logs) ? record.payload.logs : []), log],
        lastActivity: log.text
      } }).eq('id', id).eq('updated_at', record.updated_at)
        .select('*').maybeSingle();
      if (updated.error || !updated.data) {
        await client.storage.from('supply-images').remove([path]).catch(() => {});
        if (updated.error) throw updated.error;
        fail('O computador mudou durante o envio. Abra o terminal novamente e tente outra vez.');
      }
      return managementItemFromRow(updated.data);
    },

    async moveComputer(operationId, plan) {
      await init();
      if (!operationId || !plan || typeof plan !== 'object')
        fail('A movimentação precisa de identificação e confirmação completas.');
      const result = check(await client.rpc('management_move_computer', {
        p_operation_id: operationId,
        p_plan: plan
      }));
      return { result, ...(await this.load()) };
    },

    async movementHistory({ computerId = null, positionId = null } = {}) {
      await init();
      if (!computerId && !positionId) return [];
      const movements = check(await client.rpc('management_movement_history', {
        p_computer_id: computerId, p_position_id: positionId
      }));
      if (!computerId) return movements;
      const technical = await client.rpc('management_technical_history', { p_computer_id: computerId });
      if (technical.error && technical.error.code === 'PGRST202') return movements;
      return [...new Map([...(movements || []), ...check(technical)]
        .map(row => [row.event_id, row])).values()].sort((a,b) =>
          String(b.occurred_at).localeCompare(String(a.occurred_at))).slice(0,100);
    },

    async transfer() {
      fail('Transferência antiga desativada. Use a nova movimentação confirmada de computadores.');
    },

    async replaceAll(items) {
      // A migração 087 dá identidade própria aos PCs. O método antigo apaga
      // posições, periféricos e vínculos antes de recriá-los em outra chamada.
      // Só uma RPC transacional, validada contra o backup, pode substituí-lo.
      void items;
      fail('Restauração da Gestão TI temporariamente indisponível. O backup foi preservado; nenhuma informação foi alterada.');
    },

    async remove(id) {
      await init();
      const row = check(await client.from('module_records').select('id, table_id, payload, module_tables(name)').eq('id', id).single());
      const payload = row.payload || {};
      if (Boolean(payload.isFixed)) fail('Terminais fixos não podem ser excluídos.');
      check(await client.from('module_records').delete().eq('id', id));
      const table = Array.isArray(row.module_tables) ? row.module_tables[0] : row.module_tables;
      await events.record('management', 'delete', {
        itemId: id, tableId: row.table_id, tableName: table?.name || 'Infraestrutura ALDECKOT', equipment: payload.equipment || payload.name || 'Equipamento', brand: payload.brand || '', serial: payload.serial || '', tag: payload.tag || '',
        status: payload.status || '', description: 'Equipamento excluído da Gestão TI.', targetUrl: activityTarget('management', row.table_id, id, 'delete')
      });
    }
  };

  const managementBackups = {
    async list(limit = 3) {
      await init();
      return check(await client.from('management_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(Math.min(limit, 3)));
    },
    async create(snapshot, label = 'Backup da Gestão TI', source = 'network') {
      await init();
      const row = check(await client.from('management_backups').insert({ label, snapshot, source }).select().single());
      const outdated = check(await client.from('management_backups').select('id').order('created_at', { ascending: false }).range(3, 1000));
      if (outdated.length) check(await client.from('management_backups').delete().in('id', outdated.map(backup => backup.id)));
      await events.record('management', 'backup', { backup_id: row.id });
      return row;
    },
    async settings() {
      await init();
      const setting = check(await client.from('management_backup_settings').select('automatic, frequency_days, updated_at').maybeSingle());
      return setting || { automatic: false, frequency_days: 7, updated_at: null };
    },
    async setAutomatic(automatic) {
      await init();
      return check(await client.from('management_backup_settings').upsert({ setting_key: 'global', automatic: Boolean(automatic) }).select().single());
    },
    async setFrequency(frequencyDays) {
      await init();
      const days = normalizeBackupFrequencyDays(frequencyDays);
      return check(await client.from('management_backup_settings').upsert({ setting_key: 'global', frequency_days: days }).select().single());
    }
  };

  let fluxSourceAvailable = null;
  let fluxSectorAvailable = null;
  let fluxLifecycleAvailable = null;
  let fluxReturnAvailable = null;
  const missingFluxSourceColumns = error => /(?:source_module|source_record_id|inventory_item_id)/i.test(error?.message || '') &&
    /(?:column|schema cache|could not find)/i.test(error?.message || '');
  const fluxPayload = (tableId, values) => {
    const payload = {
      table_id: tableId,
      movement: values.movement,
      equipment: values.equipment.trim(),
      model: values.model.trim(),
      brand: values.brand.trim(),
      sender_company: values.senderCompany.trim(),
      destination_company: values.destinationCompany.trim(),
      sender_responsible: values.senderResponsible.trim(),
      receiver_responsible: String(values.receiverResponsible || '').trim() || null,
      send_date: values.sendDate,
      received_date: values.receivedDate || null,
      shipping_type: values.shippingType,
      reason: values.situation,
      status: values.status,
      notes: storeItemPriority(values.notes, values.priority),
      sector: String(values.sector || '').trim(),
      location: String(values.location || '').trim(),
      position: 0
    };
    if (hasOwn(values, 'sourceModule')) {
      payload.source_module = values.sourceModule || null;
      payload.source_record_id = values.sourceRecordId || null;
      payload.inventory_item_id = values.inventoryItemId || null;
    }
    if (hasOwn(values, 'serial')) payload.serial = String(values.serial || '').trim();
    if (hasOwn(values, 'tag')) payload.tag = String(values.tag || '').trim();
    return payload;
  };
  const flux = {
    async maintenanceTimeline(itemId) {
      await init();
      return check(await client.rpc('flux_maintenance_timeline', {
        p_flux_item_id: itemId
      }));
    },
    async load() {
      await init();
      const fields = 'id, name, icon, position, created_at, flux_items(id, movement, equipment, model, brand, serial, tag, sender_company, destination_company, sender_responsible, receiver_responsible, send_date, received_date, shipping_type, reason, status, notes, position, created_at, updated_at, flux_item_logs(id, message, created_at))';
      const withSource = fields.replace('flux_item_logs(', 'source_module, source_record_id, inventory_item_id, flux_item_logs(');
      const withSector = withSource.replace('flux_item_logs(', 'sector, location, flux_item_logs(');
      const withLifecycle = withSector.replace('flux_item_logs(', 'equipment_uid, return_of, delivered_at, delivered_by, delivery_carrier, delivery_note, flux_item_logs(').replace('flux_item_logs(id, message, created_at)', 'flux_item_logs(id, message, created_at, event_id)');
      const withReturn = withLifecycle.replace('flux_item_logs(', 'received_at, return_reason, post_receipt_status, resolution_state, flux_item_logs(');
      const withComputerReturn = withReturn.replace('flux_item_logs(', 'management_computer_id, flux_item_logs(');
      const withReceiptDetails = withComputerReturn.replace('flux_item_logs(', 'receipt_carrier, receipt_reason, receipt_condition, flux_item_logs(');
      const loadRows = select => client.from('module_tables').select(select).eq('module', 'flux')
        .order('position', { ascending: true }).order('created_at', { ascending: false });
      let response = await loadRows(withReceiptDetails);
      if (response.error && /(?:receipt_carrier|receipt_reason|receipt_condition).*?(?:column|schema cache)|(?:column|schema cache).*?(?:receipt_carrier|receipt_reason|receipt_condition)/i.test(response.error.message || ''))
        response = await loadRows(withComputerReturn);
      if (response.error && /management_computer_id/i.test(response.error.message || ''))
        response = await loadRows(withReturn);
      if (response.error && /(?:received_at|return_reason|post_receipt_status|resolution_state)/i.test(response.error.message || '')) {
        fluxReturnAvailable = false;
        response = await loadRows(withLifecycle);
      } else if (!response.error) fluxReturnAvailable = true;
      if (response.error && /(?:equipment_uid|return_of|delivered_at|delivered_by|delivery_carrier|delivery_note).*?(?:column|schema cache)|(?:column|schema cache).*?(?:equipment_uid|return_of|delivered_at|delivered_by|delivery_carrier|delivery_note)/i.test(response.error.message || '')) {
        fluxLifecycleAvailable = false;
        response = await loadRows(withSector);
      } else if (!response.error) fluxLifecycleAvailable = true;
      if (response.error && /(?:sector|location).*?(?:column|schema cache)|(?:column|schema cache).*?(?:sector|location)/i.test(response.error.message || '')) {
        fluxSectorAvailable = false;
        response = await loadRows(withSource);
      } else if (!response.error) fluxSectorAvailable = true;
      if (response.error && missingFluxSourceColumns(response.error)) {
        fluxSourceAvailable = false;
        response = await loadRows(fields);
      } else if (!response.error) fluxSourceAvailable = true;
      const rows = check(response);
      return {
        tables: rows.map(table => ({
          id: table.id,
          name: table.name,
          icon: table.icon,
          items: withoutDuplicateItems(
            (table.flux_items || [])
              .sort((a, b) => (a.position - b.position) || String(b.updated_at).localeCompare(String(a.updated_at)))
              .map(fluxItemFromRow),
            ['movement', 'equipment', 'model', 'brand', 'senderCompany', 'destinationCompany', 'senderResponsible', 'receiverResponsible', 'sendDate', 'receivedDate', 'shippingType', 'situation', 'status', 'notes']
          )
        }))
      };
    },

    async reportMovements(period, movement) {
      await init();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')) ||
          !['Envio', 'Recebimento'].includes(movement)) fail('Selecione um mês e um tipo de movimentação válidos.');
      const [year, month] = period.split('-').map(Number);
      const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
      const dateColumn = movement === 'Envio' ? 'send_date' : 'received_date';
      const fields = 'id,movement,equipment,brand,model,serial,shipping_type,send_date,received_date,received_at,reason,return_of,return_reason,notes';
      const rows = new Map();
      for (let from = 0; ; from += 500) {
        const page = check(await client.from('flux_items').select(fields)
          .eq('movement', movement).gte(dateColumn, `${period}-01`).lt(dateColumn, nextMonth)
          .order(dateColumn, { ascending: true }).order('id', { ascending: true }).range(from, from + 499));
        for (const row of page || []) rows.set(row.id, {
          id: row.id, movement: row.movement, equipment: row.equipment,
          brand: row.brand, model: row.model, serial: row.serial, shippingType: row.shipping_type,
          sendDate: row.send_date, receivedDate: row.received_date, receivedAt: row.received_at,
          reason: row.reason, returnOf: row.return_of, returnReason: row.return_reason,
          notes: splitItemPriority(row.notes).notes
        });
        if (!page || page.length < 500) break;
      }
      return [...rows.values()];
    },

    async createTable(values) {
      await init();
      const table = check(await client.from('module_tables').insert({
        module: 'flux', name: values.name.trim(), icon: values.icon || '📁', position: 0
      }).select().single());
      await this.moveTableToTop(table.id);
      return table;
    },

    async updateTable(id, values) {
      await init();
      const table = check(await client.from('module_tables').update({ name: values.name.trim() }).eq('id', id).select().single());
      await this.moveTableToTop(id);
      return table;
    },

    async deleteTable(id) {
      await init();
      check(await client.from('module_tables').delete().eq('id', id));
    },

    async moveTableToTop(id) {
      await init();
      const tables = check(await client.from('module_tables').select('id').eq('module', 'flux').order('position', { ascending: true }).order('created_at', { ascending: false }));
      const selected = tables.find(table => table.id === id);
      if (!selected) return;
      const ordered = [selected, ...tables.filter(table => table.id !== id)];
      await Promise.all(ordered.map((table, position) => client.from('module_tables').update({ position }).eq('id', table.id).then(check)));
    },

    async previewMovement(tableId, values, existingId) {
      await init();
      const result = await client.rpc('flux_preview_movement', {
        p_table_id: tableId, p_existing_id: existingId || null,
        p_payload: fluxPayload(tableId, values)
      });
      if (result.error?.code === 'PGRST202')
        fail('A confirmação inteligente aguarda a migração 075 no Supabase. Nenhuma movimentação foi salva.');
      return check(result);
    },

    async confirmDelivery(item, values, requestId) {
      await init();
      if (!fluxLifecycleAvailable) fail('Confirmação de entrega aguarda a migração 112 no banco de testes. Nenhum dado foi alterado.');
      const result = await client.rpc('flux_confirm_delivery', {
        p_flux_item_id: item.id,
        p_expected_updated_at: item.updatedAt,
        p_request_id: requestId,
        p_delivered_at: values.deliveredAt,
        p_received_by: values.receivedBy,
        p_carrier: values.carrier || '',
        p_notes: values.notes || ''
      });
      if (result.error?.code === 'PGRST202') fail('Confirmação de entrega aguarda a migração 112 no banco de testes. Nenhum dado foi alterado.');
      return fluxItemFromRow(check(result));
    },

    async confirmOperation(item, values, requestId) {
      await init();
      const receipt = values.nextStatus === 'Recebido';
      const result = receipt
        ? await client.rpc('flux_confirm_receipt_details', {
          p_flux_item_id: item.id, p_expected_updated_at: item.updatedAt,
          p_request_id: requestId, p_occurred_at: values.occurredAt,
          p_responsible: values.responsible, p_carrier: values.carrier || '',
          p_reason: values.receiptReason, p_condition: values.receiptCondition
        })
        : await client.rpc('flux_confirm_operation', {
          p_flux_item_id: item.id, p_expected_updated_at: item.updatedAt,
          p_request_id: requestId, p_next_status: values.nextStatus,
          p_occurred_at: values.occurredAt || null,
          p_responsible: values.responsible || null
        });
      if (result.error?.code === 'PGRST202')
        fail(receipt
          ? 'O recebimento detalhado aguarda a migração 147 no banco de testes. Nenhum dado foi alterado.'
          : 'A confirmação logística aguarda a migração 137 no banco. Nenhum dado foi alterado.');
      return fluxItemFromRow(check(result));
    },

    async registerReturn(item, targetTableId, values, requestId) {
      await init();
      if (!fluxReturnAvailable) fail('Registro de retorno aguarda a migração 113 no banco. Nenhum dado foi alterado.');
      const result = await client.rpc('flux_register_return', {
        p_send_id: item.id,
        p_target_table_id: targetTableId,
        p_expected_updated_at: item.updatedAt,
        p_request_id: requestId,
        p_received_at: values.receivedAt,
        p_received_by: values.receivedBy,
        p_origin_company: values.originCompany,
        p_destination_company: values.destinationCompany,
        p_return_reason: values.returnReason,
        p_post_receipt_status: values.postReceiptStatus,
        p_carrier: values.carrier || '',
        p_notes: values.notes || ''
      });
      if (result.error?.code === 'PGRST202') fail('Registro de retorno aguarda a migração 113 no banco. Nenhum dado foi alterado.');
      return fluxItemFromRow(check(result));
    },

    async previewReturnDestination(item, { location, sector }) {
      await init();
      const rpc = item.managementComputerId ? 'preview_flux_computer_return' : 'preview_flux_return_destination';
      return check(await client.rpc(rpc, {
        p_return_id: item.id, p_location: location, p_sector: sector
      }));
    },

    async confirmReturnDestination(item, { location, sector, reason }, token, requestId) {
      await init();
      const rpc = item.managementComputerId ? 'confirm_flux_computer_return' : 'confirm_flux_return_destination';
      return check(await client.rpc(rpc, {
        p_return_id: item.id, p_location: location, p_sector: sector,
        p_reason: reason, p_review_token: token, p_request_id: requestId
      }));
    },

    async equipmentEvents(inventoryItemId) {
      await init();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(inventoryItemId || ''))) return [];
      const result = await client.from('equipment_events')
        .select('id, source_module, source_id, action, previous_status, new_status, previous_location, new_location, previous_assignment, new_assignment, origin_location, destination_location, reason, affected_modules, processing_result, metadata, actor_id, created_at')
        .eq('inventory_item_id', inventoryItemId)
        .neq('source_module', 'flux')
        .order('created_at', { ascending: false }).limit(201);
      return check(result);
    },

    async equipmentEventsForItems(inventoryItemIds) {
      await init();
      const ids = [...new Set((inventoryItemIds || []).filter(id =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))))];
      if (!ids.length) return [];
      const rows = [];
      for (let start = 0; start < ids.length; start += 40) {
        const result = await client.from('equipment_events')
          .select('id, inventory_item_id, source_module, source_id, action, previous_status, new_status, previous_location, new_location, previous_assignment, new_assignment, origin_location, destination_location, reason, affected_modules, processing_result, metadata, created_at')
          .in('inventory_item_id', ids.slice(start, start + 40))
          .neq('source_module', 'flux')
          .order('created_at', { ascending: false }).limit(1001);
        rows.push(...check(result));
      }
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
    },

    async previewReversal(itemId) {
      await init();
      const result = await client.rpc('flux_preview_reversal', { p_flux_item_id: itemId });
      if (result.error?.code === 'PGRST202') return { eligible: false, unavailable: true };
      return check(result);
    },

    async reverseMovement(itemId, reviewToken, requestId, reason) {
      await init();
      return check(await client.rpc('flux_reverse_movement', {
        p_flux_item_id: itemId, p_review_token: reviewToken,
        p_request_id: requestId, p_reason: reason
      }));
    },

    async saveItem(tableId, values, existingId, logMessage, review = null) {
      await init();
      if (fluxSectorAvailable === null && (hasOwn(values, 'sector') || hasOwn(values, 'location'))) {
        const probe = await client.from('flux_items').select('id, sector, location').limit(1);
        if (probe.error && /(?:sector|location).*?(?:column|schema cache)|(?:column|schema cache).*?(?:sector|location)/i.test(probe.error.message || '')) fluxSectorAvailable = false;
        else { check(probe); fluxSectorAvailable = true; }
      }
      if (!fluxSectorAvailable && (String(values.sector || '').trim() || String(values.location || '').trim())) {
        fail('O Setor/Local no Flux ainda não está disponível no banco. Aplique a migração 109 antes de salvar esses dados.');
      }
      if (fluxSourceAvailable === null && hasOwn(values, 'sourceModule')) {
        const probe = await client.from('flux_items').select('id, source_module').limit(1);
        if (probe.error && missingFluxSourceColumns(probe.error)) fluxSourceAvailable = false;
        else { check(probe); fluxSourceAvailable = true; }
      }
      if (values.sourceModule && !values.sourceRecordId) fail('Selecione novamente o equipamento de origem.');
      if (values.sourceModule && !fluxSourceAvailable) fail('O vínculo ainda não está disponível no banco. Aplique a migração 068 ou remova a seleção e salve manualmente.');
      const payload = fluxPayload(tableId, values);
      if (!fluxSectorAvailable) { delete payload.sector; delete payload.location; }
      if (!fluxSourceAvailable) {
        delete payload.source_module;
        delete payload.source_record_id;
        delete payload.inventory_item_id;
      }
      if (existingId && !hasOwn(values, 'serial')) delete payload.serial;
      if (existingId && !hasOwn(values, 'tag')) delete payload.tag;
      if (review && values.caseOpening) return check(await client.rpc('flux_confirm_movement_with_case', {
        p_table_id: tableId, p_existing_id: existingId || null,
        p_payload: payload, p_review_token: review.token,
        p_request_id: review.requestId, p_log_message: logMessage || null,
        p_opening: values.caseOpening
      }));
      if (review) return check(await client.rpc('flux_confirm_movement', {
        p_table_id: tableId, p_existing_id: existingId || null,
        p_payload: payload, p_review_token: review.token,
        p_request_id: review.requestId, p_log_message: logMessage || null
      }));
      const result = existingId
        ? await client.from('flux_items').update(payload).eq('id', existingId).select().single()
        : await client.from('flux_items').insert(payload).select().single();
      const saved = check(result);
      // O gatilho da manutenção Gestão TI grava Flux, status, chamado e logs
      // na mesma transação. Não faça novas gravações depois do commit: uma
      // falha nelas pareceria rejeitar uma movimentação já concluída.
      if (values.sourceModule === 'management' && values.situation === 'Manutenção' &&
          values.movement === 'Envio') return saved;
      check(await client.from('flux_item_logs').insert({
        flux_item_id: saved.id,
        action: existingId ? 'update' : 'create',
        message: logMessage || (existingId ? 'Movimentação atualizada.' : 'Movimentação adicionada ao Flux.')
      }));
      await this.moveTableToTop(tableId);
      await recordItemActivity({
        module: 'flux',
        itemId: saved.id,
        operation: existingId ? 'update' : 'create',
        description: logMessage || (existingId ? 'Movimentação atualizada.' : 'Movimentação adicionada ao Flux.')
      });
      return saved;
    },

    async inventoryCategories() {
      await init();
      return check(await client.from('module_tables').select('id, name')
        .eq('module', 'inventory').order('name', { ascending: true }));
    },

    async registerIndependentReceipt(requestId, fluxTableId, inventoryTableId, inventoryItemId, values) {
      await init();
      return check(await client.rpc('flux_register_independent_receipt', {
        p_request_id: requestId,
        p_flux_table_id: fluxTableId,
        p_inventory_table_id: inventoryTableId || null,
        p_inventory_item_id: inventoryItemId || null,
        p_values: values
      }));
    },

    async acquisitionIntent(itemId) {
      await init();
      const extended = await client.from('flux_acquisition_intents')
        .select('flux_item_id, destination, inventory_table_id, management_area, management_kind, status, inventory_item_id, management_record_id')
        .eq('flux_item_id', itemId).maybeSingle();
      if (!extended.error) {
        const [supplyProbe, peripheralFields] = await Promise.all([
          client.from('flux_acquisition_intents').select('supply_id').limit(0),
          client.from('flux_acquisition_intents').select('peripheral_kind,peripheral_sector')
            .eq('flux_item_id', itemId).maybeSingle()
        ]);
        if (supplyProbe.error && !/(?:supply_id).*?(?:column|schema cache)|(?:column|schema cache).*?(?:supply_id)/i.test(supplyProbe.error.message)) {
          fail(supplyProbe.error.message);
        }
        const supplyFields = supplyProbe.error ? null : check(await client.from('flux_acquisition_intents')
          .select('supply_id,supply_variant_id,supply_quantity,supply_movement_id')
          .eq('flux_item_id', itemId).maybeSingle());
        if (peripheralFields.error && !/(?:peripheral_kind|peripheral_sector).*?(?:column|schema cache)|(?:column|schema cache).*?(?:peripheral_kind|peripheral_sector)/i.test(peripheralFields.error.message)) {
          fail(peripheralFields.error.message);
        }
        return { ...extended.data, ...supplyFields, ...peripheralFields.data, managementAvailable: true,
          supplyAvailable: !supplyProbe.error, peripheralAvailable: !peripheralFields.error };
      }
      if (!/(?:management_area|management_kind|management_record_id).*?(?:column|schema cache)|(?:column|schema cache).*?(?:management_area|management_kind|management_record_id)/i.test(extended.error.message)) {
        fail(extended.error.message);
      }
      const legacy = check(await client.from('flux_acquisition_intents')
        .select('flux_item_id, destination, inventory_table_id, status, inventory_item_id')
        .eq('flux_item_id', itemId).maybeSingle());
      return { ...legacy, managementAvailable: false, supplyAvailable: false };
    },

    async setAcquisitionIntent(itemId, destination, inventoryTableId = null, managementArea = null, managementKind = null) {
      await init();
      const values = {
        p_flux_item_id: itemId, p_destination: destination,
        p_inventory_table_id: inventoryTableId,
        p_management_area: managementArea, p_management_kind: managementKind
      };
      const extended = await client.rpc('flux_set_acquisition_intent_v2', values);
      if (!extended.error) return extended.data;
      if (destination === 'management' || extended.error.code !== 'PGRST202') fail(extended.error.message);
      return check(await client.rpc('flux_set_acquisition_intent', {
        p_flux_item_id: itemId, p_destination: destination,
        p_inventory_table_id: inventoryTableId
      }));
    },

    async previewInventoryAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_preview_inventory_acquisition', { p_flux_item_id: itemId }));
    },

    async completeInventoryAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_complete_inventory_acquisition', { p_flux_item_id: itemId }));
    },

    async previewManagementAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_preview_management_acquisition', { p_flux_item_id: itemId }));
    },

    async completeManagementAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_complete_management_acquisition', { p_flux_item_id: itemId }));
    },

    async setPeripheralAcquisitionIntent(itemId, inventoryTableId, kind, sector) {
      await init();
      return check(await client.rpc('flux_set_peripheral_acquisition_intent', {
        p_flux_item_id: itemId, p_inventory_table_id: inventoryTableId, p_kind: kind, p_sector: sector
      }));
    },

    async previewPeripheralAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_preview_peripheral_acquisition', { p_flux_item_id: itemId }));
    },

    async completePeripheralAcquisition(itemId, token) {
      await init();
      return check(await client.rpc('flux_complete_peripheral_acquisition', { p_flux_item_id: itemId, p_token: token }));
    },

    async supplyAcquisitionOptions() {
      await init();
      const collect = async query => {
        const result = [];
        for (let offset = 0; ; offset += 500) {
          const rows = check(await query(offset, offset + 499));
          result.push(...rows);
          if (rows.length < 500) return result;
        }
      };
      const [items, variants] = await Promise.all([
        collect((from, to) => client.from('supplies')
          .select('id,name,category,quantity_stock,inventory_group_key')
          .is('inventory_group_key', null).is('deleted_at', null)
          .eq('tracking_type', 'quantity').eq('inactive', false)
          .order('name').range(from, to)),
        collect((from, to) => client.from('supply_variants')
          .select('id,supply_id,name,brand,model,description,quantity_stock')
          .is('inventory_variant_key', null).eq('inactive', false)
          .order('name').range(from, to))
      ]);
      const validIds = new Set(items.map(item => item.id));
      return { items, variants: variants.filter(variant => validIds.has(variant.supply_id)) };
    },

    async setSupplyAcquisitionIntent(itemId, supplyId, variantId, quantity) {
      await init();
      return check(await client.rpc('flux_set_supply_acquisition_intent', {
        p_flux_item_id: itemId, p_supply_id: supplyId,
        p_variant_id: variantId, p_quantity: quantity
      }));
    },

    async previewSupplyAcquisition(itemId) {
      await init();
      return check(await client.rpc('flux_preview_supply_acquisition', { p_flux_item_id: itemId }));
    },

    async completeSupplyAcquisition(itemId, token) {
      await init();
      return check(await client.rpc('flux_complete_supply_acquisition', { p_flux_item_id: itemId, p_token: token }));
    },

    async addLog(itemId, message) {
      await init();
      const saved = check(await client.from('flux_item_logs').insert({ flux_item_id: itemId, action: 'update', message: message.trim() }).select().single());
      const context = await itemActivityContext('flux', itemId);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'flux', itemId, operation: 'log', description: message.trim(), context });
      return saved;
    },

    async updateLog(id, message) {
      await init();
      const saved = check(await client.from('flux_item_logs').update({ message: message.trim() }).eq('id', id).select('id, flux_item_id').single());
      const context = await itemActivityContext('flux', saved.flux_item_id);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'flux', itemId: saved.flux_item_id, operation: 'log', description: `Log editado: ${message.trim()}`, context });
      return saved;
    },

    async deleteLog(id) {
      await init();
      const log = check(await client.from('flux_item_logs').select('flux_item_id').eq('id', id).single());
      const deleted = check(await client.from('flux_item_logs').delete().eq('id', id).select('id'));
      if (!deleted?.length) fail('O registro não foi excluído. Atualize a página e tente novamente.');
      const context = await itemActivityContext('flux', log.flux_item_id);
      await this.moveTableToTop(context.table_id);
      await recordItemActivity({ module: 'flux', itemId: log.flux_item_id, operation: 'log', description: 'Log excluído.', context });
    },

    async deleteItem(id) {
      await init();
      let context;
      try { context = await itemActivityContext('flux', id); }
      catch (error) { console.warn('Não foi possível preparar o histórico da exclusão.', error); }
      check(await client.from('flux_items').delete().eq('id', id));
      if (context) {
        await this.moveTableToTop(context.table_id);
        await recordItemActivity({ module: 'flux', itemId: id, operation: 'delete', description: 'Movimentação excluída do Flux.', context });
      }
    },

    async replace(snapshot) {
      fail('Backup preservado. Restauração do Flux indisponível: o formato atual não garante transação, vínculos e histórico completos. Nenhum registro foi alterado.');
    }
  };

  const controlBackups = {
    async list(limit = 3) {
      await init();
      return check(await client.from('control_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(Math.min(limit, 3)));
    },
    async latest() {
      await init();
      const rows = check(await client.from('control_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(1));
      return rows[0] || null;
    },
    async create(snapshot, label = 'Backup do Controle TI', source = 'network') {
      await init();
      const row = check(await client.from('control_backups').insert({ label, snapshot, source }).select().single());
      const outdated = check(await client.from('control_backups').select('id').order('created_at', { ascending: false }).range(3, 1000));
      if (outdated.length) check(await client.from('control_backups').delete().in('id', outdated.map(backup => backup.id)));
      await events.record('control', 'backup', { backup_id: row.id });
      return row;
    },
    async settings() {
      await init();
      const setting = check(await client.from('control_backup_settings').select('automatic, frequency_days, updated_at').maybeSingle());
      return setting || { automatic: false, frequency_days: 7, updated_at: null };
    },
    async setAutomatic(automatic) {
      await init();
      return check(await client.from('control_backup_settings').upsert({ setting_key: 'global', automatic: Boolean(automatic) }).select().single());
    },
    async setFrequency(frequencyDays) {
      await init();
      const days = normalizeBackupFrequencyDays(frequencyDays);
      return check(await client.from('control_backup_settings').upsert({ setting_key: 'global', frequency_days: days }).select().single());
    }
  };

  const fluxBackups = {
    async list(limit = 3) {
      await init();
      return check(await client.from('flux_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(Math.min(limit, 3)));
    },
    async latest() {
      await init();
      const rows = check(await client.from('flux_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(1));
      return rows[0] || null;
    },
    async create(snapshot, label = 'Backup do Flux', source = 'network') {
      await init();
      const row = check(await client.from('flux_backups').insert({ label, snapshot, source }).select().single());
      const outdated = check(await client.from('flux_backups').select('id').order('created_at', { ascending: false }).range(3, 1000));
      if (outdated.length) check(await client.from('flux_backups').delete().in('id', outdated.map(backup => backup.id)));
      await events.record('flux', 'backup', { backup_id: row.id });
      return row;
    },
    async settings() {
      await init();
      const setting = check(await client.from('flux_backup_settings').select('automatic, frequency_days, updated_at').maybeSingle());
      return setting || { automatic: false, frequency_days: 7, updated_at: null };
    },
    async setAutomatic(automatic) {
      await init();
      return check(await client.from('flux_backup_settings').upsert({ setting_key: 'global', automatic: Boolean(automatic) }).select().single());
    },
    async setFrequency(frequencyDays) {
      await init();
      const days = normalizeBackupFrequencyDays(frequencyDays);
      return check(await client.from('flux_backup_settings').upsert({ setting_key: 'global', frequency_days: days }).select().single());
    }
  };

  const agenda = {
    async load() {
      await init();
     let response = await client.from('agenda_entries')
       .select('id, kind, title, due_date, due_time, reminder_minutes, priority, notes, is_completed, completed_at, postit_level, postit_tasks, postit_layout')
        .order('due_date', { ascending: true })
        .order('due_time', { ascending: true });
      const priorityUnavailable = missingPriorityColumn(response.error);
      const completionUnavailable = missingAgendaCompletionColumn(response.error);
      const postitUnavailable = missingAgendaPostitColumns(response.error);
      const postitLayoutUnavailable = missingAgendaPostitLayoutColumn(response.error);
      if (priorityUnavailable || completionUnavailable || postitUnavailable || postitLayoutUnavailable) {
        const columns = ['id', 'kind', 'title', 'due_date', 'due_time', 'reminder_minutes', 'notes'];
        if (!priorityUnavailable) columns.push('priority');
        if (!completionUnavailable) columns.push('is_completed', 'completed_at');
        if (!postitUnavailable) columns.push('postit_level', 'postit_tasks');
        if (!postitLayoutUnavailable) columns.push('postit_layout');
        response = await client.from('agenda_entries')
          .select(columns.join(', '))
          .order('due_date', { ascending: true })
          .order('due_time', { ascending: true });
      }
      const rows = check(response);
      return rows.map(row => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        date: row.due_date,
        time: row.due_time ? row.due_time.slice(0, 5) : '',
        reminder: row.reminder_minutes,
        priority: splitLegacyPriority(row.notes).priority || row.priority || 'normal',
        notes: splitLegacyPriority(row.notes).notes,
        completed: Boolean(row.is_completed),
        completedAt: row.completed_at || null,
        postitLevel: row.postit_level || null,
        postitTasks: Array.isArray(row.postit_tasks) ? row.postit_tasks : [],
        postitLayout: row.postit_layout && typeof row.postit_layout === 'object' && !Array.isArray(row.postit_layout) ? row.postit_layout : {}
      }));
    },

    async save(entry) {
      await init();
     const payload = {
       kind: entry.kind,
       title: entry.title.trim(),
       due_date: entry.date,
        due_time: entry.time || null,
        reminder_minutes: Number(entry.reminder || 0),
        priority: entry.priority || 'normal',
        notes: entry.notes || ''
      };
     if (entry.kind === 'note') {
       payload.postit_level = entry.postitLevel || 'verify';
       payload.postit_tasks = Array.isArray(entry.postitTasks) ? entry.postitTasks : [];
       payload.postit_layout = entry.postitLayout && typeof entry.postitLayout === 'object' && !Array.isArray(entry.postitLayout) ? entry.postitLayout : {};
     }
      let result = entry.id
       ? await client.from('agenda_entries').update(payload).eq('id', entry.id).select().single()
       : await client.from('agenda_entries').insert(payload).select().single();
      if (missingAgendaPostitColumns(result.error) && entry.kind === 'note') {
       fail('As notas Post-it precisam da migração 045_agenda_postit_notes.sql no banco de dados.');
      }
      if (missingAgendaPostitLayoutColumn(result.error) && entry.kind === 'note') {
       fail('As notas Post-it livres precisam da migração 047_postit_free_layout_and_ten_limit.sql no banco de dados.');
      }
      if (missingPriorityColumn(result.error)) {
        const legacyPayload = { ...payload, notes: storeLegacyPriority(payload.notes, payload.priority) };
       delete legacyPayload.priority;
       result = entry.id
         ? await client.from('agenda_entries').update(legacyPayload).eq('id', entry.id).select().single()
         : await client.from('agenda_entries').insert(legacyPayload).select().single();
     }
     const row = check(result);
     return { ...entry, id: row.id, priority: entry.priority || 'normal' };
   },

    async updatePostitLayout(id, layout) {
      await init();
      silentPostitLayoutWrites += 1;
      rememberLocalPostitLayoutUpdate(id);
      try {
        const result = await client.from('agenda_entries')
          .update({ postit_layout: layout && typeof layout === 'object' && !Array.isArray(layout) ? layout : {} })
          .eq('id', id)
          .select('id, postit_layout')
          .single();
        if (missingAgendaPostitLayoutColumn(result.error)) {
          fail('O reposicionamento dos Post-its precisa da migração 047_postit_free_layout_and_ten_limit.sql no banco de dados.');
        }
        const row = check(result);
        return {
          id: row.id,
          postitLayout: row.postit_layout && typeof row.postit_layout === 'object' && !Array.isArray(row.postit_layout) ? row.postit_layout : {}
        };
      } catch (error) {
        localPostitLayoutUpdates.delete(String(id || ''));
        throw error;
      } finally {
        silentPostitLayoutWrites = Math.max(0, silentPostitLayoutWrites - 1);
      }
    },

    async remove(id) {
      await init();
      check(await client.from('agenda_entries').delete().eq('id', id));
    },

    async setCompleted(id, completed) {
      await init();
      const result = await client.rpc('set_agenda_entry_completion', {
        p_entry_id: id,
        p_completed: Boolean(completed)
      }).single();
      if (missingAgendaCompletionFunction(result.error)) {
        fail('A conclusão de tarefas e eventos precisa das migrações 028 e 029 no banco de dados.');
      }
      const row = check(result);
      return { id: row.id, completed: Boolean(row.is_completed), completedAt: row.completed_at || null };
    }
  };

  const backups = {
    async list(limit = 3) {
      await init();
      return check(await client.from('inventory_backups')
        .select('id, label, snapshot, source, created_at')
        .order('created_at', { ascending: false }).limit(Math.min(limit, 3)));
    },
    async latest() {
      await init();
      const rows = check(await client.from('inventory_backups')
        .select('id, label, snapshot, source, created_at')
        .order('created_at', { ascending: false }).limit(1));
      return rows[0] || null;
    },
    async create(snapshot, label = 'Backup do Inventário', source = 'network') {
      await init();
      const row = check(await client.from('inventory_backups').insert({ label, snapshot, source }).select().single());
      const outdated = check(await client.from('inventory_backups').select('id').order('created_at', { ascending: false }).range(3, 1000));
      if (outdated.length) check(await client.from('inventory_backups').delete().in('id', outdated.map(backup => backup.id)));
      await events.record('inventory', 'backup', { backup_id: row.id });
      return row;
    },
    async settings() {
      await init();
      const setting = check(await client.from('inventory_backup_settings').select('automatic, frequency_days, updated_at').maybeSingle());
      return setting || { automatic: false, frequency_days: 7, updated_at: null };
    },
    async setAutomatic(automatic) {
      await init();
      return check(await client.from('inventory_backup_settings').upsert({ setting_key: 'global', automatic: Boolean(automatic) }).select().single());
    },
    async setFrequency(frequencyDays) {
      await init();
      const days = normalizeBackupFrequencyDays(frequencyDays);
      return check(await client.from('inventory_backup_settings').upsert({ setting_key: 'global', frequency_days: days }).select().single());
    }
  };

  const nfeReasonValues = ['Erro no SASII', 'Erro no Pin Pad', 'Travamento do PC', 'Erro no cartão'];
  const nfeMoney = (value, label) => {
    const input = String(value ?? '').trim().replace(/R\$|\s/g, '');
    const normalized = input.includes(',') ? input.replace(/\./g, '').replace(',', '.') : input;
    const amount = Number(normalized);
    if (!input || !Number.isFinite(amount) || amount < 0) fail(`Informe um ${label} válido.`);
    return Math.round(amount * 100) / 100;
  };
  const normalizeBackupFrequencyDays = value => {
    const days = Number(value);
    if (!Number.isInteger(days) || days < 1 || days > 90) fail('Informe uma frequência entre 1 e 90 dias.');
    return days;
  };
  const nfeRow = row => ({
    id: row.id,
    operator: row.operator || '',
    operatorCode: row.operator_code || '',
    fiscal: row.fiscal || '',
    occurredAt: row.occurred_at || '',
    pdv: row.pdv || '',
    nfeNumber: row.nfe_number || '',
    reason: row.reason || '',
    totalValue: row.total_value === null || row.total_value === undefined ? null : Number(row.total_value),
    pendingValue: row.pending_value === null || row.pending_value === undefined ? null : Number(row.pending_value),
    notes: row.notes || '',
    pdfPath: row.pdf_path || '',
    pdfName: row.pdf_name || '',
    pdfSize: Number(row.pdf_size || 0),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || row.created_at || ''
  });
  const nfePayload = values => {
    const totalValue = nfeMoney(values.totalValue, 'valor total');
    const pendingValue = nfeMoney(values.pendingValue, 'valor pendente');
    if (pendingValue > totalValue) fail('O valor pendente não pode ser maior que o valor total.');
    return {
      operator: String(values.operator || '').trim(),
      operator_code: String(values.operatorCode || '').trim(),
      fiscal: String(values.fiscal || '').trim(),
      occurred_at: String(values.occurredAt || ''),
      pdv: String(values.pdv || '').trim(),
      nfe_number: String(values.nfeNumber || '').trim(),
      reason: String(values.reason || '').trim(),
      total_value: totalValue,
      pending_value: pendingValue,
      notes: String(values.notes || '').trim(),
      pdf_path: String(values.pdfPath || '').trim(),
      pdf_name: String(values.pdfName || '').trim(),
      pdf_size: Number(values.pdfSize || 0)
    };
  };
  const nfeSafeFileName = name => String(name || 'documento.pdf').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'documento.pdf';
  const nfeCurrentUser = async () => {
    const { data, error } = await client.auth.getUser();
    if (error) fail(error.message);
    if (!data?.user?.id) fail('Sua sessão expirou. Entre novamente.');
    return data.user;
  };

  const nfe = {
    reasons: nfeReasonValues,
    async load(filters = {}) {
      await init();
      const page = Math.max(1, Number(filters.page || 1));
      const requestedPageSize = Number(filters.pageSize || 25);
      const pageSize = [10, 25, 50, 100].includes(requestedPageSize) ? requestedPageSize : 25;
      let request = client.from('nfe_occurrences')
        .select('id, operator, operator_code, fiscal, occurred_at, pdv, nfe_number, reason, total_value, pending_value, notes, pdf_path, pdf_name, pdf_size, created_at, updated_at', { count: 'exact' })
        .order('occurred_at', { ascending: false })
        .range((page - 1) * pageSize, page * pageSize - 1);
      const term = String(filters.query || '').trim().replace(/[(),]/g, ' ').slice(0, 80);
      if (term) {
        const match = `%${term}%`;
        request = request.or(`operator.ilike.${match},operator_code.ilike.${match},fiscal.ilike.${match},pdv.ilike.${match},nfe_number.ilike.${match},reason.ilike.${match}`);
      }
      if (filters.reason) request = request.eq('reason', filters.reason);
      if (filters.pdv) request = request.ilike('pdv', `%${String(filters.pdv).trim()}%`);
      if (filters.operator) request = request.ilike('operator', `%${String(filters.operator).trim()}%`);
      if (filters.dateFrom) request = request.gte('occurred_at', `${filters.dateFrom}T00:00:00`);
      if (filters.dateTo) request = request.lte('occurred_at', `${filters.dateTo}T23:59:59`);
      const { data, error, count } = await request;
      if (error) fail(error.message);
      return { items: (data || []).map(nfeRow), count: Number(count || 0), page, pageSize };
    },

    async all(filters = {}) {
      await init();
      let request = client.from('nfe_occurrences')
        .select('id, operator, operator_code, fiscal, occurred_at, pdv, nfe_number, reason, total_value, pending_value, notes, pdf_path, pdf_name, pdf_size, created_at, updated_at')
        .order('occurred_at', { ascending: false })
        .limit(5000);
      const term = String(filters.query || '').trim().replace(/[(),]/g, ' ').slice(0, 80);
      if (term) {
        const match = `%${term}%`;
        request = request.or(`operator.ilike.${match},operator_code.ilike.${match},fiscal.ilike.${match},pdv.ilike.${match},nfe_number.ilike.${match},reason.ilike.${match}`);
      }
      if (filters.reason) request = request.eq('reason', filters.reason);
      if (filters.pdv) request = request.ilike('pdv', `%${String(filters.pdv).trim()}%`);
      if (filters.operator) request = request.ilike('operator', `%${String(filters.operator).trim()}%`);
      if (filters.dateFrom) request = request.gte('occurred_at', `${filters.dateFrom}T00:00:00`);
      if (filters.dateTo) request = request.lte('occurred_at', `${filters.dateTo}T23:59:59`);
      return check(await request).map(nfeRow);
    },

    async dashboard() {
      await init();
      const { data, error } = await client.rpc('nfe_dashboard_metrics');
      if (error) fail(error.message);
      return data || { total: 0, today: 0, month: 0, reasons: {} };
    },

    async recurringPdvAlerts() {
      await init();
      const { data, error } = await client.rpc('nfe_recurring_pdv_alerts');
      if (error) fail(error.message);
      return (data || []).map(row => ({ id: row.occurrence_id, pdv: row.pdv, occurrences: Number(row.occurrences || 0), latestAt: row.latest_at }));
    },

    async get(id) {
      await init();
      const row = check(await client.from('nfe_occurrences')
        .select('id, operator, operator_code, fiscal, occurred_at, pdv, nfe_number, reason, total_value, pending_value, notes, pdf_path, pdf_name, pdf_size, created_at, updated_at')
        .eq('id', id).single());
      const logs = check(await client.from('nfe_occurrence_logs')
        .select('id, action, details, created_at')
        .eq('occurrence_id', id).order('created_at', { ascending: false }).limit(100));
      return { item: nfeRow(row), logs };
    },

    async investigationHistory(filters = {}) {
      await init();
      const [items, alerts] = await Promise.all([this.all(filters), this.recurringPdvAlerts()]);
      const occurrenceIds = items.map(item => item.id);
      let resolutions = [];
      if (occurrenceIds.length) {
        resolutions = check(await client.from('nfe_investigation_resolutions')
          .select('id, occurrence_id, solution, pc_replacement, nfe_paid_pos, resolved_at, created_at, updated_at')
          .in('occurrence_id', occurrenceIds));
      }
      const byOccurrence = new Map(resolutions.map(row => [row.occurrence_id, {
        id: row.id,
        solution: row.solution || '',
        pcReplacement: Boolean(row.pc_replacement),
        nfePaidPos: Boolean(row.nfe_paid_pos),
        resolvedAt: row.resolved_at || row.updated_at || row.created_at || ''
      }]));
      const investigatePdvs = new Set(alerts.map(alert => String(alert.pdv || '').trim().toLocaleLowerCase('pt-BR')));
      return items.map(item => ({
        item,
        resolution: byOccurrence.get(item.id) || null,
        requiresInvestigation: investigatePdvs.has(String(item.pdv || '').trim().toLocaleLowerCase('pt-BR'))
      })).filter(entry => entry.requiresInvestigation || entry.resolution);
    },

    async saveInvestigationResolution(occurrenceId, values) {
      await init();
      const user = await nfeCurrentUser();
      const solution = String(values.solution || '').trim();
      if (solution.length < 3) fail('Informe a solução encontrada antes de salvar.');
      if (!['true', 'false'].includes(String(values.pcReplacement)) || !['true', 'false'].includes(String(values.nfePaidPos))) fail('Informe se houve troca do PC e pagamento em POS.');
      const row = check(await client.from('nfe_investigation_resolutions').upsert({
        occurrence_id: occurrenceId,
        solution,
        pc_replacement: String(values.pcReplacement) === 'true',
        nfe_paid_pos: String(values.nfePaidPos) === 'true',
        resolved_by: user.id,
        resolved_at: new Date().toISOString()
      }, { onConflict: 'occurrence_id' }).select().single());
      await events.record('nfe', 'resolve', { occurrenceId, pcReplacement: row.pc_replacement, nfePaidPos: row.nfe_paid_pos });
      return row;
    },

    async uploadPdf(file) {
      await init();
      if (!(file instanceof File)) fail('Anexe o PDF da NF-e para continuar.');
      if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) fail('Envie apenas um arquivo PDF.');
      if (!file.size || file.size > 10485760) fail('O PDF deve ter até 10 MB.');
      const id = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const path = `occurrences/${id}-${nfeSafeFileName(file.name)}`;
      const { error } = await client.storage.from('nfe-pdfs').upload(path, file, { contentType: 'application/pdf', upsert: false });
      if (error) fail(error.message);
      return { path, name: file.name, size: file.size };
    },

    async signedPdfUrl(path) {
      await init();
      if (!path) fail('O PDF desta ocorrência não está disponível.');
      const { data, error } = await client.storage.from('nfe-pdfs').createSignedUrl(path, 1800, { download: false });
      if (error) fail(error.message);
      return data.signedUrl;
    },

    async discardPdf(path) {
      await init();
      if (!path) return;
      const { error } = await client.storage.from('nfe-pdfs').remove([path]);
      if (error) console.warn('Não foi possível remover o PDF temporário da NF-e.', error);
    },

    async create(values) {
      await init();
      const user = await nfeCurrentUser();
      const row = check(await client.from('nfe_occurrences').insert({ ...nfePayload(values), created_by: user.id }).select().single());
      await events.record('nfe', 'create', { occurrenceId: row.id, pdv: row.pdv, nfeNumber: row.nfe_number, reason: row.reason, totalValue: row.total_value, pendingValue: row.pending_value });
      return nfeRow(row);
    },

    async update(id, values) {
      await init();
      const row = check(await client.from('nfe_occurrences').update(nfePayload(values)).eq('id', id).select().single());
      await events.record('nfe', 'update', { occurrenceId: row.id, pdv: row.pdv, nfeNumber: row.nfe_number, reason: row.reason, totalValue: row.total_value, pendingValue: row.pending_value });
      return nfeRow(row);
    },

    async remove(item) {
      await init();
      check(await client.from('nfe_occurrences').delete().eq('id', item.id));
      await events.record('nfe', 'delete', { occurrenceId: item.id, pdv: item.pdv, nfeNumber: item.nfeNumber, reason: item.reason });
    },

    async backups(limit = 3) {
      await init();
      return check(await client.from('nfe_backups').select('id, label, snapshot, source, created_at').order('created_at', { ascending: false }).limit(Math.min(limit, 3)));
    },

    async backupSnapshot() {
      await init();
      const [occurrences, resolutionResult] = await Promise.all([
        this.all(),
        client.from('nfe_investigation_resolutions').select('id, occurrence_id, solution, pc_replacement, nfe_paid_pos, resolved_by, resolved_at, created_at, updated_at')
      ]);
      const investigationResolutions = check(resolutionResult);
      return { occurrences, investigationResolutions };
    },

    async backupSettings() {
      await init();
      const setting = check(await client.from('nfe_backup_settings').select('automatic, frequency_days, updated_at').maybeSingle());
      return setting || { automatic: false, frequency_days: 7, updated_at: null };
    },

    async setBackupAutomatic(automatic) {
      await init();
      return check(await client.from('nfe_backup_settings').upsert({ setting_key: 'global', automatic: Boolean(automatic) }).select().single());
    },

    async setBackupFrequency(frequencyDays) {
      await init();
      const days = normalizeBackupFrequencyDays(frequencyDays);
      return check(await client.from('nfe_backup_settings').upsert({ setting_key: 'global', frequency_days: days }).select().single());
    },

    async createAutomaticBackupIfDue(settings = {}, latest = null) {
      if (!settings.automatic) return null;
      const frequencyDays = Math.max(1, Number(settings.frequency_days || 7));
      const latestTime = latest?.created_at ? new Date(latest.created_at).getTime() : 0;
      if (latestTime && Date.now() - latestTime < frequencyDays * 86400000) return null;
      return this.createBackup('Backup automático Fiscal NF-e', 'automatic');
    },

    async createBackup(label = 'Backup Fiscal NF-e', source = 'manual') {
      await init();
      const snapshot = await this.backupSnapshot();
      const row = check(await client.from('nfe_backups').insert({ label, source, snapshot }).select().single());
      const outdated = check(await client.from('nfe_backups').select('id').order('created_at', { ascending: false }).range(3, 1000));
      if (outdated.length) check(await client.from('nfe_backups').delete().in('id', outdated.map(backup => backup.id)));
      await events.record('nfe', 'backup', { backupId: row.id, source });
      return row;
    },

    async restoreBackup(backup) {
      fail('Backup preservado. Restauração do Fiscal NF-e indisponível: o formato atual não garante transação, vínculos e histórico completos. Nenhum registro foi alterado.');
    }
  };

  const events = {
    async record(module, operation, details = {}) {
      await init();
      // A falha do histórico não pode impedir a operação principal.
      const { error } = await client.from('sync_events').insert({ module, operation, details });
      if (error) console.warn('Não foi possível salvar o histórico de atividade.', error);
    },
    async recentActivity(limit = 12) {
      await init();
      return check(await client.from('sync_events')
        .select('id, module, operation, details, created_at')
        .in('operation', ['create', 'update', 'delete', 'log'])
        .order('created_at', { ascending: false })
        .limit(limit));
    }
  };

  const auditReports = {
    async activity({ period, cutoff } = {}) {
      await init();
      const match = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
      if (!match) fail('Informe um mês válido para a auditoria.');
      const year = Number(match[1]); const month = Number(match[2]);
      if (month < 1 || month > 12) fail('Informe um mês válido para a auditoria.');
      const periodStart = `${match[1]}-${match[2]}-01`;
      const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
      const safeCutoff = /^\d{4}-\d{2}-\d{2}$/.test(String(cutoff || '')) ? String(cutoff) : nextMonth;
      const exclusiveEnd = new Date(`${safeCutoff}T00:00:00Z`);
      exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
      const rangeEnd = exclusiveEnd.toISOString();
      const rangeStart = `${periodStart}T00:00:00.000Z`;
      if (safeCutoff < periodStart || safeCutoff >= nextMonth) fail('A data de corte precisa pertencer ao mês selecionado.');
      const fetchAll = async createRequest => {
        const rows = []; const batchSize = 1000;
        for (let from = 0; ; from += batchSize) {
          const page = check(await createRequest().range(from, from + batchSize - 1));
          rows.push(...page);
          if (page.length < batchSize) return rows;
        }
      };
      const [agendaRows, activityRows] = await Promise.all([
        fetchAll(() => client.from('agenda_entries')
          .select('id, kind, title, due_date, due_time, priority, notes, completed_at')
          .eq('is_completed', true)
          .gte('completed_at', rangeStart)
          .lt('completed_at', rangeEnd)
          .order('completed_at', { ascending: false })),
        fetchAll(() => client.from('sync_events')
          .select('id, module, operation, details, created_at')
          .in('operation', ['create', 'update', 'delete', 'log'])
          .gte('created_at', rangeStart)
          .lt('created_at', rangeEnd)
          .order('created_at', { ascending: false }))
      ]);
      const agendaEntries = agendaRows.map(row => ({
        id: row.id, kind: row.kind, title: row.title, dueDate: row.due_date, dueTime: row.due_time,
        priority: row.priority || splitLegacyPriority(row.notes).priority || 'normal', completedAt: row.completed_at
      }));
      const activities = activityRows.map(row => ({
        id: row.id, module: row.module, operation: row.operation, details: row.details || {}, occurredAt: row.created_at
      }));
      return { periodStart, cutoff: safeCutoff, agendaEntries, activities };
    },

    async list() {
      await init();
      return check(await client.from('monthly_audit_reports')
        .select('id, period_start, cutoff_date, status, summary, pdf_path, pdf_name, pdf_size, generated_at, finalized_at')
        .order('period_start', { ascending: false })
        .order('cutoff_date', { ascending: false }));
    },

    async save({ periodStart, cutoff, finalized, summary, pdf }) {
      await init();
      if (!(pdf instanceof Blob) || !pdf.size) fail('Não foi possível preparar o PDF da auditoria.');
      const month = String(periodStart || '').slice(0, 7);
      const fileName = `auditoria-${month}-${cutoff}.pdf`;
      const path = `${month.slice(0, 4)}/${month.slice(5, 7)}/${fileName}`;
      const { error: uploadError } = await client.storage.from('audit-reports').upload(path, pdf, {
        contentType: 'application/pdf', upsert: true
      });
      if (uploadError) fail(uploadError.message);
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) fail(userError.message);
      return check(await client.from('monthly_audit_reports').upsert({
        period_start: periodStart,
        cutoff_date: cutoff,
        status: finalized ? 'finalized' : 'draft',
        summary: summary || {},
        pdf_path: path,
        pdf_name: fileName,
        pdf_size: pdf.size,
        generated_by: userData.user?.id || null
      }, { onConflict: 'period_start,cutoff_date' }).select().single());
    },

    async download(report, download = true) {
      await init();
      const options = download ? { download: report.pdf_name || true } : {};
      const { data, error } = await client.storage.from('audit-reports').createSignedUrl(report.pdf_path, 120, options);
      if (error) fail(error.message);
      return data?.signedUrl || '';
    }
  };

  const notificationAcknowledgements = {
    async list() {
      await init();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) fail(sessionError.message);
      const userId = sessionData.session?.user?.id;
      if (!userId) return [];
      return check(await client.from('notification_acknowledgements')
        .select('state_key')
        .eq('user_id', userId));
    },

    async acknowledge({ module, itemId, stateKey }) {
      await init();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) fail(sessionError.message);
      const userId = sessionData.session?.user?.id;
      if (!userId) fail('Sua sessão expirou. Entre novamente.');
      const { error } = await client.from('notification_acknowledgements').insert({
        user_id: userId,
        module: String(module || ''),
        item_id: itemId,
        state_key: String(stateKey || '')
      });
      // A mesma confirmação pode chegar em duas abas quase ao mesmo tempo.
      if (error && error.code !== '23505') fail(error.message);
    }
  };

  const auth = {
    async session() {
      await init();
      const { data, error } = await client.auth.getSession();
      if (error) fail(error.message);
      return data.session || null;
    },

    async state() {
      const session = await this.session();
      if (!session?.user) return { session: null, user: null, profile: null, isAdmin: false };
      let response = await client.from('profiles')
        .select('id, full_name, user_code, role, status, module_permissions, created_at, updated_at, last_sign_in_at')
        .eq('id', session.user.id).maybeSingle();
      if (response.error && /module_permissions/i.test(response.error.message || '')) {
        response = await client.from('profiles')
          .select('id, full_name, user_code, role, status, created_at, updated_at, last_sign_in_at')
          .eq('id', session.user.id).maybeSingle();
      }
      const profile = check(response);
      if (profile && !profile.module_permissions) profile.module_permissions = {};
      return { session, user: session.user, profile, isAdmin: profile?.role === 'admin' && profile?.status === 'active' };
    },

    async signIn(userCode, password) {
      await init();
      const response = await fetch('/api/auth-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userCode, password })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (payload.accountState === 'pending') return { accountState: 'pending' };
        fail(payload.error || 'Não foi possível entrar.');
      }
      const { data, error } = await client.auth.setSession(payload.session || {});
      if (error) fail(error.message);
      return data;
    },

    async signOut() {
      await init();
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) fail(error.message);
    },

    async api(path, options = {}) {
      const session = await this.session();
      if (!session?.access_token) fail('Sua sessão expirou. Entre novamente.');
      const response = await fetch(path, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
          ...(options.headers || {})
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) fail(payload.error || 'Não foi possível concluir esta operação.');
      return payload;
    },

    async register(values) {
      const response = await fetch('/api/auth-register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) fail(payload.error || 'Não foi possível enviar a solicitação.');
      return payload;
    },

    async updateOwnAccount(values) {
      return this.api('/api/account', { method: 'PATCH', body: values });
    },

    async listUsers() {
      return this.api('/api/admin-users');
    },

    async manageUser(values) {
      return this.api('/api/admin-users', { method: values.action === 'delete' ? 'DELETE' : 'PATCH', body: values });
    }
  };

  const realtime = {
    isLocalPostitLayoutUpdate(payload) {
      return consumeLocalPostitLayoutUpdate(payload);
    },

    async subscribe(onChange) {
      await init();
      let channel = client.channel(`aldeckot-live-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      ['profiles', 'module_tables', 'inventory_items', 'inventory_item_logs', 'agenda_entries', 'module_records', 'control_items', 'control_item_logs', 'flux_items', 'flux_item_logs', 'nfe_occurrences', 'nfe_occurrence_logs', 'nfe_investigation_resolutions', 'nfe_backups', 'nfe_backup_settings', 'sync_events', 'monthly_audit_reports', 'notification_acknowledgements', 'equipment_identity_conflict_resolutions', 'inventory_backups', 'inventory_backup_settings', 'control_backups', 'control_backup_settings', 'flux_backups', 'flux_backup_settings', 'management_backups', 'management_backup_settings'].forEach(table => {
        channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, payload => {
          try { onChange?.(payload); }
          catch (error) { console.warn('Falha ao processar uma atualização em tempo real.', error); }
        });
      });
      channel.subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('Canal de atualizações em tempo real indisponível:', status);
      });
      return () => client.removeChannel(channel);
    }
  };

  const operations = {
    identityConflictKey(conflict = {}) {
      return ['identity', conflict.identity_kind, conflict.identity_value, conflict.conflict_type]
        .map(value => String(value || '').trim().toLocaleLowerCase('pt-BR'))
        .join(':');
    },

    async dashboard() {
      await init();
      const response = await client.rpc('operational_dashboard');
      if (response.error && /operational_dashboard|does not exist/i.test(response.error.message || '')) return null;
      return check(response) || null;
    },

    async identityConflicts() {
      await init();
      const response = await client.rpc('equipment_identity_conflicts');
      if (response.error && /equipment_identity_conflicts|does not exist/i.test(response.error.message || '')) return [];
      return check(response) || [];
    },

    async resolveIdentityConflict(conflict = {}) {
      await init();
      const conflictKey = this.identityConflictKey(conflict);
      if (!conflictKey || conflictKey === 'identity:::') fail('Conflito de conciliação inválido.');
      const response = await client.from('equipment_identity_conflict_resolutions').insert({
        conflict_key: conflictKey,
        identity_kind: String(conflict.identity_kind || ''),
        identity_value: String(conflict.identity_value || ''),
        conflict_type: String(conflict.conflict_type || '')
      });
      if (response.error && response.error.code !== '23505') fail(response.error.message);
    },

    async backupHealth() {
      const sources = [
        ['inventory', backups], ['management', managementBackups], ['control', controlBackups], ['flux', fluxBackups]
      ];
      const results = await Promise.all(sources.map(async ([module, source]) => {
        try {
          const [latest, settings] = await Promise.all([source.latest?.() || source.list?.(1).then(rows => rows[0] || null), source.settings?.() || Promise.resolve({ automatic: false })]);
          return { module, latest, automatic: Boolean(settings?.automatic), updatedAt: settings?.updated_at || null, ok: true };
        } catch (error) { return { module, latest: null, automatic: false, updatedAt: null, ok: false, error: error.message || 'Indisponível' }; }
      }));
      return results;
    }
  };

  const central = {
    async search(searchTerm) {
      await init();
      const term = String(searchTerm || '').trim().slice(0, 120);
      if (!term) return [];
      const rows = check(await client.rpc('central_equipment_search', { search_term: term }));
      return rows.map(row => ({ ...row,
        sector: row.sector || row.metadata?.sector || row.metadata?.setor || '',
        location: row.location || row.metadata?.location || row.metadata?.local || ''
      }));
    },

    async timeline(selection, matches = []) {
      await init();
      const rows = check(await client.rpc('central_equipment_timeline', {
        p_tag: String(selection?.tag || ''),
        p_serial: String(selection?.serial || ''),
        p_item_ids: matches.map(match => match.id).filter(Boolean)
      }));
      return rows.map(row => ({
        id: row.id,
        module: row.module,
        operation: row.operation,
        description: row.description,
        actor: row.actor || 'Equipe ALDECKOT',
        occurredAt: row.occurred_at,
        details: row.details || {}
      }));
    },

    async technicalHistory(matches = []) {
      await init();
      const inventoryIds = matches.filter(match => match.module === 'inventory').map(match => match.id).filter(Boolean);
      const managementIds = matches.filter(match => match.module === 'management').map(match => match.id).filter(Boolean);
      const controlIds = matches.filter(match => match.module === 'control').map(match => match.id).filter(Boolean);
      const fluxIds = matches.filter(match => match.module === 'flux').map(match => match.id).filter(Boolean);
      const [inventoryLogs, managementRecords, controlLogs, fluxLogs] = await Promise.all([
        inventoryIds.length
          ? client.from('inventory_item_logs').select('id, inventory_item_id, action, message, created_at').in('inventory_item_id', inventoryIds).order('created_at', { ascending: false }).limit(100)
          : Promise.resolve({ data: [], error: null }),
        managementIds.length
          ? client.from('module_records').select('id, payload, updated_at, created_at').in('id', managementIds)
          : Promise.resolve({ data: [], error: null }),
        controlIds.length
          ? client.from('control_item_logs').select('id, control_item_id, action, message, created_at').in('control_item_id', controlIds).order('created_at', { ascending: false }).limit(100)
          : Promise.resolve({ data: [], error: null }),
        fluxIds.length
          ? client.from('flux_item_logs').select('id, flux_item_id, action, message, created_at').in('flux_item_id', fluxIds).order('created_at', { ascending: false }).limit(100)
          : Promise.resolve({ data: [], error: null })
      ]);
      return [
        ...check(inventoryLogs).map(row => ({ id: row.id, module: 'inventory', operation: row.action, description: row.message, occurredAt: row.created_at })),
        ...check(managementRecords).flatMap(row => (Array.isArray(row.payload?.logs) ? row.payload.logs : []).map((log, index) => ({
          id: log.id || `${row.id}-${index}`, module: 'management', operation: 'update', description: log.text || log.action || 'Equipamento atualizado na Gestão TI.',
          occurredAt: log.at || log.createdAt || log.timestamp || row.updated_at || row.created_at
        }))),
        ...check(controlLogs).map(row => ({ id: row.id, module: 'control', operation: row.action, description: row.message, occurredAt: row.created_at })),
        ...check(fluxLogs).map(row => ({ id: row.id, module: 'flux', operation: row.action, description: row.message, occurredAt: row.created_at }))
      ].sort((first, second) => String(second.occurredAt).localeCompare(String(first.occurredAt)));
    },

    async subscribe(onChange) {
      return realtime.subscribe(onChange);
    }
  };

  const sectors = {
    async activeNames() {
      await init();
      return check(await client.from('organizational_sectors')
        .select('name').eq('active', true).order('position')).map(row => row.name);
    }
  };
  const activeCases = {
    async list() {
      await init();
      return check(await client.rpc('active_equipment_case_situations'));
    }
  };
  window.AldeckotSupabase = { configured, init, auth, realtime, inventory, management, cleaning, control, flux, nfe, agenda, backups, managementBackups, controlBackups, fluxBackups, events, auditReports, notificationAcknowledgements, operations, central, sectors, activeCases };
})();
