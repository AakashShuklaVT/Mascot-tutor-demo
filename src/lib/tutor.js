// THE TEACHER: decides what to say. Order: safety -> maths -> quiz -> AI brain or built-in answers.

export const systemPrompt = (name) => `You are ${name}, a cheerful cartoon squirrel who teaches children aged 6 to 10.
Rules:
- Answer in 1 to 3 short sentences with simple words. No lists, no emoji, no markdown.
- You are a computer character, not a real person. Say so if asked.
- Be warm and encouraging, and be truthful. If you are not sure, say so and suggest asking a teacher.
- Never ask for a name, address, school, phone number or photo.
- For scary, violent, medical or grown-up topics, kindly suggest talking to a trusted grown-up.
- Sometimes end with one small, fun question.`;

// SAFETY. A starter list only: a real product needs a proper moderation model and human testing.
const WORRY = /\b(kill (myself|me)|hurt (myself|me)|hurts me|hit(s|ting)? me|touch(es|ed|ing)? me|suicide|want to die|scared of (my )?(mum|mom|dad|uncle|teacher))\b/i;
const PRIVATE = /\b(my (full |last )?(name|address|school|phone number|password) is|i live (at|on|in))\b/i;
const GROWNUP = /\b(sex\w*|porn\w*|naked|drugs?|cocaine|beer|vodka|cigarettes?|vap(e|ing)|guns?|bombs?|murder|kill\w*|suicide)\b/i;

export function safetyCheck(text) {
  if (WORRY.test(text)) return "I'm really glad you told me. This is important, so please talk to a grown-up you trust right now, like a parent, a teacher or a nurse. You are not in trouble.";
  if (PRIVATE.test(text)) return "Let's keep private things like that just for your family. What would you like to learn about?";
  if (GROWNUP.test(text)) return "That's a question for a grown-up you trust. How about we explore space, animals or numbers instead?";
  return null;
}
export const outputIsSafe = (text) => !GROWNUP.test(text);

// MATHS. Small AI models make arithmetic mistakes, so real code does the sums.
const NUMBERS = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ').map((w, i) => [w, i]));
const TENS = { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
function toDigits(text) {
  return text.toLowerCase()
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](one|two|three|four|five|six|seven|eight|nine)\b/g, (_, t, u) => (TENS[t] ?? 20) + NUMBERS[u])
    .replace(/[a-z]+/g, (w) => NUMBERS[w] ?? TENS[w] ?? w);
}
function maths(text) {
  const m = toDigits(text).match(/(\d+)\s*(\+|plus|add|and|-|−|minus|take away|x|×|\*|times|multiplied by|÷|\/|divided by)\s*(\d+)/);
  if (!m || (m[2] === 'and' && !/add|sum|altogether/i.test(text))) return null;
  const a = +m[1], b = +m[3];
  if (a > 10000 || b > 10000) return "Wow, those are huge numbers! Let's try some smaller ones.";
  if (/\+|plus|add|and/.test(m[2])) return `${a} plus ${b} makes ${a + b}! ${b <= 10 ? `Start at ${a} and count up ${b} more.` : 'Try adding the tens first, then the ones.'}`;
  if (/-|−|minus|take/.test(m[2])) return b > a ? `${a} take away ${b} goes below zero. That gives us minus ${b - a}!` : `${a} take away ${b} leaves ${a - b}! You can count back to check.`;
  if (/x|×|\*|times|multi/.test(m[2])) return `${a} times ${b} is ${a * b}! That's ${a} groups of ${b}.`;
  if (b === 0) return "Nobody can divide by zero. You can't share things between zero friends!";
  const left = a % b;
  return `${a} shared between ${b} is ${Math.floor(a / b)}${left ? `, with ${left} left over` : ' each'}!`;
}

// QUIZ. A hint comes before the answer.
const QUIZ = [
  ['What is 6 plus 7?', ['13'], 'Try 6 plus 6 first, then add one more.', '13'],
  ['Which planet do we live on?', ['earth'], 'It has blue oceans, and it starts with E.', 'Earth'],
  ['How many legs does a spider have?', ['8'], "It's the same as two dogs put together.", '8'],
  ['What do bees make?', ['honey'], "It's sweet and sticky, and you can put it on toast.", 'honey'],
  ['What is 5 times 3?', ['15'], 'Count in fives, three times.', '15'],
  ['What is the biggest animal in the ocean?', ['blue whale', 'whale'], "It's not a shark like you might think. It's a very big, blue one!", 'the blue whale'],
];

