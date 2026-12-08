import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const ATMOVIES = 'https://www.atmovies.com.tw';
const SITE_DATA_DIR = new URL('../site/data/', import.meta.url);
const SHOWTIMES_DIR = new URL('showtimes/', SITE_DATA_DIR);
const HISTORY_FILE = new URL('../data/history.json', import.meta.url);
const SYNOPSES_FILE = new URL('../data/synopses.json', import.meta.url);
const ENDED_VISIBLE_DAYS = 30;
const PARALLEL_REQUESTS = 4;
const MAX_FAILED_THEATER_RATIO = 0.2;

const taiwanToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date());

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function fetchPage(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(ATMOVIES + path, { headers: { 'User-Agent': 'Mozilla/5.0 (tw-movies)' } });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${path}`);
      return await response.text();
    } catch (error) {
      if (attempt === 3) throw error;
      await sleep(1500 * attempt);
    }
  }
}

async function mapInParallel(items, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runLane() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, runLane));
  return results;
}

function plainText(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, codePoint) => String.fromCodePoint(Number(codePoint)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function isoDate(slashDate) {
  const [year, month, day] = slashDate.split('/');
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

const posterUrl = (movieId) => `${ATMOVIES}/photo101/${movieId}/pl_${movieId}.jpg`;

function parseNowShowingList(html) {
  const listStart = html.indexOf('class="filmListPA"');
  const listHtml = html.slice(listStart, html.indexOf('</ul>', listStart));
  const pattern = /href="\/movie\/(f\w+)\/">([\s\S]*?)<\/a>\s*<span class="runtime">([\s\S]*?)<\/span>/g;
  return [...listHtml.matchAll(pattern)].map(([, id, titleHtml, runtimeHtml]) => ({
    id,
    title: plainText(titleHtml),
    releaseDate: runtimeHtml.match(/\d{4}\/\d{1,2}\/\d{1,2}/) ? isoDate(runtimeHtml.match(/\d{4}\/\d{1,2}\/\d{1,2}/)[0]) : null,
    runtimeMinutes: Number(runtimeHtml.match(/\((\d+)分\)/)?.[1]) || null,
    rating: runtimeHtml.match(/cer_(\w+)\.gif/)?.[1] ?? null,
  }));
}

function parseUpcomingList(html) {
  const sections = html.split(/<h2 class="major"><span>(\d{4}\/\d{1,2}\/\d{1,2})<\/span><\/h2>/);
  const movies = [];
  for (let index = 1; index < sections.length; index += 2) {
    const releaseDate = isoDate(sections[index]);
    const listHtml = sections[index + 1].slice(0, sections[index + 1].indexOf('</ul>'));
    for (const [, id, title] of listHtml.matchAll(/href="\/movie\/(f\w+)\/"><img [^>]*alt="([^"]*)"/g)) {
      movies.push({ id, title: plainText(title), releaseDate, runtimeMinutes: null, rating: null });
    }
  }
  return movies;
}

function parseRegions(html) {
  const regions = new Map();
  for (const [, regionId, regionName] of html.matchAll(/href="\/showtime\/(a\d+)\/" onMouseOver="self\.status='【([^】]+)】/g)) {
    regions.set(regionId, regionName);
  }
  return [...regions].map(([id, name]) => ({ id, name }));
}

function parseTheaters(html, region) {
  const theaters = new Map();
  const pattern = new RegExp(`href="/showtime/(t\\w+)/${region.id}/" onMouseOver="self\\.status='【([^】]+)】`, 'g');
  for (const [, theaterId, theaterName] of html.matchAll(pattern)) {
    theaters.set(theaterId, { id: theaterId, name: theaterName, region });
  }
  return [...theaters.values()];
}

function parseTheaterShowtimes(html) {
  return html.split('<ul id="theaterShowtimeTable">').slice(1).flatMap((tableHtml) => {
    const title = tableHtml.match(/class="filmTitle">[\s\S]*?href="\/movie\/(f\w+)\/">([^<]+)<\/a>/);
    const times = [...tableHtml.matchAll(/<li>\s*(\d{1,2})：(\d{2})\s*<\/li>/g)].map(([, hour, minute]) => `${hour.padStart(2, '0')}:${minute}`);
    if (!title || times.length === 0) return [];
    return [{
      movieId: title[1],
      title: plainText(title[2]),
      runtimeMinutes: Number(tableHtml.match(/片長：(\d+)分/)?.[1]) || null,
      rating: tableHtml.match(/cer_(\w+)\.gif/)?.[1] ?? null,
      version: plainText(tableHtml.match(/class="filmVersion">([^<]*)/)?.[1] ?? ''),
      times,
    }];
  });
}

