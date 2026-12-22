import Phaser from 'phaser'
import colors from '../../theme/colors'

const themeColor = (hex: string): number => Phaser.Display.Color.HexStringToColor(hex).color

/** Fallgeschwindigkeit der Feder in px/s. */
const FALL_SPEED = 90
/** Abstand der Federmitte zum Boden, wenn sie liegt. */
const REST_OFFSET = 14
/** Größe der Einsammel-Hitbox. */
const SIZE = 26

/** Power-up: Eine Feder, die ein besiegter Vogel fallen lässt. Eingesammelt gibt sie höhere Sprünge. */
export class Feather {
  private readonly container: Phaser.GameObjects.Container
  private readonly getFloorY: (x: number) => number
  private readonly baseAngle = -25
  private age = 0
  private landed = false

  constructor(scene: Phaser.Scene, x: number, y: number, getFloorY: (x: number) => number) {
    this.getFloorY = getFloorY
    const quill = scene.add.rectangle(0, 4, 2, 26, themeColor(colors.text)).setAngle(0)
    const vane = scene.add.ellipse(0, -2, 12, 28, themeColor(colors.accent))
    const glow = scene.add.ellipse(0, 0, 30, 40, themeColor(colors.accent), 0.25)
    this.container = scene.add.container(x, y, [glow, vane, quill])
    this.container.setAngle(this.baseAngle)
    this.container.setDepth(0.8)
  }

  get x(): number {
    return this.container.x
  }

  /** Bewegt die Feder mit der Welt nach links und lässt sie sanft nach unten schweben. */
  update(dt: number, worldSpeed: number): void {
    this.age += dt
    this.container.x -= worldSpeed * dt

    const restY = this.getFloorY(this.container.x) - REST_OFFSET
    if (!this.landed) {
      this.container.y = Math.min(restY, this.container.y + FALL_SPEED * dt)
      this.container.setAngle(this.baseAngle + Math.sin(this.age * 6) * 28)
      if (this.container.y >= restY) this.landed = true
    } else {
      this.container.y = restY + Math.sin(this.age * 4) * 2
      this.container.setAngle(this.baseAngle)
    }
  }

  overlaps(rect: Phaser.GameObjects.Rectangle): boolean {
    const bounds = rect.getBounds()
    return Phaser.Geom.Intersects.RectangleToRectangle(
      bounds,
      new Phaser.Geom.Rectangle(this.container.x - SIZE / 2, this.container.y - SIZE / 2, SIZE, SIZE),
    )
  }

  get isOffscreen(): boolean {
    return this.container.x < -40
  }

  destroy(): void {
    this.container.destroy()
  }
}
