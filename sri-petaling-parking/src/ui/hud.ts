import type { Game, GameState, PopupKind } from '../game/game.ts';
import { bestScore, bestStars, bestTime, fmtTime } from '../game/game.ts';
import { LEVELS } from '../game/levels.ts';
import { MAP_DEF } from '../world/mapData.ts';
import { MAPS, levelOn, type MapDef } from '../world/maps.ts';
import { Minimap, drawTown } from './minimap.ts';

export interface HudActions {
  /** Pick a map on the home screen: load it (if it isn't already) and show its levels. */
  chooseMap(id: string): void;
  play(levelIndex: number): void;
  retry(): void;
  next(): void;
  menu(): void;
  resume(): void;
  toggleMute(): boolean;
}

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;
const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

/** Which menu page shows while the game is in its 'menu' state. */
export type MenuScreen = 'home' | 'levels';

export class Hud {
  private root: HTMLElement;
  private hud: HTMLElement;
  private home: HTMLElement;
  private menu: HTMLElement;
  private loading: HTMLElement;
  private pause: HTMLElement;
  private result: HTMLElement;
  private popups: HTMLElement;
  private minimap: Minimap;
  private actions: HudActions;
  private lastCount = '';
  private state: GameState = 'menu';
  screen: MenuScreen = 'home';

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
    root.insertAdjacentHTML('beforeend', TEMPLATE);
    this.hud = $(root, '#hud');
    this.home = $(root, '#home');
    this.menu = $(root, '#menu');
    this.loading = $(root, '#loading');
    this.pause = $(root, '#pause');
    this.result = $(root, '#result');
    this.popups = $(root, '.popups');
    this.minimap = new Minimap(230, 200);
    $(root, '.map-slot').appendChild(this.minimap.canvas);

