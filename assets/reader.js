(() => {
  const menu = document.querySelector('#site-menu');
  const search = document.querySelector('#search-panel');

  if (menu) {
    document.addEventListener('click', event => {
      if (!menu.contains(event.target)) menu.open = false;
    });
    menu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => { menu.open = false; });
    });
  }

  if (search) {
    const trigger = document.querySelector('#open-search');
    const input = document.querySelector('#search-input');
    const status = document.querySelector('#search-status');
    const list = document.querySelector('#search-results');
    const articles = JSON.parse(document.querySelector('#search-articles').textContent);

    function renderSearch() {
      const query = input.value.trim().toLocaleLowerCase('ko-KR');
      const matches = articles.filter(({title, body}) =>
        `${title} ${body}`.toLocaleLowerCase('ko-KR').includes(query));
      status.textContent = `${query ? '검색 결과' : '게시 기사'} ${matches.length}건`;
      list.replaceChildren();
      for (const article of matches) {
        const item = document.createElement('li');
        const label = document.createElement('p');
        label.className = 'label';
        label.textContent = '기획기사';
        const link = document.createElement('a');
        link.href = article.page;
        link.textContent = article.title;
        item.append(label, link);
        list.append(item);
      }
      if (matches.length === 0) {
        const item = document.createElement('li');
        item.className = 'no-results';
        item.textContent = '일치하는 기사가 없습니다.';
        list.append(item);
      }
    }

    trigger.addEventListener('click', () => {
      search.showModal();
      renderSearch();
      input.focus();
    });
    document.querySelector('#close-search').addEventListener('click', () => search.close());
    search.addEventListener('close', () => trigger.focus());
    input.addEventListener('input', renderSearch);
  }

  const normal = document.querySelector('#font-normal');
  const large = document.querySelector('#font-large');
  if (normal && large) {
    function setFontSize(enlarge) {
      document.body.style.setProperty('--body-size', enlarge ? '1.3125rem' : '1.125rem');
      normal.setAttribute('aria-pressed', String(!enlarge));
      large.setAttribute('aria-pressed', String(enlarge));
    }
    normal.addEventListener('click', () => setFontSize(false));
    large.addEventListener('click', () => setFontSize(true));
  }
})();
