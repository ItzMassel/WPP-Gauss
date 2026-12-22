import Phaser from 'phaser'
import {BLOCK_SIZE} from '../data/physics'
import {terrainFor, TERRAIN_ROWS} from '../data/terrain'
import type {LevelDef} from '../data/levels'
import {SHELF_WIDTH, type Platform} from '../data/platforms'

/** Skalierung von regal.png (270 px breit) bzw. fenster.png. */
const SHELF_SCALE = SHELF_WIDTH / 270
const WINDOW_SCALE = 0.36
/** Höhe der Fenstergrafik im Spiel. */
const WINDOW_HEIGHT = 290 * WINDOW_SCALE
/** Die Feuerfront folgt Gauß: so weit links vom Spielfeldrand aus gemessen (knapp hinter seinem Rücken), in px. */
const FIRE_FRONT_X = 102
/** Breite eines Flammenstreifens in px. */
const FLAME_STEP = 9

/** Anteil der grass.jpg-Textur (von oben), der den grünen Grasstreifen zeigt. */
export const GRASS_CROP_RATIO = 160 / 639

/** Toleranz in px, damit Kanten, die sich nur berühren, nicht als Überlappung zählen. */
const EPS = 1

const TEX_DIRT = 'terrain-dirt'
const TEX_GRASS = 'terrain-grass'

export interface TerrainOptions {
  /** Oberkante des flachen Basisbodens (Reihe 0 steht direkt darauf). */
  groundTopY: number
  /** Breite des sichtbaren Spielfelds in px. */
  viewWidth: number
  /** Höhe des Grasstreifens oben auf einem Block in px. */
  grassStripHeight: number
}

/**
 * Das Gelände eines Levels zur Laufzeit: zeichnet die sichtbaren Blöcke und beantwortet
 * Kollisionsfragen. Die Welt scrollt nach links, Gauß bleibt in x stehen — `scroll` ist die
 * Strecke in px, die seit Levelbeginn zurückgelegt wurde. Block (col, row) liegt auf dem
 * Bildschirm bei x = col * BLOCK_SIZE - scroll.
 */
export class Terrain {
  scroll = 0

  private readonly groundTopY: number
  private readonly viewWidth: number
  /** Eine Bitmaske pro Spalte: Bit r gesetzt = Block in Reihe r. */
  private columns: number[] = []
  private readonly pool: Phaser.GameObjects.Image[] = []
  /** Erde-Stücke, die den Basis-Grasstreifen unter Hügeln verdecken. */
  private readonly patchPool: Phaser.GameObjects.Image[] = []
  private readonly grassStripHeight: number
  private platforms: Platform[] = []
  private readonly platformPool: Phaser.GameObjects.Image[] = []
  /** Flammen und Ruß auf den Plattformen hinter Gauß. */
  private fire?: Phaser.GameObjects.Graphics
  private readonly scene: Phaser.Scene

  constructor(scene: Phaser.Scene, {groundTopY, viewWidth, grassStripHeight}: TerrainOptions) {
    this.scene = scene
    this.grassStripHeight = grassStripHeight
    this.groundTopY = groundTopY
    this.viewWidth = viewWidth
    this.bakeTextures(grassStripHeight)
  }

  /** Lädt das Gelände eines Levels und setzt das Scrollen zurück an den Anfang. */
  load(level: LevelDef): void {
    const columns: number[] = []
    for (const {col, row} of terrainFor(level)) columns[col] = (columns[col] ?? 0) | (1 << row)
    this.columns = columns
    this.platforms = level.platforms ?? []
    this.scroll = 0
    this.render()
  }

  /** Oberkante (y) der höchsten festen Fläche im Bereich [left, right], die auf oder unter `belowY` liegt. Sonst der Basisboden. */
  surfaceY(left: number, right: number, belowY = -Infinity): number {
    let best = this.platformY(left, right, belowY)
    const [first, last] = this.colRange(left, right)
    for (let col = first; col <= last; col++) {
      const mask = this.mask(col)
      for (let row = TERRAIN_ROWS - 1; row >= 0; row--) {
        if (!(mask & (1 << row))) continue
        const top = this.rowTop(row)
        if (top < belowY) continue // Block liegt über `belowY` — der zählt nicht als Boden
        best = Math.min(best, top)
        break
      }
    }
    return best
  }

