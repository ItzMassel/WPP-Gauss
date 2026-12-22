import Phaser from 'phaser'

/** Höhe der Türöffnung; breit und hoch genug, dass Gauß hineinpasst. */
const DOOR_WIDTH = 56
const DOOR_HEIGHT = 92

/** Das Haus am Ende von Level 1. `x` ist die Mitte der Tür, `groundY` die Bodenoberkante. */
export function createHouse(scene: Phaser.Scene, groundY: number): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics().setDepth(-0.8)
  g.y = groundY
  // Wand, Dach, Schornstein
  g.fillStyle(0x5a2f1c).fillRect(62, -250, 26, 60)
  g.fillStyle(0xc28a60).fillRect(-90, -170, 230, 170)
  g.fillStyle(0x7a2e22).fillTriangle(-112, -166, 25, -258, 162, -166)
  g.fillStyle(0x6e3a22)
  for (const x of [-90, 134]) g.fillRect(x, -170, 6, 170)
  g.fillRect(-90, -12, 230, 12)
  // Fenster mit warmem Licht
  for (const [x, y] of [[-72, -138], [56, -138], [56, -72]]) {
    g.fillStyle(0x6e3a22).fillRect(x, y, 48, 44)
    g.fillStyle(0xffd27a).fillRect(x + 6, y + 6, 36, 32)
    g.fillStyle(0x6e3a22).fillRect(x + 22, y + 6, 4, 32).fillRect(x + 6, y + 20, 36, 4)
  }
  drawDoor(g)
  return g
}

/** Die offene Tür von innen, durch die Gauß in Level 2 gerade hereingekommen ist. */
export function createDoor(scene: Phaser.Scene, floorY: number): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics().setDepth(-0.8)
  g.y = floorY
  drawDoor(g)
  return g
}

function drawDoor(g: Phaser.GameObjects.Graphics): void {
  g.fillStyle(0x4a2414).fillRect(-DOOR_WIDTH / 2 - 7, -DOOR_HEIGHT - 7, DOOR_WIDTH + 14, DOOR_HEIGHT + 7)
  g.fillStyle(0x1c0d08).fillRect(-DOOR_WIDTH / 2, -DOOR_HEIGHT, DOOR_WIDTH, DOOR_HEIGHT)
  g.fillStyle(0xffb050, 0.35).fillRect(-DOOR_WIDTH / 2 + 8, -DOOR_HEIGHT + 10, DOOR_WIDTH - 16, DOOR_HEIGHT - 10)
}
