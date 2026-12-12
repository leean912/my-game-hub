import type { Game, GameState, PopupKind } from '../game/game.ts';
import { fmtTime, speedMult } from '../game/game.ts';
import { LEVELS } from '../game/levels.ts';
import { BIKES, type BikeSpec } from '../vehicle/bikes.ts';
import { FINISH_S, KM_FINISH, LANDMARKS, START_PLAZA_S, realKm, sAtKm } from '../route/route.ts';

// Everything on screen that isn't the 3D world: the bike picker and level
// list, the riding HUD (score and combo, lives and balance, the route strip
// from Seremban to KL, the speedo, prompts for the stunt you can pull right
// now, points floating up), pause and the result card.

export interface HudActions {
  chooseBike(index: number): void;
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

export function bestScore(bike: string, level: number) {
  try { return Number(localStorage.getItem(`rr-best-${bike}-${level}`)) || 0; } catch { return 0; }
}
export function bestStars(bike: string, level: number) {
  try { return Number(localStorage.getItem(`rr-best-${bike}-${level}-stars`)) || 0; } catch { return 0; }
}

export type MenuScreen = 'bikes' | 'levels';

const SKY: Record<string, string> = { morning: '🌤 Morning', noon: '☀ Noon', storm: '⛈ Storm', night: '🌙 Night' };

export class Hud {
  private root: HTMLElement;
  private hud: HTMLElement;
  private bikesEl: HTMLElement;
  private levelsEl: HTMLElement;
  private pause: HTMLElement;
  private result: HTMLElement;
  private popups: HTMLElement;
  private scores: HTMLElement;
  private actions: HudActions;
  private lastCount = '';
  private state: GameState = 'menu';
  private lastMult = 1;
  private lastLives = 3;
  screen: MenuScreen = 'bikes';
  bike: BikeSpec = BIKES[0];

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
    root.insertAdjacentHTML('beforeend', TEMPLATE);
    this.hud = $(root, '#hud');
    this.bikesEl = $(root, '#bikes');
    this.levelsEl = $(root, '#levels');
    this.pause = $(root, '#pause');
    this.result = $(root, '#result');
    this.popups = $(root, '.popups');
    this.scores = $(root, '.scores');

    $(root, '#btn-resume').onclick = () => actions.resume();
    $(root, '#btn-restart').onclick = () => actions.retry();
    $(root, '#btn-pmenu').onclick = () => actions.menu();
    $(root, '#btn-retry').onclick = () => actions.retry();
    $(root, '#btn-next').onclick = () => actions.next();
    $(root, '#btn-rmenu').onclick = () => actions.menu();
    $(root, '#btn-back').onclick = () => this.showBikes();
    for (const b of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) {
      b.onclick = () => {
        const label = actions.toggleMute() ? '🔇 Sound off' : '🔊 Sound on';
        for (const o of root.querySelectorAll<HTMLButtonElement>('.btn-mute')) o.textContent = label;
      };
    }
    this.buildRouteStrip();
    this.renderBikes();
  }

  showBikes() {
    this.screen = 'bikes';
    this.renderBikes();
    this.refreshMenus();
  }

  showLevels(bike: BikeSpec) {
    this.bike = bike;
    this.screen = 'levels';
    this.renderLevels();
    this.refreshMenus();
  }

  setMuted(m: boolean) {
    for (const o of this.root.querySelectorAll<HTMLButtonElement>('.btn-mute')) o.textContent = m ? '🔇 Sound off' : '🔊 Sound on';
  }

  private refreshMenus() {
    const inMenu = this.state === 'menu';
    this.bikesEl.classList.toggle('hidden', !inMenu || this.screen !== 'bikes');
    this.levelsEl.classList.toggle('hidden', !inMenu || this.screen !== 'levels');
  }