  /**
   * Unterkante (y) des tiefsten Blocks im Bereich [left, right], dessen Unterseite auf oder über `aboveY` liegt
   * — die "Decke" über dem Kopf. Gibt -Infinity zurück, wenn keine existiert.
   */
  ceilingY(left: number, right: number, aboveY: number): number {
    let best = -Infinity
    const [first, last] = this.colRange(left, right)
    for (let col = first; col <= last; col++) {
      const mask = this.mask(col)
      for (let row = 0; row < TERRAIN_ROWS; row++) {
        if (!(mask & (1 << row))) continue
        const bottom = this.rowTop(row) + BLOCK_SIZE
        if (bottom > aboveY) continue
        best = Math.max(best, bottom)
        break
      }
    }
    return best
  }

  /** Oberkante des zusammenhängenden Bodens (ab Reihe 0 nach oben) im Bereich — ignoriert schwebende Plattformen. */
  groundY(left: number, right: number): number {
    let height = 0
    const [first, last] = this.colRange(left, right)
    for (let col = first; col <= last; col++) {
      const mask = this.mask(col)
      let run = 0
      while (run < TERRAIN_ROWS && mask & (1 << run)) run++
      height = Math.max(height, run)
    }
    return Math.min(this.platformY(left, right), this.groundTopY - height * BLOCK_SIZE)
  }

  /** Höchste Plattform im Bereich, deren Standfläche auf oder unter `belowY` liegt. Sonst der Basisboden. */
  private platformY(left: number, right: number, belowY = -Infinity): number {
    let best = this.groundTopY
    for (const platform of this.platforms) {
      const x = platform.x - this.scroll
      const top = this.groundTopY - platform.height
      if (x < right - EPS && x + platform.width > left + EPS && top >= belowY) best = Math.min(best, top)
    }
    return best
  }

  /** True, wenn das Rechteck (Bildschirm-Koordinaten) einen Block überlappt. */
  overlaps(left: number, right: number, top: number, bottom: number): boolean {
    const rowMin = Math.max(0, Math.floor((this.groundTopY - bottom + EPS) / BLOCK_SIZE))
    const rowMax = Math.min(TERRAIN_ROWS - 1, Math.ceil((this.groundTopY - top - EPS) / BLOCK_SIZE) - 1)
    if (rowMax < rowMin) return false
    const rows = ((1 << (rowMax + 1)) - 1) & ~((1 << rowMin) - 1)

    const [first, last] = this.colRange(left, right)
    for (let col = first; col <= last; col++) {
      if (this.mask(col) & rows) return true
    }
    return false
  }

  /** Positioniert die Block-Sprites für die gerade sichtbaren Spalten. */
  render(): void {
    this.renderPlatforms()
    const first = Math.floor(this.scroll / BLOCK_SIZE)
    const last = Math.floor((this.scroll + this.viewWidth) / BLOCK_SIZE)
    let used = 0
    let patches = 0

    for (let col = first; col <= last; col++) {
      const mask = this.mask(col)
      if (!mask) continue
      const x = Math.round(col * BLOCK_SIZE - this.scroll)
      // Unter einem Hügel soll kein Gras auf Bodenhöhe zu sehen sein: der Basis-Grasstreifen
      // wird dort mit einem Stück Erde überdeckt.
      if (mask & 1) {
        const patch = (this.patchPool[patches] ??= this.scene.add.image(0, 0, TEX_DIRT).setOrigin(0, 0))
        patch.setCrop(0, 0, BLOCK_SIZE, this.grassStripHeight).setPosition(x, this.groundTopY).setVisible(true)
        patches++
      }
      for (let row = 0; row < TERRAIN_ROWS; row++) {
        if (!(mask & (1 << row))) continue
        const sprite = (this.pool[used] ??= this.scene.add.image(0, 0, TEX_DIRT).setOrigin(0, 0))
        const texture = mask & (1 << (row + 1)) ? TEX_DIRT : TEX_GRASS
        if (sprite.texture.key !== texture) sprite.setTexture(texture)
        sprite.setPosition(x, this.rowTop(row)).setVisible(true)
        used++
      }
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].setVisible(false)
    for (let i = patches; i < this.patchPool.length; i++) this.patchPool[i].setVisible(false)
  }

  /** Regale (nebeneinander gestellt) und Fenster; ihre Oberkante ist die Standfläche. */
  private renderPlatforms(): void {
    let used = 0
    for (const platform of this.platforms) {
      const x = platform.x - this.scroll
      if (x > this.viewWidth || x + platform.width < 0) continue
      const shelf = platform.kind === 'shelf'
      const count = shelf ? Math.round(platform.width / SHELF_WIDTH) : 1
      for (let i = 0; i < count; i++) {
        const sprite = (this.platformPool[used++] ??= this.scene.add.image(0, 0, 'room-shelf').setOrigin(0, 0).setDepth(-2))
        sprite.setTexture(shelf ? 'room-shelf' : 'room-window').setScale(shelf ? SHELF_SCALE : WINDOW_SCALE)
        sprite.setPosition(Math.round(x + i * SHELF_WIDTH), this.groundTopY - platform.height).setVisible(true)
      }
    }
    for (let i = used; i < this.platformPool.length; i++) this.platformPool[i].setVisible(false)
    this.renderFire()
  }

