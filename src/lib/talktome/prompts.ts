/**
 * Curated starter prompts for Talk2Me.
 * Grouped by the training source whose style they mirror:
 *   DailyDialog, SODA, BST/PersonaChat, EmpatheticDialogues, MultiWOZ, synth_QA
 */
export const DAILY_SMALL_TALK_PROMPTS: readonly string[] = [
  // ── Greetings & Daily Check-ins ──
  "Did you sleep well last night?",
  "Are you having a good day so far?",
  "Have you been busy this week?",
  "Do you feel tired today?",
  "Did you get a chance to rest over the weekend?",
  "Are you feeling better today?",
  "Is this week going by fast for you too?",
  "Did you have a good morning?",

  // ── Food, Coffee & Dining ──
  "Have you had lunch yet?",
  "Do you want to grab a cup of coffee?",
  "Are you hungry right now?",
  "Do you like iced matcha?",
  "Did you cook dinner at home last night?",
  "Would you rather have pasta or rice tonight?",
  "Is that soup too salty for you?",
  "Do you want to split a dessert?",
  "Do you prefer hot coffee or iced coffee?",
  "Have you tried that new cafe down the street?",

  // ── Plans, Schedules & Errands ──
  "Are you free this Saturday?",
  "Can we meet at 6 PM near the station?",
  "Are you heading home right now?",
  "Do you have any plans for tonight?",
  "Did you remember to bring your umbrella?",
  "Are you going to the supermarket later?",
  "Do you want to go for a walk after dinner?",
  "Is 7:30 tonight okay for you?",
  "Will you be at the office tomorrow morning?",
  "Do you need a ride to the airport?",

  // ── Work, Study & Focus ──
  "Did you finish your presentation yet?",
  "Are you still stuck in meetings?",
  "Do you work from home on Fridays?",
  "Is your boss making you stay late today?",
  "Have you started reviewing for Monday's exam?",
  "Did you get that report sent out in time?",
  "Do you want to take a quick five-minute break?",
  "Was your interview easier than you expected?",

  // ── Weather & Commute ──
  "Is it still raining outside?",
  "Do you think it's going to rain this afternoon?",
  "Was the bus late again this morning?",
  "Is the traffic bad right now?",
  "Does it feel colder today than yesterday?",
  "Did you leave your umbrella on the train?",

  // ── Hobbies, Pets & Casual Choices ──
  "Have you watched any good movies lately?",
  "Did you finish reading that book yet?",
  "Do you have any pets at home?",
  "Are you a morning person or a night owl?",
  "Do you play any musical instruments?",
  "Have you ever been to the beach in autumn?",
  "Do you prefer staying in or going out on weekends?",
  "Did you like the ending of that show?",
];

/**
 * Picks `count` unique prompts from `DAILY_SMALL_TALK_PROMPTS` using Fisher-Yates.
 */
export function pickRandomPrompts(count = 4, rng: () => number = Math.random): string[] {
  const pool = DAILY_SMALL_TALK_PROMPTS.slice();
  const limit = Math.min(Math.max(0, count), pool.length);
  for (let i = 0; i < limit; i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, limit);
}