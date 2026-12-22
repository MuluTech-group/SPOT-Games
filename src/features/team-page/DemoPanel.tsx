import type { GamePanelProps } from './GameArea';

/** Fake game id used by the demo panel to prove the game panel registry works. */
export const DEMO_GAME_ID = 'demo';

/** Demo game panel: shown only while the demo game is open. */
export default function DemoPanel({ team }: GamePanelProps) {
  return (
    <div className="game-panel" data-testid="demo-panel">
      <h3>Demo game</h3>
      <p>The demo game is open for {team.name}.</p>
    </div>
  );
}
