const RATING_LABELS = { G: '普遍級', P: '保護級', F2: '輔12級', F5: '輔15級', R: '限制級' };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const ALL_REGIONS = '全部地區';
const DATA_REFRESH_MINUTES = 10;
const MAX_DEGREES_FROM_NEAREST_REGION = 1;
const LOCATE_SUCCESS_MESSAGE_SECONDS = 4;
const REGION_CENTERS = {
  基隆: [25.128, 121.741],
  台北: [25.045, 121.515],
  桃園: [24.993, 121.301],
  新竹: [24.804, 120.972],
  苗栗: [24.560, 120.821],
  台中: [24.148, 120.674],
  彰化: [24.081, 120.538],
  雲林: [23.709, 120.431],
  南投: [23.910, 120.684],
  嘉義: [23.480, 120.449],
  台南: [22.992, 120.185],
  高雄: [22.627, 120.301],
  宜蘭: [24.757, 121.753],
  花蓮: [23.977, 121.604],
  台東: [22.756, 121.144],
  屏東: [22.672, 120.488],
  澎湖: [23.570, 119.579],
  金門: [24.432, 118.318],
};

const elements = {
  updated: document.getElementById('updated'),
  tabs: [...document.querySelectorAll('[role="tab"]')],
  search: document.getElementById('search'),
  grid: document.getElementById('movie-grid'),
  empty: document.getElementById('empty'),
  dialog: document.getElementById('movie-dialog'),
  dialogClose: document.getElementById('dialog-close'),
  sheetScroll: document.querySelector('#movie-dialog .sheet-scroll'),
  dialogPoster: document.getElementById('dialog-poster'),
  dialogTitle: document.getElementById('dialog-title'),
  dialogMeta: document.getElementById('dialog-meta'),
  dialogLink: document.getElementById('dialog-link'),
  synopsis: document.getElementById('synopsis'),
  synopsisText: document.getElementById('synopsis-text'),
  synopsisToggle: document.getElementById('synopsis-toggle'),
  showtimeFilters: document.getElementById('showtime-filters'),
  regionRow: document.getElementById('region-row'),
  dateChips: document.getElementById('date-chips'),
  regionSelect: document.getElementById('region-select'),
  regionNote: document.getElementById('region-note'),
  theaterList: document.getElementById('theater-list'),
  homeRegion: document.getElementById('home-region'),
  locateButton: document.getElementById('locate-button'),
  locateStatus: document.getElementById('locate-status'),
  listBar: document.getElementById('list-bar'),
  listChips: document.getElementById('list-chips'),
  renameListButton: document.getElementById('rename-list'),
  deleteListButton: document.getElementById('delete-list'),
  listPicker: document.getElementById('list-picker'),
};

const savedRegion = readSavedRegion();
const favoriteLists = readFavoriteLists();

const state = {
  catalog: null,
  status: 'now',
  query: '',
  openMovie: null,
  showtimes: [],
  selectedDate: null,
  selectedRegion: savedRegion ?? ALL_REGIONS,
  favoriteLists,
  activeListId: favoriteLists[0].id,
};

function readFavoriteLists() {
  try {
    const storedLists = JSON.parse(localStorage.getItem('favoriteLists'));
    if (Array.isArray(storedLists) && storedLists.length > 0) return storedLists;
  } catch {}
  return [{ id: crypto.randomUUID(), name: '想看', movies: [] }];
}

function saveFavoriteLists() {
  try {
    localStorage.setItem('favoriteLists', JSON.stringify(state.favoriteLists));
  } catch {}
}

const activeList = () => state.favoriteLists.find((list) => list.id === state.activeListId);

function askListName(currentName = '') {
  const name = prompt('清單名稱', currentName)?.trim();
  return name || null;
}

function createList() {
  const name = askListName();
  if (!name) return null;
  const list = { id: crypto.randomUUID(), name, movies: [] };
  state.favoriteLists.push(list);
  saveFavoriteLists();
  return list;
}

function toggleMovieInList(list, movie) {
  const alreadyInList = list.movies.some((saved) => saved.id === movie.id);
  list.movies = alreadyInList
    ? list.movies.filter((saved) => saved.id !== movie.id)
    : [{ id: movie.id, title: movie.title, poster: movie.poster, url: movie.url }, ...list.movies];
  saveFavoriteLists();
}

function renderListPicker() {
  const movie = state.openMovie;
  elements.listPicker.replaceChildren(
    ...state.favoriteLists.map((list) => {
      const inList = list.movies.some((saved) => saved.id === movie.id);
      return element('button', {
        'aria-pressed': String(inList),
        onClick: () => { toggleMovieInList(list, movie); renderListPicker(); renderGrid(); },
      }, `${inList ? '✓ ' : ''}${list.name}`);
    }),
    element('button', {
      onClick: () => {
        const list = createList();
        if (!list) return;
        toggleMovieInList(list, movie);
        renderListPicker();
        renderGrid();
      },
    }, '＋ 新清單'),
  );
}