function parseOtherDatePaths(html, theater) {
  const pattern = new RegExp(`href="(/showtime/${theater.id}/${theater.region.id}/(\\d{8})/)"`, 'g');
  const datePaths = new Map();
  for (const [, path, compactDate] of html.matchAll(pattern)) {
    datePaths.set(path, `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6)}`);
  }
  return [...datePaths].map(([path, date]) => ({ path, date }));
}

async function scrapeTheater(theater) {
  const todayPath = `/showtime/${theater.id}/${theater.region.id}/`;
  const todayHtml = await fetchPage(todayPath);
  const datePages = [{ date: taiwanToday, html: todayHtml }];
  for (const { path, date } of parseOtherDatePaths(todayHtml, theater)) {
    datePages.push({ date, html: await fetchPage(path) });
  }
  return datePages.flatMap(({ date, html }) =>
    parseTheaterShowtimes(html).map((showing) => ({
      ...showing,
      date,
      region: theater.region.name,
      theaterId: theater.id,
      theater: theater.name,
    })),
  );
}

async function scrapeAllShowtimes() {
  const regions = parseRegions(await fetchPage('/showtime/a02/'));
  const theaterLists = await mapInParallel(regions, async (region) => parseTheaters(await fetchPage(`/showtime/${region.id}/`), region));
  const theaters = [...new Map(theaterLists.flat().map((theater) => [theater.id, theater])).values()];

  const failedTheaters = [];
  const showingsPerTheater = await mapInParallel(theaters, async (theater) => {
    try {
      return await scrapeTheater(theater);
    } catch (error) {
      failedTheaters.push(`${theater.name}: ${error.message}`);
      return [];
    }
  });
  if (failedTheaters.length > 0) console.warn(`Failed theaters:\n  ${failedTheaters.join('\n  ')}`);
  if (failedTheaters.length > theaters.length * MAX_FAILED_THEATER_RATIO) {
    throw new Error(`${failedTheaters.length}/${theaters.length} theaters failed, keeping previous data`);
  }
  console.log(`Scraped ${theaters.length} theaters in ${regions.length} regions`);
  return { regions, showings: showingsPerTheater.flat() };
}

async function readJsonFile(fileUrl, fallback) {
  try {
    return JSON.parse(await readFile(fileUrl, 'utf8'));
  } catch {
    return fallback;
  }
}

function parseSynopsis(html) {
  const heading = '劇情簡介';
  const start = html.indexOf(heading);
  const end = html.indexOf('<!-- Story info end -->', start);
  if (start < 0 || end < 0) return '';
  return html
    .slice(start + heading.length, end)
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/<br\s*\/?>/i)
    .map(plainText)
    .filter(Boolean)
    .join('\n\n');
}

async function attachSynopses(movies) {
  const cachedSynopses = await readJsonFile(SYNOPSES_FILE, {});
  const synopses = Object.fromEntries(movies.filter((movie) => cachedSynopses[movie.id]).map((movie) => [movie.id, cachedSynopses[movie.id]]));
  const moviesWithoutSynopsis = movies.filter((movie) => !synopses[movie.id]);
  await mapInParallel(moviesWithoutSynopsis, async (movie) => {
    try {
      const synopsis = parseSynopsis(await fetchPage(`/movie/${movie.id}/`));
      if (synopsis) synopses[movie.id] = synopsis;
    } catch (error) {
      console.warn(`Synopsis failed for ${movie.title}: ${error.message}`);
    }
  });
  console.log(`Fetched ${moviesWithoutSynopsis.length} movie pages for synopses`);
  for (const movie of movies) movie.synopsis = synopses[movie.id] ?? '';
  await writeFile(SYNOPSES_FILE, JSON.stringify(synopses, null, 2) + '\n');
}

