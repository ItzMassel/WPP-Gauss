// Level 2: das Studierzimmer. Der Boden ist Lava, Gauß springt über Bücherregale und Fenster.
// Die Plattformen werden wie die Hindernis-Karte deterministisch aus einem festen Seed erzeugt.

import {GRAVITY_Y, JUMP_SPEED, PLAYER_WIDTH, SCROLL_SPEED} from './physics'

export type PlatformKind = 'shelf' | 'window'

export interface Platform {
  kind: PlatformKind
  /** Linke Kante in px ab Levelanfang (Bildschirm-x = x - Terrain.scroll). */
  x: number
  width: number
  /** Höhe der Standfläche über dem Boden (der Lava), in px. */
  height: number
}

export const SHELF_WIDTH = 81
export const WINDOW_WIDTH = 97

/** Ungefähre Sekunden zwischen zwei Portalen. */
const PORTAL_EVERY = 18
/** Länge der sicheren Regalreihen für Checkpoints und Portale, in Regalen. */
const SAFE_SHELVES = 5
const SAFE_HEIGHT = 80
const START_SHELVES = 9
/** Gauß steht immer bei diesem Bildschirm-x. */
const PLAYER_SCREEN_X = 120

/** Waagerechte Strecke eines Sprungs, der `rise` px höher (negativ: tiefer) landet. */
function jumpDistance(rise: number): number {
  const airtime = (JUMP_SPEED + Math.sqrt(JUMP_SPEED ** 2 - 2 * GRAVITY_Y * rise)) / GRAVITY_Y
  return airtime * SCROLL_SPEED
}

export interface PlatformMap {
  platforms: Platform[]
  /** Levelzeiten in Sekunden. */
  checkpoints: number[]
  portals: number[]
}

export function generatePlatforms(duration: number, rng: () => number): PlatformMap {
  const platforms: Platform[] = []
  const checkpoints: number[] = []
  const portals: number[] = []
  const between = (min: number, max: number) => min + rng() * (max - min)

  let end = 0
  let height = SAFE_HEIGHT
  const addShelves = (x: number, count: number, h: number) => {
    platforms.push({kind: 'shelf', x, width: count * SHELF_WIDTH, height: h})
    end = x + count * SHELF_WIDTH
    height = h
  }
  addShelves(0, START_SHELVES, SAFE_HEIGHT)

  // Zwei Checkpoints pro Level, in der Schnell-Version einer in der Mitte.
  const checkpointEvery = duration > 30 ? duration / 3 : duration / 2
  let nextCheckpoint = checkpointEvery
  let nextPortal = PORTAL_EVERY / 2

  while (end < (duration - 3) * SCROLL_SPEED) {
    const time = end / SCROLL_SPEED
    const isCheckpoint = time >= nextCheckpoint && nextCheckpoint < duration - 6
    const isPortal = !isCheckpoint && time >= nextPortal && time < duration - 6

    let kind: PlatformKind = 'shelf'
    let top: number
    if (isCheckpoint || isPortal) top = SAFE_HEIGHT
    else {
      // Fenster hängen an der Wand (höher), Regale stehen in der Lava. Höchstens 45 px höher als zuletzt.
      kind = rng() < 0.4 ? 'window' : 'shelf'
      const [min, max] = kind === 'window' ? [115, 150] : [60, 125]
      top = Math.round(Math.min(between(min, max), height + 45))
      if (top < min) kind = 'shelf'
    }

    // Lücke immer kleiner als die Sprungweite, damit ein Zeitfenster von mindestens ~0,25 s bleibt.
    const reach = jumpDistance(top - height)
    const gap = Math.round(between(44, Math.max(50, reach - 34)))
    const x = end + gap

    if (isCheckpoint || isPortal) {
      addShelves(x, SAFE_SHELVES, top)
      if (isCheckpoint) {
        // Die Flagge steht 100 px hinter der linken Kante, dahinter bleibt Anlauf zum nächsten Sprung.
        checkpoints.push((x + 100 - PLAYER_SCREEN_X) / SCROLL_SPEED)
        nextCheckpoint += checkpointEvery
      } else {
        portals.push((x + 260 - PLAYER_SCREEN_X) / SCROLL_SPEED)
        nextPortal += PORTAL_EVERY
      }
    } else if (kind === 'window') {
      platforms.push({kind, x, width: WINDOW_WIDTH, height: top})
      end = x + WINDOW_WIDTH
      height = top
    } else {
      addShelves(x, rng() < 0.45 ? 2 : 1, top)
    }
  }

  // Auslauf bis zum Levelende.
  addShelves(end + PLAYER_WIDTH * 2, 16, Math.min(height, SAFE_HEIGHT))
  return {platforms, checkpoints, portals}
}
