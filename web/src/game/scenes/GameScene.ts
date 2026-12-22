import Phaser from 'phaser'
import {Player} from '../entities/Player'
import {Portal} from '../entities/Portal'
import {Obstacle} from '../entities/Obstacle'
import {Checkpoint} from '../entities/Checkpoint'
import {Bird} from '../entities/Bird'
import {createDoor, createHouse} from '../entities/House'
import {GRASS_CROP_RATIO, Terrain} from '../entities/Terrain'
import colors from '../../theme/colors'
import {randomQuestion, type MathQuestion} from '../data/questions'
import {LEVELS, QUICK_LEVELS, type LevelDef, type LevelEvent} from '../data/levels'
import {BIRD_OWN_SPEED, HECHT_BOOST_DECAY, HECHT_SPEED_BOOST, KNOCKBACK_DISTANCE, MAX_HP, SCROLL_SPEED, SPEED_ACCEL} from '../data/physics'

export const GAME_WIDTH = 800
export const GAME_HEIGHT = 400
const GROUND_HEIGHT = 48
/** Grasstreifen an der Bodenoberkante; der Rest darunter ist die Erde-Textur. */
const GRASS_STRIP_HEIGHT = 14
const GROUND_TOP_Y = GAME_HEIGHT - GROUND_HEIGHT
const PLAYER_X = 120
const SPAWN_X = GAME_WIDTH + 40
/** Höhe, auf die Deko-Pflanzen skaliert werden, sitzen mittig auf dem Grasstreifen. */
const PLANT_HEIGHT = 38
/** Zufälliger Abstand zwischen Deko-Pflanzen, in Sekunden. */
const PLANT_GAP_MIN = 2.5
const PLANT_GAP_MAX = 5.5
/** Sekunden, die ein Hindernis vom Spawn am rechten Rand bis zum Spieler braucht. */
const SPAWN_LEAD = (SPAWN_X - PLAYER_X) / SCROLL_SPEED
/** Dasselbe für Vögel, die der Welt entgegenfliegen und deshalb schneller sind. */
const BIRD_LEAD = (SPAWN_X - PLAYER_X) / (SCROLL_SPEED + BIRD_OWN_SPEED)

/** Reihenfolge der Hintergrundbilder (background/N.jpg) im endlos wiederholten Streifen; 3 = ohne Häuser. */
const BACKGROUND_ORDER = [1, 3, 2, 3]
/** Hintergrund scrollt langsamer als die Welt (Parallax-Effekt). */
const BACKGROUND_PARALLAX = 0.25
/** Höhe des Zimmerbilds, auf die wand.png und die Lava skaliert werden. */
const ROOM_SCALE = GAME_HEIGHT / 810
const LAVA_SCALE = GROUND_HEIGHT / 200
const LAVA_FRAME_MS = 220
/** So lange vor der Haustür sind Eingaben gesperrt, damit Gauß sicher am Boden ankommt, in Sekunden. */
const HOUSE_INPUT_LOCK = 0.7
/** Dauer von Aus- und Einblenden beim Levelwechsel, in ms. */
const FADE_MS = 600
/** Nach einem Sturz in die Lava fällt Gauß von dieser Höhe wieder ins Bild ... */
const DROP_FEET_Y = 70
/** ... landet so weit hinter der linken Kante des Regals ... */
const DROP_EDGE_OFFSET = 10
/** ... und die Welt steht noch so lange still, bevor es weitergeht, in Sekunden. */
const DROP_PAUSE = 0.7

/** Position/Größe der Ausdauer-Leiste (Hecht-Ladezeit) oben links im Spielfeld. */
const STAMINA_X = 16
const STAMINA_Y = 28
const STAMINA_WIDTH = 140
const STAMINA_HEIGHT = 10
/** Fortschrittsanzeige oben rechts: wie weit man im Level ist. */
const PROGRESS_WIDTH = 200
const PROGRESS_X = GAME_WIDTH - PROGRESS_WIDTH - 16

const themeColor = (hex: string): number => Phaser.Display.Color.HexStringToColor(hex).color

export const EVT_QUESTION = 'gauss-runner:question'
export const EVT_ANSWER = 'gauss-runner:answer'
export const EVT_LEVEL = 'gauss-runner:level'
export const EVT_HP = 'gauss-runner:hp'
export const REG_QUICK = 'gauss-runner:quick'
export const REG_START_LEVEL = 'gauss-runner:start-level'

