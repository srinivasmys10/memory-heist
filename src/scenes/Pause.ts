import type * as Phaser from 'phaser';
import { SCENES } from '../config/constants';
import { getStore } from '../storage/store';
import { StubScene, type StubAction } from './BaseScene';

/** Overlay launched on top of the paused Game scene. */
export class PauseScene extends StubScene {
  protected override fadeOnEnter = false;

  constructor() {
    super(SCENES.pause, {
      heading: 'Paused',
      blurb: 'Take a breath. The guards will wait.',
      milestone: '',
      backLabel: 'Quit to title',
    });
  }

  protected override actions(data: object): StubAction[] {
    // The Game scene passes its own start data, so Restart replays the same heist.
    const restart: unknown = 'restart' in data ? data.restart : undefined;
    const restartData = typeof restart === 'object' && restart !== null ? restart : {};
    return [
      {
        label: 'Resume',
        variant: 'primary',
        onPress: () => {
          this.resumeHeist();
        },
      },
      {
        label: 'Restart',
        onPress: () => {
          // Starting a paused scene restarts it; this overlay stops itself.
          this.scene.start(SCENES.game, restartData);
        },
      },
      {
        label: 'Settings',
        onPress: () => {
          this.go(SCENES.settings);
        },
      },
      {
        label: 'How to Play',
        onPress: () => {
          this.go(SCENES.howToPlay);
        },
      },
    ];
  }

  protected override headingFor(data: object): string {
    return 'restored' in data && data.restored === true ? 'Heist restored' : 'Paused';
  }

  protected override blurbFor(data: object): string {
    return 'restored' in data && data.restored === true
      ? 'Right where you left it: same room, same tick, same time left. Resume when you are ready.'
      : 'Take a breath. The guards will wait. Your heist is saved, so you can close the tab and come back.';
  }

  protected override back(): void {
    // Quitting on purpose abandons the heist (closing the tab keeps it for Resume).
    getStore().clearActiveRun();
    this.scene.stop(SCENES.game);
    this.go(SCENES.title);
  }

  protected override onEscape(): void {
    this.resumeHeist();
  }

  protected override drawBackdrop(
    g: Phaser.GameObjects.Graphics,
    width: number,
    height: number,
  ): void {
    g.fillStyle(this.palette.ink, 0.82).fillRect(0, 0, width, height);
  }

  private resumeHeist(): void {
    this.scene.resume(SCENES.game);
    this.scene.stop();
  }
}
