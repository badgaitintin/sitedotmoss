/**
 * Curated daily small-talk starter prompts for Talk2Me.
 */
export const DAILY_SMALL_TALK_PROMPTS: readonly string[] = [
  // Greetings & Catch-ups
  "Hey, how's your day going so far?",
  'Long time no see! What have you been up to lately?',
  'Did you sleep well last night? You look a bit tired.',
  'How was your weekend? Did you do anything fun?',
  "I'm so glad it's finally Friday! Any plans for tonight?",
  'Can you believe how fast this week went by?',

  // Food, Coffee & Dining
  "I'm starving. What should we get for lunch today?",
  'Do you want to grab a cup of coffee before heading back?',
  'I tried that new Italian restaurant downtown last night.',
  "I'm thinking about cooking pasta tonight instead of ordering out.",
  'Have you ever tried making iced matcha at home?',
  "Let's split a dessert, I'm too full for a whole one.",

  // Plans, Schedules & Entity Recall
  'Are you still free to meet up at 6 PM near the station?',
  "Sorry I'm running about ten minutes late, traffic is crazy.",
  'Let\'s meet at the coffee shop on Main Street tomorrow morning.',
  'Do you want to go see a movie at 8 tonight?',
  "I have a dentist appointment at 2 PM, so I'll call you after.",
  'Mark and Lisa invited us over for dinner this Saturday.',

  // Work, Study & Daily Grind
  'I have been stuck in meetings since 9 in the morning.',
  'I finally finished that presentation I was working on all week.',
  'Do you have any tips for staying focused when working from home?',
  'My boss asked me to stay late today to finish a report.',
  "I'm thinking about taking a short break, my brain is fried.",
  "I have a big exam on Monday and I haven't started reviewing yet.",

  // Moods, Advice & Casual Chat
  "I'm a little nervous about my interview tomorrow morning.",
  'I feel so relieved now that everything is finally sorted out.',
  "Honestly, I can't decide whether to stay in or go out tonight.",
  'Do you ever feel like you just need a whole weekend to do nothing?',
  'I accidentally left my umbrella on the train this morning.',
  'My phone battery died right before I got home.',

  // Hobbies, Travel & Pets
  "I'm planning a short weekend trip to the beach next month.",
  'Have you watched any good shows or movies recently?',
  "I've been trying to get into running every morning before work.",
  'My cat knocked over my coffee mug right onto my desk.',
  'I want to learn how to play a few songs on the piano.',
  "What kind of music do you usually listen to when you're walking?",

  // Weather & Everyday Observations
  "It's freezing outside today, make sure you bring a jacket.",
  'The weather is finally cooling down after raining all week.',
  'This place is way more crowded than I expected.',
  'I just found a twenty-dollar bill in my old coat pocket!',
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