export interface LevelBanner {
  index: number
  name: string
  difficulty: string
  /** level: neues Level · checkpoint: Flagge erreicht · restart: nach dem Tod. */
  reason: 'level' | 'checkpoint' | 'restart'
  /** Anzahl erreichter Zwischen-Checkpoints in diesem Level und deren Gesamtzahl. */
  checkpoint: number
  checkpointCount: number
}

export class GameScene extends Phaser.Scene {
  private player!: Player
  private obstacles: Obstacle[] = []
  private portals: Portal[] = []
  private birds: Bird[] = []
  private birdPointer = 0
  private terrain!: Terrain
  private paused = false
  private activePortal: Portal | null = null

  private levelIndex = 0
  /** Normale oder Schnell-Version, je nach Umschalter. */
  private levels: LevelDef[] = LEVELS
  private levelElapsed = 0
  private eventPointer = 0
  private checkpoints: Checkpoint[] = []
  /** Anzahl erreichter Checkpoints; 0 = Neustart am Levelanfang. */
  private reachedCheckpoints = 0

  private background!: Phaser.GameObjects.TileSprite
  private room!: Phaser.GameObjects.TileSprite
  private lava!: Phaser.GameObjects.TileSprite
  private house?: Phaser.GameObjects.Graphics
  private entryDoor?: Phaser.GameObjects.Graphics
  private transitioning = false
  /** Restliche Standzeit nach einem Sturz; null, solange normal gespielt wird. */
  private dropWait: number | null = null
  private groundScroll?: {
    grass: Phaser.GameObjects.TileSprite
    dirt: Phaser.GameObjects.TileSprite
    grassScale: number
    dirtScale: number
  }

  private plants: Phaser.GameObjects.Image[] = []
  private plantTimer = Phaser.Math.Between(PLANT_GAP_MIN * 1000, PLANT_GAP_MAX * 1000) / 1000

  private hp = MAX_HP
  /** Aktuelle Welt-/Laufgeschwindigkeit; sinkt bei einer Kollision auf 0 und beschleunigt wieder hoch. */
  private worldSpeed = SCROLL_SPEED
  /** Zusatztempo des Hechts: gilt im Gleitflug voll, klingt danach ab. Eine Kollision bricht es ab. */
  private hechtBoost = 0

  private staminaBar!: Phaser.GameObjects.Graphics
  private staminaLabel!: Phaser.GameObjects.Text
  private staminaReady = true
  private progressBar!: Phaser.GameObjects.Graphics
  private progressLabel!: Phaser.GameObjects.Text

  constructor() {
    super('GameScene')
  }

  preload(): void {
    for (const n of new Set(BACKGROUND_ORDER)) this.load.image(`background-${n}`, `background/${n}.jpg`)
    this.load.image('grass', 'grass.jpg')
    this.load.image('dirt', 'dirt.jpg')
    this.load.image('plant', 'plant.png')
    this.load.image('spike', 'spike.png')
    this.load.image('gauss-npc', 'gauss-npc.png')
    this.load.image('room-wall', 'room/wand.png')
    this.load.image('room-shelf', 'room/regal.png')
    this.load.image('room-window', 'room/fenster.png')
    for (let i = 1; i <= 3; i++) this.load.image(`lava-${i}`, `room/lava-${i}.png`)
    Bird.preload(this)
    for (let i = 1; i <= 5; i++) this.load.image(`player-${i}`, `player/${i}.png`)
  }

  private get isLavaLevel(): boolean {
    return Boolean(this.levels[this.levelIndex].platforms)
  }

