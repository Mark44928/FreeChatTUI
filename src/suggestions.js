// Starter prompts, modeled on the big chat apps: a large pool across
// categories, rolled into a handful per empty chat (one per category), with
// GitHub prompts only when a token is set. Picking one fills the composer.

export const SUGGESTION_POOL = [
  // news & web
  { label: "Global news today?", prompt: "What is the global news today? Search the web and summarize the top stories with sources.", cat: "news" },
  { label: "Tech headlines this week", prompt: "What are the biggest tech and AI news stories this week? Search the web and list the top 5.", cat: "news" },
  { label: "Sports scores right now?", prompt: "What are the latest sports scores and headlines right now? Search the web.", cat: "news" },
  { label: "Stock market today", prompt: "How are the major stock markets doing today? Search the web for the latest numbers.", cat: "news" },
  // weather & nature
  { label: "Weather in Manila?", prompt: "What's the weather in Manila right now? Use the tool.", cat: "weather" },
  { label: "Air quality in Manila", prompt: "What's the air quality in Manila right now? Use the tool and tell me if it's safe to run outside.", cat: "weather" },
  { label: "Weekend weather in Tokyo", prompt: "What's the weather forecast for Tokyo this weekend? Use the tool.", cat: "weather" },
  { label: "UV index in Manila?", prompt: "What's the UV index and air quality in Manila right now? Use the tools.", cat: "weather" },
  // money & time
  { label: "100 USD in EUR?", prompt: "How much is 100 USD in EUR and JPY right now? Use the tool.", cat: "money" },
  { label: "500 PHP to USD & SGD", prompt: "Convert 500 PHP to USD and SGD right now. Use the tool.", cat: "money" },
  { label: "Price 1 BTC in PHP?", prompt: "What is 1 Bitcoin worth in PHP and USD right now? Search the web and convert.", cat: "money" },
  { label: "Salary converter: $50k in EUR", prompt: "Convert a $50,000 annual salary to EUR monthly. Use the tool and show the math.", cat: "money" },
  { label: "Time in Tokyo vs New York", prompt: "What time is it in Tokyo and New York right now? Use the tool.", cat: "time" },
  { label: "Is London on DST now?", prompt: "Is London currently on daylight saving time? Use the tool and tell me when it changes next.", cat: "time" },
  { label: "Flight time Sydney to LA?", prompt: "If it's 9am in Sydney, what time is it in Los Angeles? Use the tool.", cat: "time" },
  // explain & learn
  { label: "Explain it like I'm five", prompt: "Explain how the internet works like I'm five, in under 150 words.", cat: "explain" },
  { label: "Context windows, with a table", prompt: "Explain how the context window works, with a small table.", cat: "explain" },
  { label: "3-bullet brief on quantum computing", prompt: "Give me a 3-bullet brief on quantum computing for a non-technical manager.", cat: "explain" },
  { label: "How does HTTPS work?", prompt: "Explain how HTTPS keeps data safe, in plain language with a simple analogy.", cat: "explain" },
  { label: "ELI5: blockchain", prompt: "Explain blockchain like I'm five, then give me the adult version in 3 sentences.", cat: "explain" },
  { label: "Summarize this in one line", prompt: "I'll paste text next. Summarize it in one line, then give me the 3 key points as bullets.", cat: "explain" },
  { label: "Teach me: recursion in 2 mins", prompt: "Teach me recursion in under 2 minutes with one tiny Python example.", cat: "explain" },
  // code & debug
  { label: "Python retry with backoff", prompt: "Write a Python function that retries a flaky HTTP call with backoff.", cat: "code" },
  { label: "JS debounce in 10 lines", prompt: "Write a debounce function in JavaScript, under 10 lines, with a tiny example.", cat: "code" },
  { label: "Python list sort by key", prompt: "Show me 3 clean ways to sort a list of dicts by a key in Python, with examples.", cat: "code" },
  { label: "CSS centering tricks", prompt: "Give me 4 modern CSS ways to center a div, with minimal code for each.", cat: "code" },
  { label: "One-liner to find huge files", prompt: "Give me a clean bash one-liner to find the 10 largest files in the current directory.", cat: "shell" },
  { label: "Git undo last commit", prompt: "How do I safely undo the last git commit without losing changes? Show the commands.", cat: "shell" },
  { label: "Debug a regex pattern", prompt: "I'll paste a regex and sample text next. Tell me why it fails and fix it.", cat: "debug" },
  { label: "Why is my loop infinite?", prompt: "I'll paste code next. Explain why the loop never ends and how to fix it.", cat: "debug" },
  // plans & lists
  { label: "7-day study plan", prompt: "Make me a 7-day study plan to learn the basics of SQL. One short session per day.", cat: "plan" },
  { label: "3-day Manila itinerary", prompt: "Plan a relaxed 3-day itinerary for a first-time visitor to Manila.", cat: "plan" },
  { label: "Weekly meal prep list", prompt: "Make a simple weekly meal prep grocery list for one person, healthy and cheap.", cat: "plan" },
  { label: "30-min morning routine", prompt: "Design a 30-minute morning routine for someone who hates mornings.", cat: "plan" },
  // write & creative
  { label: "Rewrite this email politely", prompt: "I'll paste a rough draft next. Rewrite it so it sounds clear, polite, and concise.", cat: "write" },
  { label: "Tweet this in 240 chars", prompt: "I'll paste a paragraph next. Compress it into a single tweet under 240 characters, no clickbait.", cat: "write" },
  { label: "Fix my grammar", prompt: "I'll paste text next. Fix grammar and punctuation only; keep my wording otherwise.", cat: "write" },
  { label: "Short cyberpunk story", prompt: "Write a 150-word cyberpunk story set in a rainy night market.", cat: "creative" },
  { label: "Haiku about rain", prompt: "Write a haiku about rain on a Manila street at midnight.", cat: "creative" },
  { label: "Name my coffee shop", prompt: "Brainstorm 10 names for a cozy neighborhood coffee shop. One line why each works.", cat: "creative" },
  // math & logic
  { label: "Solve: 15% tip on $84?", prompt: "What's a 15% tip on an $84 bill, and the total? Show the math.", cat: "math" },
  { label: "Percent change helper", prompt: "I'll give you two numbers next. Calculate the percent change between them.", cat: "math" },
  { label: "Quick mental math trick", prompt: "Teach me a fast mental trick to multiply any two-digit number by 11.", cat: "math" },
  // health & habits
  { label: "Stretch routine for desk workers", prompt: "Give me a 5-minute stretch routine for someone who sits at a desk all day.", cat: "health" },
  { label: "Sleep tips that actually work", prompt: "Give me 5 evidence-based tips to fall asleep faster. No supplements or gadgets.", cat: "health" },
  { label: "Parkinson's law of productivity", prompt: "Explain Parkinson's law and how it secretly eats my workday, with one fix.", cat: "health" },
  // humor & social
  { label: "One clean joke", prompt: "Tell me one clean, clever joke (not a pun).", cat: "humor" },
  { label: "Roast my to-do list style", prompt: "I'll paste three to-do items next. Roast my procrastination style, gently.", cat: "humor" },
  { label: "Birthday message for my mom", prompt: "Write a warm 3-sentence birthday message for my mom. Not cheesy.", cat: "social" },
  { label: "Apology text (short)", prompt: "I'll tell you what happened next. Draft a short, sincere apology text under 40 words.", cat: "social" },
  // travel & local
  { label: "2 days in Cebu: must-sees", prompt: "I'm visiting Cebu for 2 days. List the must-sees and one hidden gem.", cat: "travel" },
  { label: "Packing list: beach weekend", prompt: "Make a packing checklist for a 2-day beach weekend. Just the essentials.", cat: "travel" },
  { label: "Cheapest sari-sari staples", prompt: "List 10 sari-sari store staples that are cheapest in bulk, roughly sized.", cat: "travel" },
  // learning by doing
  { label: "Quiz me: world capitals", prompt: "Quiz me on world capitals. Ask one, wait for my answer, then the next.", cat: "learn" },
  { label: "Teach Spanish greetings", prompt: "Teach me 8 everyday Spanish greetings with pronunciation hints.", cat: "learn" },
  { label: "Explain like a pirate", prompt: "Explain how GPS works, but like a pirate captain telling his crew.", cat: "learn" },
  // decisions & advice
  { label: "Pros/cons: work from home?", prompt: "Give me the honest pros and cons of working from home for an introvert.", cat: "advice" },
  { label: "Should I learn Rust or Go?", prompt: "Compare learning Rust vs Go in 2026 for a backend dev. Recommend one with reasons.", cat: "advice" },
  { label: "Gift under ₱500?", prompt: "Suggest 5 practical gifts under ₱500 for a coworker. No mugs or socks.", cat: "advice" },
  // quick facts (search-backed)
  { label: "Latest iPhone news?", prompt: "What's the latest news on the newest iPhone? Search the web.", cat: "news" },
  { label: "Weather in Baguio tomorrow?", prompt: "What's the weather forecast for Baguio tomorrow? Use the tool.", cat: "weather" },
  { label: "EUR to PHP today?", prompt: "How much is 1 EUR in PHP right now? Use the tool.", cat: "money" },
  // github (only rolled when a GitHub MCP token is set)
  { label: "Triage my open issues", prompt: "List the open issues in my most recently active GitHub repository and group them by theme. Use the GitHub tools.", cat: "github" },
  { label: "Summarize open PRs", prompt: "Summarize the open pull requests in my GitHub repos: title, age, and what's blocking each. Use the GitHub tools.", cat: "github" },
  { label: "Repo health check", prompt: "I'll name a GitHub repo next. Check its open issues and recent commits and flag anything stale. Use the GitHub tools.", cat: "github" },
  // translate
  { label: "Thank you in 3 languages", prompt: "Translate \"thank you very much\" into Japanese, Korean, and Spanish, with a romanized pronunciation hint for each.", cat: "translate" },
  { label: "Explain this idiom", prompt: "I'll paste an idiom next. Explain its literal and real meaning, plus one natural example sentence.", cat: "translate" },
  { label: "Order food in Thai", prompt: "Teach me 6 phrases to order food in Bangkok, with pronunciation and a literal translation.", cat: "translate" },
  // recipe
  { label: "Dinner from 3 ingredients", prompt: "I'll name 3 ingredients next. Suggest one dinner I can make with them in under 30 minutes.", cat: "recipe" },
  { label: "Chicken meal-prep recipe", prompt: "Give me one baked chicken recipe that portions into 4 lunch boxes, with cook time.", cat: "recipe" },
  { label: "20-minute vegan lunch", prompt: "Suggest a vegan lunch I can make in 20 minutes with common supermarket ingredients.", cat: "recipe" },
  { label: "Use up these leftovers", prompt: "I'll describe leftovers next. Suggest 2 things I can make from them.", cat: "recipe" },
  // fitness
  { label: "Couch-to-5k, week one", prompt: "Write a week-one couch-to-5k plan: 3 short sessions of walking and jogging intervals, no equipment.", cat: "fitness" },
  { label: "Desk posture fixes", prompt: "Give me 4 quick fixes for desk posture I can start today, each taking under 20 seconds.", cat: "fitness" },
  { label: "Beginner home workout", prompt: "Design a 20-minute beginner home workout, no equipment, with rest times.", cat: "fitness" },
  // budget
  { label: "First budget from my salary", prompt: "I'll share my monthly take-home next. Build me a simple 50/30/20 budget with real numbers.", cat: "budget" },
  { label: "Cut my grocery bill", prompt: "Give me 6 practical ways to cut a grocery bill by 20% without eating the same meal every day.", cat: "budget" },
  { label: "Emergency fund basics", prompt: "Explain emergency funds: how much, where to keep it, and the first step if I have zero.", cat: "budget" },
  // security
  { label: "Password habits that stick", prompt: "Give me 5 password and 2FA habits a normal person can actually keep. No gimmicks.", cat: "security" },
  { label: "Is this link a scam?", prompt: "I'll paste a message or link next. Tell me the red flags and whether it looks like phishing.", cat: "security" },
  { label: "Home wifi hardening", prompt: "Checklist to harden a home wifi: router, passwords, guests, updates. Plain language.", cat: "security" },
  // productivity
  { label: "Time-box my day", prompt: "I'll list my tasks next. Time-box them into a realistic day with breaks.", cat: "productivity" },
  { label: "Inbox zero in 30 minutes", prompt: "Walk me through a 30-minute inbox-zero session, step by step.", cat: "productivity" },
  { label: "Unstick my biggest task", prompt: "I'll describe the task I keep avoiding. Break it into a 10-minute first step and why it works.", cat: "productivity" },
  // data
  { label: "CSV to JSON", prompt: "I'll paste CSV next. Convert it to JSON and show both.", cat: "data" },
  { label: "Table to bullets", prompt: "I'll paste a table next. Summarize it as 5 bullets a manager would care about.", cat: "data" },
  { label: "Log lines to CSV", prompt: "I'll paste a few log lines next. Turn them into a clean CSV with columns you choose.", cat: "data" },
  // games
  { label: "Give me 5 good riddles", prompt: "Give me 5 riddles with answers hidden until I guess. Medium difficulty.", cat: "games" },
  { label: "Text adventure, start", prompt: "Start a short text adventure: a night market at midnight. Give me 3 choices each turn.", cat: "games" },
  { label: "Play 20 questions", prompt: "Let's play 20 questions. You think of something, I guess. Start now.", cat: "games" },
  // kids
  { label: "Black holes for a 7-year-old", prompt: "Explain black holes to a 7-year-old using a kitchen analogy.", cat: "kids" },
  { label: "Why is the sky blue?", prompt: "Answer \"why is the sky blue?\" the way you'd answer a curious 6-year-old.", cat: "kids" },
  { label: "Octopus fun facts", prompt: "Tell me 5 fun facts about octopuses that a kid would love.", cat: "kids" },
  // compare
  { label: "Pixel vs iPhone under ₱30k", prompt: "Compare a mid-range Pixel and an older iPhone under ₱30,000. Recommend one for a heavy texter.", cat: "compare" },
  { label: "Kotlin or Java first?", prompt: "Should a beginner learn Kotlin or Java first in 2026? Give a straight answer with reasons.", cat: "compare" },
  { label: "Rent vs buy, quick math", prompt: "Explain the rent-vs-buy math with a simple example: when does buying actually win?", cat: "compare" },
  // career
  { label: "Resume bullets from my week", prompt: "I'll describe what I did this week. Turn it into 4 strong resume bullets.", cat: "career" },
  { label: "Interview: tell me about yourself", prompt: "Help me answer \"tell me about yourself\" for a junior dev interview: structure plus a 45-second example.", cat: "career" },
  { label: "Ask-for-raise script", prompt: "Draft a short, confident script to ask for a raise, plus the 2 numbers I should bring.", cat: "career" },
  // more of the classics
  { label: "What changed in AI this week?", prompt: "Summarize the biggest AI developments this week with sources. Search the web.", cat: "news" },
  { label: "Rain this week in Manila?", prompt: "Will it rain in Manila this week? Use the tool and give me the driest day.", cat: "weather" },
  { label: "Diff vs merge, simply", prompt: "Explain the difference between diff and merge with a tiny example.", cat: "explain" },
  { label: "SQL window function example", prompt: "Show one practical SQL window-function example with before/after rows.", cat: "code" },
  { label: "Explain this stack trace", prompt: "I'll paste a stack trace next. Explain the root cause in plain language and the fix.", cat: "debug" },
  { label: "Weekend project plan", prompt: "I'll describe an idea next. Turn it into a weekend project plan with a tiny first step.", cat: "plan" },
  { label: "Follow-up email that gets replies", prompt: "I'll paste a thread next. Draft a short, polite follow-up email that gets a reply.", cat: "write" },
  { label: "Two-sentence horror", prompt: "Write a two-sentence horror story set in an office pantry.", cat: "creative" },
  { label: "Compound interest, quickly", prompt: "If I save ₱2,000 a month at 6% annual, how much in 5 years? Show the formula and the number.", cat: "math" },
  { label: "Eye strain from screens", prompt: "Give me 4 evidence-based ways to reduce eye strain from screens.", cat: "health" },
  { label: "One-day Manila on a budget", prompt: "Plan a one-day Manila trip on a tight budget: transit, food, one paid attraction.", cat: "travel" },
  { label: "Drill me: multiplication tables", prompt: "Drill me on multiplication tables, mixed 2-12. One question at a time, then score me.", cat: "learn" },
  { label: "Say no without guilt", prompt: "Give me 3 polite ways to say no to an extra task without over-explaining.", cat: "advice" },
  { label: "Punny sock subscription names", prompt: "Invent 5 punny names for a sock subscription service. One line each.", cat: "humor" },
];

// Fisher-Yates shuffle, then take `count` prompts from different categories so
// the starter set spans capabilities. GitHub prompts stay out unless a token
// is configured.
export function rollSuggestions({ github = false, count = 6 } = {}) {
  const pool = [...SUGGESTION_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = [];
  const seen = new Set();
  for (const s of pool) {
    if (picked.length >= count) break;
    if (s.cat === "github" && !github) continue;
    if (seen.has(s.cat)) continue;
    seen.add(s.cat);
    picked.push(s);
  }
  return picked;
}