    $(root, '#btn-resume').onclick = () => actions.resume();
    $(root, '#btn-restart').onclick = () => actions.retry();
    $(root, '#btn-pmenu').onclick = () => actions.menu();
    $(root, '#btn-retry').onclick = () => actions.retry();
    $(root, '#btn-next').onclick = () => actions.next();
    $(root, '#btn-rmenu').onclick = () => actions.menu();
    $(root, '#btn-maps').onclick = () => this.showHome();
    for (const b of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) {
      b.onclick = () => {
        const label = actions.toggleMute() ? '🔇 Sound off' : '🔊 Sound on';
        for (const o of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) o.textContent = label;
      };
    }
    this.renderMaps();
  }

  /** The map picker (first thing you see). */
  showHome() {
    this.screen = 'home';
    this.renderMaps();
    this.refreshMenus();
    document.title = 'Parking Rush';
  }

  /** The current map's levels. */
  showLevels() {
    this.screen = 'levels';
    this.renderLevels();
    this.refreshMenus();
  }

  /** "Loading SS15…" over everything while a map is built (null hides it). */
  setLoading(text: string | null) {
    this.loading.classList.toggle('hidden', !text);
    if (text) $(this.loading, 'h2').textContent = text;
  }

  private refreshMenus() {
    const inMenu = this.state === 'menu';
    this.home.classList.toggle('hidden', !inMenu || this.screen !== 'home');
    this.menu.classList.toggle('hidden', !inMenu || this.screen !== 'levels');
  }

  private renderMaps() {
    const list = $(this.root, '.maps');
    list.innerHTML = '';
    MAPS.forEach((m, i) => {
      const card = document.createElement('button');
      card.className = 'map-card';
      const got = LEVELS.reduce((n, l) => n + bestStars(l.id, m), 0);
      const fastest = LEVELS.map((l) => bestTime(l.id, m)).filter((t) => t > 0);
      const b = m.data.bounds;
      const shops = m.pois.filter((p) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1).length;
      card.innerHTML = `
        <div class="mc-thumb"></div>
        <div class="mc-body">
          <div class="mc-name"><kbd>${i + 1}</kbd> ${m.name}</div>
          <div class="mc-place">📍 ${m.place}</div>
          <div class="mc-blurb">${m.blurb}</div>
          <div class="mc-meta">${m.data.bays.length.toLocaleString()} bays · ${shops} real shops and cafés · ${LEVELS.length} levels</div>
          <div class="mc-progress"><span>${'★'.repeat(got)}${'☆'.repeat(LEVELS.length * 3 - got)}</span><small>${fastest.length ? `fastest park ⏱ ${fmtTime(Math.min(...fastest))}` : 'not played yet'}</small></div>
        </div>`;
      $(card, '.mc-thumb').appendChild(mapThumb(m, 132));
      card.onclick = () => this.actions.chooseMap(m.id);
      list.appendChild(card);
    });
  }

  renderLevels() {
    $(this.menu, '.map-title').textContent = MAP_DEF.name;
    $(this.menu, '.map-place').textContent = MAP_DEF.place;
    $(this.menu, '.attrib-place').textContent = MAP_DEF.place;
    document.title = `${MAP_DEF.name} Parking Rush`;
    const list = $(this.root, '.levels');
    list.innerHTML = '';
    LEVELS.forEach((base, i) => {
      const l = levelOn(base, MAP_DEF);
      const card = document.createElement('button');
      card.className = l.id === 4 ? 'level-card nightmare' : 'level-card';
      const best = bestScore(l.id);
      const bt = bestTime(l.id);
      card.innerHTML = `
        <div class="lc-num">${l.id}</div>
        <div class="lc-body">
          <div class="lc-name">${l.name}</div>
          <div class="lc-sub">${l.subtitle}</div>
          <div class="lc-start">📍 Random start: ${MAP_DEF.starts.map((p) => p.name).join(' / ')}</div>
        </div>
        <div class="lc-stars"><span>${stars(bestStars(l.id))}</span><small>${bt ? `⏱ ${fmtTime(bt)} · ${best} pts` : 'not played'}</small></div>`;
      card.onclick = () => this.actions.play(i);
      list.appendChild(card);
    });
  }

  /** The map changed: redraw the minimap's town. */
  mapChanged() {
    this.minimap.drawStatic();
  }

  showState(state: GameState, game: Game) {
    this.state = state;
    this.refreshMenus();
    this.pause.classList.toggle('hidden', state !== 'paused');
    this.result.classList.toggle('hidden', state !== 'result');
    this.hud.classList.toggle('hidden', state === 'menu');
    $(this.hud, '.stress-row').classList.toggle('hidden', game.level.tailgaters === 0);
    $(this.hud, '.lvl-name').textContent = `${MAP_DEF.name} · Level ${game.level.id} · ${game.level.name}`;
    if (state === 'menu') {
      if (this.screen === 'home') this.renderMaps();
      else this.renderLevels();
      this.popups.innerHTML = '';
    }
    if (state === 'result' && game.result) this.renderResult(game);
  }

  private renderResult(game: Game) {
    const r = game.result!;
    const box = $(this.result, '.result-box');
    box.classList.toggle('win', r.win);
    box.classList.toggle('lose', !r.win);
    $(this.result, '.r-title').textContent = r.title;
    $(this.result, '.r-reason').textContent = r.reason;
    $(this.result, '.r-stars').textContent = r.win ? stars(r.stars) : '';
    const rows = r.lines.map((l) => `<tr><td>${l.label}</td><td class="${l.value < 0 ? 'neg' : ''}">${l.value > 0 ? '+' : ''}${l.value}</td></tr>`).join('');
    $(this.result, '.r-lines').innerHTML = r.win
      ? `${rows}<tr class="total"><td>Total</td><td>${r.total}</td></tr>`
      : '<tr><td colspan="2">No score this time. Press R to try again.</td></tr>';
    $(this.result, '.r-best').textContent = !r.win ? ''
      : r.newBestTime ? `🏆 New fastest park! ${fmtTime(r.time)}${r.newBest ? ' · new best score' : ''}`
      : `Best time ${fmtTime(r.bestTime)} · ${r.newBest ? '🏆 new best score!' : `best score ${r.best}`}`;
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

  update(game: Game, time: number, rearView = false) {
    if (game.state === 'menu') return;
    const h = this.hud;
    $(h, '.rearview').classList.toggle('hidden', !rearView);
    const t = game.elapsed;
    const timer = $(h, '.timer');
    timer.textContent = fmtTime(t);
    timer.classList.remove('low');
    $(h, '.free-n').textContent = String(game.freeCount);
    $(h, '.free-label').textContent = game.freeCount === 1 ? 'free bay' : 'free bays';
    $(h, '.scratches').textContent = String(game.stats.scratches);
    $(h, '.dmg-fill').style.width = `${game.stats.damage}%`;
    $(h, '.stress-fill').style.width = `${game.stats.stress}%`;
    const kmh = Math.round(game.player.speed() * 3.6);
    $(h, '.speed').textContent = String(kmh);
    $(h, '.gear').textContent = game.player.reversing ? 'R' : 'D';
    $(h, '.gear').classList.toggle('rev', game.player.reversing);
    const lit = Math.floor(time * 2.6) % 2 === 0;
    $(h, '.ind-l').classList.toggle('on', lit && game.player.signal === 'L');
    $(h, '.ind-r').classList.toggle('on', lit && game.player.signal === 'R');
    $(h, '.wrongway').classList.toggle('hidden', !game.wrongWay);

    const cd = $(h, '.countdown');
    if (game.state === 'countdown') {
      const n = String(Math.max(1, Math.ceil(game.countdown)));
      if (n !== this.lastCount) {
        cd.textContent = n;
        cd.classList.remove('pop');
        void cd.offsetWidth; // restart the CSS animation
        cd.classList.add('pop');
        this.lastCount = n;
      }
      cd.classList.remove('hidden');
    } else {
      cd.classList.add('hidden');
      this.lastCount = '';
    }

    // Compass arrow toward the nearest free bay, relative to the car's nose.
    const guide = $(h, '.guide');
    const nb = game.nearestFree;
    const p = game.player;
    const dist = nb ? Math.hypot(nb.x - p.x, nb.z - p.z) : 0;
    const showGuide = game.state === 'playing' && !!nb && !game.park.bay;
    guide.classList.toggle('hidden', !showGuide);
    if (showGuide && nb) {
      const rel = Math.atan2(nb.x - p.x, nb.z - p.z) - p.heading; // + = to the car's left
      $(guide, '.guide-arrow').style.transform = `rotate(${-rel * (180 / Math.PI) - 90}deg)`;
      $(guide, '.guide-d').textContent = `${Math.round(dist)} m`;
      guide.classList.toggle('close', dist < 12);
    }

    const ps = $(h, '.park-status');
    const show = game.state === 'playing' && !!game.park.bay;
    ps.classList.toggle('hidden', !show);
    if (show) {
      $(ps, '.ps-text').textContent = game.park.status;
      const frac = Math.min(1, game.park.hold / 1.0);
      $(ps, '.ps-ring').style.setProperty('--p', String(frac));
      ps.classList.toggle('ok', frac > 0);
    }
    this.minimap.draw(game, time);
  }
}

