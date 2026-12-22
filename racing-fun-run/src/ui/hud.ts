import type { Game, GameState, PopupKind } from '../game/game.ts';
import { fmtTime, ordinal } from '../game/game.ts';
import { LEVELS, LEVELS_OF } from '../game/levels.ts';
import { VEHICLES, type VehicleSpec } from '../vehicle/vehicles.ts';
import { CORNERS, FINISH_S, LAP, LOOP, MAP_SOURCE, PLACES, START_S, UP, outlineOf } from '../route/route.ts';
import { MAP_ID, type MapId } from '../route/current.ts';
import { MAPS } from '../game/maps.ts';

// Everything on screen that isn't the 3D world: the map picker, the vehicle
// picker and the three races, the race HUD (your place, the clock, the order, a strip of the
// climb or the laps with everyone on it, a map of the road or circuit, the speedo and the
// altitude or the next corner), pause, and the results.

/** The words for the map being played. */
const MAP = MAPS.find((m) => m.id === MAP_ID)!;

export interface HudActions {
  chooseMap(index: number): void;
  chooseVehicle(index: number): void;
  play(levelIndex: number): void;
  retry(): void;
  next(): void;
  menu(): void;
  resume(): void;
  toggleMute(): boolean;
}

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;
const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);
const pips = (n: number) => '●'.repeat(n) + '○'.repeat(5 - n);
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

// Best times are kept per race (the race ids differ between maps). The keys keep the gfr- prefix from when the
// game was Genting Fun Run, so times saved before the rename carry over.
export function bestTime(v: string, level: string) {
  try { return Number(localStorage.getItem(`gfr-best-${v}-${level}`)) || 0; } catch { return 0; }
}
export function bestStars(v: string, level: string) {
  try { return Number(localStorage.getItem(`gfr-best-${v}-${level}-stars`)) || 0; } catch { return 0; }
}

export type MenuScreen = 'maps' | 'vehicles' | 'levels';

/** The heights along the whole race (round the circuit, lap after lap), for the strip's profile. */
function profileOf(finishS: number): [number, number][] {
  const out: [number, number][] = [];
  for (let s = START_S; s <= finishS; s += 50) out.push([(s - START_S) / (finishS - START_S), UP.y[UP.index(s)]]);
  return out;
}
const Y_ALL = profileOf(FINISH_S).map((p) => p[1]);
const Y_LO = Math.min(...Y_ALL) - 40, Y_HI = Math.max(...Y_ALL) + 20;
const profileY = (y: number) => 40 - ((y - Y_LO) / (Y_HI - Y_LO)) * 36;

export class Hud {
  private root: HTMLElement;
  private hud: HTMLElement;
  private mapsEl: HTMLElement;
  private vehiclesEl: HTMLElement;
  private levelsEl: HTMLElement;
  private pause: HTMLElement;
  private result: HTMLElement;
  private popups: HTMLElement;
  private actions: HudActions;
  private lastCount = '';
  private state: GameState = 'menu';
  private lastPlace = 0;
  private dots: HTMLElement[] = [];
  private rows: HTMLElement[] = [];
  private map: HTMLCanvasElement;
  private mapBase: HTMLCanvasElement | null = null;
  private mapFrame = 0;
  screen: MenuScreen = 'maps';
  vehicle: VehicleSpec = VEHICLES[0];

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
    root.insertAdjacentHTML('beforeend', TEMPLATE);
    this.hud = $(root, '#hud');
    this.mapsEl = $(root, '#maps');
    this.vehiclesEl = $(root, '#vehicles');
    this.levelsEl = $(root, '#levels');
    this.pause = $(root, '#pause');
    this.result = $(root, '#result');
    this.popups = $(root, '.popups');
    this.map = $(root, '.minimap');