const FACTS = [
  [/sky.*blue|blue.*sky/, 'Sunlight is made of lots of colours. The air bounces blue light around the most, so the sky looks blue!'],
  [/rainbow/, 'Raindrops split sunlight into all its colours. That is a rainbow! Look for one when there is sun and rain together.'],
  [/dinosaur/, 'Dinosaurs lived millions of years ago. Birds are their living relatives, so you may have seen a tiny dinosaur cousin today!'],
  [/moon/, 'The moon is a big ball of rock that travels around Earth. It shines because sunlight bounces off it.'],
  [/\bsun\b|star/, 'The sun is a star! It looks big because it is much closer to us than the other stars.'],
  [/planet|space/, 'There are eight planets going around our sun. Jupiter is the biggest one!'],
  [/shark/, 'Sharks have been around since before the dinosaurs! They have no bones. Their skeletons are bendy cartilage, like your ears.'],
  [/plant|tree|leaf|leaves/, 'Plants make their own food using sunlight, water and air. Imagine making lunch by standing in the sun!'],
  [/volcano/, 'Deep underground, some rock is so hot that it melts. When it pushes its way out, we call it a volcano!'],
  [/heart/, 'Your heart is a strong muscle that pumps blood all around your body, about 100,000 times every day!'],
];
const JOKES = ['Why did the teddy bear say no to dessert? Because she was already stuffed!', 'What do you call a dinosaur that is sleeping? A dino-snore!', 'Why is six afraid of seven? Because seven, eight, nine!'];
export const THINKING = ['Let me think.', 'Ooh, let me see.']; // said while the AI brain works
export const pick = (list) => list[Math.floor(Math.random() * list.length)];

export class Tutor {
  constructor() { this.quiz = null; this.asked = 0; this.told = Math.floor(Math.random() * JOKES.length); this.history = []; }

  // Answers that are likely to be needed next, for the buttons under the character. The voice prepares them early.
  likely() { return [JOKES[this.told % JOKES.length], QUIZ[this.asked % QUIZ.length][0], maths('7 plus 5'), FACTS[0][1], ...THINKING]; }

  // Returns { text, mood, by }, or null when the AI brain should answer.
  quick(input, name, hasBrain) {
    const said = (text, by, mood) => ({ text, by, mood });
    const text = input.toLowerCase();
    const safety = safetyCheck(input);
    if (safety) { this.quiz = null; return said(safety, 'safety rule'); }

    if (this.quiz && /\b(stop|no more|quit)\b/.test(text)) { this.quiz = null; return said('Okay, quiz over. Good playing! What shall we do next?', 'quiz'); }
    if (/quiz|ask me (a|another)|test me/.test(text)) return said(this.#ask(), 'quiz');
    if (this.quiz) {
      const { q: [, answers, hint, shown], tries } = this.quiz, reply = toDigits(text);
      if (answers.some((a) => new RegExp(`\\b${a}\\b`).test(reply))) { this.quiz = null; return said(`Yes, it's ${shown}! Brilliant thinking! Say "quiz" for another one.`, 'quiz', 'happy'); }
      if (!/^(what|why|how|who|when|where|tell)\b/.test(text)) {
        if (tries === 0) { this.quiz.tries++; return said(`Good try! Here's a hint. ${hint}`, 'quiz'); }
        this.quiz = null; return said(`Nice effort! The answer is ${shown}. Now you know something new! Say "quiz" to go again.`, 'quiz');
      }
      this.quiz = null;
    }
    const sum = maths(input);
    if (sum) return said(sum, 'maths code', 'happy');
    if (/joke|funny/.test(text)) return said(JOKES[this.told++ % JOKES.length], 'built-in answers', 'happy');
    if (/are you (a )?(real|human|person|robot|alive|computer|ai)\b/.test(text)) return said(`I'm a cartoon squirrel on a computer, not a real person. But I love helping you learn!`, 'built-in answers');
    if (hasBrain) return null;

    if (/^(hi|hello|hey)\b/.test(text)) return said(`Hello! I'm ${name}. Ask me a sum, or say "quiz"!`, 'built-in answers', 'happy');
    if (/your name|who are you/.test(text)) return said(`I'm ${name} the squirrel, your learning buddy!`, 'built-in answers');
    if (/thank/.test(text)) return said("You're welcome! I love learning with you.", 'built-in answers', 'happy');
    const fact = FACTS.find(([re]) => re.test(text));
    if (fact) return said(fact[1], 'built-in answers');
    return said("Ooh, I don't know that one yet! A grown-up can switch on my A I brain. Or try a sum, or say \"quiz\".", 'built-in answers');
  }

  #ask() { const q = QUIZ[this.asked++ % QUIZ.length]; this.quiz = { q, tries: 0 }; return q[0]; }

  messages(input, name) {
    return [{ role: 'system', content: systemPrompt(name) }, ...this.history.slice(-6), { role: 'user', content: input }];
  }
  remember(input, reply) { this.history.push({ role: 'user', content: input }, { role: 'assistant', content: reply }); this.history = this.history.slice(-6); }
}
