(() => {
  "use strict";

  const DATA = window.PBM;
  if (!DATA) return;

  const validId = (id) => /^[A-Za-z0-9_-]{11}$/.test(String(id || ""));
  const withKind = (t, kind) => ({
    ...t,
    kind,
    alts: Array.isArray(t.alts) ? t.alts.filter(validId) : [],
  });
  const OFFICIAL = DATA.official.filter((t) => validId(t.id)).map((t) => withKind(t, "official"));
  const VAULT = DATA.vault.filter((t) => validId(t.id)).map((t) => withKind(t, "vault"));
  const ALL = [...OFFICIAL, ...VAULT];
  const byId = new Map(ALL.map((t) => [t.id, t]));

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const store = {
    get(key, fallback) {
      try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch { /* private mode */ }
    },
  };

  const el = {
    list: $("#list"),
    empty: $("#empty"),
    tabs: $$(".tab"),
    search: $("#search"),
    nowArt: $("#nowArt"),
    artPlaceholder: $("#artPlaceholder"),
    nowTitle: $("#nowTitle"),
    nowSrc: $("#nowSrc"),
    kindTag: $("#kindTag"),
    play: $("#play"),
    prev: $("#prev"),
    next: $("#next"),
    shuffle: $("#shuffle"),
    repeat: $("#repeat"),
    repeatOne: $("#repeatOne"),
    progress: $("#progress"),
    progressFill: $("#progressFill"),
    progressKnob: $("#progressKnob"),
    timeNow: $("#timeNow"),
    timeEnd: $("#timeEnd"),
    vol: $("#vol"),
    ytLink: $("#ytLink"),
    shuffleAll: $("#shuffleAll"),
  };

  const state = {
    filter: "all",
    query: "",
    queue: ALL.map((t) => t.id),
    current: null,
    playing: false,
    shuffle: false,
    repeat: "off",
    dragging: false,
    history: [],
    alts: [],
    playRequested: false,
    skipCount: 0,
    vol: Math.min(100, Math.max(0, Number(store.get("pbm:vol", "80")) || 0)),
  };

  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));

  const fmtTime = (seconds) => {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const fmtDur = (seconds) => (Number(seconds) > 0 ? fmtTime(seconds) : "--");

  const thumb = (id, big = false) =>
    `https://i.ytimg.com/vi/${id}/${big ? "maxresdefault" : "mqdefault"}.jpg`;

  const matches = (t) => {
    if (state.filter !== "all" && t.kind !== state.filter) return false;
    const q = state.query.trim().toLowerCase();
    if (!q) return true;
    return `${t.title} ${t.artists || ""}`.toLowerCase().includes(q);
  };

  const visible = () => ALL.filter(matches);

  const rowHtml = (t, index) => {
    const active = state.current === t.id;
    const sub = `${t.kind === "official" ? '<span class="star" aria-hidden="true">\u2605</span>' : ""}${esc(t.artists || "PlaqueBoyMax")}`;
    return `<li class="track${active ? " is-active" : ""}" data-id="${t.id}">
      <button class="track__hit" type="button" aria-label="Play ${esc(t.title)}"></button>
      <span class="idx"><span class="n">${String(index + 1).padStart(2, "0")}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></span>
      <span class="thumb"><img src="${thumb(t.id)}" alt="" loading="lazy" width="320" height="180"></span>
      <span class="meta">
        <span class="title">${esc(t.title)}</span>
        <span class="sub">${sub}</span>
      </span>
      <span class="dur">${fmtDur(t.dur)}</span>
    </li>`;
  };

  const render = () => {
    const rows = visible();
    state.queue = rows.map((t) => t.id);
    el.list.innerHTML = rows.map(rowHtml).join("");
    el.empty.hidden = rows.length > 0;
  };

  const syncRows = () => {
    $$(".track", el.list).forEach((row) => {
      row.classList.toggle("is-active", row.dataset.id === state.current);
    });
  };

  const syncNow = (t) => {
    if (!t) return;
    state.alts = Array.isArray(t.alts) ? [...t.alts] : [];

    el.nowTitle.textContent = t.title;
    el.nowSrc.textContent = t.artists || "PlaqueBoyMax";

    el.kindTag.textContent = t.kind === "official" ? "Official" : "Unreleased";
    el.kindTag.className = `tag ${t.kind === "official" ? "tag--official" : "tag--vault"}`;
    el.kindTag.hidden = false;

    el.artPlaceholder.hidden = true;
    el.nowArt.hidden = false;
    el.nowArt.alt = `${t.title} artwork`;
    el.nowArt.onerror = () => {
      if (el.nowArt.src.includes("maxresdefault")) {
        el.nowArt.src = thumb(t.id);
        return;
      }
      el.nowArt.hidden = true;
      el.artPlaceholder.hidden = false;
    };
    el.nowArt.src = thumb(t.id, true);

    el.ytLink.href = `https://www.youtube.com/watch?v=${t.id}`;
    document.title = `${t.title} | PlaqueBoyMax`;
    syncMediaSession(t);
  };

  const setPlayingUI = (on) => {
    state.playing = on;
    document.body.classList.toggle("is-playing", on);
    el.play.setAttribute("aria-label", on ? "Pause" : "Play");
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = on ? "playing" : "paused";
    }
  };

  let player = null;
  let ytReady = false;
  let pending = null;

  const bootYT = () => {
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.async = true;
    document.head.appendChild(tag);
  };

  window.onYouTubeIframeAPIReady = () => {
    const vars = {
      autoplay: 0,
      controls: 0,
      disablekb: 1,
      rel: 0,
      playsinline: 1,
    };

    player = new YT.Player("ytPlayer", {
      width: 320,
      height: 180,
      host: "https://www.youtube-nocookie.com",
      playerVars: vars,
      events: {
        onReady: () => {
          ytReady = true;
          player.setVolume(state.vol);
          if (pending) {
            const next = pending;
            pending = null;
            if (next.autoplay) player.loadVideoById(next.id);
            else player.cueVideoById(next.id);
          } else if (state.current) {
            player.cueVideoById(state.current);
          }
        },
        onStateChange: (ev) => {
          if (ev.data === YT.PlayerState.PLAYING) {
            state.skipCount = 0;
            setPlayingUI(true);
          } else if (ev.data === YT.PlayerState.PAUSED) {
            setPlayingUI(false);
          } else if (ev.data === YT.PlayerState.ENDED) {
            onEnded();
          }
        },
        onError: onYTError,
      },
    });
  };

  const currentDuration = () => {
    try {
      const d = player && player.getDuration ? player.getDuration() : 0;
      if (d > 0) return d;
    } catch { /* not ready */ }
    const t = byId.get(state.current);
    return t ? t.dur : 0;
  };

  const playById = (id, opts = {}) => {
    const t = byId.get(id);
    if (!t) return;

    if (state.current === id && !opts.force) {
      togglePlay();
      return;
    }
    if (state.current === id && opts.force) {
      if (ytReady) { player.seekTo(0, true); player.playVideo(); }
      setPlayingUI(true);
      return;
    }

    if (state.current) state.history.push(state.current);
    if (state.history.length > 100) state.history.shift();

    state.current = id;
    state.playRequested = true;
    syncNow(t);
    syncRows();
    setPlayingUI(true);
    store.set("pbm:last", id);
    try { history.replaceState(null, "", `#v=${id}`); } catch { /* file protocol */ }

    if (ytReady) player.loadVideoById(id);
    else pending = { id, autoplay: true };
  };

  const togglePlay = () => {
    state.playRequested = true;
    if (!state.current) {
      const q = state.queue.length ? state.queue : ALL.map((t) => t.id);
      if (q.length) playById(q[0]);
      return;
    }
    if (!ytReady) {
      pending = { id: state.current, autoplay: !state.playing };
      setPlayingUI(!state.playing);
      return;
    }
    if (state.playing) player.pauseVideo();
    else player.playVideo();
  };

  const queueIds = () => {
    if (!state.current) return state.queue.length ? state.queue : ALL.map((t) => t.id);
    if (state.queue.includes(state.current)) return state.queue;
    return ALL.map((t) => t.id);
  };

  const next = (auto = false) => {
    const q = queueIds();
    if (!q.length) return;

    if (state.shuffle) {
      if (q.length === 1) { playById(q[0], { force: true }); return; }
      let id = q[Math.floor(Math.random() * q.length)];
      while (id === state.current) id = q[Math.floor(Math.random() * q.length)];
      playById(id);
      return;
    }

    const index = q.indexOf(state.current);
    let target = index + 1;
    if (index === -1) target = 0;
    if (target >= q.length) {
      if (auto && state.repeat === "off") { setPlayingUI(false); return; }
      target = 0;
    }
    playById(q[target], { force: true });
  };

  const prev = () => {
    if (!state.current) return;
    try {
      if (ytReady && player.getCurrentTime() > 3) { player.seekTo(0, true); return; }
    } catch { /* not ready */ }

    if (state.history.length) {
      playById(state.history.pop(), { force: true });
      return;
    }
    const q = queueIds();
    const index = q.indexOf(state.current);
    const target = index <= 0 ? q.length - 1 : index - 1;
    playById(q[target], { force: true });
  };

  const onEnded = () => {
    if (state.repeat === "one") {
      try { player.seekTo(0, true); player.playVideo(); } catch { /* not ready */ }
      return;
    }
    next(true);
  };

  const onYTError = () => {
    if (!state.playRequested) return;
    if (state.alts.length) {
      const alt = state.alts.shift();
      try { player.loadVideoById(alt); return; } catch { /* fall through */ }
    }
    setPlayingUI(false);
    if (state.skipCount < 5) {
      state.skipCount += 1;
      next(true);
    }
  };

  const paintProgress = (ratio, duration) => {
    const pct = Math.min(1, Math.max(0, ratio)) * 100;
    el.progressFill.style.width = `${pct}%`;
    el.progressKnob.style.left = `${pct}%`;
    el.progress.setAttribute("aria-valuenow", String(Math.round(pct)));
    el.progress.setAttribute("aria-valuetext", `${fmtTime(ratio * duration)} of ${fmtTime(duration)}`);
    el.timeNow.textContent = fmtTime(ratio * duration);
  };

  const seekFromEvent = (event) => {
    const rect = el.progress.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  };

  const seekTo = (seconds) => {
    if (!ytReady) return;
    player.seekTo(Math.min(Math.max(0, seconds), currentDuration()), true);
  };

  el.progress.addEventListener("pointerdown", (event) => {
    if (!ytReady) return;
    state.dragging = true;
    try { el.progress.setPointerCapture(event.pointerId); } catch { /* noop */ }
    paintProgress(seekFromEvent(event), currentDuration());
  });

  el.progress.addEventListener("pointermove", (event) => {
    if (!state.dragging) return;
    paintProgress(seekFromEvent(event), currentDuration());
  });

  el.progress.addEventListener("pointerup", (event) => {
    if (!state.dragging) return;
    state.dragging = false;
    if (ytReady) player.seekTo(seekFromEvent(event) * currentDuration(), true);
  });

  el.progress.addEventListener("pointercancel", () => { state.dragging = false; });

  el.progress.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === "ArrowRight" ? 5 : -5;
    seekTo((player && player.getCurrentTime ? player.getCurrentTime() : 0) + delta);
  });

  const tick = () => {
    if (!ytReady || !player || typeof player.getCurrentTime !== "function") return;
    const duration = currentDuration();
    if (!duration) return;
    if (!state.dragging) paintProgress((player.getCurrentTime() || 0) / duration, duration);
    el.timeEnd.textContent = fmtTime(duration);
  };

  el.play.addEventListener("click", togglePlay);
  el.next.addEventListener("click", () => next(false));
  el.prev.addEventListener("click", prev);

  const shuffleIntoPlay = () => {
    state.shuffle = true;
    el.shuffle.setAttribute("aria-pressed", "true");
    const q = (state.queue.length ? state.queue : ALL.map((t) => t.id)).filter((id) => id !== state.current);
    const pick = q.length ? q[Math.floor(Math.random() * q.length)] : (state.queue[0] || ALL[0].id);
    playById(pick);
  };

  if (el.shuffleAll) el.shuffleAll.addEventListener("click", shuffleIntoPlay);

  el.shuffle.addEventListener("click", () => {
    state.shuffle = !state.shuffle;
    el.shuffle.setAttribute("aria-pressed", String(state.shuffle));
  });

  const cycleRepeat = () => {
    state.repeat = state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
    el.repeat.setAttribute("aria-pressed", String(state.repeat !== "off"));
    el.repeat.classList.toggle("is-one", state.repeat === "one");
    el.repeat.setAttribute("aria-label", `Repeat: ${state.repeat}`);
  };
  el.repeat.addEventListener("click", cycleRepeat);

  el.vol.value = String(state.vol);
  el.vol.addEventListener("input", () => {
    state.vol = Number(el.vol.value);
    if (ytReady) player.setVolume(state.vol);
    store.set("pbm:vol", String(state.vol));
  });

  let lastVolume = state.vol || 80;
  const toggleMute = () => {
    if (!ytReady) return;
    if (player.isMuted()) {
      player.unMute();
      player.setVolume(lastVolume);
      state.vol = lastVolume;
    } else {
      lastVolume = state.vol;
      player.mute();
    }
    el.vol.value = String(state.vol);
  };

  el.list.addEventListener("click", (event) => {
    const row = event.target.closest(".track");
    if (!row) return;
    playById(row.dataset.id);
  });

  el.tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      state.filter = tab.dataset.filter;
      el.tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      });
      render();
    });
  });

  el.search.addEventListener("input", () => {
    state.query = el.search.value;
    render();
  });

  const copyText = (text) => {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    field.remove();
    return ok;
  };

  $$(".copybtn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ok = copyText(btn.dataset.copy || "");
      btn.textContent = ok ? "Copied" : "Failed";
      btn.classList.toggle("is-copied", ok);
      clearTimeout(btn.copyTimer);
      btn.copyTimer = setTimeout(() => {
        btn.textContent = "Copy";
        btn.classList.remove("is-copied");
      }, 1600);
    });
  });

  const syncMediaSession = (t) => {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artists || "PlaqueBoyMax",
        album: "PlaqueBoyMax",
        artwork: [{ src: thumb(t.id, true), sizes: "1280x720", type: "image/jpeg" }],
      });
    } catch { /* unsupported */ }
  };

  if ("mediaSession" in navigator) {
    const handlers = {
      play: () => togglePlay(),
      pause: () => { if (ytReady) player.pauseVideo(); },
      previoustrack: prev,
      nexttrack: () => next(false),
      seekto: (details) => { if (ytReady && details.seekTime != null) player.seekTo(details.seekTime, true); },
    };
    Object.entries(handlers).forEach(([action, fn]) => {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported */ }
    });
  }

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

    if (event.key === "/" && !typing) {
      event.preventDefault();
      el.search.focus();
      return;
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

    switch (event.key.toLowerCase()) {
      case " ":
        event.preventDefault();
        togglePlay();
        break;
      case "j":
        prev();
        break;
      case "k":
        next(false);
        break;
      case "arrowright":
        event.preventDefault();
        seekTo((player && player.getCurrentTime ? player.getCurrentTime() : 0) + 5);
        break;
      case "arrowleft":
        event.preventDefault();
        seekTo((player && player.getCurrentTime ? player.getCurrentTime() : 0) - 5);
        break;
      case "arrowup":
        event.preventDefault();
        state.vol = Math.min(100, state.vol + 5);
        el.vol.value = String(state.vol);
        if (ytReady) player.setVolume(state.vol);
        store.set("pbm:vol", String(state.vol));
        break;
      case "arrowdown":
        event.preventDefault();
        state.vol = Math.max(0, state.vol - 5);
        el.vol.value = String(state.vol);
        if (ytReady) player.setVolume(state.vol);
        store.set("pbm:vol", String(state.vol));
        break;
      case "m":
        toggleMute();
        break;
      case "s":
        state.shuffle = !state.shuffle;
        el.shuffle.setAttribute("aria-pressed", String(state.shuffle));
        break;
      case "r":
        cycleRepeat();
        break;
      case "escape":
        el.search.blur();
        break;
      default:
        break;
    }
  });

  const setText = (sel, text) => { const node = $(sel); if (node) node.textContent = text; };
  setText("#tab-all", String(ALL.length));
  setText("#tab-official", String(OFFICIAL.length));
  setText("#tab-vault", String(VAULT.length));
  setText("#bannerCount", String(ALL.length));
  setText("#archiveCount", String(ALL.length));

  const fromHash = (location.hash.match(/v=([A-Za-z0-9_-]{6,})/) || [])[1];
  const fromStore = store.get("pbm:last", "");
  state.current = (fromHash && byId.has(fromHash)) ? fromHash
    : (fromStore && byId.has(fromStore)) ? fromStore
    : null;

  render();
  if (state.current) {
    syncNow(byId.get(state.current));
    syncRows();
  }

  bootYT();
  setInterval(tick, 500);
})();
