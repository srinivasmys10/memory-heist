import * as Phaser from 'phaser';
import { TEXTURES } from '../config/constants';
import type { Palette } from '../config/palette';
import type { Grid } from '../logic/grid';
import type { BoardMetrics } from '../ui/layout';
import { drawRoom } from './TileView';

/**
 * The lit room, rendered once into a device-resolution canvas texture and shown as one Image.
 * Nothing is redrawn per frame; the texture is rebuilt only when the board size changes.
 */
export class RoomView {
  private readonly image: Phaser.GameObjects.Image;
  private readonly texture: Phaser.Textures.CanvasTexture;
  private readonly palette: Palette;
  private grid: Grid;
  private metrics: BoardMetrics | null = null;
  private drawnTilePx = 0;
  private drawnGrid: Grid | null = null;

  constructor(scene: Phaser.Scene, grid: Grid, palette: Palette) {
    this.grid = grid;
    this.palette = palette;
    const textures = scene.textures;
    let texture: Phaser.Textures.CanvasTexture | null = null;
    if (textures.exists(TEXTURES.room)) {
      const existing = textures.get(TEXTURES.room);
      if (existing instanceof Phaser.Textures.CanvasTexture) texture = existing;
      else textures.remove(TEXTURES.room);
    }
    texture ??= textures.createCanvas(TEXTURES.room, 1, 1);
    if (texture === null) throw new Error('Could not create the room texture');
    this.texture = texture;
    this.image = scene.add.image(0, 0, TEXTURES.room).setOrigin(0, 0);
  }

  setGrid(grid: Grid): void {
    this.grid = grid;
    if (this.metrics !== null) this.layout(this.metrics);
  }

  layout(metrics: BoardMetrics): void {
    this.metrics = metrics;
    const px = metrics.tilePx * this.grid.width;
    if (metrics.tilePx !== this.drawnTilePx || this.drawnGrid !== this.grid) {
      this.texture.setSize(px, px);
      drawRoom(this.texture.getContext(), this.grid, metrics.tilePx, this.palette);
      this.texture.refresh();
      this.drawnTilePx = metrics.tilePx;
      this.drawnGrid = this.grid;
      this.image.setTexture(TEXTURES.room);
    }
    this.image.setPosition(metrics.x, metrics.y).setDisplaySize(metrics.size, metrics.size);
  }

  /** Tile index (y * width + x) under a world point, or -1. */
  tileIndexAt(worldX: number, worldY: number): number {
    const m = this.metrics;
    if (m === null) return -1;
    const x = Math.floor((worldX - m.x) / m.tile);
    const y = Math.floor((worldY - m.y) / m.tile);
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return -1;
    return y * this.grid.width + x;
  }

  setVisible(visible: boolean): void {
    this.image.setVisible(visible);
  }
}