    $(root, '#btn-resume').onclick = () => actions.resume();
    $(root, '#btn-restart').onclick = () => actions.retry();
    $(root, '#btn-pmenu').onclick = () => actions.menu();
    $(root, '#btn-retry').onclick = () => actions.retry();
    $(root, '#btn-next').onclick = () => actions.next();
    $(root, '#btn-rmenu').onclick = () => actions.menu();
    $(root, '#btn-back').onclick = () => this.showVehicles();
    $(root, '#btn-maps').onclick = () => this.showMaps();
    for (const b of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) {
      b.onclick = () => {
        const label = actions.toggleMute() ? '🔇 Sound off' : '🔊 Sound on';
        for (const o of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) o.textContent = label;
      };
    }
    for (const el of root.querySelectorAll('.map-source')) el.textContent = MAP_SOURCE;
    this.fillWords();
    this.buildStrip(FINISH_S, 1);
    this.renderMaps();
  }

  /** The words that change with the map. */
  private fillWords() {
    $(this.vehiclesEl, '.chosen b').textContent = MAP.name;
    $(this.vehiclesEl, '.tag').textContent = MAP.tagline;
    $(this.vehiclesEl, '.howto').innerHTML = MAP.howto.map(([head, text]) => `<div><b>${head}</b> ${text}</div>`).join('');
    $(this.levelsEl, '.tag').textContent = MAP.racesTagline;
    $(this.pause, '.tag').textContent = MAP.pause;
    $(this.hud, '.st-from').textContent = LOOP ? 'Start' : 'Genting Sempah';
    $(this.hud, '.st-to').textContent = LOOP ? '🏁' : 'Resorts World';
    $(this.hud, '.lap-row').classList.toggle('hidden', !LOOP);
    if (LOOP) { this.map.width = 190; this.map.height = 150; this.map.style.width = '164px'; this.map.style.height = '130px'; }
  }

  showMaps() {
    this.screen = 'maps';
    this.renderMaps();
    this.refreshMenus();
  }

  showVehicles() {
    this.screen = 'vehicles';
    this.renderVehicles();
    this.refreshMenus();
  }

  showLevels(v: VehicleSpec) {
    this.vehicle = v;
    this.screen = 'levels';
    this.renderLevels();
    this.refreshMenus();
  }

  setMuted(m: boolean) {
    for (const o of this.root.querySelectorAll<HTMLButtonElement>('.btn-mute')) o.textContent = m ? '🔇 Sound off' : '🔊 Sound on';
  }

  private refreshMenus() {
    const inMenu = this.state === 'menu';
    this.mapsEl.classList.toggle('hidden', !inMenu || this.screen !== 'maps');
    this.vehiclesEl.classList.toggle('hidden', !inMenu || this.screen !== 'vehicles');
    this.levelsEl.classList.toggle('hidden', !inMenu || this.screen !== 'levels');
  }

  private renderMaps() {
    const list = $(this.mapsEl, '.maps');
    list.innerHTML = '';
    MAPS.forEach((m, i) => {
      const card = document.createElement('button');
      card.className = m.ready ? 'map-card' : 'map-card soon';
      if (m.ready) {
        const levels = LEVELS_OF[m.id];
        const got = VEHICLES.reduce((n, v) => n + levels.reduce((k, l) => k + bestStars(v.id, l.id), 0), 0);
        const all = VEHICLES.length * levels.length * 3;
        const best = VEHICLES.map((v) => bestTime(v.id, levels[0].id)).filter((t) => t > 0);
        card.innerHTML = `
          <div class="mc-thumb"></div>
          <div class="mc-body">
            <div class="mc-name"><kbd>${i + 1}</kbd> ${m.name}</div>
            <div class="mc-place">📍 ${m.route}</div>
            <div class="mc-blurb">${m.blurb}</div>
            <div class="mc-meta">${m.facts.join(' · ')}</div>
            <div class="mc-progress"><span>${got}/${all} ★</span><small>${best.length ? `best ${levels[0].name} ⏱ ${fmtTime(Math.min(...best), true)}` : 'not raced yet'}</small></div>
          </div>`;
        $(card, '.mc-thumb').appendChild(routeThumb(132, m.id));
        card.onclick = () => this.actions.chooseMap(i);
      } else {
        card.disabled = true;
        card.innerHTML = `
          <div class="mc-thumb"><div class="mc-mystery">?</div></div>
          <div class="mc-body">
            <div class="mc-name">${m.name} <span class="soon-badge">Coming soon</span></div>
            <div class="mc-place">📍 ${m.route}</div>
            <div class="mc-blurb">${m.blurb}</div>
          </div>`;
      }
      list.appendChild(card);
    });
  }

  private renderVehicles() {
    const list = $(this.vehiclesEl, '.bike-list');
    list.innerHTML = '';
    VEHICLES.forEach((v, i) => {
      const got = LEVELS.reduce((n, l) => n + bestStars(v.id, l.id), 0);
      const card = document.createElement('button');
      card.className = `bike-card bike-${v.id}`;
      card.innerHTML = `
        <div class="bc-num"><kbd>${i + 1}</kbd></div>
        <div class="bc-pic">${ICON[v.id]}</div>
        <div class="bc-name">${v.name}</div>
        <div class="bc-blurb">${LOOP ? v.circuitBlurb : v.blurb}</div>
        <div class="bc-stats">
          <div><span>Speed</span><b>${pips(v.stats.speed)}</b></div>
          <div><span>Handling</span><b>${pips(v.stats.handling)}</b></div>
          <div><span>Toughness</span><b>${pips(v.stats.toughness)}</b></div>
        </div>
        <div class="bc-meta">Top ${v.topKmh} km/h · 7 rivals on the same ${v.kind === 'bike' ? 'bikes' : 'cars'}</div>
        <div class="bc-stars">${'★'.repeat(got)}${'☆'.repeat(LEVELS.length * 3 - got)}</div>`;
      card.onclick = () => this.actions.chooseVehicle(i);
      list.appendChild(card);
    });
  }

  private renderLevels() {
    const v = this.vehicle;
    $(this.levelsEl, '.chosen').innerHTML = `${ICON[v.id]} <b>${v.name}</b>`;
    const list = $(this.levelsEl, '.levels');
    list.innerHTML = '';
    LEVELS.forEach((l, i) => {
      const card = document.createElement('button');
      card.className = l.fog ? 'level-card nightmare' : 'level-card';
      const best = bestTime(v.id, l.id);
      const sky = l.storm ? '⛈ thunderstorm, lights on' : l.fog ? '🌫 thick mist, lights on' : l.rainChance > 0 ? '⛅ day, showers about' : '☀ day';
      const traffic = l.density >= 18 ? 'packed' : l.density >= 12 ? 'busy' : 'light';
      const what = LOOP ? `${l.laps} laps · no traffic` : `${traffic} traffic · lane hoggers · sports cars racing through`;
      if (l.storm) card.className = 'level-card nightmare';
      card.innerHTML = `
        <div class="lc-num">${i + 1}</div>
        <div class="lc-body">
          <div class="lc-name">${l.name} <small>${l.subtitle}</small></div>
          <div class="lc-sub">${l.blurb}</div>
          <div class="lc-start">${sky} · ${what}</div>
        </div>
        <div class="lc-stars"><span>${stars(bestStars(v.id, l.id))}</span><small>${best ? `best ${fmtTime(best, true)}` : 'not raced'}</small></div>`;
      card.onclick = () => this.actions.play(i);
      list.appendChild(card);
    });
  }

  /** The strip across the top: the climb (or the laps) from start to finish, with everyone on it. */
  private buildStrip(finishS: number, laps: number) {
    const svg = $(this.hud, '.climb');
    const pts = profileOf(finishS).map(([f, y]) => `${(f * 400).toFixed(1)},${profileY(y).toFixed(1)}`).join(' ');
    svg.innerHTML = `<polygon points="0,42 ${pts} 400,42" class="cl-fill"/><polyline points="${pts}" class="cl-line"/>`;
    const track = $(this.hud, '.strip-track');
    for (const m of track.querySelectorAll('.st-mark')) m.remove();
    const marks = LOOP
      ? Array.from({ length: laps - 1 }, (_, i) => ({ f: (i + 1) / laps, short: `Lap ${i + 2}` }))
      : PLACES.slice(1, -1).map((pl) => ({ f: (pl.s - START_S) / (finishS - START_S), short: pl.short }));
    for (const pl of marks) {
      const m = document.createElement('div');
      m.className = 'st-mark';
      m.style.left = `${pl.f * 100}%`;
      m.innerHTML = `<span>${pl.short}</span>`;
      track.appendChild(m);
    }
  }

  showState(state: GameState, game: Game) {
    this.state = state;
    this.refreshMenus();
    this.pause.classList.toggle('hidden', state !== 'paused');
    this.result.classList.toggle('hidden', state !== 'result');
    this.hud.classList.toggle('hidden', state === 'menu');
    $(this.hud, '.lvl-name').textContent = `${game.spec.name} · ${game.level.name}`;
    $(this.hud, '.keys').innerHTML = '<b>W/S</b> gas · brake &nbsp; <b>A/D</b> steer &nbsp; <b>Space</b>/<b>Shift</b> (hold) drift &nbsp; <b>F</b> flash &nbsp; <b>H</b> horn &nbsp; <b>T</b> shout &nbsp; <b>C</b> camera &nbsp; <b>R</b> look back &nbsp; <b>Esc</b> pause';
    if (state === 'menu') {
      if (this.screen === 'maps') this.renderMaps();
      else if (this.screen === 'vehicles') this.renderVehicles();
      else this.renderLevels();
      this.popups.innerHTML = '';
    }
    if (state === 'countdown') {
      this.lastPlace = 0;
      this.buildStrip(game.finishS, game.laps);
      this.buildRacers(game);
    }
    if (state === 'result' && game.result) this.renderResult(game);
  }

  /** Dots on the strip and rows in the standings, one per racer. */
  private buildRacers(game: Game) {
    const track = $(this.hud, '.strip-track');
    for (const d of this.dots) d.remove();
    this.dots = game.racers.map((r) => {
      const d = document.createElement('i');
      d.className = r === game.player ? 'st-dot you' : 'st-dot';
      d.style.background = hex(r.color);
      track.appendChild(d);
      return d;
    });
    const list = $(this.hud, '.standings');
    list.innerHTML = '';
    this.rows = game.racers.map(() => {
      const row = document.createElement('div');
      row.className = 'sd-row';
      list.appendChild(row);
      return row;
    });
  }

  private renderResult(game: Game) {
    const r = game.result!;
    const box = $(this.result, '.result-box');
    box.classList.toggle('win', r.place <= 3);
    box.classList.toggle('lose', r.place > 3);
    $(this.result, '.r-title').textContent = r.title;
    $(this.result, '.r-reason').textContent = r.reason;
    $(this.result, '.r-stars').textContent = stars(r.stars);
    const lead = r.standings[0].time;
    $(this.result, '.r-lines').innerHTML = r.standings.map((s, i) => `
      <tr class="${s.you ? 'you' : ''}"><td>${i + 1}.</td><td><i class="sw" style="background:${hex(s.color)}"></i>${s.you ? '<b>You</b>' : s.name}</td>
      <td>${i === 0 ? fmtTime(s.time, true) : `+${(s.time - lead).toFixed(1)} s`}${s.finished ? '' : ' <small>(est.)</small>'}</td></tr>`).join('');
    $(this.result, '.r-facts').innerHTML = r.facts.map((f) => `<div><span>${f.label}</span><b>${f.value}</b></div>`).join('');
    $(this.result, '.r-best').textContent = r.newBest ? '🏆 New best time for this race!' : `Best: ${fmtTime(r.best, true)}`;
    $(this.result, '#btn-next').classList.toggle('hidden', game.levelIndex >= LEVELS.length - 1);
  }

  popup(text: string, kind: PopupKind, big = false) {
    const el = document.createElement('div');
    el.className = `popup ${kind}${big ? ' big' : ''}`;
    el.textContent = text;
    this.popups.prepend(el);
    while (this.popups.children.length > 4) this.popups.lastElementChild?.remove();
    setTimeout(() => el.classList.add('fade'), big ? 1800 : 1500);
    setTimeout(() => el.remove(), big ? 2300 : 2000);
  }

  update(game: Game, rearView = false) {
    if (game.state === 'menu') return;
    const h = this.hud;
    const p = game.player;
    $(h, '.rearview').classList.toggle('hidden', !rearView);
    // Place and clock.
    const pl = $(h, '.place');
    pl.innerHTML = `${p.place}<small>/${game.racers.length}</small>`;
    if (this.lastPlace && p.place !== this.lastPlace) {
      pl.classList.remove('bump', 'up', 'down');
      void pl.offsetWidth;
      pl.classList.add('bump', p.place < this.lastPlace ? 'up' : 'down');
    }
    this.lastPlace = p.place;
    $(h, '.clock').textContent = fmtTime(game.elapsed, true);
    // Standings, with gaps to you in metres.
    const order = game.standings();
    order.forEach((r, i) => {
      const row = this.rows[i];
      if (!row) return;
      const you = r === p;
      const gap = Math.round(r.s - p.s);
      const g = r.finishT >= 0 ? (p.finishT >= 0 && !you ? `${r.finishT < p.finishT ? '-' : '+'}${Math.abs(r.finishT - p.finishT).toFixed(1)}s` : '🏁') : you ? '' : `${gap > 0 ? '+' : ''}${gap} m`;
      row.className = `sd-row${you ? ' you' : ''}${r.state === 'down' ? ' down' : ''}`;
      row.innerHTML = `<span>${i + 1}</span><i style="background:${hex(r.color)}"></i><b>${you ? 'You' : r.name}</b><em>${r.state === 'down' ? '💥' : g}</em>`;
    });
    // The strip.
    game.racers.forEach((r, i) => {
      const d = this.dots[i];
      if (!d) return;
      const f = Math.max(0, Math.min(1, (r.s - START_S) / game.raceLen));
      d.style.left = `${f * 100}%`;
      d.style.top = `${(profileY(UP.y[UP.index(r.s)]) / 42) * 100}%`;
    });
    const left = Math.max(0, (game.finishS - p.s) / 1000);
    $(h, '.st-left').textContent = p.finishT >= 0 ? 'Finished!' : LOOP ? `${left.toFixed(1)} km to go` : `${left.toFixed(1)} km to the top`;
    // Speed, height (or the next corner), balance.
    $(h, '.speed').textContent = String(Math.round(p.kmh));
    if (LOOP) this.showLap(game);
    else {
      const y = UP.y[UP.index(p.s)];
      $(h, '.alt').textContent = `${Math.round(y).toLocaleString('en-MY')} m`;
      const grade = UP.g[UP.index(p.s)] * 100;
      $(h, '.grade').textContent = `${grade >= 0 ? '▲' : '▼'} ${Math.abs(grade).toFixed(0)}%`;
    }
    const mode = $(h, '.mode');
    mode.textContent = 'DRIFT';
    mode.classList.toggle('on', p.drifting);
    const bal = $(h, '.bal');
    bal.classList.toggle('hidden', !p.isBike);
    const bf = $(h, '.bal-fill');
    bf.style.width = `${Math.max(0, p.balance)}%`;
    bf.classList.toggle('low', p.balance < 35);
    // Prompts.
    const sig = $(h, '.sig');
    const t = game.signalTarget;
    sig.classList.toggle('hidden', !t || game.state !== 'playing');
    if (t) $(sig, '.sig-side').textContent = t.signal > 0 ? '◀ from your left' : 'from your right ▶';
    const raging = game.traffic.ragingCount;
    const rg = $(h, '.rage');
    rg.classList.toggle('hidden', raging === 0 || game.state !== 'playing');
    if (raging) $(rg, '.rage-t').textContent = raging === 1 ? 'A driver is after you! Get 150 m clear' : `${raging} drivers are after you! Get 150 m clear`;
    $(h, '.wet').classList.toggle('hidden', game.rain < 0.3);
    $(h, '.misty').classList.toggle('hidden', game.fog < 0.8);
    this.drawMap(game);

    const cd = $(h, '.countdown');
    if (game.state === 'countdown') {
      const n = game.countdown > 3 ? '' : String(Math.max(1, Math.ceil(game.countdown)));
      if (n !== this.lastCount) {
        cd.textContent = n;
        cd.classList.remove('pop');
        void cd.offsetWidth;
        if (n) cd.classList.add('pop');
        this.lastCount = n;
      }
      cd.classList.toggle('hidden', !n);
    } else {
      cd.classList.add('hidden');
      this.lastCount = '';
    }
    void ordinal;
  }

  /** Round the circuit: your lap and its time, your best, and the next corner coming. */
  private showLap(game: Game) {
    const h = this.hud, p = game.player;
    $(h, '.lap-no').textContent = `LAP ${game.lap}/${game.laps}`;
    $(h, '.lap-times').textContent = `${fmtTime(p.finishT >= 0 ? game.lastLap : game.lapTime, true)}${game.bestLap ? ` · best ${fmtTime(game.bestLap, true)}` : ''}`;
    const round = ((p.s - START_S) % LAP + LAP) % LAP;
    let next = CORNERS[0], gap = LAP;
    for (const c of CORNERS) {
      const d = (c.s - round + LAP + 30) % LAP - 30;
      if (d < gap) { gap = d; next = c; }
    }
    $(h, '.alt').textContent = `T${next.n}`;
    $(h, '.grade').textContent = gap > 25 ? `${Math.round(gap / 10) * 10} m` : '';
  }

  /** The road from above (north up), with everyone on it. */
  private drawMap(game: Game) {
    if (++this.mapFrame % 3) return;
    const cv = this.map;
    const W = cv.width, H = cv.height;
    // The race road from start to finish; the circuit, once round.
    const i0 = LOOP ? 0 : Math.round(START_S / UP.ds), i1 = LOOP ? UP.n - 1 : Math.round(FINISH_S / UP.ds);
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = i0; i <= i1; i += 10) {
      minX = Math.min(minX, UP.x[i]); maxX = Math.max(maxX, UP.x[i]); minZ = Math.min(minZ, UP.z[i]); maxZ = Math.max(maxZ, UP.z[i]);
    }
    const sc = Math.min((W - 16) / (maxX - minX), (H - 16) / (maxZ - minZ));
    const ox = (W - (maxX - minX) * sc) / 2, oz = (H - (maxZ - minZ) * sc) / 2;
    const px = (x: number) => ox + (x - minX) * sc, pz = (z: number) => oz + (z - minZ) * sc;
    if (!this.mapBase) {
      const b = document.createElement('canvas');
      b.width = W; b.height = H;
      const g = b.getContext('2d')!;
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(255,255,255,0.55)';
      g.lineWidth = 2.5;
      g.beginPath();
      for (let i = i0; i <= i1; i += 3) {
        if (i === i0) g.moveTo(px(UP.x[i]), pz(UP.z[i])); else g.lineTo(px(UP.x[i]), pz(UP.z[i]));
      }
      if (LOOP) g.closePath();
      g.stroke();
      const flag = (s: number, c: string) => { const i = UP.index(s); g.fillStyle = c; g.fillRect(px(UP.x[i]) - 3, pz(UP.z[i]) - 3, 6, 6); };
      flag(START_S, '#ffffff');
      if (!LOOP) flag(FINISH_S, '#ffd23f');
      this.mapBase = b;
    }
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    g.drawImage(this.mapBase, 0, 0);
    for (const r of [...game.racers].reverse()) {
      const i = UP.index(r.s);
      const you = r === game.player;
      g.fillStyle = hex(r.color);
      g.strokeStyle = you ? '#fff' : '#000';
      g.lineWidth = you ? 2 : 1;
      g.beginPath();
      g.arc(px(UP.x[i]), pz(UP.z[i]), you ? 5 : 3.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }
}

