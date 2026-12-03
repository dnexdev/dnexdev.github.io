// Cloudflare Worker behind the "listening to" box on the home page.
// Returns the track playing on Spotify right now, or the last one played, as small JSON.
// Secrets (wrangler secret put ...): SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN

const ALLOWED_ORIGINS = [/^https:\/\/dnex\.dev$/, /^https:\/\/dnexdev\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/];
const CACHE_MS = 30_000;

let accessToken = "";
let accessTokenExpires = 0;
let cached = null; // { at, body }

async function getAccessToken(env) {
  if (accessToken && Date.now() < accessTokenExpires) return accessToken;
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(env.SPOTIFY_CLIENT_ID + ":" + env.SPOTIFY_CLIENT_SECRET),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: env.SPOTIFY_REFRESH_TOKEN }),
  });
  if (!res.ok) {
    // invalid_client = wrong client id/secret; invalid_grant = bad or expired refresh token (6-month lifetime).
    const err = await res.json().catch(() => ({}));
    throw new Error("token refresh failed: " + res.status + " " + (err.error || "") + " " + (err.error_description || ""));
  }
  const data = await res.json();
  accessToken = data.access_token;
  accessTokenExpires = Date.now() + (data.expires_in - 60) * 1000;
  return accessToken;
}

async function spotify(env, path) {
  const res = await fetch("https://api.spotify.com/v1" + path, {
    headers: { Authorization: "Bearer " + (await getAccessToken(env)) },
  });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(path + " failed: " + res.status);
  return res.json();
}

function describe(track, playing, playedAt) {
  const images = (track.album && track.album.images) || [];
  // Spotify lists covers largest first; take the smallest one that is still sharp at 2x.
  const image = images.filter((i) => (i.width || 0) >= 100).pop() || images[images.length - 1];
  return {
    playing,
    title: track.name,
    artist: (track.artists || []).map((a) => a.name).join(", "),
    url: (track.external_urls && track.external_urls.spotify) || "",
    image: image ? image.url : "",
    played_at: playedAt,
  };
}

async function nowPlaying(env) {
  const current = await spotify(env, "/me/player/currently-playing");
  if (current && current.is_playing && current.item && current.currently_playing_type === "track") {
    return describe(current.item, true, null);
  }
  const recent = await spotify(env, "/me/player/recently-played?limit=1");
  const last = recent && recent.items && recent.items[0];
  return last ? describe(last.track, false, last.played_at) : { playing: false };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=30",
      Vary: "Origin",
    };
    if (ALLOWED_ORIGINS.some((re) => re.test(origin))) headers["Access-Control-Allow-Origin"] = origin;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET") return new Response("method not allowed", { status: 405, headers });

    try {
      if (!cached || Date.now() - cached.at > CACHE_MS) {
        cached = { at: Date.now(), body: JSON.stringify(await nowPlaying(env)) };
      }
      return new Response(cached.body, { headers });
    } catch (err) {
      console.error(err);
      return new Response(JSON.stringify({ error: "spotify unavailable" }), { status: 502, headers });
    }
  },
};
