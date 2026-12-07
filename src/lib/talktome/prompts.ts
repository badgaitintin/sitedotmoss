/**
 * Curated starter prompts for Talk2Me.
 * Grouped by the training source whose style they mirror:
 *   DailyDialog, SODA, BST/PersonaChat, EmpatheticDialogues, MultiWOZ, synth_QA
 */
export const DAILY_SMALL_TALK_PROMPTS: readonly string[] = [
  // ── DailyDialog: everyday chit-chat ──
  "Hi, Tom! Long time no see. How have you been?",
  "What are you doing this weekend?",
  "Do you want some more tea? It's still hot.",
  "I think it's going to rain this afternoon. Did you bring an umbrella?",
  "Can you pass me the salt, please?",
  "This soup tastes a little too salty for me.",
  "Where did you buy those shoes? They look really comfortable.",
  "I'm going to the supermarket. Do you need anything?",
  "Did you finish reading the book I lent you?",
  "The bus was late again this morning.",
  "Happy birthday! I got you something small.",
  "What time does the museum open on Sundays?",
  "I'm thinking of buying a new laptop next month.",
  "Let's go for a walk after dinner.",
  "Have you seen the news about the new train line?",

  // ── SODA: short social narratives ──
  "My neighbor brought over a plate of cookies this morning, so I invited her in for coffee.",
  "I finally got the courage to ask my manager for next Tuesday off.",
  "My roommate and I got into a silly argument about whose turn it was to clean the bathroom.",
  "We spent the whole afternoon at the lake, just talking and skipping stones.",
  "I ran into an old classmate at the grocery store and we ended up chatting for an hour.",
  "My dad surprised me by fixing my bike while I was at school.",
  "I helped a stranger carry her heavy bags up the stairs today.",
  "The kids made a huge mess in the kitchen while I was on the phone.",
  "I got lost on the way to my friend's house, so she came out to find me.",
  "We're hosting a potluck on Saturday, and everyone is bringing something different.",
  "My coworker lent me her charger when mine died in the middle of a meeting.",
  "I decided to repaint my bedroom, and it took me three whole days.",
  "My little brother asked me to teach him how to ride a skateboard.",
  "Our team won trivia night, so we're all celebrating at the pub tonight.",
  "I left my wallet at the café, but the waiter ran after me to return it.",

  // ── BST / PersonaChat: persona facts plus follow-up questions ──
  "I have two dogs and I take them hiking every weekend. What about you?",
  "I'm a nurse, so my schedule changes a lot. Do you have a regular job?",
  "I grew up near the ocean, so I still miss the sound of waves at night.",
  "I'm learning to bake sourdough bread. Do you have a favorite recipe?",
  "My favorite season is autumn because I love the colors of the leaves.",
  "I play guitar in a small band with some friends from college.",
  "I'm vegetarian, but I love trying new vegetable dishes.",
  "I work as a graphic designer, mostly making posters for local events.",
  "My younger sister lives in Chicago, and we talk every Sunday.",
  "I've been collecting vinyl records since I was sixteen.",
  "I'm allergic to cats, which is sad because I really love them.",
  "I'm trying to learn Spanish on my own. Do you speak any other languages?",
  "I love old science fiction movies. Do you have a favorite one?",
  "I'm a morning person, so I usually go to the gym before work.",
  "Did you know octopuses have three hearts? I read that somewhere last week.",

  // ── EmpatheticDialogues: emotional situations ──
  "I felt so lonely after my best friend moved to another country.",
  "I got really anxious waiting for my test results this morning.",
  "I was so proud when my son finally finished his first marathon.",
  "I feel terrible that I yelled at my sister yesterday over nothing.",
  "My grandmother passed away last month and I still can't believe it.",
  "I got a job offer today, and I'm excited but also a little scared.",
  "I keep putting off my thesis and I feel like I'm failing.",
  "I was so embarrassed when I tripped on stage during the school play.",
  "My cat has been sick, and the vet bills are stressing me out.",
  "I feel stuck in my job and I don't know what I want to do next.",
  "I got into a fight with my roommate, and now the apartment feels so tense.",
  "I finally finished a painting I'd been working on for months, and I feel amazing.",
  "I'm nervous about moving to a new city where I don't know anyone.",
  "I was really disappointed when the concert was cancelled at the last minute.",
  "I miss my hometown during the holidays, even though I love where I live now.",

  // ── MultiWOZ: task-oriented requests ──
  "I'm looking for a cheap Italian restaurant in the centre of town.",
  "Can you help me find a hotel with free parking near the train station?",
  "I need a taxi to the airport by 7 a.m. tomorrow.",
  "What time is the next train to Cambridge on Friday?",
  "I'd like to book a table for four at 7:30 tonight.",
  "Are there any free attractions in the north part of the city?",
  "I want a four-star hotel in the moderate price range.",
  "Could you give me the phone number of the nearest police station?",
  "I'm looking for a place to eat near the museum that serves vegetarian food.",
  "Please book a room for two nights starting this Thursday.",
  "What's the address of the restaurant you recommended?",
  "I need to check out by noon. Is a late checkout possible?",
  "Is there a bus from the city center to the stadium on Sunday?",
  "I'm looking for a museum to visit with my kids this afternoon.",
  "Can you find a train that arrives before 10 a.m. on Monday?",

  // ── synth_QA: factual questions ──
  "What is the difference between weather and climate?",
  "How does a refrigerator keep food cold?",
  "Why is the sky blue during the day?",
  "Who wrote the novel Pride and Prejudice?",
  "How many bones are in the adult human body?",
  "Why do leaves change color in the fall?",
  "What is the capital of Australia, and why isn't it Sydney?",
  "How do vaccines help the immune system?",
  "What causes the ocean to be salty?",
  "Why do we get hiccups?",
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