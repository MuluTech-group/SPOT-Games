import type { Db } from '../lib/db/types';
import { defaultSettings } from '../lib/domain/seed';

/**
 * Small, easy to add up points and timers for tests about how the games work.
 * They are saved as settings, so these tests do not change when the app's default values do.
 * The default values have their own tests in src/features/scoring/defaultValues.test.tsx.
 */
export async function setSimplePoints(db: Db, eventId: string): Promise<void> {
  const emoji: Record<string, number> = { easy: 1, medium: 2, hard: 3, extreme: 5, riddle: 3, orthodox: 3 };
  const { scoring } = defaultSettings();
  await db.update('events/' + eventId + '/settings', {
    scoring: {
      categories: scoring.categories.map((c) => {
        if (c.id === 'gathering') {
          return {
            ...c,
            activities: [
              { id: 'early-arrival', name: 'Early arrival', points: 1 },
              { id: 'gratitude-wall', name: 'Gratitude wall', points: 2 },
              { id: 'letter-to-myself', name: 'Letter to myself', points: 2 },
              { id: 'icebreaker', name: 'Icebreaker', points: 2 },
              { id: 'photo-booth', name: 'Photo booth', points: 2 },
            ],
          };
        }
        return {
          ...c,
          activities: c.activities.map((a) => ({ ...a, points: emoji[a.id.replace('emoji-', '')] ?? a.points })),
        };
      }),
    },
    timers: {
      timers: [
        { id: 'emoji', name: 'Emoji puzzle', seconds: 20 },
        { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 20 },
        { id: 'verse', name: 'Scrambled verse', seconds: 600 },
        { id: 'family-feud', name: 'Family Feud', seconds: 90 },
      ],
    },
    speedBonus: [0, 0, 0],
    feudRankPoints: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  });
}