function daysBetween(fromDate, toDate) {
  return (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000;
}

function buildMovies({ nowShowing, upcoming, showings, history }) {
  const movies = new Map();
  const upsert = (movie) => {
    const existing = movies.get(movie.id) ?? {};
    movies.set(movie.id, {
      ...existing,
      ...Object.fromEntries(Object.entries(movie).filter(([, value]) => value != null && value !== '')),
    });
  };

  for (const movie of nowShowing) upsert({ ...movie, status: 'now' });
  for (const movie of upcoming) upsert({ ...movie, status: movie.releaseDate > taiwanToday ? 'upcoming' : 'now' });
  for (const showing of showings) {
    const known = movies.get(showing.movieId);
    upsert({
      id: showing.movieId,
      title: known?.title ?? showing.title,
      runtimeMinutes: known?.runtimeMinutes ?? showing.runtimeMinutes,
      rating: known?.rating ?? showing.rating,
      status: known?.status ?? 'now',
    });
  }

  const theatersByMovie = new Map();
  const datesByMovie = new Map();
  for (const showing of showings) {
    if (!theatersByMovie.has(showing.movieId)) theatersByMovie.set(showing.movieId, new Set());
    if (!datesByMovie.has(showing.movieId)) datesByMovie.set(showing.movieId, new Set());
    theatersByMovie.get(showing.movieId).add(showing.theaterId);
    datesByMovie.get(showing.movieId).add(showing.date);
  }

  for (const movie of movies.values()) {
    movie.poster = posterUrl(movie.id);
    movie.url = `${ATMOVIES}/movie/${movie.id}/`;
    movie.theaterCount = theatersByMovie.get(movie.id)?.size ?? 0;
    movie.showtimeDates = [...(datesByMovie.get(movie.id) ?? [])].sort();
    if (movie.status === 'now') {
      history.movies[movie.id] = {
        title: movie.title,
        releaseDate: movie.releaseDate ?? null,
        runtimeMinutes: movie.runtimeMinutes ?? null,
        rating: movie.rating ?? null,
        lastShowingDate: taiwanToday,
      };
    }
  }

  for (const [movieId, record] of Object.entries(history.movies)) {
    if (movies.has(movieId)) continue;
    if (daysBetween(record.lastShowingDate, taiwanToday) > ENDED_VISIBLE_DAYS) {
      delete history.movies[movieId];
      continue;
    }
    movies.set(movieId, {
      id: movieId,
      title: record.title,
      releaseDate: record.releaseDate,
      runtimeMinutes: record.runtimeMinutes,
      rating: record.rating,
      status: 'ended',
      endedOn: record.lastShowingDate,
      poster: posterUrl(movieId),
      url: `${ATMOVIES}/movie/${movieId}/`,
      theaterCount: 0,
      showtimeDates: [],
    });
  }

  return [...movies.values()];
}

async function writeShowtimeFiles(showings, regions) {
  const regionOrder = new Map(regions.map((region, index) => [region.name, index]));
  const showingsByMovie = Map.groupBy(showings, (showing) => showing.movieId);
  await rm(SHOWTIMES_DIR, { recursive: true, force: true });
  await mkdir(SHOWTIMES_DIR, { recursive: true });
  for (const [movieId, movieShowings] of showingsByMovie) {
    const rows = movieShowings
      .map(({ date, region, theaterId, theater, version, times }) => ({ date, region, theaterId, theater, version, times }))
      .sort((a, b) =>
        a.date.localeCompare(b.date) ||
        regionOrder.get(a.region) - regionOrder.get(b.region) ||
        a.theater.localeCompare(b.theater, 'zh-Hant') ||
        a.version.localeCompare(b.version, 'zh-Hant'),
      );
    await writeFile(new URL(`${movieId}.json`, SHOWTIMES_DIR), JSON.stringify(rows));
  }
}

const [nowShowing, upcoming] = await Promise.all([
  fetchPage('/movie/now/').then(parseNowShowingList),
  fetchPage('/movie/next/0/').then(parseUpcomingList),
]);
if (nowShowing.length === 0) throw new Error('Now-showing list came back empty, page layout may have changed');
console.log(`Now showing: ${nowShowing.length}, upcoming: ${upcoming.length}`);

const { regions, showings } = await scrapeAllShowtimes();
const history = await readJsonFile(HISTORY_FILE, { movies: {} });
const movies = buildMovies({ nowShowing, upcoming, showings, history });
await mkdir(new URL('.', HISTORY_FILE), { recursive: true });
await attachSynopses(movies);

await writeShowtimeFiles(showings, regions);
await writeFile(
  new URL('movies.json', SITE_DATA_DIR),
  JSON.stringify({ updatedAt: new Date().toISOString(), today: taiwanToday, regions: regions.map((region) => region.name), movies }),
);
await writeFile(HISTORY_FILE, JSON.stringify(history, null, 2) + '\n');
console.log(`Wrote ${movies.length} movies and ${showings.length} showtime rows`);
