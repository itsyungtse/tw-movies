const RATING_LABELS = { G: '普遍級', P: '保護級', F2: '輔12級', F5: '輔15級', R: '限制級' };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const ALL_REGIONS = '全部地區';
const DATA_REFRESH_MINUTES = 10;

const elements = {
  updated: document.getElementById('updated'),
  tabs: [...document.querySelectorAll('[role="tab"]')],
  search: document.getElementById('search'),
  grid: document.getElementById('movie-grid'),
  empty: document.getElementById('empty'),
  dialog: document.getElementById('movie-dialog'),
  dialogClose: document.getElementById('dialog-close'),
  dialogPoster: document.getElementById('dialog-poster'),
  dialogTitle: document.getElementById('dialog-title'),
  dialogMeta: document.getElementById('dialog-meta'),
  dialogLink: document.getElementById('dialog-link'),
  synopsis: document.getElementById('synopsis'),
  synopsisText: document.getElementById('synopsis-text'),
  synopsisToggle: document.getElementById('synopsis-toggle'),
  showtimeFilters: document.getElementById('showtime-filters'),
  dateChips: document.getElementById('date-chips'),
  regionSelect: document.getElementById('region-select'),
  theaterList: document.getElementById('theater-list'),
};

const state = {
  catalog: null,
  status: 'now',
  query: '',
  openMovie: null,
  showtimes: [],
  selectedDate: null,
  selectedRegion: readSavedRegion(),
};

function readSavedRegion() {
  try {
    return localStorage.getItem('region') ?? ALL_REGIONS;
  } catch {
    return ALL_REGIONS;
  }
}

function saveRegion(region) {
  try {
    localStorage.setItem('region', region);
  } catch {}
}

function taiwanNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const LATE_NIGHT_CUTOFF_HOUR = 5;

function minutesIntoShowDay(time) {
  const [hour, minute] = time.split(':').map(Number);
  const showDayHour = hour < LATE_NIGHT_CUTOFF_HOUR ? hour + 24 : hour;
  return showDayHour * 60 + minute;
}

function shortDate(isoDate) {
  const [, month, day] = isoDate.split('-');
  return `${Number(month)}/${Number(day)}`;
}

function dateWithWeekday(isoDate) {
  return `${shortDate(isoDate)}（${WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()]}）`;
}

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value == null || value === false) continue;
    if (name === 'onClick') node.addEventListener('click', value);
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

function ratingBadge(rating) {
  return RATING_LABELS[rating] ? element('span', { class: `rating rating-${rating}` }, RATING_LABELS[rating]) : null;
}

function movieSummary(movie) {
  const parts = [];
  if (movie.status === 'upcoming') parts.push(`${dateWithWeekday(movie.releaseDate)}上映`);
  else if (movie.status === 'ended') parts.push(`${shortDate(movie.endedOn)} 下檔`);
  else if (movie.releaseDate) parts.push(`${shortDate(movie.releaseDate)} 上映`);
  if (movie.runtimeMinutes) parts.push(`${movie.runtimeMinutes} 分鐘`);
  if (movie.status === 'now' && movie.theaterCount) parts.push(`${movie.theaterCount} 家戲院`);
  return parts.join(' · ');
}

const sorters = {
  now: (a, b) => b.theaterCount - a.theaterCount || (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''),
  upcoming: (a, b) => a.releaseDate.localeCompare(b.releaseDate),
  ended: (a, b) => b.endedOn.localeCompare(a.endedOn),
};

function renderGrid() {
  const { movies } = state.catalog;
  for (const tab of elements.tabs) {
    const status = tab.dataset.status;
    tab.setAttribute('aria-selected', String(status === state.status));
    tab.querySelector('.count').textContent = movies.filter((movie) => movie.status === status).length;
  }

  const query = state.query.trim().toLowerCase();
  const visibleMovies = movies
    .filter((movie) => movie.status === state.status && movie.title.toLowerCase().includes(query))
    .sort(sorters[state.status]);

  elements.grid.replaceChildren(...visibleMovies.map((movie) =>
    element('li', {},
      element('button', { class: 'movie-card', onClick: () => openMovie(movie) },
        element('img', { src: movie.poster, alt: '', loading: 'lazy' }),
        element('h3', {}, movie.title),
        element('p', { class: 'meta' }, ratingBadge(movie.rating), movie.rating ? ' ' : '', movieSummary(movie)),
      ),
    ),
  ));

  elements.empty.hidden = visibleMovies.length > 0;
  elements.empty.textContent = query
    ? '找不到符合的片名'
    : state.status === 'ended'
      ? '目前還沒有剛下檔的電影。系統從開始運作那天起記錄，有電影下檔後就會出現在這裡。'
      : '目前沒有資料';
}