/** A map's card picture: its road from above (north up), start in white, finish in yellow (a circuit: both at once). */
function routeThumb(cssSize: number, map: MapId) {
  const road3 = outlineOf(map);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(cssSize * dpr);
  const cv = document.createElement('canvas');
  cv.width = cv.height = W;
  cv.style.width = cv.style.height = `${cssSize}px`;
  const i0 = 0, i1 = road3.x.length - 1;
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let i = i0; i <= i1; i++) {
    minX = Math.min(minX, road3.x[i]); maxX = Math.max(maxX, road3.x[i]); minZ = Math.min(minZ, road3.z[i]); maxZ = Math.max(maxZ, road3.z[i]);
  }
  const pad = 14 * dpr;
  const sc = Math.min((W - pad * 2) / (maxX - minX), (W - pad * 2) / (maxZ - minZ));
  const ox = (W - (maxX - minX) * sc) / 2, oz = (W - (maxZ - minZ) * sc) / 2;
  const px = (i: number) => ox + (road3.x[i] - minX) * sc, pz = (i: number) => oz + (road3.z[i] - minZ) * sc;
  const g = cv.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, W);
  bg.addColorStop(0, '#24402c');
  bg.addColorStop(1, '#152219');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, W);
  g.lineJoin = g.lineCap = 'round';
  const road = (width: number, colour: string) => {
    g.strokeStyle = colour;
    g.lineWidth = width * dpr;
    g.beginPath();
    for (let i = i0; i <= i1; i += 2) if (i === i0) g.moveTo(px(i), pz(i)); else g.lineTo(px(i), pz(i));
    if (road3.loop) g.closePath();
    g.stroke();
  };
  road(5, 'rgba(0,0,0,0.45)');
  road(2.5, '#f4f4f0');
  const flag = (i: number, colour: string) => {
    g.fillStyle = colour;
    g.strokeStyle = '#000';
    g.lineWidth = dpr;
    g.beginPath();
    g.arc(px(i), pz(i), 4.5 * dpr, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  };
  flag(i0, '#ffffff');
  if (!road3.loop) flag(i1, '#ffd23f');
  return cv;
}

