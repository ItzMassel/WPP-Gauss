import Phaser from 'phaser'
import {Player} from '../entities/Player'
import {Portal} from '../entities/Portal'
import {Obstacle} from '../entities/Obstacle'
import {Checkpoint} from '../entities/Checkpoint'
import {Bird} from '../entities/Bird'
import {Feather} from '../entities/Feather'
import {GRASS_CROP_RATIO, Terrain} from '../entities/Terrain'
import colors from '../../theme/colors'
import {randomQuestion, type MathQuestion} from '../data/questions'
import {LEVELS, LEVEL_DURATION, type LevelEvent} from '../data/levels'
import {BIRD_OWN_SPEED, FEATHER_DURATION, HECHT_BOOST_DECAY, HECHT_SPEED_BOOST, KNOCKBACK_DISTANCE, MAX_HP, SCROLL_SPEED, SPEED_ACCEL} from '../data/physics'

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

/** Position/Größe der Ausdauer-Leiste (Hecht-Ladezeit) oben links im Spielfeld. */
const STAMINA_X = 16
const STAMINA_Y = 28
const STAMINA_WIDTH = 140
const STAMINA_HEIGHT = 10

const themeColor = (hex: string): number => Phaser.Display.Color.HexStringToColor(hex).color

export const EVT_QUESTION = 'gauss-runner:question'
export const EVT_ANSWER = 'gauss-runner:answer'
export const EVT_LEVEL = 'gauss-runner:level'
export const EVT_HP = 'gauss-runner:hp'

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
  private feathers: Feather[] = []
  private terrain!: Terrain
  private paused = false
  private activePortal: Portal | null = null

  private levelIndex = 0
  private levelElapsed = 0
  private eventPointer = 0
  private checkpoints: Checkpoint[] = []
  /** Anzahl erreichter Checkpoints; 0 = Neustart am Levelanfang. */
  private reachedCheckpoints = 0

  private background!: Phaser.GameObjects.TileSprite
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
  private featherLabel!: Phaser.GameObjects.Text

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
    Bird.preload(this)
    for (let i = 1; i <= 5; i++) this.load.image(`player-${i}`, `player/${i}.png`)
  }

  create(): void {
    this.cameras.main.setBackgroundColor(LEVELS[0].background)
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
    this.terrain.load(this.levelIndex)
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
    this.featherLabel = this.add
      .text(STAMINA_X, STAMINA_Y + STAMINA_HEIGHT + 6, '', {fontFamily: 'Georgia, serif', fontSize: '10px', color: colors.accent})
      .setDepth(100)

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

  private onJumpInput(): void {
    if (this.paused) return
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

  private announceLevel(reason: LevelBanner['reason']): void {
    const level = LEVELS[this.levelIndex]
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
    this.checkpoints = LEVELS[this.levelIndex].checkpoints.map(
      (t) => new Checkpoint(this, t * SCROLL_SPEED, PLAYER_X, GROUND_TOP_Y),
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
      this.healFully()
      this.announceLevel('checkpoint')
    }
  }

  /** Checkpoint erreicht: alle Leben werden aufgefüllt. */
  private healFully(): void {
    if (this.hp >= MAX_HP) return
    this.hp = MAX_HP
    this.game.events.emit(EVT_HP, this.hp)
  }

  /** Richtige Antwort: Gauß bekommt ein Leben zurück. */
  private healOne(): void {
    if (this.hp >= MAX_HP) return
    this.hp += 1
    this.game.events.emit(EVT_HP, this.hp)
  }

  /** Sammelt Federn ein, die Gauß berührt, und scrollt die übrigen mit der Welt. */
  private updateFeathers(dt: number, speed: number): void {
    for (const feather of this.feathers) feather.update(dt, speed)
    this.feathers = this.feathers.filter((feather) => {
      if (feather.overlaps(this.player.rect)) {
        this.player.grantHighJump(FEATHER_DURATION)
        feather.destroy()
        return false
      }
      if (feather.isOffscreen) {
        feather.destroy()
        return false
      }
      return true
    })
    const remaining = this.player.highJumpRemaining
    this.featherLabel.setText(remaining > 0 ? `FEDER · HOCH SPRINGEN ${Math.ceil(remaining)} s` : '')
  }

  private clearFeathers(): void {
    for (const feather of this.feathers) feather.destroy()
    this.feathers = []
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
    const {birds} = LEVELS[this.levelIndex]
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
      const {x, y} = bird.rect
      this.feathers.push(new Feather(this, x, y, (fx) => this.terrain.groundY(fx - 6, fx + 6)))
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
    this.clearFeathers()

    this.worldSpeed = SCROLL_SPEED
    this.hechtBoost = 0

    this.hp = MAX_HP
    this.game.events.emit(EVT_HP, this.hp)

    this.terrain.load(this.levelIndex)
    this.rewindTo(LEVELS[this.levelIndex].checkpoints[this.reachedCheckpoints - 1] ?? 0)
    this.player.reset(PLAYER_X)

    this.physics.resume()
    this.paused = false
    this.announceLevel('restart')
  }

  /** Setzt Karte und Gelände auf den Zeitpunkt `time` (Sekunden seit Levelbeginn). */
  private rewindTo(time: number): void {
    const {events} = LEVELS[this.levelIndex]
    this.levelElapsed = time
    this.terrain.scroll = time * SCROLL_SPEED
    this.terrain.render()
    this.updateCheckpoints()

    const {birds} = LEVELS[this.levelIndex]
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
    this.healOne()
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
    this.clearFeathers()
    this.birdPointer = 0

    this.levelIndex = (this.levelIndex + 1) % LEVELS.length
    this.levelElapsed = 0
    this.eventPointer = 0
    this.reachedCheckpoints = 0

    this.terrain.load(this.levelIndex)
    this.createCheckpoints()
    this.cameras.main.setBackgroundColor(LEVELS[this.levelIndex].background)
    this.announceLevel('level')
  }

  update(_time: number, deltaMs: number): void {
    if (this.paused) return

    const dt = deltaMs / 1000
    this.player.update(dt)
    this.drawStamina()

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
    if (this.plantTimer <= 0) {
      this.spawnPlant()
      this.plantTimer = Phaser.Math.FloatBetween(PLANT_GAP_MIN, PLANT_GAP_MAX)
    }

    const level = LEVELS[this.levelIndex]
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
    this.updateFeathers(dt, speed)

    this.obstacles =this.obstacles.filter((obstacle) => {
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

    if (this.levelElapsed >= LEVEL_DURATION) {
      this.advanceLevel()
    }
  }
}