/** A small north-up picture of a map's play area, for its card. */
function mapThumb(m: MapDef, cssSize: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const b = m.data.bounds;
  const span = Math.max(b.x1 - b.x0, b.z1 - b.z0);
  const k = (cssSize * dpr) / span;
  const cv = document.createElement('canvas');
  cv.width = cv.height = Math.round(cssSize * dpr);
  cv.style.width = cv.style.height = `${cssSize}px`;
  // Centre the play area in the square.
  const view = { x0: (b.x0 + b.x1) / 2 - span / 2, x1: 0, z0: (b.z0 + b.z1) / 2 - span / 2, z1: 0 };
  drawTown(cv.getContext('2d')!, m.data, view, k, false);
  return cv;
}

const TEMPLATE = `
<div id="hud" class="hidden">
  <div class="panel tl">
    <div class="lvl-name"></div>
    <div class="row big"><span class="free-n">0</span> <span class="free-label">free bays</span></div>
    <div class="row"><span>Scratches</span><b class="scratches">0</b></div>
    <div class="row"><span>Damage</span><div class="bar"><div class="dmg-fill"></div></div></div>
    <div class="row stress-row"><span>Stress</span><div class="bar stress"><div class="stress-fill"></div></div></div>
  </div>
  <div class="timer">0:00.0</div>
  <div class="map-slot"></div>
  <div class="speedo"><span class="ind ind-l">◀</span><span class="speed">0</span><small>km/h</small><span class="gear">D</span><span class="ind ind-r">▶</span></div>
  <div class="guide hidden"><div class="guide-arrow">➤</div><div class="guide-text"><b class="guide-d">0 m</b><small>nearest free bay</small></div></div>
  <div class="wrongway hidden">⛔ ONE-WAY! Wrong direction</div>
  <div class="rearview hidden">◀ REAR VIEW <small>R</small></div>
  <div class="popups"></div>
  <div class="countdown hidden"></div>
  <div class="park-status hidden"><div class="ps-ring"></div><div class="ps-text"></div></div>
  <div class="keys">
    <b>W/S</b> gas · brake/reverse &nbsp; <b>A/D</b> steer &nbsp; <b>Space</b> handbrake &nbsp; <b>C</b> camera &nbsp; <b>R</b> rear view &nbsp; <b>Q/E</b> signal &nbsp; <b>H</b> horn (hold) &nbsp; <b>F</b> flash &nbsp; <b>Esc</b> pause
  </div>
</div>

<div id="home" class="overlay">
  <div class="menu-box">
    <div class="menu-top hub-only"><a class="ghost hub-link" href="../">← Malaysia Game Hub</a></div>
    <div class="logo"><span class="p-sign">P</span><div><h1>Parking Rush</h1><p class="tag">Real streets, real shops, hardly a free bay. Pick where you want to suffer today.</p></div></div>
    <div class="maps"></div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
      <span>Prototype · street layouts, one-way rules and real shop names from OpenStreetMap © OpenStreetMap contributors (ODbL) · other shop names and the look of the streets come from street photos © KartaView contributors (CC BY-SA 4.0) or are made up, as are the bays · vehicles, trees and street lights: <a href="https://polyfork.dev" target="_blank" rel="noopener">Polyfork</a> (CC BY 4.0) · voices: Kokoro TTS · other sounds synthesised</span>
    </div>
  </div>
</div>

<div id="menu" class="overlay hidden">
  <div class="menu-box">
    <div class="menu-top"><button id="btn-maps" class="ghost">← Maps <kbd>Esc</kbd></button></div>
    <div class="logo"><span class="p-sign">P</span><div><h1><span class="map-title"></span><br/>Parking Rush</h1><p class="tag"><span class="map-place"></span>. Beat the snatchers to a bay, squeeze past the double-parkers, ignore the tailgaters.</p></div></div>
    <div class="levels"></div>
    <div class="howto">
      <div><b>The clock counts up</b> from 0:00: park as fast as you can. Your fastest time on each level is saved.</div>
      <div><b>How to park:</b> get fully inside the white lines of a <span class="g">glowing green</span> bay, straighten up (within 10°), stop, and hold for 1 second. Reversing in earns a bonus. Some narrow streets only have <b>side parking</b> along the kerb: line up with the kerb (reversing in is easiest) for a parallel-parking bonus.</div>
      <div><b>Watch out:</b> many streets are <b>one-way</b>, just like the real ones (follow the arrows, or you'll meet traffic head-on). Free bays are rare, and <b>snatchers</b> race you for them: a car flashing its <span class="o">indicator</span> is about to take one (orange bays are targeted). When a bay is taken, another car soon pulls out somewhere: watch for reverse lights and chop it first!</div>
      <div><b>Pedestrians:</b> people stroll the five-foot ways and squeeze out between parked cars to cross to the shops opposite: brisk walkers, slow aunties and uncles, and phone-zombies who don't look. Bump one and it's <b>−100</b>. Honk (<b>H</b>) and they'll either say sorry and hurry, or stop right there and scold you.</div>
      <div><b>Flash your lights (F):</b> the friendly signal. Stopped, it means <i>go ahead</i>: people waiting at the kerb wave thanks and cross, and a car waiting to pull out of a bay goes right away (so you can take the spot). Moving, it means <i>coming through</i>: people make way and nobody stops to scold you, and wrong-way drivers get the hint. Drivers talk back in bubbles over their cars.</div>
      <div><b>Traffic jams:</b> every so often something blocks a lane near you: a <b>lorry unloading</b>, a <b>broken-down car</b> or a small <b>accident</b> (⚠ on the map), and a queue builds up behind it. Go round another way, or wait it out; honking at the blocker hurries it up a bit.</div>
      <div><b>Bay savers ("chop"):</b> sometimes someone is standing in a free bay saving it ("my car is on the way!"; <span class="y">yellow</span> on the map). You can't park there while they're in it. Honk (<b>H</b>): some move after a honk or two, stubborn ones hold out for ages, and some really are waiting for a friend, whose car comes up behind you and swings into the bay if you're not quicker. Shoo one off: +50.</div>
      <div><b>Motorbikes:</b> they filter through the traffic between the cars (down the middle of wide two-way roads, along either side of one-way streets), honk at you the moment your indicator goes on, park in the lane across the bay mouths, ride the wrong way like it's their right, and some go for the free bays too. A bike fits where you can't: don't let one beat you to the bay.</div>
      <div><b>Lawan arus:</b> cars and motorbikes driving the wrong way have <b>flashing headlights</b> (<span class="m">pink</span> on the map). Block a car head-on and honk (<b>H</b>) until it reverses out: +100. A motorbike you honk or flash at squeezes past along the very side if there's room. Leave it no room (turn your car across the road) and it makes a U-turn and rides off: +100.</div>
      <div class="keys-inline"><b>W/S</b> gas, brake/reverse · <b>A/D</b> steer · <b>Space</b> handbrake · <b>C</b> top-down camera · <b>R</b> rear view (tap to switch, hold to glance) · <b>Q/E</b> left/right signal · <b>H</b> horn (hold it to keep honking) · <b>F</b> flash headlights · <b>Esc</b> pause · <b>G</b> debug panel</div>
    </div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
      <span>Prototype · real street layout of <span class="attrib-place"></span> from OpenStreetMap: map data and real shop names © OpenStreetMap contributors (ODbL) · other shop names and the look of the streets come from street photos © KartaView contributors (CC BY-SA 4.0) or are made up, as are the bays · vehicles, trees and street lights: <a href="https://polyfork.dev" target="_blank" rel="noopener">Polyfork</a> (CC BY 4.0) · voices: Kokoro TTS · other sounds synthesised</span>
    </div>
  </div>
</div>

<div id="loading" class="overlay hidden"><h2>Loading…</h2></div>

<div id="pause" class="overlay hidden">
  <div class="small-box">
    <h2>Paused</h2>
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
    <table class="r-lines"></table>
    <div class="r-best"></div>
    <div class="r-buttons">
      <button id="btn-retry">Retry</button>
      <button id="btn-next">Next level <kbd>N</kbd></button>
      <button id="btn-rmenu" class="ghost">Menu <kbd>M</kbd></button>
    </div>
  </div>
</div>
`;
