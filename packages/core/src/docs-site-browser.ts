/** Content-independent, hashed by the offline site's CSP. It never fetches data. */
export const docsSiteBrowser = `(() => {
  const catalog = document.querySelector('[data-docs-catalog]');
  const catalogState = location.hash.startsWith('#catalog=') ? location.hash : '';
  if (catalog) {
    const query = catalog.querySelector('[data-docs-query]');
    const moduleFilter = catalog.querySelector('[data-docs-module]');
    const status = catalog.querySelector('[data-docs-status]');
    const count = catalog.querySelector('[data-docs-count]');
    const cards = [...catalog.querySelectorAll('[data-docs-record]')].map(link => ({
      link, data: JSON.parse(link.dataset.docsRecord), href: link.getAttribute('href'),
      match: link.querySelector('[data-docs-match]')
    }));
    if (catalogState) {
      try {
        const saved = JSON.parse(decodeURIComponent(catalogState.slice(9)));
        query.value = typeof saved.query === 'string' ? saved.query.slice(0, 160) : '';
        moduleFilter.value = [...moduleFilter.options].some(option => option.value === saved.module) ? saved.module : '';
        status.value = [...status.options].some(option => option.value === saved.status) ? saved.status : '';
      } catch {}
    }
    const update = () => {
      const needle = query.value.trim().toLowerCase();
      const state = query.value || moduleFilter.value || status.value
        ? '#catalog=' + encodeURIComponent(JSON.stringify({ query: query.value, module: moduleFilter.value, status: status.value })) : '';
      if (location.hash !== state) {
        try { history.replaceState(null, '', location.pathname + location.search + state); }
        catch { location.hash = state; }
      }
      let visible = 0;
      for (const { link, data, href, match } of cards) {
        const hit = needle ? data.fields.find(field => field.value.toLowerCase().includes(needle)) : null;
        link.hidden = Boolean((needle && !hit) || (moduleFilter.value && data.module !== moduleFilter.value) ||
          (status.value && data.status !== status.value));
        link.setAttribute('href', href + state);
        match.textContent = hit ? hit.label + ': ' + hit.value : '';
        match.hidden = !hit;
        if (!link.hidden) visible++;
      }
      count.textContent = visible + ' / ' + cards.length;
      catalog.querySelector('[data-docs-empty]').hidden = visible !== 0;
    };
    query.addEventListener('input', update);
    moduleFilter.addEventListener('change', update);
    status.addEventListener('change', update);
    catalog.querySelector('[data-docs-clear]').addEventListener('click', () => {
      query.value = ''; moduleFilter.value = ''; status.value = ''; update(); query.focus();
    });
    catalog.querySelector('[data-docs-controls]').hidden = false;
    update();
  }
  if (catalogState) for (const link of document.querySelectorAll('[data-docs-back]'))
    link.setAttribute('href', link.getAttribute('href') + catalogState);
  for (const button of document.querySelectorAll('[data-docs-copy]')) {
    button.hidden = false;
    button.addEventListener('click', async () => {
      const source = document.getElementById(button.dataset.docsCopy);
      const output = button.parentElement.querySelector('output');
      const select = () => {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(source);
        selection.removeAllRanges(); selection.addRange(range);
        return selection;
      };
      const selection = select();
      output.textContent = button.dataset.manual;
      try {
        if (!document.execCommand('copy')) {
          if (!navigator.clipboard) return;
          await navigator.clipboard.writeText(source.textContent);
        }
        if (selection.toString() === source.textContent) selection.removeAllRanges();
        output.textContent = button.dataset.copied;
      } catch {}
    });
  }
})();`;
