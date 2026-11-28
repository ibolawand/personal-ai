import functools
import random
import re
import shutil
import subprocess
import time

import requests
import spotipy
from spotipy.oauth2 import SpotifyOAuth

DEVICE_WAIT_S = 15        # after opening the Spotify app, wait this long for it to show up as a device
RETRY_DELAY_S = 0.2       # brief pause before retrying a dropped Spotify connection once
TRANSIENT_ERRORS = (
    requests.exceptions.ConnectionError,
    requests.exceptions.Timeout,
    ConnectionResetError,
    BrokenPipeError,
    TimeoutError,
)


def _words(text):
    return re.sub(r"[^a-z0-9 ]+", " ", (text or "").lower()).split()


def _is_transient(exc: Exception) -> bool:
    if isinstance(exc, TRANSIENT_ERRORS):
        return True
    if isinstance(exc, spotipy.SpotifyException) and getattr(exc, "http_status", None) in (500, 502, 503, 504):
        return True
    return False


def friendly_errors(fn):
    """Spotify API & transient network errors -> retry once on connection resets/timeouts, then a sentence Aria can say."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        for attempt in range(2):
            try:
                return fn(*args, **kwargs)
            except Exception as e:
                if _is_transient(e) and attempt == 0:
                    if RETRY_DELAY_S > 0:
                        time.sleep(RETRY_DELAY_S)
                    continue
                if isinstance(e, spotipy.SpotifyException):
                    msg = f"{e.http_status} {getattr(e, 'reason', '')} {e.msg}".lower()
                    if e.http_status == 403 and "premium" in msg:
                        return "Spotify only lets apps control playback with a Premium account."
                    if e.http_status == 404 or "no active device" in msg:
                        return "Spotify isn't running on any device right now. Open Spotify and try again."
                    if e.http_status == 401:
                        return "My Spotify login expired. Restart me and log in to Spotify again."
                    return f"Spotify said no: {e.msg}"
                if _is_transient(e):
                    return "Spotify dropped the connection — try again in a moment."
                raise
    return wrapper


class SpotifyEngine:
    def __init__(self, client_id, client_secret, market=None):
        self.sp = spotipy.Spotify(auth_manager=SpotifyOAuth(
            client_id=client_id,
            client_secret=client_secret,
            redirect_uri="http://127.0.0.1:8888/callback",
            scope="user-modify-playback-state user-read-playback-state user-read-currently-playing playlist-read-private"
        ))

        # Resolve the market once at startup instead of never passing one.
        # Without this, search results can rank/include tracks that aren't
        # even available in your actual Spotify catalog, which is a common
        # cause of "wrong song" results.
        if market:
            self.market = market
        else:
            try:
                self.market = self.sp.current_user().get("country", "AT")
            except Exception:
                self.market = "AT"

    def _get_device_id(self, launch=True):
        """The active device, else any device. With none at all, start the Spotify app on this laptop
        and wait for it to appear (the old version just gave up with 'open Spotify first')."""
        devices = self.sp.devices().get("devices", [])
        if not devices and launch and shutil.which("spotify"):
            subprocess.Popen(["spotify"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            end = time.time() + DEVICE_WAIT_S
            while not devices and time.time() < end:
                time.sleep(1)
                devices = self.sp.devices().get("devices", [])
        if not devices:
            return None
        for d in devices:
            if d["is_active"]:
                return d["id"]
        computer = [d for d in devices if d.get("type") == "Computer"]
        return (computer or devices)[0]["id"]

    @friendly_errors
    def play(self):
        device_id = self._get_device_id()
        if device_id:
            self.sp.start_playback(device_id=device_id)

    @friendly_errors
    def pause(self):
        self.sp.pause_playback()

    @friendly_errors
    def skip(self):
        self.sp.next_track()

    @friendly_errors
    def previous(self):
        self.sp.previous_track()

    def find_track(self, query: str):
        """(track, how_sure) for 'no excuses', 'NF no excuses' or 'no excuses by NF'."""
        title, artist = query, None
        m = re.match(r"^(.*\S)\s+(?:by|from|von)\s+(.+)$", query.strip(), re.I)
        if m:
            title, artist = m.group(1), m.group(2)
        tracks = []
        if artist:
            tracks = self.sp.search(q=f"track:{title} artist:{artist}", limit=10, type="track",
                                    market=self.market)["tracks"]["items"]
        if not tracks:
            tracks = self.sp.search(q=query.replace(" by ", " "), limit=10, type="track",
                                    market=self.market)["tracks"]["items"]
        if not tracks:
            return None, 0.0
        return self._best_track_match(tracks, query)

    @friendly_errors
    def play_song(self, query: str):
        if not query or not query.strip():
            return "What do you want me to play?"
        track, sure = self.find_track(query)
        if not track or sure < 0.3:
            return f"I couldn't find '{query}' on Spotify."
        device_id = self._get_device_id()
        if not device_id:
            return "Spotify isn't running and I couldn't start it. Open Spotify and try again."
        self.sp.start_playback(device_id=device_id, uris=[track["uri"]])
        said = f"{track['name']} by {track['artists'][0]['name']}"
        if sure < 0.6:
            return f"I couldn't find exactly '{query}'. The closest was {said}, so that's playing."
        return f"Playing {said}."

    @friendly_errors
    def play_artist(self, artist: str):
        """Look up the actual artist entity and play their real top tracks,
        instead of fuzzy-matching the artist name against track metadata
        (which can surface covers, remixes, or unrelated tracks)."""
        artist = (artist or "").strip()
        if not artist:
            return "Which artist do you want me to play?"
        device_id = self._get_device_id()
        if not device_id:
            return "No Spotify devices found."

        artist_results = self.sp.search(q=artist, limit=5, type="artist", market=self.market)
        candidates = [c for c in (artist_results.get("artists") or {}).get("items") or [] if c]
        if not candidates:
            return f"Couldn't find an artist called '{artist}'"

        # Prefer an exact (case-insensitive) name match over the top search
        # hit, since search can rank a similarly-named artist first.
        exact = [c for c in candidates if c["name"].lower() == artist.lower()]
        best = exact[0] if exact else max(candidates, key=lambda c: c.get("popularity", 0))

        top_tracks = self.sp.artist_top_tracks(best["id"], country=self.market)
        tracks = top_tracks.get("tracks", [])
        if not tracks:
            return f"Couldn't find top tracks for '{best['name']}'"

        uris = [t["uri"] for t in tracks]
        self.sp.start_playback(device_id=device_id, uris=uris)
        return f"Playing tracks by {best['name']}"

    @friendly_errors
    def play_playlist(self, query: str):
        query = (query or "").strip()
        if not query:
            return "Which playlist do you want me to play?"
        device_id = self._get_device_id()
        if not device_id:
            return "No Spotify devices found."

        results = self.sp.search(q=query, limit=5, type="playlist", market=self.market)
        playlists = [p for p in (results.get("playlists") or {}).get("items") or [] if p]
        if not playlists:
            return f"Couldn't find playlist '{query}'"

        playlist = playlists[0]
        self.sp.start_playback(device_id=device_id, context_uri=playlist["uri"])
        return f"Playing playlist '{playlist['name']}'"

    @friendly_errors
    def play_genre(self, genre: str):
        """Play music from a genre. The old /recommendations endpoint is
        permanently gone for apps created after Nov 2024, so this stays
        with search — but scoped to market and biased toward well-known
        tracks in that genre rather than an unfiltered dump."""
        genre = (genre or "").strip()
        if not genre:
            return "What kind of music do you want me to play?"
        device_id = self._get_device_id()
        if not device_id:
            return "No Spotify devices found."

        results = self.sp.search(
            q=f'genre:"{genre.lower()}"', limit=30, type="track", market=self.market
        )
        tracks = [t for t in (results.get("tracks") or {}).get("items") or [] if t]

        if not tracks:
            return self.play_song(genre)

        # Bias toward more recognizable tracks instead of pure genre-tag noise.
        tracks.sort(key=lambda t: t.get("popularity", 0), reverse=True)
        top_tracks = tracks[:20]
        uris = [t["uri"] for t in top_tracks]
        random.shuffle(uris)
        self.sp.start_playback(device_id=device_id, uris=uris)
        return f"Playing {genre} music"

    @friendly_errors
    def now_playing(self):
        current = self.sp.current_playback()
        if not current or not current.get("is_playing"):
            return "Nothing is playing right now."
        track = current.get("item")
        if not track:
            return "Something is playing, but Spotify didn't give track details."
        artists = [a["name"] for a in track.get("artists") or [] if a.get("name")]
        return f"{track['name']} by {', '.join(artists)}" if artists else track["name"]

    @friendly_errors
    def set_volume(self, volume: int):
        volume = max(0, min(100, int(volume)))
        self.sp.volume(volume)
        return f"Volume set to {volume}%"

    # ---------- internals ----------

    @staticmethod
    def _best_track_match(tracks, query):
        """(track, how_sure 0..1). The track whose title + artists contain the most of the asked words wins;
        Spotify's own ranking and popularity only break ties. (It used to take the most popular result,
        so 'NF No Excuses' played 'DROP!' by Forrest Frank.)"""
        want = [w for w in _words(query) if w not in ("by", "the", "song", "from", "von")]
        best, best_key, best_cov = None, None, 0.0
        for rank, t in enumerate(tracks):
            title = _words(t["name"])
            artists = _words(" ".join(a["name"] for a in t["artists"]))
            have = set(title) | set(artists)
            cov = sum(w in have for w in want) / len(want) if want else 0.0
            title_in_query = bool(title) and all(w in want for w in title)       # "No Excuses" ⊂ "nf no excuses"
            remix = any(w in title for w in ("remix", "cover", "karaoke", "instrumental")) and \
                not any(w in want for w in ("remix", "cover", "karaoke", "instrumental"))
            key = (round(cov, 2), title_in_query, not remix, -rank, t.get("popularity", 0))
            if best_key is None or key > best_key:
                best, best_key, best_cov = t, key, cov
        return best, best_cov