import Phaser from 'phaser'
import {BIRD_CLEARANCE, BIRD_HEIGHT, BIRD_OWN_SPEED, BIRD_WIDTH, SCROLL_SPEED} from '../data/physics'

const FLAP_ANIM_KEY = 'bird-flap'
const FLAP_FRAME_RATE = 9
/** Skalierung der 400x310 px großen Grafiken (1 Flügel oben, 2 Flügel unten, 3 Gleiten). */
const SCALE = 0.15
/** Höhe der Körpermitte in der Grafik (0 = oben, 1 = unten) — dort sitzt die Hitbox. */
const BODY_ORIGIN_Y = 170 / 310
/** Bis zu diesem Abstand zu Gauß fliegt der Vogel flach; weiter rechts kommt er im Sturzflug von oben. */
const LEVEL_FLIGHT_DISTANCE = 170
const DIVE_DISTANCE = 450
const DIVE_HEIGHT = 140

/**
 * Ein Vogel, der Gauß entgegenfliegt. Seine Position hängt nur von der Levelzeit ab, dadurch trifft
 * er auch nach Hecht, Rückstoß oder Neustart an derselben Stelle der Karte ein.
 */
export class Bird {
  /** Unsichtbare Hitbox. */
  readonly rect: Phaser.GameObjects.Rectangle

  private readonly sprite: Phaser.GameObjects.Sprite
  private readonly arrival: number
  private readonly playerX: number
  private readonly lowY: number

  static preload(scene: Phaser.Scene): void {
    for (let i = 1; i <= 3; i++) scene.load.image(`bird-${i}`, `bird/${i}.png`)
  }

  /** `arrival`: Levelzeit in Sekunden, zu der der Vogel bei Gauß ist. */
  constructor(scene: Phaser.Scene, arrival: number, playerX: number, groundTopY: number) {
    this.arrival = arrival
    this.playerX = playerX
    this.lowY = groundTopY - BIRD_CLEARANCE - BIRD_HEIGHT / 2

    if (!scene.anims.exists(FLAP_ANIM_KEY)) {
      scene.anims.create({
        key: FLAP_ANIM_KEY,
        frames: [1, 3, 2, 3].map((i) => ({key: `bird-${i}`})),
        frameRate: FLAP_FRAME_RATE,
        repeat: -1,
      })
    }

    // Erst außerhalb des Bildes anlegen; update() setzt die richtige Position.
    this.rect = scene.add.rectangle(2000, this.lowY, BIRD_WIDTH, BIRD_HEIGHT, 0x000000, 0)
    scene.physics.add.existing(this.rect)
    ;(this.rect.body as Phaser.Physics.Arcade.Body).setAllowGravity(false)

    this.sprite = scene.add.sprite(2000, this.lowY, 'bird-1').setOrigin(0.5, BODY_ORIGIN_Y).setScale(SCALE).setDepth(2)
    this.sprite.play(FLAP_ANIM_KEY)
  }

  update(levelTime: number): void {
    const distance = (this.arrival - levelTime) * (SCROLL_SPEED + BIRD_OWN_SPEED)
    const dive = Phaser.Math.Clamp((distance - LEVEL_FLIGHT_DISTANCE) / (DIVE_DISTANCE - LEVEL_FLIGHT_DISTANCE), 0, 1)
    this.rect.setPosition(this.playerX + distance, this.lowY - dive * DIVE_HEIGHT)
    this.sprite.setPosition(this.rect.x, this.rect.y)
  }

  /** Hält den Flügelschlag an, solange das Spiel pausiert. */
  pause(): void {
    this.sprite.anims.pause()
  }

  resume(): void {
    this.sprite.anims.resume()
  }

  get isOffscreen(): boolean {
    return this.rect.x < -80
  }

  /** Zerstörungs-Animation: Der Vogel wird platt gedrückt, wirbelt davon, fällt und blendet aus. */
  defeat(): void {
    const scene = this.sprite.scene
    const sprite = this.sprite
    this.rect.destroy()
    sprite.anims.stop()
    sprite.setTexture('bird-2')

    // Erst platt gedrückt ...
    scene.tweens.add({
      targets: sprite,
      scaleX: SCALE * 1.4,
      scaleY: SCALE * 0.4,
      duration: 90,
      yoyo: false,
      onComplete: () => {
        // ... dann dreht er sich weg, fällt und verschwindet.
        scene.tweens.add({
          targets: sprite,
          x: sprite.x - 60,
          y: sprite.y + 90,
          angle: -270,
          alpha: 0,
          scaleX: SCALE,
          scaleY: SCALE,
          duration: 450,
          ease: 'Quad.easeIn',
          onComplete: () => sprite.destroy(),
        })
      },
    })
  }

  destroy(): void {
    this.sprite.destroy()
    this.rect.destroy()
  }
}
