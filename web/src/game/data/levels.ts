// Erzeugt die feste Hindernis-Karte für alle vier Level. Der Algorithmus läuft
// deterministisch (fester Seed pro Level) beim Modul-Import einmal durch — jeder
// Spieler bekommt exakt dieselbe Karte. Für jedes neu platzierte Hindernis wird
// anhand der Timing-Formeln aus physics.ts geprüft, ob die Aktion des vorherigen
// Hindernisses (Sprung/Hecht + Landen) rechtzeitig abgeschlossen ist, bevor die
// nächste Aktion beginnen muss — inklusive Reaktionszeit-Puffer. Ist eine zufällig
// gewürfelte Lücke zu knapp, wird sie automatisch vergrößert, bis die Kette
// tatsächlich überlebbar ist.

import {
  crossingTime,
  earliestRequirement,
  HECHT_COOLDOWN,
  HECHT_SKIP_TIME,
  OBSTACLE_WIDTH,
  PORTAL_WIDTH,
  REACTION_TIME,
  SCROLL_SPEED,
  timingFor,
  type ObstacleKind,
  type Timing,
} from './physics'
import {generatePlatforms, type Platform} from './platforms'

export const LEVEL_DURATION = 60 // Sekunden = genau 1 Minute pro Level (260px/s * 60s Weltstrecke)
const SAFETY_END_MARGIN = 6 // letzte Sekunden jedes Levels bleiben hindernisfrei ("Auslauf" vor dem Checkpoint)
const START_DELAY = 3 // ruhige Anlaufzeit zu Levelbeginn
// Ein Lowbeam ist nur per Hecht passierbar, und der Hecht braucht HECHT_COOLDOWN Sekunden Ausdauer-
// Ladezeit. Der Hecht spult die Welt außerdem um HECHT_SKIP_TIME vor, daher kommt das nächste
// Hindernis entsprechend früher an. Plus Puffer, damit die Leiste nicht auf die Millisekunde voll sein muss.
const MIN_LOWBEAM_GAP = HECHT_COOLDOWN + HECHT_SKIP_TIME + 0.3

export type SpawnKind = ObstacleKind | 'portal'

export interface LevelEvent {
  kind: SpawnKind
  /** Ankunftszeit am Spieler, in Sekunden seit Levelbeginn. */
  t0: number
  width: number
  timing: Timing
  /** Wie knapp die Eingabe zur vorherigen Aktion getimt ist (0 = maximal knapp). */
  slack: number
}

export interface LevelDef {
  index: number
  /** Länge in Sekunden. */
  duration: number
  name: string
  difficulty: 'Leicht' | 'Mittel' | 'Schwer' | 'Sehr schwer'
  background: number
  events: LevelEvent[]
  /** Zwischen-Checkpoints, in Sekunden seit Levelbeginn (aufsteigend). */
  checkpoints: number[]
  /** Zeitpunkte, zu denen ein Vogel Gauß erreicht (aufsteigend). */
  birds: number[]
  /** Nur im Zimmer-Level: Standflächen über der Lava. Ohne Eintrag hat das Level normalen Boden. */
  platforms?: Platform[]
}

/** Wunschzeitpunkte der Zwischen-Checkpoints in Sekunden — hier verschieben, ergänzen oder entfernen. */
const CHECKPOINT_TARGETS = [20, 40]
/** Die Schnell-Version hat nur ein Drittel der Länge und einen Checkpoint in der Mitte. */
export const QUICK_DURATION = LEVEL_DURATION / 3
const QUICK_CHECKPOINT_TARGETS = [QUICK_DURATION / 2]
/** So weit darf ein Checkpoint von seinem Wunschzeitpunkt abweichen, um eine ruhige Stelle zu finden. */
const CHECKPOINT_SEARCH_RANGE = 6
/** Abstand zum Abschluss der vorherigen Aktion, damit Gauß an der Flagge sicher wieder läuft. */
const CHECKPOINT_MARGIN = 0.1