async function openMovie(movie) {
  state.openMovie = movie;
  state.showtimes = [];
  elements.dialogPoster.src = movie.poster;
  elements.dialogTitle.textContent = movie.title;
  elements.dialogMeta.replaceChildren(ratingBadge(movie.rating), movie.rating ? ' ' : '', movieSummary(movie));
  elements.dialogLink.href = movie.url;
  elements.synopsis.hidden = !movie.synopsis;
  elements.synopsis.classList.remove('expanded');
  elements.synopsisText.textContent = movie.synopsis ?? '';
  elements.showtimeFilters.hidden = true;
  elements.theaterList.replaceChildren(element('p', { class: 'meta' }, movie.status === 'ended' ? '這部電影已經下檔了。' : '場次載入中…'));
  elements.dialog.showModal();
  const synopsisOverflows = elements.synopsisText.scrollHeight > elements.synopsisText.clientHeight;
  elements.synopsisToggle.hidden = !synopsisOverflows;
  elements.synopsisToggle.textContent = '展開全文';

  if (movie.showtimeDates.length === 0) {
    if (movie.status === 'upcoming') elements.theaterList.replaceChildren(element('p', { class: 'meta' }, '戲院還沒公布場次，通常上映前幾天才會開放。'));
    if (movie.status === 'now') elements.theaterList.replaceChildren(element('p', { class: 'meta' }, '目前查不到這部片的場次。'));
    return;
  }

  const response = await fetch(`data/showtimes/${movie.id}.json?v=${state.catalog.updatedAt}`);
  if (state.openMovie !== movie) return;
  const today = taiwanNow().date;
  state.showtimes = (await response.json()).filter((row) => row.date >= today);
  const dates = [...new Set(state.showtimes.map((row) => row.date))];
  state.selectedDate = dates[0] ?? null;
  renderShowtimes();
}

function renderShowtimes() {
  const now = taiwanNow();
  const dates = [...new Set(state.showtimes.map((row) => row.date))];
  if (dates.length === 0) {
    elements.showtimeFilters.hidden = true;
    elements.theaterList.replaceChildren(element('p', { class: 'meta' }, '目前查不到接下來的場次。'));
    return;
  }

  elements.showtimeFilters.hidden = false;
  elements.dateChips.replaceChildren(...dates.map((date) =>
    element('button', {
      'aria-pressed': String(date === state.selectedDate),
      onClick: () => { state.selectedDate = date; renderShowtimes(); },
    }, date === now.date ? `今天 ${dateWithWeekday(date)}` : dateWithWeekday(date)),
  ));

  const rowsOnDate = state.showtimes.filter((row) => row.date === state.selectedDate);
  const regionsOnDate = state.catalog.regions.filter((region) => rowsOnDate.some((row) => row.region === region));
  const regionCounts = Object.fromEntries(regionsOnDate.map((region) => [region, new Set(rowsOnDate.filter((row) => row.region === region).map((row) => row.theaterId)).size]));
  elements.regionSelect.replaceChildren(
    element('option', { value: ALL_REGIONS }, ALL_REGIONS),
    ...regionsOnDate.map((region) => element('option', { value: region }, `${region}（${regionCounts[region]}）`)),
  );
  const activeRegion = regionsOnDate.includes(state.selectedRegion) ? state.selectedRegion : ALL_REGIONS;
  elements.regionSelect.value = activeRegion;

  const visibleRows = rowsOnDate.filter((row) => activeRegion === ALL_REGIONS || row.region === activeRegion);
  const rowsByTheater = Map.groupBy(visibleRows, (row) => row.theaterId);
  const isToday = state.selectedDate === now.date;

  elements.theaterList.replaceChildren(...[...rowsByTheater.values()].map((theaterRows) =>
    element('section', { class: 'theater' },
      element('h4', {}, theaterRows[0].theater, element('small', {}, theaterRows[0].region)),
      theaterRows.map((row) =>
        element('div', { class: 'version-row' },
          row.version ? element('span', { class: 'version-label' }, row.version) : null,
          row.times.map((time) => element('span', { class: isToday && minutesIntoShowDay(time) < minutesIntoShowDay(now.time) ? 'time past' : 'time' }, time)),
        ),
      ),
    ),
  ));
}

async function loadCatalog() {
  const response = await fetch(`data/movies.json?t=${Date.now()}`);
  state.catalog = await response.json();
  const updatedAt = new Date(state.catalog.updatedAt).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  elements.updated.textContent = `資料更新於 ${updatedAt}`;
  renderGrid();
}

for (const tab of elements.tabs) {
  tab.addEventListener('click', () => { state.status = tab.dataset.status; renderGrid(); });
}
elements.search.addEventListener('input', () => { state.query = elements.search.value; renderGrid(); });
elements.regionSelect.addEventListener('change', () => {
  state.selectedRegion = elements.regionSelect.value;
  saveRegion(state.selectedRegion);
  renderShowtimes();
});
elements.synopsisToggle.addEventListener('click', () => {
  const expanded = elements.synopsis.classList.toggle('expanded');
  elements.synopsisToggle.textContent = expanded ? '收合' : '展開全文';
});
elements.dialogClose.addEventListener('click', () => elements.dialog.close());
elements.dialog.addEventListener('click', (event) => { if (event.target === elements.dialog) elements.dialog.close(); });
loadCatalog().catch(() => { elements.updated.textContent = '資料載入失敗，請稍後重新整理'; });
setInterval(() => loadCatalog().catch(() => {}), DATA_REFRESH_MINUTES * 60_000);
