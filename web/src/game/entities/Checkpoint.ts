import Phaser from 'phaser'
import colors from '../../theme/colors'

const POLE_HEIGHT = 72
const POLE_WIDTH = 4
const FLAG_WIDTH = 30
const FLAG_HEIGHT = 20

const themeColor = (hex: string): number => Phaser.Display.Color.HexStringToColor(hex).color

/** Platzhalter-Flagge, die einen Checkpoint auf der Map markiert (ohne Kollision). */
export class Checkpoint {
  /** Position in px ab Levelanfang, gemessen wie Terrain.scroll. */
  readonly distance: number

  private readonly playerX: number
  private readonly container: Phaser.GameObjects.Container
  private readonly flag: Phaser.GameObjects.Triangle

  constructor(scene: Phaser.Scene, distance: number, playerX: number, groundTopY: number) {
    this.distance = distance
    this.playerX = playerX

    const pole = scene.add.rectangle(0, 0, POLE_WIDTH, POLE_HEIGHT, themeColor(colors.text)).setOrigin(0.5, 1)
    this.flag = scene.add
      .triangle(POLE_WIDTH / 2, -POLE_HEIGHT, 0, 0, FLAG_WIDTH, FLAG_HEIGHT / 2, 0, FLAG_HEIGHT, themeColor(colors.textMuted))
      .setOrigin(0, 0)
    this.container = scene.add.container(0, groundTopY, [pole, this.flag])
    this.container.setDepth(-0.5) // vor den Deko-Pflanzen, hinter dem Spieler
  }

  /** Färbt die Flagge golden, sobald der Checkpoint erreicht ist. */
  activate(): void {
    this.flag.setFillStyle(themeColor(colors.accent))
  }

  /** Die Flagge steht bei Gauß, wenn `scroll` ihrer `distance` entspricht. */
  update(scroll: number): void {
    this.container.x = this.playerX + this.distance - scroll
  }

  destroy(): void {
    this.container.destroy()
  }
}