/** Welche Level Vögel haben (0 = Level 1). */
const BIRD_LEVELS = [0]
/** Mindestabstand zwischen zwei Vögeln, in Sekunden. */
const BIRD_SPACING = 14
/** Ruhe vor dem Vogel (nach Abschluss der vorherigen Aktion) und danach (bis zur nächsten), in Sekunden. */
const BIRD_CALM_BEFORE = 0.9
const BIRD_CALM_AFTER = 1.2
/** Nach einem Neustart an der Flagge soll nicht sofort ein Vogel kommen. */
const BIRD_CHECKPOINT_PAUSE = 2.5

interface LevelTuning {
  seed: number
  baseGap: number
  gapJitter: number
  weights: Record<SpawnKind, number>
}

const TUNING: LevelTuning[] = [
  {
    seed: 1337,
    baseGap: 4.4,
    gapJitter: 0.8,
    weights: {ground: 0.45, overhead: 0.35, lowbeam: 0, portal: 0.2},
  },
  {
    seed: 2024,
    baseGap: 3.4,
    gapJitter: 0.7,
    weights: {ground: 0.35, overhead: 0.3, lowbeam: 0.15, portal: 0.2},
  },
  {
    seed: 4711,
    baseGap: 2.6,
    gapJitter: 0.6,
    weights: {ground: 0.3, overhead: 0.25, lowbeam: 0.25, portal: 0.2},
  },
  {
    seed: 9999,
    baseGap: 1.9,
    gapJitter: 0.5,
    weights: {ground: 0.25, overhead: 0.2, lowbeam: 0.35, portal: 0.2},
  },
]

const META: {name: string; difficulty: LevelDef['difficulty']; background: number}[] = [
  {name: 'Kindheit in Braunschweig', difficulty: 'Leicht', background: 0x0d1117},
  {name: 'Göttinger Studienjahre', difficulty: 'Mittel', background: 0x14243a},
  {name: 'Die Ceres-Berechnung', difficulty: 'Schwer', background: 0x2a1f3d},
  {name: 'Princeps Mathematicorum', difficulty: 'Sehr schwer', background: 0x1a0f16},
]

// mulberry32 — winziger, deterministischer PRNG (reicht für einen festen Seed).
export function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickKind(rng: () => number, weights: Record<SpawnKind, number>): SpawnKind {
  const total = Object.values(weights).reduce((a, b) => a + b, 0)
  let roll = rng() * total
  for (const [kind, weight] of Object.entries(weights) as [SpawnKind, number][]) {
    if (roll < weight) return kind
    roll -= weight
  }
  return 'ground'
}

function widthFor(kind: SpawnKind): number {
  return kind === 'portal' ? PORTAL_WIDTH : OBSTACLE_WIDTH[kind]
}

function timingForKind(kind: SpawnKind, width: number): Timing {
  // Ein Portal braucht keine Eingabe, um es "rechtzeitig" zu passieren — es pausiert
  // das Spiel bei Kontakt und ist beliebig verzögerbar, solange es nichts überlappt.
  if (kind === 'portal') return {inputs: [], settleOffset: crossingTime(width)}
  return timingFor(kind, width)
}

/** Frühester erlaubter t0 für das nächste Hindernis, gegeben das vorherige. */
function minNextT0(prev: LevelEvent, nextTiming: Timing, nextWidth: number): number {
  const prevSettleAbs = prev.t0 + prev.timing.settleOffset
  const nextEarliest = earliestRequirement(nextTiming)
  const timingBound = prevSettleAbs + REACTION_TIME - nextEarliest

  // Zusätzlich: rein physische Mindestlücke, damit sich die Hindernis-Rechtecke
  // beim Scrollen nicht überlappen.
  const physicalBound = prev.t0 + (prev.width + nextWidth) / 2 / SCROLL_SPEED + 0.3

  return Math.max(timingBound, physicalBound)
}

/**
 * Sucht rund um `target` die größte Ruhephase zwischen zwei Hindernissen. Der Checkpoint steht an
 * deren Anfang, damit nach einem Neustart möglichst viel Reaktionszeit bleibt.
 */
function placeCheckpoint(events: LevelEvent[], target: number): number {
  let best = target
  let bestFree = -Infinity
  for (let i = 1; i < events.length; i++) {
    const start = events[i - 1].t0 + events[i - 1].timing.settleOffset + CHECKPOINT_MARGIN
    if (Math.abs(start - target) > CHECKPOINT_SEARCH_RANGE) continue
    const free = events[i].t0 + earliestRequirement(events[i].timing) - start
    if (free > bestFree) {
      best = start
      bestFree = free
    }
  }
  return best
}

