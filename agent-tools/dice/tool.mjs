// An example of an agent tool, and a useful one: fair dice. An agent asked to "roll a die"
// without a tool can only make a number up. See docs/agent-tools.md.
import { randomInt } from 'node:crypto';

export default function ({ tool, z, hub }) {
  tool(
    'roll_dice',
    {
      title: 'Roll dice',
      description:
        'Rolls real dice and returns each result. Use it whenever the person asks for a roll, a coin flip (one ' +
        'two-sided die: 1 is heads) or a random pick, instead of choosing a number yourself.',
      input: {
        count: z.number().int().min(1).max(20).optional().describe('How many dice (default 1).'),
        sides: z.number().int().min(2).max(1000).optional().describe('Sides on each die (default 6).'),
      },
    },
    ({ count = 1, sides = 6 }) => {
      const rolls = Array.from({ length: count }, () => randomInt(1, sides + 1));
      try {
        // A small flourish in the window. The roll still counts when no window is open.
        hub.stage({ op: 'effect', effect: 'burst', at: 'character', seconds: 1 });
      } catch {
        // No window.
      }
      const total = rolls.reduce((sum, n) => sum + n, 0);
      return count === 1 ? `Rolled a ${rolls[0]}.` : `Rolled ${rolls.join(', ')}: ${total} in all.`;
    },
  );
}
