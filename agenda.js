(() => {
  const releaseHomeRender = window.AldeckotHomeStage?.hold?.('agenda');
  let homeRenderReleased = false;
  const completeHomeRender = () => {
    if (homeRenderReleased) return;
    homeRenderReleased = true;
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => releaseHomeRender?.()));
  };
  let today = new Date();
  let view = new Date(today.getFullYear(), today.getMonth(), 1);

  const pad = value => String(value).padStart(2, '0');
  const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const holidayOn = date => window.AldeckotBrazilHolidays?.on(date) || null;
  let selectedDate = iso(today);
  const safe = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  let entries = [];
  const shownReminderKeys = new Set();
  const read = () => entries;
  const write = events => { entries = events; };
  const backend = () => window.AldeckotSupabase;
  const canManageAgenda = () => Boolean(window.AldeckotAuth?.isAdmin);
  const ensureHomeBackend = () => window.AldeckotHomeStage?.ready?.()
    || (typeof backend()?.init === 'function' ? backend().init() : Promise.resolve());
  const localeMonth = date => date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, char => char.toUpperCase());
  const calendarIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M7.5 13h.01M12 13h.01M16.5 13h.01M7.5 16.5h.01M12 16.5h.01"/></svg>';
  const priorityInfo = {
    urgent: { label: 'Urgente', icon: '🚨' },
    periodic: { label: 'Periódico', icon: '📅' },
    normal: { label: 'Normal', icon: '📋' }
  };
  const priorityOf = event => priorityInfo[event.priority] || priorityInfo.normal;
  const isCompleted = event => Boolean(event.completed);
  const overdueEntries = () => read().filter(event => event.kind !== 'note' && event.date && event.date < iso(new Date()) && !isCompleted(event));
  const overdueDismissalKey = () => `aldeckot-overdue-reminders-${iso(new Date())}`;
  const dismissedOverdueIds = () => {
    try { return new Set(JSON.parse(localStorage.getItem(overdueDismissalKey()) || '[]')); }
    catch { return new Set(); }
  };
  const saveDismissedOverdueIds = ids => localStorage.setItem(overdueDismissalKey(), JSON.stringify([...ids]));

  function nextEvent(events) {
    const now = new Date();
    return events
      .filter(event => new Date(`${event.date}T${event.time || '23:59'}`) >= now)
      .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`))[0];
  }

  let agendaUnavailable = false;
  const operationalToday = () => window.AldeckotHomeModel
    ? new Date(window.AldeckotHomeModel.dateKey() + 'T12:00:00') : new Date();
  function renderOperationalWidget(widget) {
    const icons = window.AldeckotHomeDashboard.icons;
    const sourceEvents = read().filter(event => event.kind !== 'note');
    const year = view.getFullYear(), month = view.getMonth();
    window.AldeckotHomeDashboard.ensureCalendarMonth(iso(view).slice(0,7));
    const first = new Date(year, month, 1).getDay();
    const last = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push('<td></td>');
    for (let day = 1; day <= last; day++) {
      const key = iso(new Date(year, month, day));
      const hasEvents = sourceEvents.some(event => event.date === key);
      const holiday = holidayOn(key);
      const marked = hasEvents || Boolean(holiday);
      cells.push('<td><button type="button" class="agenda-date ' + (key === iso(today) ? 'today ' : '') + (key === selectedDate ? 'is-selected' : '')
        + '" data-date="' + key + '" aria-label="' + key + (holiday ? ', feriado nacional: ' + safe(holiday.name) : '') + (hasEvents ? ', com registros' : '') + '" aria-pressed="' + (key === selectedDate) + '">' + day
        + (marked ? '<span class="agenda-indicators"><i class="agenda-dot event' + (holiday ? ' holiday' : '') + '"></i></span>' : '') + '</button></td>');
    }
    while (cells.length % 7) cells.push('<td></td>');
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push('<tr>' + cells.slice(i, i + 7).join('') + '</tr>');
    widget.innerHTML = '<div class="home-calendar-split"><div class="home-calendar-main"><div class="agenda-head"><div class="home-cal-title">'
      + calendarIcon + localeMonth(view) + '</div><div class="agenda-nav"><button type="button" data-agenda-today aria-label="Ir para hoje">Hoje</button><button type="button" data-agenda-nav="prev" aria-label="Mês anterior">‹</button><button type="button" data-agenda-nav="next" aria-label="Próximo mês">›</button></div></div>'
      + '<table class="agenda-table" aria-label="Calendário de compromissos"><thead><tr>' + ['D','S','T','Q','Q','S','S'].map(day => '<th>' + day + '</th>').join('')
      + '</tr></thead><tbody>' + weeks.join('') + '</tbody></table>'
      + '<button type="button" class="postit-archive-trigger" data-postit-archive-trigger hidden aria-label="Abrir notas finalizadas"></button>'
      + '</div></div>';
    widget.dataset.agendaReady = 'true';
  }

  function openAgendaList() {
    closeModal();
    const events = read().filter(event => event.kind !== 'note').sort((a,b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
    const dialog = document.createElement('div');
    dialog.className = 'agenda-modal';
    dialog.innerHTML = '<section class="agenda-dialog" role="dialog" aria-modal="true" aria-label="Agenda completa"><div class="agenda-dialog-head"><h2>Agenda completa</h2><button type="button" class="agenda-close" data-agenda-close aria-label="Fechar">×</button></div><div class="agenda-list">'
      + (events.length ? events.map(item => '<button type="button" data-agenda-details="' + safe(item.id) + '"><b>' + safe(item.title) + '</b><small>' + safe(formatShort(item)) + (item.completed ? ' · Concluído' : '') + '</small></button>').join('')
        : '<p>' + (agendaUnavailable ? 'Não foi possível consultar a agenda.' : 'Nenhum compromisso cadastrado.') + '</p>')
      + '</div><div class="agenda-actions"><button type="button" class="agenda-save" data-agenda-new-date="' + selectedDate + '">Novo compromisso</button></div></section>';
    document.body.append(dialog);
  }

  function renderWidget(widget) {
    if (window.AldeckotHomeDashboard) return renderOperationalWidget(widget);
    if (!widget || !document.body.contains(widget)) return;
    const events = read();
    const year = view.getFullYear();
    const month = view.getMonth();
    const startsAt = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const dayCells = [];
    for (let index = 0; index < startsAt; index++) dayCells.push('<td></td>');
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dateIso = iso(date);
      const dayEvents = events.filter(event => event.date === dateIso);
      const holiday = holidayOn(dateIso);
      const kinds = [...new Set([...dayEvents.map(event => event.kind || 'event'), ...(holiday ? ['event'] : [])])];
      const isToday = dateIso === iso(today);
      dayCells.push(`<td><button class="agenda-date ${isToday ? 'today' : ''}" data-date="${dateIso}" title="Adicionar ou ver lembretes">${day}${kinds.length ? `<span class="agenda-indicators">${kinds.map(kind => `<i class="agenda-dot ${kind === 'task' ? 'task' : 'event'}${holiday && kind === 'event' ? ' holiday' : ''}"></i>`).join('')}</span>` : ''}</button></td>`);
    }
    while (dayCells.length % 7) dayCells.push('<td></td>');
    const weeks = [];
    for (let index = 0; index < dayCells.length; index += 7) weeks.push(`<tr>${dayCells.slice(index, index + 7).join('')}</tr>`);
    const selectedEvents = events.filter(event => event.kind !== 'note' && event.date === selectedDate).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const selectedLabel = new Date(`${selectedDate}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    widget.innerHTML = `
      <div class="agenda-head">
        <div class="home-cal-title"><span class="home-cal-title-icon" aria-hidden="true">${calendarIcon}</span>${localeMonth(view)}</div>
        <button type="button" class="postit-archive-trigger" data-postit-archive-trigger hidden aria-label="Abrir notas finalizadas"></button>
        <div class="agenda-nav"><button data-agenda-nav="prev" title="Mês anterior">‹</button><button data-agenda-nav="next" title="Próximo mês">›</button></div>
      </div>
      <table class="agenda-table" aria-label="Calendário de compromissos"><thead><tr><th>D</th><th>S</th><th>T</th><th>Q</th><th>Q</th><th>S</th><th>S</th></tr></thead><tbody>${weeks.join('')}</tbody></table>
      <div class="agenda-summary">
        <div class="agenda-summary-text"><b>Agenda · ${selectedLabel}</b>${selectedEvents.length ? selectedEvents.slice(0, 1).map(event => `<button class="agenda-item" data-agenda-details="${event.id}">${safe(event.time || 'Sem horário')} · ${safe(event.title)}</button>`).join('') : 'Nenhuma tarefa ou evento'}</div>
        <button class="agenda-add" data-agenda-add-date="${selectedDate}" title="Novo lembrete">+</button>
      </div>`;
    widget.dataset.agendaReady = 'true';
  }

  function ensurePanels() {
    document.querySelectorAll('.home-reference').forEach(home => {
      const calendar = home.querySelector('.home-calendar');
      if (!calendar) return;
      let side = home.querySelector('.home-side');
      if (!side) {
        side = document.createElement('aside');
        side.className = 'home-side';
        home.appendChild(side);
      }
      if (calendar.parentElement !== side) side.appendChild(calendar);
      if (!side.querySelector('.agenda-upcoming-panel')) {
        const upcoming = document.createElement('section');
        upcoming.className = 'agenda-upcoming-panel';
        upcoming.hidden = true;
        side.appendChild(upcoming);
      }
      if (!document.body.classList.contains('home-operational') && !side.querySelector('.agenda-today-panel')) {
        const todayPanel = document.createElement('section');
        todayPanel.className = 'agenda-today-panel';
        side.appendChild(todayPanel);
      }
    });
  }

  function renderPanels() {
    const events = read().filter(event => event.kind !== 'note');
    const upcoming = events.filter(event => !event.completed && event.date >= iso(today)
      && new Date(event.date + 'T' + (event.time || '23:59') + ':00-03:00') >= new Date())
      .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`))
      .slice(0, 3);
    const todays = events.filter(event => event.date === iso(today)).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    if (window.AldeckotHomeDashboard) {
      const icons = window.AldeckotHomeDashboard.icons;
      document.querySelectorAll('.agenda-upcoming-panel').forEach(panel => {
        panel.hidden = !upcoming.length;
        if (!upcoming.length) { panel.replaceChildren(); return; }
        panel.innerHTML = '<div class="home-agenda-head"><h3>' + calendarIcon + 'Próximos agendamentos</h3><button type="button" class="home-small-button" data-agenda-all>Ver todos</button></div>'
          + (agendaUnavailable ? '<p class="home-source-note">Consulta da agenda indisponível.</p>' : '')
          + upcoming.map(item => '<button type="button" class="agenda-task agenda-task-compact" data-agenda-details="' + safe(item.id) + '">'
            + (item.kind === 'task' ? icons.activity : icons.calendar) + '<span><b>' + safe(item.title) + '</b><small>' + (item.kind === 'task' ? 'Tarefa' : 'Compromisso') + '</small></span><time>'
            + safe(new Date(item.date + 'T12:00:00').toLocaleDateString('pt-BR')) + '<small>' + safe(item.time || 'Sem horário') + '</small></time></button>').join('');
      });
      return;
    }

    document.querySelectorAll('.agenda-upcoming-panel').forEach(panel => {
      panel.hidden = !upcoming.length;
      panel.innerHTML = upcoming.length ? `<h3>Próximos agendamentos</h3><div class="agenda-upcoming-list">${upcoming.map(event => `<button class="agenda-task agenda-task-compact ${event.kind === 'task' ? 'task' : 'event'}" data-agenda-details="${event.id}"><b>${safe(event.title)}</b><span>${safe(formatShort(event))}</span></button>`).join('')}</div>` : '';
    });
    document.querySelectorAll('.agenda-today-panel').forEach(panel => {
      panel.hidden = !todays.length;
      if (!todays.length) {
        panel.replaceChildren();
        return;
      }
      const completedEntries = todays.filter(isCompleted).length;
      panel.innerHTML = `<div class="agenda-panel-heading"><div><h3>Tarefas e eventos de hoje</h3><small>${todays.length ? `${completedEntries} de ${todays.length} concluído${todays.length === 1 ? '' : 's'}` : 'Nenhum compromisso'}</small></div><span>${today.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span></div><div class="agenda-today-list">${todays.map(event => {
        const completed = isCompleted(event);
        const isTask = event.kind === 'task';
        return `<article class="agenda-today-item ${isTask ? 'is-task' : 'is-event'} ${completed ? 'is-completed' : ''}"><label class="agenda-completion" title="${completed ? 'Marcar como pendente' : 'Marcar como concluído'}"><input type="checkbox" data-agenda-complete="${safe(event.id)}" ${completed ? 'checked' : ''} aria-label="${completed ? 'Marcar como pendente' : 'Marcar como concluído'}"><span aria-hidden="true"></span></label><button type="button" class="agenda-task ${isTask ? 'task' : 'event'}" data-agenda-details="${safe(event.id)}"><div class="agenda-task-line"><b>${safe(event.title)}</b><i class="agenda-priority" title="${priorityOf(event).label}" aria-label="${priorityOf(event).label}">${priorityOf(event).icon}</i></div><span><em class="agenda-task-state">${completed ? 'Concluído' : 'Pendente'}</em> · ${safe(event.time || 'Sem horário')} · ${isTask ? 'Tarefa' : 'Evento'}</span></button></article>`;
      }).join('')}</div>`;
    });
  }

  function renderAll() {
    const previousToday = today;
    today = operationalToday();
    if (view.getFullYear() === previousToday.getFullYear() && view.getMonth() === previousToday.getMonth()
      && (view.getFullYear() !== today.getFullYear() || view.getMonth() !== today.getMonth())) {
      view = new Date(today.getFullYear(), today.getMonth(), 1);
    }
    ensurePanels();
    document.querySelectorAll('.home-calendar').forEach(renderWidget);
    renderPanels();
    window.dispatchEvent(new CustomEvent('aldeckot:agenda-widget-rendered'));
    renderOverdueReminder();
  }

  function renderOverdueReminder() {
    document.querySelector('.agenda-overdue-reminder')?.remove();
    const entries = overdueEntries();
    const dismissed = dismissedOverdueIds();
    const visible = entries.filter(entry => !dismissed.has(entry.id));
    if (!visible.length) return;
    const first = visible[0];
    const total = visible.length;
    const card = document.createElement('aside');
    card.className = 'agenda-overdue-reminder';
    card.setAttribute('role', 'alert');
    card.innerHTML = `<button type="button" class="agenda-overdue-close" data-agenda-overdue-close aria-label="Dispensar lembrete até amanhã">×</button><div class="agenda-overdue-icon" aria-hidden="true">!</div><div class="agenda-overdue-content"><b>${total === 1 ? 'Há 1 pendência aguardando conclusão' : `Há ${total} pendências aguardando conclusão`}</b><span>${safe(first.title)}${total > 1 ? ` e mais ${total - 1}` : ''} · ${safe(first.kind === 'task' ? 'Tarefa' : 'Evento')} de ${new Date(`${first.date}T12:00`).toLocaleDateString('pt-BR')}</span><button type="button" data-agenda-overdue-open="${safe(first.id)}">Ver pendência${total > 1 ? 's' : ''}</button></div>`;
    document.body.appendChild(card);
  }

  function formatShort(event) {
    const date = new Date(`${event.date}T12:00`);
    const type = event.kind === 'note' ? 'Nota' : event.kind === 'task' ? 'Tarefa' : 'Evento';
    return `${type} · ${date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })} ${event.time ? `às ${event.time}` : ''}`;
  }

  function requestCreationChoice(date) {
    const request = new CustomEvent('aldeckot:agenda-create-request', { cancelable: true, detail: { date } });
    return !window.dispatchEvent(request);
  }

  function openForm(date, item) {
    if (item && !canManageAgenda()) { openDetails(item); return; }
    const existing = item || {};
    const dialog = document.createElement('div');
    dialog.className = 'agenda-modal';
    dialog.innerHTML = `<div class="agenda-dialog" role="dialog" aria-modal="true" aria-label="Lembrete">
      <div class="agenda-dialog-head"><h2>${item ? 'Editar lembrete' : 'Novo lembrete'}</h2><button class="agenda-close" data-agenda-close aria-label="Fechar">×</button></div>
      <form class="agenda-form" data-agenda-form>
        <label>Título<input name="title" required maxlength="80" placeholder="Ex.: Reunião com fornecedor" value="${safe(existing.title)}"></label>
        <div class="agenda-row"><label>Tipo<select name="kind"><option value="event" ${existing.kind !== 'task' ? 'selected' : ''}>Evento</option><option value="task" ${existing.kind === 'task' ? 'selected' : ''}>Tarefa</option></select></label><label>Data<input name="date" type="date" required value="${existing.date || date || iso(today)}"></label></div>
        <div class="agenda-row"><label>Horário<input name="time" type="time" value="${existing.time || '09:00'}"></label><label>Alerta<select name="reminder"><option value="0" ${String(existing.reminder) === '0' ? 'selected' : ''}>No horário</option><option value="10" ${String(existing.reminder) === '10' ? 'selected' : ''}>10 min antes</option><option value="30" ${String(existing.reminder) === '30' ? 'selected' : ''}>30 min antes</option><option value="60" ${String(existing.reminder) === '60' ? 'selected' : ''}>1 hora antes</option><option value="1440" ${String(existing.reminder) === '1440' ? 'selected' : ''}>1 dia antes</option></select></label></div>
        <label>Nível<select name="priority"><option value="urgent" ${existing.priority === 'urgent' ? 'selected' : ''}>Urgente</option><option value="periodic" ${existing.priority === 'periodic' ? 'selected' : ''}>Periódico</option><option value="normal" ${!existing.priority || existing.priority === 'normal' ? 'selected' : ''}>Normal</option></select></label>
        <label>Observações<textarea name="notes" placeholder="Detalhes, responsável ou local">${safe(existing.notes)}</textarea></label>
        <div class="agenda-actions">${item ? '<button type="button" class="agenda-delete" data-agenda-delete>Excluir</button>' : ''}<button type="button" class="agenda-cancel" data-agenda-close>Cancelar</button><button class="agenda-save">Salvar</button></div>
      </form>
    </div>`;
    dialog.dataset.editId = existing.id || '';
    document.body.appendChild(dialog);
    dialog.querySelector('input[name="title"]').focus();
  }

  function openOperationalDay(date) {
    const agendaEntries = read().filter(item => item.kind !== 'note' && item.date === date);
    const holiday = holidayOn(date);
    const external = window.AldeckotHomeDashboard.calendarEntries(date);
    const kinds = [['appointments', 'Compromissos', agendaUnavailable ? null : agendaEntries.length],
      ['maintenance', 'Manutenções', external.maintenance?.length],
      ['technical', 'Verificações', external.technical?.length],
      ['transfers', 'Transferências', external.transfers?.length],
      ['fiscal', 'Fiscais', external.fiscal?.length]];
    const readable = new Date(date + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
    const dialog = document.createElement('div');
    dialog.className = 'agenda-modal';
    dialog.innerHTML = '<section class="agenda-dialog" role="dialog" aria-modal="true" aria-label="Registros do dia"><div class="agenda-dialog-head"><h2>Registros · ' + safe(readable)
      + '</h2><button class="agenda-close" data-agenda-close aria-label="Fechar">×</button></div><div class="agenda-list home-day-categories">'
      + (holiday ? '<div class="agenda-holiday"><small>' + safe(holiday.type) + '</small><b>' + safe(holiday.name) + '</b></div>' : '')
      + kinds.map(([kind, label, total]) => '<button type="button" data-home-calendar-kind="' + kind + '"' + (total === null ? ' disabled' : '')
        + '><b>' + label + '</b><small>' + (total === null ? 'Consulta indisponível' : total + ' registro(s)') + '</small></button>').join('')
      + '</div></section>';
    document.body.append(dialog);
  }

  function openDay(date) {
    const holiday = holidayOn(date);
    const events = read()
      .filter(item => item.date === date)
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    if (!events.length && !holiday) {
      openForm(date);
      return;
    }
    const readable = new Date(`${date}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
    const dialog = document.createElement('div');
    dialog.className = 'agenda-modal';
    dialog.innerHTML = `<div class="agenda-dialog" role="dialog" aria-modal="true" aria-label="Agenda do dia"><div class="agenda-dialog-head"><h2>Agenda · ${readable}</h2><div class="agenda-dialog-head-actions"><button class="agenda-add" data-agenda-new-date="${date}" title="Novo lembrete">+</button><button class="agenda-close" data-agenda-close aria-label="Fechar">×</button></div></div><div class="agenda-list">${holiday ? `<div class="agenda-holiday"><small>${safe(holiday.type)}</small><b>${safe(holiday.name)}</b></div>` : ''}${events.map(item => `<button data-agenda-open-id="${item.id}"><b>${safe(item.title)}</b><small>${safe(formatShort(item))}</small></button>`).join('')}</div></div>`;
    document.body.appendChild(dialog);
  }

  function openDetails(item) {
    if (!item) return;
    const date = new Date(`${item.date}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
    const reminderNames = { 0: 'No horário', 10: '10 min antes', 30: '30 min antes', 60: '1 hora antes', 1440: '1 dia antes' };
    const dialog = document.createElement('div');
    dialog.className = 'agenda-modal';
    dialog.innerHTML = `<div class="agenda-dialog" role="dialog" aria-modal="true" aria-label="Detalhes do agendamento"><div class="agenda-dialog-head"><h2>${safe(item.title)}</h2><button class="agenda-close" data-agenda-close aria-label="Fechar">×</button></div><div class="agenda-details"><div><span>Tipo</span><b>${item.kind === 'task' ? 'Tarefa' : 'Evento'}</b></div><div><span>Data e hora</span><b>${date}${item.time ? ` às ${safe(item.time)}` : ''}</b></div><div><span>Alerta</span><b>${reminderNames[item.reminder] || 'No horário'}</b></div><div><span>Nível</span><b>${priorityOf(item).label}</b></div>${item.notes ? `<div class="agenda-details-full"><span>Observações</span><b>${safe(item.notes)}</b></div>` : ''}</div><div class="agenda-actions">${canManageAgenda() ? `<button class="agenda-delete" data-agenda-delete>Excluir</button>` : ''}<button class="agenda-cancel" data-agenda-close>Fechar</button>${canManageAgenda() ? `<button class="agenda-save" data-agenda-edit-open="${item.id}">Editar</button>` : ''}</div></div>`;
    dialog.dataset.editId = item.id;
    document.body.appendChild(dialog);
    window.AldeckotActionMenus?.enhance(dialog);
  }

  function closeModal() {
    document.querySelector('.agenda-modal')?.remove();
  }

  function showReminder(event) {
    if (document.querySelector('.agenda-reminder')) return;
    const alert = document.createElement('aside');
    alert.className = 'agenda-reminder';
    alert.innerHTML = `<button aria-label="Fechar" data-agenda-reminder-close>×</button><b><span class="agenda-reminder-icon" aria-hidden="true">⏰</span>Lembrete: ${safe(event.title)}</b><span>${safe(formatShort(event))}${event.notes ? ` · ${safe(event.notes)}` : ''}</span>`;
    document.body.appendChild(alert);
  }

  function checkAlerts() {
    const now = new Date();
    read().forEach(event => {
      if (!event.date || !event.time) return;
      const eventAt = new Date(`${event.date}T${event.time}`);
      const alertAt = new Date(eventAt.getTime() - Number(event.reminder || 0) * 60000);
      const key = `aldeckot-alert-${event.id}-${alertAt.getTime()}`;
      if (now >= alertAt && now - alertAt < 65000 && !shownReminderKeys.has(key)) {
        shownReminderKeys.add(key);
        showReminder(event);
      }
    });
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-agenda-today]')) { today = operationalToday(); view = new Date(today.getFullYear(), today.getMonth(), 1); selectedDate = iso(today); renderAll(); return; }
    if (event.target.closest('[data-agenda-all]')) { openAgendaList(); return; }
    if (event.target.closest('[data-agenda-open-selected]')) { if (window.AldeckotHomeDashboard) openOperationalDay(selectedDate); else openDay(selectedDate); return; }
    const category = event.target.closest('[data-home-calendar-kind]');
    if (category) {
      closeModal();
      if (category.dataset.homeCalendarKind === 'appointments') openDay(selectedDate);
      else window.AldeckotHomeDashboard?.openCalendar(category.dataset.homeCalendarKind, selectedDate);
      return;
    }
    const navigation = event.target.closest('[data-agenda-nav]');
    if (navigation) {
      view = new Date(view.getFullYear(), view.getMonth() + (navigation.dataset.agendaNav === 'next' ? 1 : -1), 1);
      selectedDate = iso(view);
      renderAll();
      return;
    }
    const day = event.target.closest('.agenda-date[data-date]');
    if (day) {
      selectedDate = day.dataset.date;
      renderAll();
      if (holidayOn(day.dataset.date)) {
        if (window.AldeckotHomeDashboard) openOperationalDay(day.dataset.date);
        else openDay(day.dataset.date);
        return;
      }
      if (!requestCreationChoice(day.dataset.date)) openDay(day.dataset.date);
      return;
    }
    const newForDay = event.target.closest('[data-agenda-new-date]');
    if (newForDay) {
      closeModal();
      if (!requestCreationChoice(newForDay.dataset.agendaNewDate)) openForm(newForDay.dataset.agendaNewDate);
      return;
    }
    const openItem = event.target.closest('[data-agenda-open-id]');
    if (openItem) {
      const item = read().find(entry => entry.id === openItem.dataset.agendaOpenId);
      closeModal();
      openForm(null, item);
      return;
    }
    const addForDate = event.target.closest('[data-agenda-add-date]');
    if (addForDate) {
      if (!requestCreationChoice(addForDate.dataset.agendaAddDate)) openForm(addForDate.dataset.agendaAddDate);
      return;
    }
    const detail = event.target.closest('[data-agenda-details]');
    if (detail) {
      openDetails(read().find(item => item.id === detail.dataset.agendaDetails));
      return;
    }
    const editOpen = event.target.closest('[data-agenda-edit-open]');
    if (editOpen) {
      const item = read().find(entry => entry.id === editOpen.dataset.agendaEditOpen);
      closeModal();
      openForm(null, item);
      return;
    }
    const edit = event.target.closest('[data-agenda-edit]');
    if (edit) {
      openForm(null, read().find(item => item.id === edit.dataset.agendaEdit));
      return;
    }
    const overdueOpen = event.target.closest('[data-agenda-overdue-open]');
    if (overdueOpen) {
      openDetails(read().find(item => item.id === overdueOpen.dataset.agendaOverdueOpen));
      return;
    }
    if (event.target.closest('[data-agenda-overdue-close]')) {
      const dismissed = dismissedOverdueIds();
      overdueEntries().forEach(item => dismissed.add(item.id));
      saveDismissedOverdueIds(dismissed);
      renderOverdueReminder();
      return;
    }
    if (event.target.closest('[data-agenda-close]')) {
      closeModal();
      return;
    }
    if (event.target.closest('[data-agenda-delete]')) {
      const modal = document.querySelector('.agenda-modal');
      backend().agenda.remove(modal.dataset.editId).then(() => {
        write(read().filter(item => item.id !== modal.dataset.editId));
        closeModal(); renderAll();
      }).catch(error => window.AldeckotMessage.show(error.message || 'Não foi possível excluir o agendamento.'));
      return;
    }
    if (event.target.closest('[data-agenda-reminder-close]')) document.querySelector('.agenda-reminder')?.remove();
  });

  document.addEventListener('change', event => {
    const completion = event.target.closest('[data-agenda-complete]');
    if (!completion) return;
    const entry = read().find(item => item.id === completion.dataset.agendaComplete);
    if (!entry) return;
    const completed = completion.checked;
    completion.disabled = true;
    backend().agenda.setCompleted(entry.id, completed).then(updated => {
      write(read().map(item => item.id === updated.id ? { ...item, completed: updated.completed, completedAt: updated.completedAt } : item));
      renderAll();
    }).catch(error => {
      completion.checked = !completed;
      completion.disabled = false;
      window.AldeckotMessage.show(error.message || 'Não foi possível atualizar a conclusão.');
    });
  });

  document.addEventListener('submit', event => {
    const form = event.target.closest('[data-agenda-form]');
    if (!form) return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const modal = document.querySelector('.agenda-modal');
    const events = read();
    const item = { ...data, id: modal.dataset.editId || `${Date.now()}`, reminder: Number(data.reminder) };
    const isNew = !modal.dataset.editId;
    if (isNew) delete item.id;
    backend().agenda.save(item).then(saved => {
      const next = [...events];
      const index = next.findIndex(entry => entry.id === saved.id);
      if (index >= 0) next[index] = saved; else next.push(saved);
      write(next);
      view = new Date(`${saved.date}T12:00`);
      closeModal(); renderAll();
    }).catch(error => window.AldeckotMessage.show(error.message || 'Não foi possível salvar o agendamento.'));
  });

  window.addEventListener('aldeckot:agenda-open-day', event => {
    const date = event.detail?.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return;
    selectedDate = date;
    if (window.AldeckotHomeDashboard) openOperationalDay(date);
    else openDay(date);
  });
  window.addEventListener('aldeckot:agenda-open-entry-form', event => {
    const { date, kind } = event.detail || {};
    openForm(date);
    const type = document.querySelector('.agenda-modal select[name="kind"]');
    if (type && (kind === 'task' || kind === 'event')) type.value = kind;
  });

  window.addEventListener('aldeckot:home-calendar-ready', renderAll);
  window.addEventListener('aldeckot:home-operational-ready', renderAll);
  async function bootstrapAgenda() {
    // Monta os três quadros antes da consulta para não reagrupar o grid ao carregar.
    renderAll();
    try {
      await (window.AldeckotAuthReady || Promise.resolve());
      if (!window.AldeckotAuth?.session) return;
      if (!backend()) throw new Error('Cliente Supabase não foi carregado.');
      await ensureHomeBackend();
      entries = await backend().agenda.load();
      agendaUnavailable = false;
      window.dispatchEvent(new CustomEvent('aldeckot:agenda-ready', { detail: { entries: read() } }));
    } catch (error) {
      agendaUnavailable = true;
      console.warn('Agenda indisponível:', error.message || error);
    }
    renderAll();
    completeHomeRender();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrapAgenda);
  else bootstrapAgenda();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && iso(new Date()) !== iso(today)) renderAll();
  });
  setInterval(() => { if (iso(new Date()) !== iso(today)) renderAll(); }, 60000);
  setInterval(checkAlerts, 30000);
  let agendaRealtimeTimer;
  window.addEventListener('aldeckot:agenda-reload', () => {
    window.clearTimeout(agendaRealtimeTimer);
    agendaRealtimeTimer = window.setTimeout(bootstrapAgenda, 80);
  });
  window.addEventListener('aldeckot:realtime-change', event => {
    if (event.detail?.table !== 'agenda_entries' || event.detail?.silent) return;
    window.clearTimeout(agendaRealtimeTimer);
    agendaRealtimeTimer = window.setTimeout(bootstrapAgenda, 180);
  });
})();