/**
 * Setzt Vögel nur dorthin, wo sonst nichts los ist: mitten in Lücken, in denen vor und nach dem
 * Vogel genug Zeit zum Landen und Reagieren bleibt, und mit Abstand zu den Checkpoints.
 */
function placeBirds(events: LevelEvent[], checkpoints: number[]): number[] {
  const birds: number[] = []
  for (let i = 1; i < events.length; i++) {
    const from = events[i - 1].t0 + events[i - 1].timing.settleOffset + BIRD_CALM_BEFORE
    const to = events[i].t0 + earliestRequirement(events[i].timing) - BIRD_CALM_AFTER
    const t = (from + to) / 2
    if (to < from || t - (birds.at(-1) ?? 0) < BIRD_SPACING) continue
    if (checkpoints.some((c) => t > c - 1 && t < c + BIRD_CHECKPOINT_PAUSE)) continue
    birds.push(t)
  }
  return birds
}

/** Welches Level das Zimmer mit Lava-Boden ist (1 = Level 2). */
const LAVA_LEVEL = 1

/** Zimmer-Level: statt Hindernissen Plattformen; die einzigen Ereignisse sind die Portale. */
function generateLavaLevel(index: number, duration: number): LevelDef {
  const {platforms, checkpoints, portals} = generatePlatforms(duration, mulberry32(TUNING[index].seed))
  const width = widthFor('portal')
  const events: LevelEvent[] = portals.map((t0) => ({kind: 'portal', t0, width, timing: timingForKind('portal', width), slack: 0}))
  return {index, duration, ...META[index], events, checkpoints, birds: [], platforms}
}

function generateLevel(index: number, duration: number): LevelDef {
  const tuning = TUNING[index]
  const meta = META[index]
  const rng = mulberry32(tuning.seed)
  const events: LevelEvent[] = []

  let candidateT0 = START_DELAY
  let prev: LevelEvent | null = null
  let lastLowbeamT0: number | null = null

  while (candidateT0 < duration - SAFETY_END_MARGIN) {
    let kind = pickKind(rng, tuning.weights)
    let width = widthFor(kind)
    let timing = timingForKind(kind, width)

    let t0 = candidateT0
    if (prev) t0 = Math.max(t0, minNextT0(prev, timing, width))

    // Zu dicht auf den letzten Lowbeam: die Ausdauer wäre noch nicht geladen, also stattdessen ein Spike.
    if (kind === 'lowbeam' && lastLowbeamT0 !== null && t0 - lastLowbeamT0 < MIN_LOWBEAM_GAP) {
      kind = 'ground'
      width = widthFor(kind)
      timing = timingForKind(kind, width)
      t0 = candidateT0
      if (prev) t0 = Math.max(t0, minNextT0(prev, timing, width))
    }
    if (t0 >= duration - SAFETY_END_MARGIN) break

    const requiredMin = prev ? minNextT0(prev, timing, width) : t0
    const slack = t0 - requiredMin

    const event: LevelEvent = {kind, t0, width, timing, slack}
    events.push(event)
    prev = event
    if (kind === 'lowbeam') lastLowbeamT0 = t0

    const gap = tuning.baseGap + (rng() * 2 - 1) * tuning.gapJitter
    candidateT0 = t0 + Math.max(gap, 0.6)
  }

  const targets = duration < LEVEL_DURATION ? QUICK_CHECKPOINT_TARGETS : CHECKPOINT_TARGETS
  const checkpoints = targets.map((target) => placeCheckpoint(events, target))
  const birds = BIRD_LEVELS.includes(index) ? placeBirds(events, checkpoints) : []
  return {index, duration, name: meta.name, difficulty: meta.difficulty, background: meta.background, events, checkpoints, birds}
}

const buildLevels = (duration: number): LevelDef[] =>
  TUNING.map((_, i) => (i === LAVA_LEVEL ? generateLavaLevel(i, duration) : generateLevel(i, duration)))

export const LEVELS: LevelDef[] = buildLevels(LEVEL_DURATION)
export const QUICK_LEVELS: LevelDef[] = buildLevels(QUICK_DURATION)
