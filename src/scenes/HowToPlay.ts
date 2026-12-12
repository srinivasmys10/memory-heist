import { SCENES } from '../config/constants';
import { StubScene } from './BaseScene';

export class HowToPlayScene extends StubScene {
  constructor() {
    super(SCENES.howToPlay, {
      heading: 'How to play',
      blurb: [
        '1. Glimpse: study the room, the loot, the exit and the guard routes. Press "I\'m ready" early for a bonus.',
        '2. Blackout: the lights go out. Breathe and plan.',
        '3. Execute: move tile by tile from memory, grab the loot and reach the exit before time runs out.',
        'Bumping a wall outlines it for a moment and costs 1 second. Nothing is ever instant-fail.',
        'Guards, doors and lasers move on a fixed beat (ticks). Being seen or tripping a laser adds Heat; 3 Heat and you are caught.',
        'Dots under doors and lasers show their beat from tick 0: filled = open / on.',
        'Score: escaping, loot, then speed and early-ready bonuses (Heat-free runs only, smaller with every bump). Accuracy beats speed.',
        'Peek (Q): from tier 3, briefly re-shows the room a few seconds into a heist. Earn charges with 3-star escapes and the Daily Heist.',
        'Continue adapts: three clean, calm escapes move you up a tier; a couple of tough runs move you down one.',
        '',
        'Move: arrow keys or WASD, the on-screen arrows, a swipe (Settings), or click a tile next to you.',
        'Space ready, Q peek, P or Esc pause. Share a heist with Copy link on the result screen.',
      ].join('\n'),
      milestone: '',
    });
  }
}