  create(): void {
    // Umschalter "Schnell": GaussRunner legt Version und Startlevel in der Registry ab.
    this.levels = this.registry.get(REG_QUICK) ? QUICK_LEVELS : LEVELS
    this.levelIndex = this.registry.get(REG_START_LEVEL) ?? 0
    // Nur beim Entwickeln: /spiel?level=2 startet direkt in diesem Level.
    if (import.meta.env.DEV && this.registry.get(REG_START_LEVEL) === undefined) {
      const wanted = Number(new URLSearchParams(window.location.search).get('level'))
      if (this.levels[wanted - 1]) this.levelIndex = wanted - 1
    }
    this.cameras.main.setBackgroundColor(this.levels[this.levelIndex].background)
    this.createBackground()

    // Boden: dünner Grasstreifen oben (nur der grüne Teil der grass.jpg-Textur),
    // darunter die gekachelte dirt.jpg-Textur bis zum unteren Rand.
    const grassImage = this.textures.get('grass').getSourceImage() as HTMLImageElement
    const grassCropHeight = Math.round(grassImage.height * GRASS_CROP_RATIO)
    this.textures.get('grass').add('top', 0, 0, 0, grassImage.width, grassCropHeight)

    const grassTileScale = GRASS_STRIP_HEIGHT / grassCropHeight
    const grassY = GROUND_TOP_Y + GRASS_STRIP_HEIGHT / 2
    const grassSprite = this.add.tileSprite(GAME_WIDTH / 2, grassY, GAME_WIDTH * 2, GRASS_STRIP_HEIGHT, 'grass', 'top')
    grassSprite.setTileScale(grassTileScale, grassTileScale)

    const dirtHeight = GROUND_HEIGHT - GRASS_STRIP_HEIGHT
    const dirtImage = this.textures.get('dirt').getSourceImage() as HTMLImageElement
    const dirtTileScale = dirtHeight / dirtImage.height
    const dirtY = GROUND_TOP_Y + GRASS_STRIP_HEIGHT + dirtHeight / 2
    const dirtSprite = this.add.tileSprite(GAME_WIDTH / 2, dirtY, GAME_WIDTH * 2, dirtHeight, 'dirt')
    dirtSprite.setTileScale(dirtTileScale, dirtTileScale)
    this.groundScroll = {grass: grassSprite, dirt: dirtSprite, grassScale: grassTileScale, dirtScale: dirtTileScale}

    const ground = this.physics.add.staticGroup()
    ground.add(grassSprite)
    ground.add(dirtSprite)
    ;(grassSprite.body as Phaser.Physics.Arcade.StaticBody).setSize(GAME_WIDTH * 2, GRASS_STRIP_HEIGHT)
    ;(dirtSprite.body as Phaser.Physics.Arcade.StaticBody).setSize(GAME_WIDTH * 2, dirtHeight)

    // Gelände aus generateTerrain() (data/terrain.ts): Blöcke auf dem Basisboden, scrollen mit der Welt.
    this.terrain = new Terrain(this, {groundTopY: GROUND_TOP_Y, viewWidth: GAME_WIDTH, grassStripHeight: GRASS_STRIP_HEIGHT})
    this.terrain.load(this.levels[this.levelIndex])
    this.createCheckpoints()

    this.player = new Player(
      this,
      PLAYER_X,
      GROUND_TOP_Y,
      () =>
        this.obstacles
          .filter((obstacle) => obstacle.type === 'ground')
          .map((obstacle) => ({
            left: obstacle.rect.x - obstacle.rect.width / 2,
            right: obstacle.rect.x + obstacle.rect.width / 2,
          })),
      this.terrain,
      () => this.hitTerrain(),
    )
    this.physics.add.collider(this.player.rect, ground)

    this.staminaBar = this.add.graphics().setDepth(100)
    this.staminaLabel = this.add
      .text(STAMINA_X, STAMINA_Y - 14, 'HECHT · BEREIT', {fontFamily: 'Georgia, serif', fontSize: '10px', color: colors.accent})
      .setDepth(100)
    this.drawStamina()
    this.progressBar = this.add.graphics().setDepth(100)
    this.progressLabel = this.add
      .text(PROGRESS_X, STAMINA_Y - 16, '', {
        fontFamily: 'Georgia, serif',
        fontSize: '10px',
        color: colors.accent,
        backgroundColor: colors.background,
        padding: {x: 3, y: 1},
      })
      .setDepth(100)
    this.drawProgress()
    this.applyLevelLook()

    // Gehaltene Leertaste sendet Wiederholungs-Events — die würden sonst sofort den Hecht auslösen.
    this.input.keyboard?.on('keydown-SPACE', (event: KeyboardEvent) => {
      if (!event.repeat) this.onJumpInput()
    })
    this.input.on('pointerdown', () => this.onJumpInput())

    this.game.events.on(EVT_ANSWER, this.onAnswer, this)
    this.events.once('shutdown', () => this.game.events.off(EVT_ANSWER, this.onAnswer, this))

    this.announceLevel('level')
    this.game.events.emit(EVT_HP, this.hp)
  }

