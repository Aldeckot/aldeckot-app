/* Dados técnicos antes de uma mudança que abre OS. Não grava nada ao cancelar. */
(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  let active = null;
  function open({ equipment = '', tag = '', origin = '', previous = null } = {}) {
    if (active) return Promise.resolve(null);
    return new Promise(resolve => {
      const beforeFocus = document.activeElement;
      const backdrop = document.createElement('div');
      backdrop.className = 'case-opening-layer';
      backdrop.innerHTML = `<section class="case-opening-dialog" role="dialog" aria-modal="true" aria-labelledby="caseOpeningTitle">
        <header><div><small>CONTROLE TI · ${escape(origin)}</small><h2 id="caseOpeningTitle">Detalhes do chamado</h2><p>${escape(equipment)}${tag ? ' · TAG ' + escape(tag) : ''}</p></div><button type="button" data-case-cancel aria-label="Cancelar abertura">×</button></header>
        <p class="case-opening-intro">Descreva o problema antes da mudança de status. O chamado e a alteração serão registrados juntos ao confirmar.</p>
        <form><label>O que está acontecendo? Quais são os sintomas? *<textarea name="symptom" minlength="3" maxlength="2000" required>${escape(previous?.symptom || '')}</textarea></label>
          <div class="case-opening-grid"><label>Testes realizados<textarea name="tests" maxlength="2000">${escape(previous?.tests || '')}</textarea></label>
          <label>Resultados dos testes<textarea name="results" maxlength="2000">${escape(previous?.results || '')}</textarea></label>
          <label>O que já foi tentado?<textarea name="attemptedFixes" maxlength="2000">${escape(previous?.attemptedFixes || '')}</textarea></label>
          <label>Observações relevantes<textarea name="observations" maxlength="2000">${escape(previous?.observations || '')}</textarea></label></div>
          <footer><button type="button" data-case-cancel>Cancelar</button><button type="submit">Abrir chamado</button></footer></form></section>`;
      document.body.append(backdrop);
      active = backdrop;
      const finish = value => {
        if (active !== backdrop) return;
        document.removeEventListener('keydown', onKeydown, true);
        backdrop.remove(); active = null;
        beforeFocus?.focus?.();
        resolve(value);
      };
      const onKeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); finish(null); }
        if (event.key === 'Tab') {
          const focusable = [...backdrop.querySelectorAll('button,textarea')];
          const index = focusable.indexOf(document.activeElement);
          if (event.shiftKey && index === 0) { event.preventDefault(); focusable.at(-1).focus(); }
          if (!event.shiftKey && index === focusable.length - 1) { event.preventDefault(); focusable[0].focus(); }
        }
      };
      document.addEventListener('keydown', onKeydown, true);
      backdrop.addEventListener('click', event => {
        if (event.target === backdrop || event.target.closest('[data-case-cancel]')) finish(null);
      });
      backdrop.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, String(value).trim()]));
        finish(values);
      });
      backdrop.querySelector('[name="symptom"]').focus();
    });
  }
  window.AldeckotCaseOpening = { open };
})();