  /** Alles, woran Gauß vorbei ist, verkohlt und brennt — rein optisch, die Kollision bleibt gleich. */
  private renderFire(): void {
    if (!this.platforms.length && !this.fire) return
    const fire = (this.fire ??= this.scene.add.graphics().setDepth(-1.4)) // über Regalen und Lava
    fire.clear()
    const time = this.scene.time.now / 90

    for (const platform of this.platforms) {
      const left = platform.x - this.scroll
      const right = Math.min(left + platform.width, FIRE_FRONT_X)
      if (right <= left || left + platform.width < 0) continue
      const top = this.groundTopY - platform.height
      const depth = platform.kind === 'window' ? Math.min(WINDOW_HEIGHT, platform.height) : platform.height

      for (let x = left; x < right; x += FLAME_STEP) {
        const width = Math.min(FLAME_STEP, right - x)
        const age = FIRE_FRONT_X - x // je länger her, desto schwärzer
        fire.fillStyle(0x140804, Math.min(0.8, 0.25 + age / 140))
        fire.fillRect(x, top, width, depth)

        // Flackern hängt an der Stelle im Level, damit die Flammen mit dem Regal mitwandern.
        const phase = (x + this.scroll) * 0.37
        const height = 14 + 9 * Math.sin(time + phase) + 5 * Math.sin(time * 1.7 + phase * 2.3)
        for (const [color, scale, base] of [[0xe8431a, 1, top + 3], [0xff8c1a, 0.7, top + 3], [0xffd23f, 0.4, top + 3]] as const) {
          const half = (FLAME_STEP * (0.4 + scale * 0.6)) / 1.2
          const mid = x + width / 2
          fire.fillStyle(color, 1)
          fire.fillTriangle(mid - half, base, mid + half, base, mid + Math.sin(time + phase) * 3, base - height * scale)
        }
        // Glut, die am Regal hinunterleckt
        fire.fillStyle(0xff6a1a, 0.85)
        fire.fillRect(x + 2, top + depth * (0.35 + 0.3 * Math.abs(Math.sin(phase))), 3, 4 + 3 * Math.sin(time + phase))
      }
    }
  }

  private mask(col: number): number {
    return this.columns[col] ?? 0
  }

  /** Oberkante (y) von Reihe `row`. */
  private rowTop(row: number): number {
    return this.groundTopY - (row + 1) * BLOCK_SIZE
  }

  /** Spalten, die den Bildschirm-Bereich [left, right] (mit kleiner Toleranz) überdecken. */
  private colRange(left: number, right: number): [number, number] {
    return [Math.floor((left + EPS + this.scroll) / BLOCK_SIZE), Math.floor((right - EPS + this.scroll) / BLOCK_SIZE)]
  }

  /** Backt aus dirt.jpg/grass.jpg zwei Block-Texturen: reine Erde und Erde mit Grasstreifen oben. */
  private bakeTextures(grassStripHeight: number): void {
    const textures = this.scene.textures
    const dirt = textures.get('dirt').getSourceImage() as HTMLImageElement
    const grass = textures.get('grass').getSourceImage() as HTMLImageElement
    const grassCropHeight = Math.round(grass.height * GRASS_CROP_RATIO)

    for (const [key, withGrass] of [[TEX_DIRT, false], [TEX_GRASS, true]] as const) {
      if (textures.exists(key)) textures.remove(key)
      const canvas = textures.createCanvas(key, BLOCK_SIZE, BLOCK_SIZE)
      if (!canvas) continue
      const ctx = canvas.getContext()

      const dirtWidth = dirt.width * (BLOCK_SIZE / dirt.height)
      for (let x = 0; x < BLOCK_SIZE; x += dirtWidth) ctx.drawImage(dirt, x, 0, dirtWidth, BLOCK_SIZE)

      if (withGrass) {
        const grassWidth = grass.width * (grassStripHeight / grassCropHeight)
        for (let x = 0; x < BLOCK_SIZE; x += grassWidth) {
          ctx.drawImage(grass, 0, 0, grass.width, grassCropHeight, x, 0, grassWidth, grassStripHeight)
        }
      }
      canvas.refresh()
    }
  }
}