  private renderBikes() {
    const list = $(this.bikesEl, '.bike-list');
    list.innerHTML = '';
    BIKES.forEach((b, i) => {
      const got = LEVELS.reduce((n, l) => n + bestStars(b.id, l.id), 0);
      const card = document.createElement('button');
      card.className = `bike-card bike-${b.id}`;
      card.innerHTML = `
        <div class="bc-num"><kbd>${i + 1}</kbd></div>
        <div class="bc-pic">${BIKE_ICON[b.id]}</div>
        <div class="bc-name">${b.name}</div>
        <div class="bc-blurb">${b.blurb}</div>
        <div class="bc-stats">
          <div><span>Speed</span><b>${pips(b.stats.speed)}</b></div>
          <div><span>Handling</span><b>${pips(b.stats.handling)}</b></div>
          <div><span>Balance</span><b>${pips(b.stats.balance)}</b></div>
        </div>
        <div class="bc-meta">Top ${b.tuckKmh > b.topKmh ? `${b.topKmh} (tuck ${b.tuckKmh})` : b.topKmh} km/h · speed points up to ×${b.speedCap}${b.shoutBonus > 1 ? ` · shouts ×${b.shoutBonus}` : ''}</div>
        <div class="bc-stars">${'★'.repeat(got)}${'☆'.repeat(LEVELS.length * 3 - got)}</div>`;
      card.onclick = () => this.actions.chooseBike(i);
      list.appendChild(card);
    });
  }

  private renderLevels() {
    const b = this.bike;
    $(this.levelsEl, '.chosen').innerHTML = `${BIKE_ICON[b.id]} <b>${b.name}</b>`;
    const list = $(this.levelsEl, '.levels');
    list.innerHTML = '';
    LEVELS.forEach((l, i) => {
      const card = document.createElement('button');
      card.className = l.id === 4 ? 'level-card nightmare' : 'level-card';
      const best = bestScore(b.id, l.id);
      const rain = l.rain === 'all' ? '🌧 rain all the way' : l.rain === 'zone' ? `🌦 rain KM ${l.rainKm[0]}–${l.rainKm[1]}` : 'dry';
      card.innerHTML = `
        <div class="lc-num">${l.id}</div>
        <div class="lc-body">
          <div class="lc-name">${l.name}</div>
          <div class="lc-sub">${l.subtitle}</div>
          <div class="lc-start">${SKY[l.timeOfDay]} · ${rain} · ${l.density >= 20 ? 'jammed' : l.density >= 12 ? 'busy' : 'normal'} traffic${l.roadWorks ? ` · ${l.roadWorks} road works` : ''}</div>
        </div>
        <div class="lc-stars"><span>${stars(bestStars(b.id, l.id))}</span><small>${best ? `best ${best.toLocaleString()}` : 'not played'}</small></div>`;
      card.onclick = () => this.actions.play(i);
      list.appendChild(card);
    });
  }

  /** The strip across the top: Seremban on the left, KL on the right, every landmark on it. */
  private buildRouteStrip() {
    const strip = $(this.hud, '.route-track');
    const frac = (s: number) => (s - START_PLAZA_S) / (FINISH_S - START_PLAZA_S);
    let lastLabel = -1;
    for (const l of LANDMARKS) {
      const f = frac(l.s);
      // Labels need room: skip one too close to the last, and the plazas at the ends (already labelled).
      const label = l.short && l.kind !== 'toll' && f - lastLabel > 0.08 ? l.short : '';
      if (label) lastLabel = f;
      const m = document.createElement('div');
      m.className = `rt-mark ${l.kind}`;
      m.style.left = `${f * 100}%`;
      m.innerHTML = `<i></i><span>${label}</span>`;
      strip.appendChild(m);
    }
  }

