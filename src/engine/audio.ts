// 芯片音效（WebAudio 合成，无任何音频文件）。Node/无 AudioContext 环境自动静音。

export type SfxName =
  | 'jump' | 'shoot' | 'shoot_heavy' | 'hit_brick' | 'break_brick' | 'bump'
  | 'coin' | 'powerup' | 'powerup_big' | 'stomp' | 'kick' | 'hurt' | 'die'
  | 'item_spawn' | 'flag' | 'clear' | 'oneup' | 'fire_enemy' | 'boom' | 'checkpoint'
  | 'start' | 'select' | 'pause' | 'weapon' | 'shell_hit';

interface Note { f: number; d: number; t?: number; wave?: OscillatorType; v?: number; }

export class AudioSys {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicTimer: number | any = null;
  private musicName: string | null = null;
  muted = false;
  sfxEnabled = true;

  /** 必须在用户手势后调用一次（浏览器自动播放策略） */
  unlock(): void {
    if (this.ac) { this.ac.resume?.().catch(() => {}); return; }
    const AC = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!AC) return;
    try {
      this.ac = new AC();
      this.master = this.ac!.createGain(); this.master.gain.value = 0.6; this.master.connect(this.ac!.destination);
      this.sfxGain = this.ac!.createGain(); this.sfxGain.gain.value = 0.9; this.sfxGain.connect(this.master);
      this.musicGain = this.ac!.createGain(); this.musicGain.gain.value = 0.55; this.musicGain.connect(this.master);
    } catch { this.ac = null; }
  }

  get ready(): boolean { return !!this.ac; }

  private blip(freq: number, dur: number, when = 0, wave: OscillatorType = 'square', vol = 0.18, dest = this.sfxGain): void {
    if (!this.ac || !dest || this.muted) return;
    try {
      const t0 = this.ac.currentTime + when;
      const osc = this.ac.createOscillator();
      const g = this.ac.createGain();
      osc.type = wave; osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(g); g.connect(dest);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    } catch { /* ignore */ }
  }

  private slide(f0: number, f1: number, dur: number, wave: OscillatorType = 'square', vol = 0.18, when = 0): void {
    if (!this.ac || !this.sfxGain || this.muted) return;
    try {
      const t0 = this.ac.currentTime + when;
      const osc = this.ac.createOscillator(); const g = this.ac.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(g); g.connect(this.sfxGain);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    } catch { /* ignore */ }
  }

  private noise(dur: number, vol = 0.2, when = 0): void {
    if (!this.ac || !this.sfxGain || this.muted) return;
    try {
      const n = Math.floor(this.ac.sampleRate * dur);
      const buf = this.ac.createBuffer(1, Math.max(1, n), this.ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const src = this.ac.createBufferSource(); src.buffer = buf;
      const g = this.ac.createGain(); g.gain.value = vol;
      const flt = this.ac.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = 1800;
      src.connect(flt); flt.connect(g); g.connect(this.sfxGain);
      src.start(this.ac.currentTime + when);
    } catch { /* ignore */ }
  }

  play(name: SfxName): void {
    if (!this.sfxEnabled) return;
    switch (name) {
      case 'jump': this.slide(330, 780, 0.16, 'square', 0.16); break;
      case 'shoot': this.slide(1200, 500, 0.06, 'square', 0.12); break;
      case 'shoot_heavy': this.slide(700, 180, 0.12, 'sawtooth', 0.14); break;
      case 'hit_brick': this.noise(0.06, 0.12); this.blip(220, 0.05, 0, 'square', 0.1); break;
      case 'break_brick': this.noise(0.16, 0.28); this.blip(160, 0.08, 0, 'triangle', 0.16); break;
      case 'bump': this.blip(120, 0.07, 0, 'square', 0.14); break;
      case 'coin': this.blip(988, 0.06, 0, 'square', 0.14); this.blip(1319, 0.22, 0.06, 'square', 0.14); break;
      case 'powerup': [392, 523, 659, 784, 1047].forEach((f, i) => this.blip(f, 0.08, i * 0.055, 'square', 0.14)); break;
      case 'powerup_big': [262, 330, 392, 523, 659, 784].forEach((f, i) => this.blip(f, 0.09, i * 0.06, 'square', 0.15)); break;
      case 'stomp': this.slide(520, 160, 0.1, 'square', 0.16); break;
      case 'kick': this.slide(260, 720, 0.09, 'square', 0.15); break;
      case 'hurt': this.slide(400, 110, 0.28, 'sawtooth', 0.2); break;
      case 'die': [523, 392, 330, 262, 196, 131].forEach((f, i) => this.blip(f, 0.14, i * 0.12, 'square', 0.16)); break;
      case 'item_spawn': this.slide(300, 900, 0.2, 'square', 0.12); break;
      case 'flag': this.slide(900, 300, 0.45, 'square', 0.13); break;
      case 'clear': [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.blip(f, 0.16, i * 0.13, 'square', 0.15)); break;
      case 'oneup': [659, 784, 1047, 1319].forEach((f, i) => this.blip(f, 0.1, i * 0.08, 'square', 0.14)); break;
      case 'fire_enemy': this.slide(900, 400, 0.08, 'sawtooth', 0.1); break;
      case 'boom': this.noise(0.3, 0.32); this.slide(200, 50, 0.25, 'triangle', 0.16); break;
      case 'checkpoint': [784, 988, 1175].forEach((f, i) => this.blip(f, 0.1, i * 0.08, 'triangle', 0.16)); break;
      case 'start': [523, 659, 784].forEach((f, i) => this.blip(f, 0.1, i * 0.09, 'square', 0.15)); break;
      case 'select': this.blip(660, 0.07, 0, 'square', 0.14); break;
      case 'pause': this.blip(440, 0.08, 0, 'triangle', 0.14); break;
      case 'weapon': [659, 880, 1319].forEach((f, i) => this.blip(f, 0.08, i * 0.06, 'square', 0.14)); break;
      case 'shell_hit': this.blip(196, 0.06, 0, 'square', 0.14); break;
    }
  }

  // ---------------- 原创芯片 BGM（循环序列，非任何原作旋律） ----------------
  // 每个条目 = 半音数（0 = C4 的 261.63Hz），null 为休止
  static TUNES: Record<string, { bpm: number; lead: (number | null)[]; bass: (number | null)[] }> = {
    // 地上主题：明快大调
    overworld: {
      bpm: 150,
      lead: [7, null, 12, 7, 9, 7, 4, null, 5, null, 9, 5, 7, 5, 2, null,
             4, 4, 7, 4, 5, 4, 0, null, 2, 4, 5, 7, 9, null, 7, null,
             12, null, 14, 12, 9, null, 12, 9, 7, null, 5, 7, 4, null, 2, null,
             0, 2, 4, 5, 7, null, 9, 7, 5, 4, 2, null, 0, null, null, null],
      bass: [-12, null, -12, null, -19, null, -12, null, -17, null, -17, null, -24, null, -17, null,
             -21, null, -21, null, -14, null, -21, null, -19, null, -19, null, -12, null, -19, null,
             -12, null, -12, null, -19, null, -12, null, -17, null, -17, null, -14, null, -17, null,
             -19, null, -19, null, -14, null, -19, null, -12, null, -12, null, -12, null, null, null],
    },
    // 魂斗罗式紧张主题（战斗 BGM）
    battle: {
      bpm: 168,
      lead: [9, 9, 12, 9, 14, 12, 9, 7, 9, null, 7, 4, 7, 4, 2, null,
             5, 5, 7, 5, 9, 7, 5, 4, 2, null, 4, 2, 0, 2, 4, null,
             9, 9, 12, 9, 14, 16, 14, 12, 9, null, 12, 9, 7, 9, 12, null,
             14, 12, 9, 7, 5, 4, 2, 4, 5, 7, 9, null, 0, null, null, null],
      bass: [-12, -12, -12, -12, -12, -12, -12, -12, -19, -19, -19, -19, -17, -17, -17, -17,
             -14, -14, -14, -14, -14, -14, -14, -14, -12, -12, -12, -12, -12, -12, -12, -12,
             -12, -12, -12, -12, -12, -12, -12, -12, -19, -19, -19, -19, -17, -17, -17, -17,
             -14, -14, -14, -14, -12, -12, -12, -12, -19, -19, -12, -12, -12, -12, -12, -12],
    },
    // 过关小号角
    clear: {
      bpm: 140,
      lead: [0, 4, 7, 12, 12, 12, 11, 12, null, 7, null, 12, null, null, null, null],
      bass: [-12, null, -12, null, -12, null, -12, null, -19, null, -19, null, -12, null, null, null],
    },
  };

  static freq(semi: number): number { return 261.63 * Math.pow(2, semi / 12); }

  playMusic(name: 'overworld' | 'battle' | 'clear' | string): void {
    if (!this.ac || this.muted) { this.musicName = name; return; }
    if (this.musicName === name) return;
    this.stopMusic();
    this.musicName = name;
    const tune = AudioSys.TUNES[name];
    if (!tune || !this.musicGain) return;
    let step = 0;
    const total = tune.lead.length;
    const stepMs = (60000 / tune.bpm) / 2; // 八分音符
    let timer: any = null;
    const tick = () => {
      if (this.musicName !== name || !this.ac) return;
      const l = tune.lead[step % total], b = tune.bass[step % tune.bass.length];
      const t = stepMs / 1000;
      if (l !== null) {
        // 主旋律：方波 + 轻微颤音
        this.blip(AudioSys.freq(l + 12), t * 0.85, 0, 'square', 0.085, this.musicGain);
        this.blip(AudioSys.freq(l + 24), t * 0.5, 0, 'square', 0.025, this.musicGain);
      }
      if (b !== null) this.blip(AudioSys.freq(b + 12), t * 0.9, 0, 'triangle', 0.16, this.musicGain);
      if (step % 2 === 0) this.blip(70, 0.03, 0, 'square', 0.05, this.musicGain);
      step++;
      if (name === 'clear' && step >= total) { this.musicName = null; return; }
      timer = setTimeout(tick, stepMs);
      this.musicTimer = timer;
    };
    tick();
  }

  stopMusic(): void {
    this.musicName = null;
    if (this.musicTimer) { clearTimeout(this.musicTimer); this.musicTimer = null; }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.6;
    return this.muted;
  }
}