  /**
   * Fügt die Hintergrundbilder (leicht unterschiedlich breit) auf Spielfeldhöhe skaliert zu einem
   * Streifen zusammen, der als TileSprite endlos wiederholt wird.
   */
  private createBackground(): void {
    this.room = this.add.tileSprite(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 'room-wall')
    this.room.setTileScale(ROOM_SCALE, ROOM_SCALE).setDepth(-10)
    this.lava = this.add.tileSprite(GAME_WIDTH / 2, GROUND_TOP_Y + GROUND_HEIGHT / 2, GAME_WIDTH, GROUND_HEIGHT, 'lava-1')
    this.lava.setTileScale(LAVA_SCALE, LAVA_SCALE).setDepth(-1.5) // verdeckt den Fuß der Regale
    const images = BACKGROUND_ORDER.map((n) => this.textures.get(`background-${n}`).getSourceImage() as HTMLImageElement)
    const widths = images.map((image) => Math.round((image.width * GAME_HEIGHT) / image.height))
    const stripWidth = widths.reduce((a, b) => a + b, 0)

    if (this.textures.exists('background-strip')) this.textures.remove('background-strip')
    const strip = this.textures.createCanvas('background-strip', stripWidth, GAME_HEIGHT)
    if (!strip) return
    const ctx = strip.getContext()
    ctx.imageSmoothingEnabled = false
    let x = 0
    images.forEach((image, i) => {
      ctx.drawImage(image, x, 0, widths[i], GAME_HEIGHT)
      x += widths[i]
    })
    strip.refresh()

    this.background = this.add.tileSprite(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 'background-strip')
    this.background.setDepth(-10) // hinter Pflanzen und Boden
  }

  /** Schaltet zwischen draußen (Himmel, Grasboden) und dem Studierzimmer (Wand, Lava) um. */
  private applyLevelLook(): void {
    const lava = this.isLavaLevel
    this.background.setVisible(!lava)
    this.groundScroll?.grass.setVisible(!lava)
    this.groundScroll?.dirt.setVisible(!lava)
    this.room.setVisible(lava)
    this.lava.setVisible(lava)
    this.player.hechtEnabled = !lava
    this.staminaBar.setVisible(!lava)
    this.staminaLabel.setVisible(!lava)
    this.entryDoor?.destroy()
    this.entryDoor = lava ? createDoor(this, this.terrain.groundY(PLAYER_X - 1, PLAYER_X + 1)) : undefined
    this.updateScenery()
  }

  /** Scrollt Wand, Lava, Eingangstür und das Haus am Ende von Level 1. */
  private updateScenery(): void {
    const scroll = this.terrain.scroll
    if (this.isLavaLevel) {
      this.room.tilePositionX = scroll / ROOM_SCALE
      this.lava.tilePositionX = scroll / LAVA_SCALE
      this.lava.setTexture(`lava-${1 + (Math.floor(this.time.now / LAVA_FRAME_MS) % 3)}`)
      this.entryDoor?.setX(PLAYER_X - scroll)
    }

    const doorX = PLAYER_X + (this.levels[this.levelIndex].duration - this.levelElapsed) * SCROLL_SPEED
    if (this.leadsIntoHouse && doorX < GAME_WIDTH + 140) {
      this.house ??= createHouse(this, GROUND_TOP_Y)
      this.house.setX(doorX)
    } else {
      this.house?.destroy()
      this.house = undefined
    }
  }

  /** True im Level direkt vor dem Zimmer: es endet an einer Haustür. */
  private get leadsIntoHouse(): boolean {
    return !this.isLavaLevel && Boolean(this.levels[this.levelIndex + 1]?.platforms)
  }