function renderListBar() {
  elements.listChips.replaceChildren(
    ...state.favoriteLists.map((list) =>
      element('button', {
        'aria-pressed': String(list.id === state.activeListId),
        onClick: () => { state.activeListId = list.id; renderGrid(); },
      }, `${list.name}（${list.movies.length}）`),
    ),
    element('button', {
      onClick: () => {
        const list = createList();
        if (!list) return;
        state.activeListId = list.id;
        renderGrid();
      },
    }, '＋ 新清單'),
  );
  elements.deleteListButton.disabled = state.favoriteLists.length === 1;
}

function moviesInActiveList() {
  const catalogMovies = new Map(state.catalog.movies.map((movie) => [movie.id, movie]));
  return activeList().movies.map((saved) =>
    catalogMovies.get(saved.id) ?? { ...saved, status: 'gone', showtimeDates: [], synopsis: '' },
  );
}

function readSavedRegion() {
  try {
    return localStorage.getItem('region');
  } catch {
    return null;
  }
}

function saveRegion(region) {
  try {
    localStorage.setItem('region', region);
  } catch {}
}

function setRegion(region) {
  state.selectedRegion = region;
  saveRegion(region);
  elements.homeRegion.value = region;
  if (elements.dialog.open && state.showtimes.length > 0) renderShowtimes();
}

function nearestRegion(latitude, longitude) {
  const distances = Object.entries(REGION_CENTERS).map(([region, [regionLatitude, regionLongitude]]) => {
    const latitudeDegrees = latitude - regionLatitude;
    const longitudeDegrees = (longitude - regionLongitude) * Math.cos((latitude * Math.PI) / 180);
    return { region, degrees: Math.hypot(latitudeDegrees, longitudeDegrees) };
  });
  const nearest = distances.reduce((closest, candidate) => (candidate.degrees < closest.degrees ? candidate : closest));
  return nearest.degrees <= MAX_DEGREES_FROM_NEAREST_REGION ? nearest.region : null;
}

function locateUser() {
  if (!navigator.geolocation) {
    elements.locateStatus.textContent = '這個瀏覽器不支援定位，請手動選地區';
    return;
  }
  elements.locateStatus.textContent = '定位中…';
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const region = nearestRegion(coords.latitude, coords.longitude);
      if (!region) {
        elements.locateStatus.textContent = '你目前不在台灣，請手動選地區';
        return;
      }
      setRegion(region);
      elements.locateStatus.textContent = `已依你的位置設為${region}`;
      setTimeout(() => { elements.locateStatus.textContent = ''; }, LOCATE_SUCCESS_MESSAGE_SECONDS * 1000);
    },
    () => { elements.locateStatus.textContent = '沒有取得位置權限，請手動選地區'; },
    { timeout: 10_000, maximumAge: 3_600_000 },
  );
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

const weekdayOf = (isoDate) => WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];

function dateWithWeekday(isoDate) {
  return `${shortDate(isoDate)}（${weekdayOf(isoDate)}）`;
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

function timingLabel(movie) {
  if (movie.status === 'upcoming') return `${dateWithWeekday(movie.releaseDate)}上映`;
  if (movie.status === 'ended') return `${shortDate(movie.endedOn)} 下檔`;
  if (movie.status === 'gone') return '已下檔';
  return movie.releaseDate ? `${shortDate(movie.releaseDate)} 上映` : null;
}

const runtimeLabel = (movie) => (movie.runtimeMinutes ? `${movie.runtimeMinutes} 分鐘` : null);
const theaterCountLabel = (movie) => (movie.status === 'now' && movie.theaterCount ? `${movie.theaterCount} 家戲院` : null);
const joinWithDots = (labels) => labels.filter(Boolean).join(' · ');

function movieMetaNodes(movie) {
  const summaryParts = [timingLabel(movie), runtimeLabel(movie), theaterCountLabel(movie)]
    .filter(Boolean)
    .map((label) => element('span', { class: 'nowrap' }, label));
  const summaryNodes = summaryParts.flatMap((part, index) => (index === 0 ? [part] : [' · ', part]));
  const badge = ratingBadge(movie.rating);
  return badge ? [badge, ' ', ...summaryNodes] : summaryNodes;
}

function movieCardMeta(movie) {
  const badge = ratingBadge(movie.rating);
  const runtime = runtimeLabel(movie);
  const firstLine = [badge, badge && runtime ? ' ' : null, runtime].filter(Boolean);
  const secondLine = joinWithDots([timingLabel(movie), theaterCountLabel(movie)]);
  return [
    firstLine.length > 0 ? element('span', { class: 'meta-line' }, firstLine) : null,
    secondLine ? element('span', { class: 'meta-line' }, secondLine) : null,
  ];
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
    const count = tab.querySelector('.count');
    if (count) count.textContent = movies.filter((movie) => movie.status === status).length;
  }

  const showingLists = state.status === 'lists';
  elements.listBar.hidden = !showingLists;
  if (showingLists) renderListBar();

  const query = state.query.trim().toLowerCase();
  const tabMovies = showingLists
    ? moviesInActiveList()
    : movies.filter((movie) => movie.status === state.status).sort(sorters[state.status]);
  const visibleMovies = tabMovies.filter((movie) => movie.title.toLowerCase().includes(query));

  elements.grid.replaceChildren(...visibleMovies.map((movie) =>
    element('li', {},
      element('button', { class: 'movie-card', onClick: () => openMovie(movie) },
        element('img', { src: movie.poster, alt: '', loading: 'lazy' }),
        element('h3', {}, movie.title),
        element('p', { class: 'meta' }, movieCardMeta(movie)),
      ),
    ),
  ));

  elements.empty.hidden = visibleMovies.length > 0;
  elements.empty.textContent = query
    ? '找不到符合的片名'
    : state.status === 'ended'
      ? '目前還沒有剛下檔的電影。系統從開始運作那天起記錄，有電影下檔後就會出現在這裡。'
      : showingLists
        ? '這個清單還沒有電影。點開任何一部電影，就能把它加進清單。'
        : '目前沒有資料';
}

