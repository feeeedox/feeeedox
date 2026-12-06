// Adapted from izayl/spotify-box (Apache-2.0).
const TITLE = '🎧 Soundtrack to my commits';
const INITIAL_FILE = 'spotify-box.txt';
const MAX_ROWS = 10;
const TIME_RANGE = 'short_term';
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

function clean(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function truncate(value, limit) {
  const chars = Array.from(SEGMENTER.segment(clean(value)), part => part.segment);
  return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}

function trackRows(tracks) {
  return tracks
    .filter(track => track?.name && track.artists?.length)
    .map(track => ({
      artist: track.artists.map(artist => artist.name).filter(Boolean).join(' & '),
      track: track.name
    }));
}

function artistRows(artists, tracks) {
  return artists.filter(artist => artist?.id && artist.name).map(artist => {
    const match = tracks.find(track => track?.name && track.artists?.some(entry => entry.id === artist.id));
    return { artist: artist.name, track: match?.name || '—' };
  });
}

function formatRows(rows) {
  return rows.slice(0, MAX_ROWS).map(({ artist, track }, index) => {
    const rank = String(index + 1).padStart(2, '0');
    return `${rank}  ${truncate(artist, 19)} · ${truncate(track, 25)}`;
  }).join('\n');
}

function requireConfig(env) {
  const required = ['GH_TOKEN', 'GIST_ID', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'SPOTIFY_REFRESH_TOKEN'];
  const missing = required.filter(key => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')}`);
  if (!/^[a-f0-9]+$/i.test(env.GIST_ID)) throw new Error('GIST_ID must be the ID from the gist URL.');
  const mode = env.SPOTIFY_BOX_MODE || 'tracks';
  if (!['tracks', 'artists'].includes(mode)) throw new Error('SPOTIFY_BOX_MODE must be tracks or artists.');
  return { ...env, mode };
}

async function requestJson(fetchImpl, url, options, label) {
  const response = await fetchImpl(url, {
    ...options,
    signal: AbortSignal.timeout(30_000),
    redirect: 'error'
  });
  if (!response.ok) {
    const hint = response.status === 401 ? ' Check your credentials.'
      : response.status === 403 ? (label.startsWith('Spotify') ? ' Check API permissions and Spotify Premium.' : ' Check the gist token permissions.')
        : response.status === 429 ? ' Rate or quota limit reached.'
          : '';
    throw new Error(`${label}: HTTP ${response.status}.${hint}`);
  }
  return response.json();
}

async function getAccessToken(config, fetchImpl) {
  const basic = Buffer.from(`${config.SPOTIFY_CLIENT_ID}:${config.SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const data = await requestJson(fetchImpl, 'https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: config.SPOTIFY_REFRESH_TOKEN
    })
  }, 'Spotify token refresh (reauthorize if the refresh token has expired)');
  if (!data.access_token) throw new Error('Spotify did not return an access token.');
  if (data.refresh_token && data.refresh_token !== config.SPOTIFY_REFRESH_TOKEN) {
    console.warn('Spotify returned a new refresh token. Reauthorize locally and update the SPOTIFY_REFRESH_TOKEN secret.');
  }
  return data.access_token;
}

async function getTopItems(type, limit, token, fetchImpl) {
  const params = new URLSearchParams({ time_range: TIME_RANGE, limit: String(limit) });
  const data = await requestJson(fetchImpl, `https://api.spotify.com/v1/me/top/${type}?${params}`, {
    headers: { Authorization: `Bearer ${token}` }
  }, `Spotify top ${type}`);
  if (!Array.isArray(data.items)) throw new Error(`Spotify returned invalid top ${type} data.`);
  return data.items;
}

function getGistFile(files) {
  if (!files || typeof files !== 'object') throw new Error('GitHub returned invalid gist data.');
  if (Object.hasOwn(files, TITLE)) return TITLE;
  if (Object.hasOwn(files, INITIAL_FILE)) return INITIAL_FILE;
  throw new Error(`Gist must contain "${INITIAL_FILE}" (or the generated title "${TITLE}"). No file was changed.`);
}

async function updateGist(config, content, fetchImpl) {
  const url = `https://api.github.com/gists/${config.GIST_ID}`;
  const headers = {
    Authorization: `Bearer ${config.GH_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  const gist = await requestJson(fetchImpl, url, { headers }, 'Get gist');
  const filename = getGistFile(gist.files);
  const description = config.mode === 'artists'
    ? 'My top artists on Spotify · past ~4 weeks (— = no matching top track)'
    : 'Fuel for the next commit · Top Spotify tracks over the past ~4 weeks';
  if (filename === TITLE && gist.files[filename].content === content && gist.description === description) {
    console.log('Spotify box is already up to date.');
    return;
  }
  await requestJson(fetchImpl, url, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description,
      files: { [filename]: { ...(filename !== TITLE ? { filename: TITLE } : {}), content } }
    })
  }, 'Update gist');
  console.log('Spotify box updated.');
}

async function main(env = process.env, fetchImpl = fetch) {
  const config = requireConfig(env);
  const token = await getAccessToken(config, fetchImpl);
  const tracks = await getTopItems('tracks', config.mode === 'artists' ? 50 : MAX_ROWS, token, fetchImpl);
  const rows = config.mode === 'artists'
    ? artistRows(await getTopItems('artists', MAX_ROWS, token, fetchImpl), tracks)
    : trackRows(tracks);

  const content = formatRows(rows);
  if (!content) {
    console.log('No Spotify listening data yet. Keeping the existing gist.');
    return;
  }
  await updateGist(config, content, fetchImpl);
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Spotify box: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, formatRows, trackRows, artistRows, getGistFile, TITLE, INITIAL_FILE };
