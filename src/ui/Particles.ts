import type * as Phaser from 'phaser';
import { PARTICLES, TEXTURES } from '../config/constants';
import type { Rect } from './layout';

/**
 * Gentle ambient particles: dust drifting in the light, and small sparkle bursts. Pooled by
 * Phaser's emitter, capped per emitter. The caller skips them entirely under reduced motion.
 */
export class Dust {
  private readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private area: Rect = { x: 0, y: 0, width: 1, height: 1 };

  constructor(scene: Phaser.Scene, color: number, max: number) {
    const area = (): Rect => this.area;
    this.emitter = scene.add.particles(0, 0, TEXTURES.mote, {
      emitZone: {
        type: 'random',
        source: {
          getRandomPoint: (p: Phaser.Types.Math.Vector2Like) => {
            const a = area();
            p.x = a.x + Math.random() * a.width;
            p.y = a.y + Math.random() * a.height;
          },
        },
      },
      lifespan: { min: 4000, max: 8000 },
      speedX: { min: -6, max: 6 },
      speedY: { min: -12, max: -3 },
      scale: { start: 0.35, end: 0.1 },
      alpha: { start: 0.35, end: 0 },
      tint: color,
      frequency: 220,
      quantity: 1,
      maxAliveParticles: Math.min(max, PARTICLES.sceneMax),
      blendMode: 'ADD',
    });
  }

  setArea(rect: Rect): void {
    this.area = rect;
  }

  stop(): void {
    this.emitter.stop(true);
  }
}

export class Sparkle {
  private readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor(scene: Phaser.Scene, color: number) {
    this.emitter = scene.add.particles(0, 0, TEXTURES.mote, {
      emitting: false,
      lifespan: { min: 350, max: 700 },
      speed: { min: 30, max: 90 },
      scale: { start: 0.4, end: 0 },
      alpha: { start: 0.9, end: 0 },
      tint: color,
      maxAliveParticles: PARTICLES.sceneMax,
      blendMode: 'ADD',
    });
  }

  burst(x: number, y: number, count: number = PARTICLES.burst): void {
    this.emitter.explode(count, x, y);
  }
}