  /** Gauß läuft durch die Tür bzw. das Level endet: ausblenden, nächstes Level aufbauen, einblenden. */
  private finishLevel(): void {
    this.transitioning = true
    const camera = this.cameras.main
    if (this.leadsIntoHouse) {
      this.player.enterDoor(FADE_MS * 0.7)
      camera.pan(PLAYER_X + 20, GROUND_TOP_Y - 60, FADE_MS, 'Sine.easeIn')
      camera.zoomTo(2.4, FADE_MS, 'Sine.easeIn')
    }
    camera.fadeOut(FADE_MS, 28, 13, 8)
    camera.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      camera.setZoom(1)
      camera.centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2)
      this.advanceLevel()
      camera.fadeIn(FADE_MS, 28, 13, 8)
      camera.once(Phaser.Cameras.Scene2D.Events.FADE_IN_COMPLETE, () => (this.transitioning = false))
    })
  }

  private onJumpInput(): void {
    if (this.paused || this.transitioning || this.dropWait !== null) return
    if (this.leadsIntoHouse && this.levelElapsed > this.levels[this.levelIndex].duration - HOUSE_INPUT_LOCK) return
    this.player.jump()
  }

  /** Zeichnet die Ausdauer-Leiste: füllt sich über HECHT_COOLDOWN, leuchtet golden, sobald der Hecht bereit ist. */
  private drawStamina(): void {
    const value = this.player.stamina
    const ready = value >= 1
    const bar = this.staminaBar

    bar.clear()
    bar.fillStyle(themeColor(colors.background), 0.75)
    bar.fillRect(STAMINA_X, STAMINA_Y, STAMINA_WIDTH, STAMINA_HEIGHT)
    bar.fillStyle(themeColor(ready ? colors.accent : colors.textMuted), 1)
    bar.fillRect(STAMINA_X + 1, STAMINA_Y + 1, (STAMINA_WIDTH - 2) * value, STAMINA_HEIGHT - 2)
    bar.lineStyle(1, themeColor(ready ? colors.accent : colors.border), 1)
    bar.strokeRect(STAMINA_X + 0.5, STAMINA_Y + 0.5, STAMINA_WIDTH - 1, STAMINA_HEIGHT - 1)

    if (ready !== this.staminaReady) {
      this.staminaReady = ready
      this.staminaLabel.setText(ready ? 'HECHT · BEREIT' : 'HECHT · LÄDT')
      this.staminaLabel.setColor(ready ? colors.accent : colors.textMuted)
    }
  }

  /** Balken mit Prozentzahl; die Striche darin sind die Checkpoints. */
  private drawProgress(): void {
    const value = Phaser.Math.Clamp(this.levelElapsed / this.levels[this.levelIndex].duration, 0, 1)
    const bar = this.progressBar

    bar.clear()
    bar.fillStyle(themeColor(colors.background), 0.75)
    bar.fillRect(PROGRESS_X, STAMINA_Y, PROGRESS_WIDTH, STAMINA_HEIGHT)
    bar.fillStyle(themeColor(colors.accent), 1)
    bar.fillRect(PROGRESS_X + 1, STAMINA_Y + 1, (PROGRESS_WIDTH - 2) * value, STAMINA_HEIGHT - 2)
    bar.fillStyle(themeColor(colors.text), 1)
    for (const t of this.levels[this.levelIndex].checkpoints) {
      bar.fillRect(PROGRESS_X + (PROGRESS_WIDTH * t) / this.levels[this.levelIndex].duration, STAMINA_Y - 2, 2, STAMINA_HEIGHT + 4)
    }
    this.progressLabel.setText(`FORTSCHRITT · ${Math.floor(value * 100)} %`)
  }

  private announceLevel(reason: LevelBanner['reason']): void {
    const level = this.levels[this.levelIndex]
    const banner: LevelBanner = {
      index: this.levelIndex,
      name: level.name,
      difficulty: level.difficulty,
      reason,
      checkpoint: this.reachedCheckpoints,
      checkpointCount: level.checkpoints.length,
    }
    this.game.events.emit(EVT_LEVEL, banner)
  }

  /** Stellt die Flaggen des aktuellen Levels auf die Map; bereits erreichte sind golden. */
  private createCheckpoints(): void {
    for (const checkpoint of this.checkpoints) checkpoint.destroy()
    this.checkpoints = this.levels[this.levelIndex].checkpoints.map(
      (t) => {
        // Im Zimmer steht die Flagge auf dem Regal, draußen auf dem Boden.
        const x = PLAYER_X + t * SCROLL_SPEED - this.terrain.scroll
        const floorY = this.isLavaLevel ? this.terrain.groundY(x - 1, x + 1) : GROUND_TOP_Y
        return new Checkpoint(this, t * SCROLL_SPEED, PLAYER_X, floorY)
      },
    )
    this.checkpoints.slice(0, this.reachedCheckpoints).forEach((checkpoint) => checkpoint.activate())
    this.updateCheckpoints()
  }

  /** Scrollt die Flaggen mit und merkt sich die zuletzt passierte. */
  private updateCheckpoints(): void {
    for (const checkpoint of this.checkpoints) checkpoint.update(this.terrain.scroll)

    const next = this.checkpoints[this.reachedCheckpoints]
    if (next && this.terrain.scroll >= next.distance) {
      next.activate()
      this.reachedCheckpoints++
      // Jeder Checkpoint füllt die Herzen wieder auf.
      this.hp = MAX_HP
      this.game.events.emit(EVT_HP, this.hp)
      this.announceLevel('checkpoint')
    }
  }

  /** Rein dekorative Pflanze, ohne Kollision — sitzt oben auf dem Grasstreifen. */
  private spawnPlant(): void {
    const scale = PLANT_HEIGHT / (this.textures.get('plant').getSourceImage() as HTMLImageElement).height
    const plant = this.add.image(SPAWN_X, this.terrain.groundY(SPAWN_X - 1, SPAWN_X + 1), 'plant').setOrigin(0.5, 1).setScale(scale)
    plant.setDepth(-1) // hinter dem Spieler
    this.plants.push(plant)
  }

  private spawnEvent(event: LevelEvent, x = SPAWN_X): void {
    // Hindernisse und Portale stehen auf dem Boden/Hügel, der an ihrem Spawn-Punkt liegt.
    const floorY = this.terrain.groundY(x - event.width / 2, x + event.width / 2)
    if (event.kind === 'portal') {
      const portal = new Portal(this, x, floorY - 45)
      this.portals.push(portal)
      this.physics.add.overlap(this.player.rect, portal.rect, () => this.hitPortal(portal))
    } else {
      const obstacle = new Obstacle(this, event.kind, x, floorY)
      this.obstacles.push(obstacle)
      this.physics.add.overlap(this.player.rect, obstacle.rect, () => this.hitObstacle(obstacle))
    }
  }

  private hitObstacle(obstacle: Obstacle): void {
    if (this.paused || obstacle.hit) return
    obstacle.hit = true
    this.takeHit()
  }

  /** Gauß läuft seitlich gegen einen Geländeblock. */
  private hitTerrain(): void {
    if (this.paused) return
    this.takeHit()
  }

  private takeHit(): void {
    this.hp -= 1
    this.game.events.emit(EVT_HP, this.hp)
    this.bounceBack()

    if (this.hp <= 0) {
      this.die()
    } else {
      this.cameras.main.shake(160, 0.015)
      this.cameras.main.flash(120, 176, 71, 58)
    }
  }

  /** Stößt Hindernisse/Portale ein Stück zurück ("drei Blöcke") und lässt die Welt neu anlaufen. */
  private bounceBack(): void {
    for (const obstacle of this.obstacles) obstacle.rect.x += KNOCKBACK_DISTANCE
    for (const portal of this.portals) portal.rect.x += KNOCKBACK_DISTANCE
    this.terrain.scroll -= KNOCKBACK_DISTANCE
    this.levelElapsed = Math.max(0, this.levelElapsed - KNOCKBACK_DISTANCE / SCROLL_SPEED)
    this.worldSpeed = 0
    this.hechtBoost = 0
  }

  /** Lässt neue Vögel starten und setzt alle an die Position, die zur Levelzeit gehört. */
  private updateBirds(): void {
    const {birds} = this.levels[this.levelIndex]
    while (this.birdPointer < birds.length && birds[this.birdPointer] - BIRD_LEAD <= this.levelElapsed) {
      const bird = new Bird(this, birds[this.birdPointer++], PLAYER_X, GROUND_TOP_Y)
      this.birds.push(bird)
      this.physics.add.overlap(this.player.rect, bird.rect, () => this.hitBird(bird))
    }

    for (const bird of this.birds) bird.update(this.levelElapsed)
    this.birds = this.birds.filter((bird) => {
      if (!bird.isOffscreen) return true
      bird.destroy()
      return false
    })
  }

  /** Der Vogel verschwindet beim Treffer, sonst würde ihn der Rückstoß erneut an Gauß vorbeiführen. */
  private hitBird(bird: Bird): void {
    if (this.paused || !this.birds.includes(bird)) return
    this.birds = this.birds.filter((other) => other !== bird)

    // Von oben daraufgesprungen (fallend, Füße knapp über dem Vogel): Der Vogel geht kaputt, Gauß nimmt keinen Schaden.
    const birdTop = bird.rect.y - bird.rect.height / 2
    const stomped = this.player.state !== 'hecht' && this.player.body.velocity.y > 0 && this.player.body.bottom - birdTop <= 24
    if (stomped) {
      bird.defeat()
      this.player.bounceOffEnemy()
      return
    }
    bird.destroy()
    this.takeHit()
  }

  private clearBirds(): void {
    for (const bird of this.birds) bird.destroy()
    this.birds = []
  }

  /** Sturz in die Lava: kostet ein Herz. Erst ohne Herzen geht es zurück zum Checkpoint. */
  private fallIntoLava(): void {
    this.hp -= 1
    this.game.events.emit(EVT_HP, this.hp)
    if (this.hp <= 0) {
      this.die()
      return
    }
    this.cameras.main.shake(160, 0.015)
    this.cameras.main.flash(120, 176, 71, 58)
    this.dropBackIn()
  }

  /** Setzt Gauß auf das verfehlte (bzw. nächste) Regal oder Fenster und lässt ihn von oben darauf fallen. */
  private dropBackIn(): void {
    const playerAt = this.terrain.scroll + PLAYER_X
    const platform = this.levels[this.levelIndex].platforms?.find((p) => p.x + p.width > playerAt)
    if (!platform) return

    for (const portal of this.portals) portal.destroy()
    this.portals = []
    this.hechtBoost = 0
    this.worldSpeed = SCROLL_SPEED
    this.rewindTo((platform.x - PLAYER_X + DROP_EDGE_OFFSET) / SCROLL_SPEED)
    for (const portal of this.portals) portal.body.setVelocityX(0)
    this.player.reset(PLAYER_X)
    this.player.dropFrom(DROP_FEET_Y)
    this.updateScenery()
    this.dropWait = DROP_PAUSE
  }

  private die(): void {
    this.paused = true
    this.physics.pause()
    for (const bird of this.birds) bird.pause()
    this.cameras.main.shake(260, 0.025)
    this.cameras.main.flash(220, 176, 71, 58)
    this.time.delayedCall(700, () => this.respawnAtCheckpoint())
  }

  private respawnAtCheckpoint(): void {
    for (const obstacle of this.obstacles) obstacle.destroy()
    this.obstacles = []
    for (const portal of this.portals) portal.destroy()
    this.portals = []
    this.activePortal = null
    for (const plant of this.plants) plant.destroy()
    this.plants = []
    this.clearBirds()
    this.dropWait = null

    this.worldSpeed = SCROLL_SPEED
    this.hechtBoost = 0

    this.hp = MAX_HP
    this.game.events.emit(EVT_HP, this.hp)

    this.terrain.load(this.levels[this.levelIndex])
    this.rewindTo(this.levels[this.levelIndex].checkpoints[this.reachedCheckpoints - 1] ?? 0)
    this.player.reset(PLAYER_X)
    this.updateScenery()
    this.drawProgress()

    this.physics.resume()
    this.paused = false
    this.announceLevel('restart')
  }

  /** Setzt Karte und Gelände auf den Zeitpunkt `time` (Sekunden seit Levelbeginn). */
  private rewindTo(time: number): void {
    const {events} = this.levels[this.levelIndex]
    this.levelElapsed = time
    this.terrain.scroll = time * SCROLL_SPEED
    this.terrain.render()
    this.updateCheckpoints()

    const {birds} = this.levels[this.levelIndex]
    const nextBird = birds.findIndex((t) => t > time)
    this.birdPointer = nextBird === -1 ? birds.length : nextBird

    // Was an dieser Stelle schon sichtbar wäre, direkt an seinen Platz setzen statt an den rechten Rand.
    const first = events.findIndex((event) => event.t0 > time)
    this.eventPointer = first === -1 ? events.length : first
    while (this.eventPointer < events.length && events[this.eventPointer].t0 - SPAWN_LEAD <= time) {
      const event = events[this.eventPointer++]
      this.spawnEvent(event, PLAYER_X + (event.t0 - time) * SCROLL_SPEED)
    }
  }

  private hitPortal(portal: Portal): void {
    if (this.paused || portal.solved) return
    portal.solved = true
    this.activePortal = portal
    this.paused = true
    this.physics.pause()
    for (const bird of this.birds) bird.pause()
    const question: MathQuestion = randomQuestion()
    this.game.events.emit(EVT_QUESTION, question)
  }

  private onAnswer(correct: boolean): void {
    if (!this.paused || !this.activePortal) return
    if (!correct) return
    this.paused = false
    this.physics.resume()
    for (const bird of this.birds) bird.resume()
    this.activePortal.destroy()
    this.portals = this.portals.filter((p) => p !== this.activePortal)
    this.activePortal = null
  }

  private advanceLevel(): void {
    for (const obstacle of this.obstacles) obstacle.destroy()
    this.obstacles = []
    for (const portal of this.portals) portal.destroy()
    this.portals = []
    this.activePortal = null
    for (const plant of this.plants) plant.destroy()
    this.plants = []
    this.clearBirds()
    this.birdPointer = 0

    this.levelIndex = (this.levelIndex + 1) % this.levels.length
    this.levelElapsed = 0
    this.eventPointer = 0
    this.reachedCheckpoints = 0

    this.terrain.load(this.levels[this.levelIndex])
    this.createCheckpoints()
    this.player.reset(PLAYER_X)
    this.applyLevelLook()
    this.drawProgress()
    this.cameras.main.setBackgroundColor(this.levels[this.levelIndex].background)
    this.announceLevel('level')
  }

  update(_time: number, deltaMs: number): void {
    if (this.paused || this.transitioning) return

    const dt = deltaMs / 1000
    this.player.update(dt)
    this.drawStamina()

    if (this.dropWait !== null) {
      // Die Welt steht, bis Gauß gelandet ist und kurz Zeit zum Schauen hatte.
      if (this.player.isGrounded) this.dropWait -= dt
      if (this.dropWait <= 0) this.dropWait = null
      return
    }

    if (this.isLavaLevel && this.player.feetY >= GROUND_TOP_Y - 1) {
      this.fallIntoLava()
      return
    }

    if (this.worldSpeed < SCROLL_SPEED) {
      this.worldSpeed = Math.min(SCROLL_SPEED, this.worldSpeed + SPEED_ACCEL * dt)
    }
    // Hecht: die Welt rast schneller an Gauß vorbei, solange er flach durch die Luft fliegt.
    if (this.player.isGliding) {
      this.hechtBoost = HECHT_SPEED_BOOST
    } else {
      this.hechtBoost = Math.max(0, this.hechtBoost - HECHT_BOOST_DECAY * dt)
    }
    const speed = this.worldSpeed + this.hechtBoost
    for (const obstacle of this.obstacles) obstacle.body.setVelocityX(-speed)
    for (const portal of this.portals) portal.body.setVelocityX(-speed)
    for (const plant of this.plants) plant.x -= speed * dt
    this.terrain.scroll += speed * dt
    this.terrain.render()
    // Der flache Basisboden scrollt mit der Welt mit, sonst wirkt er wie an Gauß festgeklebt.
    const base = this.groundScroll
    if (base) {
      base.grass.tilePositionX = this.terrain.scroll / base.grassScale
      base.dirt.tilePositionX = this.terrain.scroll / base.dirtScale
    }
    this.updateCheckpoints()
    this.background.tilePositionX += speed * dt * BACKGROUND_PARALLAX

    this.plantTimer -= dt
    if (this.plantTimer <= 0 && !this.isLavaLevel) {
      this.spawnPlant()
      this.plantTimer = Phaser.Math.FloatBetween(PLANT_GAP_MIN, PLANT_GAP_MAX)
    }

    const level = this.levels[this.levelIndex]
    // Die Levelzeit folgt der tatsächlich zurückgelegten Strecke (schneller beim Hecht, langsamer nach
    // einem Rückstoß), damit Hindernisse, Vögel und Gelände zueinander passend bleiben.
    this.levelElapsed += (dt * speed) / SCROLL_SPEED

    while (this.eventPointer < level.events.length) {
      const event = level.events[this.eventPointer]
      if (event.t0 - SPAWN_LEAD > this.levelElapsed) break
      this.spawnEvent(event)
      this.eventPointer++
    }
    this.updateBirds()

    this.obstacles = this.obstacles.filter((obstacle) => {
      if (obstacle.isOffscreen) {
        obstacle.destroy()
        return false
      }
      return true
    })

    this.portals = this.portals.filter((portal) => {
      if (portal.isOffscreen) {
        portal.destroy()
        return false
      }
      return true
    })

    this.plants = this.plants.filter((plant) => {
      if (plant.x < -PLANT_HEIGHT) {
        plant.destroy()
        return false
      }
      return true
    })

    this.updateScenery()
    this.drawProgress()

    if (this.levelElapsed >= this.levels[this.levelIndex].duration) {
      this.finishLevel()
    }
  }
}