  showState(state: GameState, game: Game) {
    this.state = state;
    this.refreshMenus();
    this.pause.classList.toggle('hidden', state !== 'paused');
    this.result.classList.toggle('hidden', state !== 'result');
    this.hud.classList.toggle('hidden', state === 'menu');
    $(this.hud, '.lvl-name').textContent = `${game.bike.name} · ${game.level.id}. ${game.level.name}`;
    // Rain zone on the route strip.
    const rz = $(this.hud, '.rt-rain');
    const L = game.level;
    rz.classList.toggle('hidden', L.rain === 'none');
    const a = L.rain === 'all' ? START_PLAZA_S : sAtKm(L.rainKm[0]), b = L.rain === 'all' ? FINISH_S : sAtKm(L.rainKm[1]);
    rz.style.left = `${((a - START_PLAZA_S) / (FINISH_S - START_PLAZA_S)) * 100}%`;
    rz.style.width = `${((b - a) / (FINISH_S - START_PLAZA_S)) * 100}%`;
    if (state === 'menu') {
      if (this.screen === 'bikes') this.renderBikes();
      else this.renderLevels();
      this.popups.innerHTML = '';
      this.scores.innerHTML = '';
    }
    if (state === 'countdown') {
      this.lastMult = 1;
      this.lastLives = 3;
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
    $(this.result, '.r-stars').textContent = stars(r.stars);
    const rows = r.lines.map((l) => `<tr><td>${l.label}</td><td class="${l.value < 0 ? 'neg' : ''}">${l.value > 0 ? '+' : ''}${l.value.toLocaleString()}</td></tr>`).join('');
    $(this.result, '.r-lines').innerHTML = `${rows}<tr class="total"><td>Total</td><td>${r.total.toLocaleString()}</td></tr>`;
    $(this.result, '.r-facts').innerHTML = r.facts.map((f) => `<div><span>${f.label}</span><b>${f.value}</b></div>`).join('');
    $(this.result, '.r-claim').innerHTML = r.claim > 0
      ? `📄 Insurance claims from the other road users: <b>RM ${r.claim.toLocaleString()}</b>. Your premium has been adjusted.`
      : '📄 No insurance claims. Are you sure you\'re a rempit?';
    $(this.result, '.r-best').textContent = r.newBest ? '🏆 New best score for this bike and ride!' : `Best: ${r.best.toLocaleString()}`;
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

  /** Points scored: float up on the right. */
  score(points: number, label: string) {
    const el = document.createElement('div');
    el.className = `pts${points >= 400 ? ' big' : ''}`;
    el.innerHTML = `<b>+${points.toLocaleString()}</b> ${label}`;
    this.scores.prepend(el);
    while (this.scores.children.length > 6) this.scores.lastElementChild?.remove();
    setTimeout(() => el.classList.add('fade'), 1400);
    setTimeout(() => el.remove(), 1900);
  }

  update(game: Game, time: number, rearView = false) {
    if (game.state === 'menu') return;
    const h = this.hud;
    const p = game.player;
    $(h, '.rearview').classList.toggle('hidden', !rearView);
    $(h, '.score').textContent = Math.round(game.score).toLocaleString();
    // Combo.
    const c = game.combo;
    const combo = $(h, '.combo');
    combo.classList.toggle('on', c.mult > 1);
    $(h, '.combo-x').textContent = `×${c.mult % 1 ? c.mult.toFixed(1) : c.mult}`;
    $(h, '.combo-fill').style.width = `${c.mult > 1 ? (c.timer / 4.5) * 100 : 0}%`;
    if (c.mult > this.lastMult) {
      combo.classList.remove('bump');
      void combo.offsetWidth;
      combo.classList.add('bump');
    }
    this.lastMult = c.mult;
    // Lives and balance.
    const lives = $(h, '.lives');
    lives.innerHTML = [0, 1, 2].map((i) => `<span class="${i < game.lives ? 'on' : ''}">⛑</span>`).join('');
    if (game.lives < this.lastLives) {
      lives.classList.remove('lost');
      void lives.offsetWidth;
      lives.classList.add('lost');
    }
    this.lastLives = game.lives;
    const bal = Math.max(0, p.balance);
    const bf = $(h, '.bal-fill');
    bf.style.width = `${bal}%`;
    bf.classList.toggle('low', bal < 35);
    // Route strip.
    const frac = Math.max(0, Math.min(1, (p.s - START_PLAZA_S) / (FINISH_S - START_PLAZA_S)));
    $(h, '.rt-bike').style.left = `${frac * 100}%`;
    const km = realKm(p.s);
    $(h, '.rt-km').textContent = `KM ${Math.min(KM_FINISH, km).toFixed(1)}`;
    $(h, '.rt-left').textContent = `Sg Besi ${Math.max(0, KM_FINISH - km).toFixed(1)} km`;
    $(h, '.rt-time').textContent = fmtTime(game.elapsed);
    // Speedo.
    const kmh = Math.round(p.kmh);
    $(h, '.speed').textContent = String(kmh);
    const mult = Math.min(speedMult(kmh), game.bike.speedCap);
    const sm = $(h, '.spd-mult');
    sm.textContent = mult > 0 ? `pts ×${mult}` : 'too slow';
    sm.className = `spd-mult m${String(mult).replace('.', '_')}`;
    $(h, '.tuck').classList.toggle('on', p.tuckAmt > 0.5);
    $(h, '.tuck').classList.toggle('hidden', !p.hasTuck);
    // Prompts.
    const sp = $(h, '.split');
    sp.classList.toggle('hidden', !game.split.active);
    if (game.split.active) {
      $(sp, '.split-x').textContent = `×${game.split.mult}`;
      $(sp, '.split-l').textContent = game.split.label;
    }
    const sig = $(h, '.sig');
    const t = game.signalTarget;
    sig.classList.toggle('hidden', !t || game.state !== 'playing');
    if (t) $(sig, '.sig-side').textContent = t.signal > 0 ? '◀ from your left' : 'from your right ▶';
    const raging = game.traffic.ragingCount;
    const rg = $(h, '.rage');
    rg.classList.toggle('hidden', raging === 0 || game.state !== 'playing');
    if (raging) $(rg, '.rage-t').textContent = raging === 1 ? 'A driver is after you! Get 150 m clear' : `${raging} drivers are after you! Get 150 m clear`;
    $(h, '.wet').classList.toggle('hidden', game.rain < 0.3);
    void time;

    const cd = $(h, '.countdown');
    if (game.state === 'countdown') {
      const n = String(Math.max(1, Math.ceil(game.countdown)));
      if (n !== this.lastCount) {
        cd.textContent = n;
        cd.classList.remove('pop');
        void cd.offsetWidth;
        cd.classList.add('pop');
        this.lastCount = n;
      }
      cd.classList.remove('hidden');
    } else {
      cd.classList.add('hidden');
      this.lastCount = '';
    }
  }
}

/** Little side-on pictures of the three bikes (inline SVG, no image files). */
const BIKE_ICON: Record<string, string> = {
  kapcai: `<svg viewBox="0 0 120 64" class="bike-svg"><circle cx="24" cy="46" r="14" class="tyre"/><circle cx="96" cy="46" r="14" class="tyre"/><path d="M24 46 L52 30 L78 30 L96 46" class="frame"/><path d="M40 26 h30 l6 8 h-40z" fill="#1f6fd1"/><path d="M78 30 L88 12 h8" class="frame"/><path d="M20 40 q-8 -2 -14 4" class="pipe"/><circle cx="62" cy="10" r="7" fill="#eee"/><path d="M58 16 L52 30 L66 32 L76 22" class="rider"/></svg>`,
  scooter: `<svg viewBox="0 0 120 64" class="bike-svg"><circle cx="26" cy="50" r="10" class="tyre"/><circle cx="96" cy="50" r="10" class="tyre"/><path d="M14 40 q10 -14 40 -10 l14 0 q6 12 -4 18 h-50z" fill="#e6d6b8"/><path d="M80 48 L90 16 h8" class="frame"/><rect x="88" y="16" width="16" height="10" rx="2" fill="#b98a4a"/><circle cx="56" cy="8" r="7" fill="#d23a7a"/><path d="M54 14 L48 30 L64 30 L84 20" class="rider"/></svg>`,
  bigbike: `<svg viewBox="0 0 120 64" class="bike-svg"><circle cx="22" cy="46" r="15" class="tyre"/><circle cx="98" cy="46" r="15" class="tyre"/><path d="M30 30 L52 18 L86 18 L104 28 L92 40 L44 42z" fill="#c9182b"/><path d="M86 18 L98 46" class="frame"/><path d="M22 46 L44 40" class="frame"/><circle cx="62" cy="6" r="7" fill="#222"/><path d="M60 12 L50 22 L66 26 L84 16" class="rider"/></svg>`,
};

const TEMPLATE = `
<div id="hud" class="hidden">
  <div class="panel tl">
    <div class="lvl-name"></div>
    <div class="score">0</div>
    <div class="combo"><span class="combo-x">×1</span><div class="combo-bar"><div class="combo-fill"></div></div></div>
    <div class="row"><span class="lives"></span><div class="bar bal" title="Balance"><div class="bal-fill"></div></div></div>
  </div>
  <div class="route">
    <div class="rt-ends"><span>Seremban</span><span class="rt-time">0:00</span><span>KL</span></div>
    <div class="route-track"><div class="rt-rain hidden"></div><div class="rt-bike">🏍</div></div>
    <div class="rt-info"><span class="rt-km">KM 263.0</span><span class="rt-left"></span></div>
  </div>
  <div class="scores"></div>
  <div class="speedo">
    <span class="speed">0</span><small>km/h</small>
    <div class="spd-side"><span class="spd-mult">too slow</span><span class="tuck">SUPERMAN</span></div>
  </div>
  <div class="prompts">
    <div class="sig hidden">💡📯 <b>F + H</b> <span>Signalling into your lane, flash and honk!</span> <small class="sig-side"></small></div>
    <div class="split hidden"><b class="split-x">×1</b> LANE SPLITTING <span class="split-l"></span></div>
    <div class="rage hidden">😡 <span class="rage-t"></span></div>
    <div class="wet hidden">🌧 Wet road: less grip</div>
  </div>
  <div class="rearview hidden">◀ LOOKING BACK <small>R</small></div>
  <div class="popups"></div>
  <div class="countdown hidden"></div>
  <div class="keys">
    <b>W/S</b> gas · brake &nbsp; <b>A/D</b> lean &nbsp; <b>Shift</b> tuck &nbsp; <b>F</b> flash &nbsp; <b>H</b> horn &nbsp; <b>Q/E</b> kick left/right &nbsp; <b>Space</b> shout &nbsp; <b>C</b> camera &nbsp; <b>R</b> look back &nbsp; <b>Esc</b> pause
  </div>
</div>

<div id="bikes" class="overlay">
  <div class="menu-box">
    <div class="menu-top hub-only"><a class="ghost hub-link" href="../">← Malaysia Game Hub</a></div>
    <div class="logo"><span class="r-sign">R</span><div><h1>Rempit Run</h1><p class="tag">Seremban to KL, 47 km of highway, on two wheels and zero brain cells. Everything that scores points here would get you killed or arrested out there.</p></div></div>
    <h3>Pick your ride</h3>
    <div class="bike-list"></div>
    <div class="howto">
      <div><b>How to score</b> (the worse the manners, the better the points):</div>
      <ol>
        <li><b>Car signalling into your lane?</b> Flash it (<b>F</b>) and honk it (<b>H</b>) until it gives up. Both within 2 s: bonus.</li>
        <li><b>Lane splitting</b> between two vehicles. Tighter gap, more points. Next to a lorry: double.</li>
        <li><b>Side mirrors:</b> clip them off with your handlebar, or kick them (<b>Q/E</b> when you're level with the front doors).</li>
        <li><b>Shout</b> at people (<b>Space</b>). Some shout back. Some take it personally.</li>
        <li><b>Speed:</b> over 110 km/h ×1.5, 130 ×2, 160 ×3 (if your bike can).</li>
        <li><b>Kick</b> cars (<b>Q</b> left, <b>E</b> right). Lorries and buses: you'll bounce off.</li>
        <li><b>Don't fall off.</b> Knocks cost balance. 3 lives, then it's the emergency ward.</li>
      </ol>
      <div>Stunts in a row build a <b>combo</b> up to ×8. Annoy someone enough and they <b>rage</b>: get 150 m clear for +500. Under the flyovers in the rain, everyone is sheltering in the emergency lane: they'll have opinions.</div>
    </div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
      <span>Satire. Don't do any of this. · Route, km markers and interchanges based on the real Seremban–KL highway, compressed 5:1; curve drawn by hand · sounds synthesised</span>
    </div>
  </div>
</div>

<div id="levels" class="overlay hidden">
  <div class="menu-box">
    <div class="menu-top"><button id="btn-back" class="ghost">← Bikes <kbd>Esc</kbd></button> <span class="chosen"></span></div>
    <div class="logo"><span class="r-sign">R</span><div><h1>Rempit Run</h1><p class="tag">Plaza Tol Seremban → Plaza Tol Sungai Besi. Pick your ride out.</p></div></div>
    <div class="levels"></div>
    <div class="keys-inline"><b>W/S</b> throttle, brake · <b>A/D</b> lean across the lanes · <b>Shift</b> superman tuck (kapcai) · <b>F</b> flash · <b>H</b> horn (hold) · <b>Q/E</b> kick left/right · <b>Space</b> shout · <b>C</b> helmet cam · <b>R</b> look back (tap or hold) · <b>Esc</b> pause · <b>G</b> debug</div>
    <div class="menu-foot">
      <button class="btn-mute ghost">🔊 Sound on</button>
    </div>
  </div>
</div>

<div id="pause" class="overlay hidden">
  <div class="small-box">
    <h2>Paused</h2>
    <p class="tag">Stopped in the emergency lane to check your phone. Typical.</p>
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
    <div class="r-facts"></div>
    <div class="r-claim"></div>
    <div class="r-best"></div>
    <div class="r-buttons">
      <button id="btn-retry">Ride again <kbd>R</kbd></button>
      <button id="btn-next">Next ride <kbd>N</kbd></button>
      <button id="btn-rmenu" class="ghost">Menu <kbd>M</kbd></button>
    </div>
  </div>
</div>
`;