/** Little side-on pictures (inline SVG, no image files). */
const ICON: Record<string, string> = {
  bigbike: `<svg viewBox="0 0 120 64" class="bike-svg"><circle cx="22" cy="46" r="15" class="tyre"/><circle cx="98" cy="46" r="15" class="tyre"/><path d="M30 30 L52 18 L86 18 L104 28 L92 40 L44 42z" fill="#c9182b"/><path d="M86 18 L98 46" class="frame"/><path d="M22 46 L44 40" class="frame"/><circle cx="62" cy="6" r="7" fill="#222"/><path d="M60 12 L50 22 L66 26 L84 16" class="rider"/></svg>`,
  sports: `<svg viewBox="0 0 120 64" class="bike-svg"><path d="M6 44 L10 34 L34 30 L50 20 L80 20 L96 30 L114 34 L116 44 Z" fill="#f2c400"/><path d="M52 22 L78 22 L90 30 L46 30 Z" fill="#1b2430"/><path d="M8 30 h12 v4 h-12z" fill="#222"/><circle cx="30" cy="46" r="10" class="tyre"/><circle cx="92" cy="46" r="10" class="tyre"/></svg>`,
};

const TEMPLATE = `
<div id="hud" class="hidden">
  <div class="panel tl">
    <div class="lvl-name"></div>
    <div class="place-row"><div class="place">8<small>/8</small></div><div class="clock">0:00.0</div></div>
    <div class="lap-row hidden"><b class="lap-no">LAP 1/1</b><span class="lap-times"></span></div>
    <div class="bar bal" title="Balance"><div class="bal-fill"></div></div>
  </div>
  <div class="strip">
    <div class="strip-track"><svg class="climb" viewBox="0 0 400 42" preserveAspectRatio="none"></svg></div>
    <div class="st-info"><span class="st-from"></span><span class="st-left"></span><span class="st-to"></span></div>
  </div>
  <div class="panel tr">
    <div class="standings"></div>
    <canvas class="minimap" width="150" height="200"></canvas>
  </div>
  <div class="speedo">
    <span class="speed">0</span><small>km/h</small>
    <div class="spd-side"><span class="alt">0 m</span><span class="grade"></span><span class="mode">DRIFT</span></div>
  </div>
  <div class="prompts">
    <div class="sig hidden">💡📯 <b>F + H</b> <span>Signalling into your lane, flash and honk!</span> <small class="sig-side"></small></div>
    <div class="rage hidden">😡 <span class="rage-t"></span></div>
    <div class="wet hidden">🌧 Wet road: less grip</div>
    <div class="misty hidden">🌫 Thick mist: you won't see the bend until you're in it</div>
  </div>
  <div class="rearview hidden">◀ LOOKING BACK <small>R</small></div>
  <div class="popups"></div>
  <div class="countdown hidden"></div>
  <div class="keys"></div>
</div>

<div id="maps" class="overlay">
  <div class="menu-box">
    <div class="menu-top hub-only"><a class="ghost hub-link" href="../">← Malaysia Game Hub</a></div>
    <div class="logo"><span class="r-sign">RFR</span><div><h1>Racing Fun Run</h1><p class="tag">Eight of you, on a real Malaysian road or circuit. Big bike or sports car, first to the finish wins. Satire: illegal racing kills. Don't.</p></div></div>
    <h3>Pick your map</h3>
    <div class="maps"></div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
      <span>Satire. Don't do any of this. · <span class="map-source"></span> · vehicle models by Polyfork (CC BY 4.0) · sounds synthesised</span>
    </div>
  </div>
</div>

<div id="vehicles" class="overlay hidden">
  <div class="menu-box">
    <div class="menu-top"><button id="btn-maps" class="ghost">← Maps <kbd>Esc</kbd></button> <span class="chosen">📍 <b></b></span></div>
    <div class="logo"><span class="r-sign">RFR</span><div><h1>Racing Fun Run</h1><p class="tag"></p></div></div>
    <h3>Pick your ride (the seven rivals get the same)</h3>
    <div class="bike-list"></div>
    <div class="howto"></div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
      <span>Satire. Don't do any of this. · <span class="map-source"></span> · vehicle and scenery models by Polyfork (CC BY 4.0) · sounds synthesised</span>
    </div>
  </div>
</div>

<div id="levels" class="overlay hidden">
  <div class="menu-box">
    <div class="menu-top"><button id="btn-back" class="ghost">← Rides <kbd>Esc</kbd></button> <span class="chosen"></span></div>
    <div class="logo"><span class="r-sign">RFR</span><div><h1>Racing Fun Run</h1><p class="tag"></p></div></div>
    <div class="levels"></div>
    <div class="keys-inline"><b>W/S</b> throttle, brake · <b>A/D</b> steer (nothing steers for you) · <b>Space</b> or <b>Shift</b> (hold) drift: the back steps out and you turn much tighter, but lose speed · <b>F</b> flash · <b>H</b> horn (hold) · <b>T</b> shout · <b>C</b> camera · <b>R</b> look back (tap or hold) · <b>Esc</b> pause · <b>G</b> debug</div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
    </div>
  </div>
</div>

<div id="pause" class="overlay hidden">
  <div class="small-box">
    <h2>Paused</h2>
    <p class="tag"></p>
    <button id="btn-resume">Resume <kbd>Esc</kbd></button>
    <button id="btn-restart" class="ghost">Restart</button>
    <button id="btn-pmenu" class="ghost">Menu <kbd>M</kbd></button>
  </div>
</div>

<div id="result" class="overlay hidden">
  <div class="small-box result-box">
    <h2 class="r-title"></h2>
    <div class="r-reason"></div>
    <div class="r-stars"></div>
    <table class="r-lines standings-table"></table>
    <div class="r-facts"></div>
    <div class="r-best"></div>
    <div class="r-buttons">
      <button id="btn-retry">Race again <kbd>R</kbd></button>
      <button id="btn-next">Next race <kbd>N</kbd></button>
      <button id="btn-rmenu" class="ghost">Menu <kbd>M</kbd></button>
    </div>
  </div>
</div>
`;