async function openMovie(movie) {
  state.openMovie = movie;
  state.showtimes = [];
  elements.dialogPoster.src = movie.poster;
  elements.dialogTitle.textContent = movie.title;
  elements.dialogMeta.replaceChildren(...movieMetaNodes(movie));
  elements.dialogLink.href = movie.url;
  elements.synopsis.hidden = !movie.synopsis;
  elements.synopsis.classList.remove('expanded');
  elements.synopsisText.textContent = movie.synopsis ?? '';
  setShowtimeFiltersVisible(false);
  elements.regionNote.hidden = true;
  const hasEnded = movie.status === 'ended' || movie.status === 'gone';
  elements.theaterList.replaceChildren(element('p', { class: 'meta' }, hasEnded ? '這部電影已經下檔了。' : '場次載入中…'));
  renderListPicker();
  elements.dialog.showModal();
  elements.sheetScroll.scrollTop = 0;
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

function setShowtimeFiltersVisible(visible) {
  elements.showtimeFilters.hidden = !visible;
  elements.regionRow.hidden = !visible;
}

function renderShowtimes() {
  const now = taiwanNow();
  const dates = [...new Set(state.showtimes.map((row) => row.date))];
  if (dates.length === 0) {
    setShowtimeFiltersVisible(false);
    elements.regionNote.hidden = true;
    elements.theaterList.replaceChildren(element('p', { class: 'meta' }, '目前查不到接下來的場次。'));
    return;
  }

  setShowtimeFiltersVisible(true);
  elements.dateChips.replaceChildren(...dates.map((date) =>
    element('button', {
      'aria-pressed': String(date === state.selectedDate),
      onClick: () => { state.selectedDate = date; renderShowtimes(); },
    }, date === now.date ? '今天' : `${shortDate(date)} ${weekdayOf(date)}`),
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
  const selectedRegionHasNoShowtimes = state.selectedRegion !== ALL_REGIONS && activeRegion === ALL_REGIONS;
  elements.regionNote.hidden = !selectedRegionHasNoShowtimes;
  elements.regionNote.textContent = `${state.selectedRegion}這天沒有這部片的場次，先列出全部地區。`;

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
  elements.homeRegion.replaceChildren(...[ALL_REGIONS, ...state.catalog.regions].map((region) => element('option', { value: region }, region)));
  elements.homeRegion.value = state.selectedRegion;
  renderGrid();
}

for (const tab of elements.tabs) {
  tab.addEventListener('click', () => { state.status = tab.dataset.status; renderGrid(); });
}
elements.search.addEventListener('input', () => { state.query = elements.search.value; renderGrid(); });
elements.regionSelect.addEventListener('change', () => setRegion(elements.regionSelect.value));
elements.homeRegion.addEventListener('change', () => {
  setRegion(elements.homeRegion.value);
  elements.locateStatus.textContent = '';
});
elements.locateButton.addEventListener('click', locateUser);
elements.renameListButton.addEventListener('click', () => {
  const name = askListName(activeList().name);
  if (!name) return;
  activeList().name = name;
  saveFavoriteLists();
  renderGrid();
});
elements.deleteListButton.addEventListener('click', () => {
  const list = activeList();
  if (!confirm(`刪除「${list.name}」？裡面的 ${list.movies.length} 部電影會一起從這個清單移除。`)) return;
  state.favoriteLists = state.favoriteLists.filter((candidate) => candidate.id !== list.id);
  state.activeListId = state.favoriteLists[0].id;
  saveFavoriteLists();
  renderGrid();
});
elements.synopsisToggle.addEventListener('click', () => {
  const expanded = elements.synopsis.classList.toggle('expanded');
  elements.synopsisToggle.textContent = expanded ? '收合' : '展開全文';
});
elements.dialogClose.addEventListener('click', () => elements.dialog.close());
elements.dialog.addEventListener('click', (event) => { if (event.target === elements.dialog) elements.dialog.close(); });
loadCatalog().catch(() => { elements.updated.textContent = '資料載入失敗，請稍後重新整理'; });
if (savedRegion === null) locateUser();
setInterval(() => loadCatalog().catch(() => {}), DATA_REFRESH_MINUTES * 60_000);
