import type { Problem } from '../types';

/**
 * Level 1 "Line Reader" — mixed-language slice (author c).
 */
const problems: Problem[] = [
  // ───────────────────────────────────────────────────────────── P1
  {
    id: 'l1-c-py-grade-elif-order',
    title: 'Everyone Gets a D',
    level: 1,
    rating: 650,
    lang: 'python',
    domain: 'education',
    companies: ['google', 'canva', 'generic'],
    tags: ['if-elif', 'control-flow', 'comparison', 'dict-comprehension'],
    summary: 'The new grade calculator hands out a D to straight-A students.',
    context: 'A teacher reports that the gradebook gave her top student (95%) a **D**. The letter-grade helper was rewritten last week.',
    files: [
      {
        path: 'grades.py',
        content: `def letter(score):
    if score >= 60:
        return "D"
    elif score >= 70:
        return "C"
    elif score >= 80:
        return "B"
    elif score >= 90:
        return "A"
    else:
        return "F"


def report(scores):
    return {name: letter(s) for name, s in scores.items()}
`,
      },
      {
        path: 'main.py',
        content: `from grades import letter, report

print(letter(95))
print(letter(72))
print(letter(59))
print(report({"ana": 88, "ben": 60}))
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the grades',
        prompt: 'What does `main.py` print?',
        entry: 'main.py',
        answer: "D\nD\nF\n{'ana': 'D', 'ben': 'D'}",
        options: [
          "A\nC\nF\n{'ana': 'B', 'ben': 'D'}",
          "D\nD\nF\n{'ana': 'D', 'ben': 'D'}",
          "D\nC\nF\n{'ana': 'B', 'ben': 'D'}",
          "A\nD\nF\n{'ana': 'D', 'ben': 'D'}",
        ],
        hints: [
          'An `if`/`elif` chain stops at the **first** condition that is true. Later branches are never checked.',
          'Is `95 >= 60` true? Then what happens to the `>= 90` check?',
        ],
        explanation:
          'Python checks the conditions top to bottom and runs only the first one that is true. Every score of 60 or more passes `score >= 60` on line 2, so it returns `"D"` straight away. The `C`, `B` and `A` branches can never run. Only 59 falls through to `else` and gets `"F"`.',
        timeLimitSec: 150,
        focusFile: 'grades.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line that makes every passing student get a D, then pick the root cause.',
        file: 'grades.py',
        lines: [2],
        options: [
          'The `elif` keyword should be `if` so that every branch gets checked',
          'The lowest threshold is checked first, so it catches every passing score before the higher thresholds are reached',
          '`>=` should be `>` everywhere',
          'The `else` branch should return `"D"` instead of `"F"`',
        ],
        correct: 1,
        hints: [
          'Which condition do *all* passing scores satisfy?',
          'When thresholds overlap like this, the most specific (highest) one must come first.',
        ],
        explanation:
          '`score >= 60` is true for 60, 72, 88 and 95, so it wins every time. When ranges overlap, check the highest threshold first: `>= 90`, then `>= 80`, and so on. Changing `elif` to `if` would not help, because the function `return`s on the first match anyway.',
        timeLimitSec: 120,
        focusFile: 'grades.py',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Fix the grades',
        prompt: 'Fix `letter` so that 90+ is A, 80-89 is B, 70-79 is C, 60-69 is D and anything below 60 is F.',
        editable: ['grades.py'],
        tests: [
          {
            path: 'tests/test_grades.py',
            content: `from grades import letter, report


def test_top_grades():
    assert letter(95) == "A"
    assert letter(90) == "A"
    assert letter(89) == "B"


def test_middle_grades():
    assert letter(80) == "B"
    assert letter(72) == "C"
    assert letter(60) == "D"


def test_fail():
    assert letter(59) == "F"
    assert letter(0) == "F"


def test_report():
    assert report({"ana": 88, "ben": 60}) == {"ana": "B", "ben": "D"}
`,
          },
        ],
        solution: {
          'grades.py': `def letter(score):
    if score >= 90:
        return "A"
    elif score >= 80:
        return "B"
    elif score >= 70:
        return "C"
    elif score >= 60:
        return "D"
    else:
        return "F"


def report(scores):
    return {name: letter(s) for name, s in scores.items()}
`,
        },
        hints: [
          'You do not need any new conditions, only a different order.',
          'Start with `if score >= 90:` and work downwards.',
        ],
        explanation:
          'Reversing the order makes each branch catch exactly its own range: a score only reaches `>= 80` if it already failed `>= 90`, so it must be 80-89. This "highest first" pattern is the standard way to write threshold ladders.',
        timeLimitSec: 240,
        focusFile: 'grades.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P2
  {
    id: 'l1-c-py-word-count-split',
    title: 'Five Words in "  padded  "',
    level: 1,
    rating: 850,
    lang: 'python',
    domain: 'text-utils',
    companies: ['microsoft', 'atlassian', 'generic'],
    tags: ['str-split', 'strings', 'whitespace', 'edge-cases'],
    summary: 'The editor word counter says an empty document has one word.',
    context: 'The docs team added a live word counter to the editor footer. Users say the number jumps when they type two spaces, and a blank page shows **1 word**.',
    files: [
      {
        path: 'textutils.py',
        content: `def word_count(text):
    return len(text.split(" "))


def title_case(text):
    words = text.split(" ")
    return " ".join(w.capitalize() for w in words)
`,
      },
      {
        path: 'main.py',
        content: `from textutils import word_count, title_case

print(word_count("hello world"))
print(word_count("hello  world"))
print(word_count(""))
print(word_count("  padded  "))
print(title_case("the  quick fox"))
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Count the words',
        prompt: 'What does `main.py` print? (Note the double spaces in some inputs.)',
        entry: 'main.py',
        answer: '2\n3\n1\n5\nThe  Quick Fox',
        options: [
          '2\n2\n0\n1\nThe Quick Fox',
          '2\n3\n1\n5\nThe  Quick Fox',
          '2\n3\n0\n3\nThe  Quick Fox',
          '2\n3\n1\n5\nThe Quick Fox',
        ],
        hints: [
          '`split(" ")` cuts at **every single** space. Two spaces in a row leave an empty string `""` between them.',
          'Splitting an empty string on `" "` gives `[""]`: a list with one empty string in it.',
        ],
        explanation:
          '`"hello  world".split(" ")` is `["hello", "", "world"]` (3 items). `"".split(" ")` is `[""]` (1 item). `"  padded  ".split(" ")` is `["", "", "padded", "", ""]` (5 items). `title_case` keeps the empty string, so joining with `" "` puts the double space back: `"The  Quick Fox"`.',
        timeLimitSec: 180,
        focusFile: 'textutils.py',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'split() with no argument',
        prompt: 'Which of these are true about `text.split()` (called with **no** argument)? Select all that apply.',
        options: [
          'It treats any run of whitespace (spaces, tabs, newlines) as a single separator',
          'It ignores leading and trailing whitespace',
          '`"".split()` returns `[""]`',
          '`"a  b".split()` returns `["a", "b"]`',
        ],
        correct: [0, 1, 3],
        hints: [
          'No-argument `split()` is the "split into words" mode.',
          'Try to picture what `"   ".split()` would give: are there any words in it?',
        ],
        explanation:
          'With no argument, `split()` splits on runs of any whitespace and drops empty strings, so leading/trailing spaces and double spaces disappear. `"".split()` and `"   ".split()` both return `[]`, which is exactly what a word counter wants.',
        timeLimitSec: 120,
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Count real words',
        prompt: 'Fix `word_count` so it counts words separated by any amount of whitespace (spaces, tabs or newlines). An empty or blank string has 0 words. Leave `title_case` as it is.',
        editable: ['textutils.py'],
        tests: [
          {
            path: 'tests/test_textutils.py',
            content: `from textutils import word_count, title_case


def test_simple():
    assert word_count("hello world") == 2


def test_double_spaces():
    assert word_count("hello  world") == 2
    assert word_count("  padded  ") == 1


def test_empty():
    assert word_count("") == 0
    assert word_count("   ") == 0


def test_tabs_and_newlines():
    assert word_count("one\\ttwo\\nthree") == 3


def test_title_case_unchanged():
    assert title_case("the quick fox") == "The Quick Fox"
`,
          },
        ],
        solution: {
          'textutils.py': `def word_count(text):
    return len(text.split())


def title_case(text):
    words = text.split(" ")
    return " ".join(w.capitalize() for w in words)
`,
        },
        hints: [
          'You only need to change the argument to `split`.',
          'Remove the `" "` argument entirely.',
        ],
        explanation:
          '`text.split()` with no argument splits on any whitespace and never returns empty strings, so `len(...)` is the true word count, including 0 for blank text.',
        timeLimitSec: 180,
        focusFile: 'textutils.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P3
  {
    id: 'l1-c-js-todo-foreach-return',
    title: 'The Todo That Is Never Found',
    level: 1,
    rating: 800,
    lang: 'javascript',
    domain: 'todo',
    companies: ['atlassian', 'meta', 'generic'],
    tags: ['forEach', 'return', 'callbacks', 'array-find'],
    summary: 'findTodo returns null for every id, even ones that clearly exist.',
    context: 'Clicking any task in the todo app shows "not found". The lookup helper looks fine at first glance.',
    files: [
      {
        path: 'todos.js',
        content: `const todos = [
  { id: 1, text: 'Buy milk', done: false },
  { id: 2, text: 'Write report', done: true },
  { id: 3, text: 'Call mom', done: false },
];

function findTodo(list, id) {
  list.forEach((t) => {
    if (t.id === id) return t;
  });
  return null;
}

function remaining(list) {
  return list.filter((t) => !t.done).length;
}

module.exports = { todos, findTodo, remaining };
`,
      },
      {
        path: 'main.js',
        content: `const { todos, findTodo, remaining } = require('./todos');

console.log(findTodo(todos, 2));
console.log(findTodo(todos, 9));
console.log(remaining(todos));
const t = findTodo(todos, 3);
console.log(t ? t.text : 'not found');
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Look up some todos',
        prompt: 'What does `main.js` print?',
        entry: 'main.js',
        answer: 'null\nnull\n2\nnot found',
        options: [
          "{ id: 2, text: 'Write report', done: true }\nnull\n2\nCall mom",
          'null\nnull\n2\nnot found',
          "{ id: 2, text: 'Write report', done: true }\nundefined\n2\nCall mom",
          'undefined\nnull\n1\nnot found',
        ],
        hints: [
          'The `return t` is inside the arrow function passed to `forEach`. Which function does it return from?',
          '`forEach` always runs for every element and ignores whatever the callback returns.',
        ],
        explanation:
          '`return t` only exits the small arrow function, not `findTodo`. `forEach` throws that value away and keeps looping. When the loop ends, `findTodo` reaches `return null`, so every lookup gives `null`. `remaining` is correct: two todos are not done.',
        timeLimitSec: 150,
        focusFile: 'todos.js',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line where the found todo gets lost, then pick the root cause.',
        file: 'todos.js',
        lines: [8, 9],
        options: [
          '`===` should be `==` because ids might be strings',
          '`return` inside a `forEach` callback only returns from the callback; `forEach` ignores it and keeps going',
          '`forEach` skips the first element of the array',
          '`list` is a copy, so the todo is found in the wrong array',
        ],
        correct: 1,
        hints: [
          'All the ids in `main.js` are numbers, so the comparison is fine.',
          'What does `[1, 2].forEach(x => x)` evaluate to?',
        ],
        explanation:
          '`forEach` returns `undefined` and has no way to stop early or pass a value out. To search an array, use `find` (returns the first match or `undefined`) or a plain `for...of` loop where `return` really leaves the function.',
        timeLimitSec: 120,
        focusFile: 'todos.js',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Fix the lookup',
        prompt: 'Fix `findTodo` so it returns the matching todo object, or `null` when no todo has that id.',
        editable: ['todos.js'],
        tests: [
          {
            path: 'tests/todos.test.js',
            content: `const { todos, findTodo, remaining } = require('../todos');

test('finds an existing todo', () => {
  expect(findTodo(todos, 2).text).toBe('Write report');
});

test('finds the last todo', () => {
  expect(findTodo(todos, 3).text).toBe('Call mom');
});

test('missing id gives null', () => {
  expect(findTodo(todos, 9)).toBe(null);
});

test('empty list gives null', () => {
  expect(findTodo([], 1)).toBe(null);
});

test('remaining still works', () => {
  expect(remaining(todos)).toBe(2);
});
`,
          },
        ],
        solution: {
          'todos.js': `const todos = [
  { id: 1, text: 'Buy milk', done: false },
  { id: 2, text: 'Write report', done: true },
  { id: 3, text: 'Call mom', done: false },
];

function findTodo(list, id) {
  return list.find((t) => t.id === id) ?? null;
}

function remaining(list) {
  return list.filter((t) => !t.done).length;
}

module.exports = { todos, findTodo, remaining };
`,
        },
        hints: [
          'Arrays have a built-in method that returns the first element matching a test.',
          '`list.find(...)` returns `undefined` when nothing matches; turn that into `null` with `?? null`.',
        ],
        explanation:
          '`list.find((t) => t.id === id) ?? null` returns the first match, and `?? null` converts the "not found" `undefined` into the `null` callers expect. A `for (const t of list) { if (t.id === id) return t; }` loop followed by `return null` also works.',
        timeLimitSec: 240,
        focusFile: 'todos.js',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P4
  {
    id: 'l1-c-js-temperature-string-sum',
    title: 'Average Temperature: 67510°',
    level: 1,
    rating: 1000,
    lang: 'javascript',
    domain: 'iot',
    companies: ['apple', 'google', 'generic'],
    tags: ['type-coercion', 'string-concatenation', 'plus-operator', 'toFixed'],
    summary: 'Single conversions look right, but the daily average is wildly wrong.',
    context: 'A smart-thermostat dashboard reads temperatures from `<input>` fields. Converting one reading works, yet the daily average shows **67510**.',
    files: [
      {
        path: 'convert.js',
        content: `function toFahrenheit(c) {
  return c * 9 / 5 + 32;
}

function average(readings) {
  let sum = 0;
  for (const r of readings) {
    sum += r;
  }
  return sum / readings.length;
}

module.exports = { toFahrenheit, average };
`,
      },
      {
        path: 'main.js',
        content: `const { toFahrenheit, average } = require('./convert');

const inputs = ['20', '25', '30']; // values from <input> fields are strings
console.log(toFahrenheit(inputs[0]));
console.log(toFahrenheit('abc'));
console.log(average(inputs));
console.log(average([20, 25, 30]));
console.log(toFahrenheit(37.5).toFixed(1) + 1);
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the dashboard',
        prompt: 'What does `main.js` print?',
        entry: 'main.js',
        answer: '68\nNaN\n67510\n25\n99.51',
        options: [
          '68\nNaN\n25\n25\n100.5',
          '2032\nNaN\n67510\n25\n99.51',
          '68\nNaN\n67510\n25\n99.51',
          '68\n32\n25\n25\n99.51',
        ],
        hints: [
          '`*`, `/` and `-` always turn their operands into numbers. `+` joins strings if **either** side is a string.',
          '`toFixed` returns a **string**, not a number.',
        ],
        explanation:
          "`'20' * 9` is 180 (numeric), so `toFahrenheit('20')` is 68. `'abc' * 9` is `NaN`, and `NaN` spreads through any arithmetic. In `average`, `0 + '20'` is the string `'020'`, then `'02025'`, then `'0202530'`; dividing by 3 converts it to 202530 / 3 = 67510. `(99.5).toFixed(1)` is the string `'99.5'`, and `'99.5' + 1` is `'99.51'`.",
        timeLimitSec: 200,
        focusFile: 'convert.js',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'Why does one function survive?',
        prompt: '`toFahrenheit` gives the right answer for the string `\'20\'`, but `average` does not for `[\'20\', \'25\', \'30\']`. Why?',
        options: [
          '`for...of` turns numbers into strings, but a normal function call does not',
          '`c * 9` converts the string to a number first, while `sum += r` joins strings because `r` is a string',
          '`toFahrenheit` is lucky: `\'20\'` happens to be a valid number, while `\'25\'` is not',
          '`readings.length` is a string, so the division is wrong',
        ],
        correct: [1],
        hints: [
          'Look at the very first operator each function applies to the incoming value.',
          'Only one arithmetic operator in JavaScript also means "join strings".',
        ],
        explanation:
          '`*` has no string meaning, so JavaScript converts `\'20\'` to `20` before multiplying. `+` (and `+=`) concatenates as soon as one side is a string, so `sum` becomes a string. The safest habit is to convert input once at the edge, e.g. `Number(value)`.',
        timeLimitSec: 120,
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Average real numbers',
        prompt: 'Fix `average` so it returns the correct numeric average whether the readings are numbers or numeric strings.',
        editable: ['convert.js'],
        tests: [
          {
            path: 'tests/convert.test.js',
            content: `const { toFahrenheit, average } = require('../convert');

test('string readings', () => {
  expect(average(['20', '25', '30'])).toBe(25);
});

test('number readings', () => {
  expect(average([1, 2])).toBe(1.5);
});

test('mixed readings', () => {
  expect(average(['10', 20])).toBe(15);
});

test('conversion unchanged', () => {
  expect(toFahrenheit(100)).toBe(212);
});
`,
          },
        ],
        solution: {
          'convert.js': `function toFahrenheit(c) {
  return c * 9 / 5 + 32;
}

function average(readings) {
  let sum = 0;
  for (const r of readings) {
    sum += Number(r);
  }
  return sum / readings.length;
}

module.exports = { toFahrenheit, average };
`,
        },
        hints: [
          'Convert each reading to a number before adding it.',
          '`Number(\'25\')` is `25`.',
        ],
        explanation:
          '`sum += Number(r)` guarantees both sides of `+` are numbers, so the loop adds instead of concatenating. `parseFloat(r)` or unary `+r` would also work.',
        timeLimitSec: 200,
        focusFile: 'convert.js',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P5
  {
    id: 'l1-c-ts-cart-for-in',
    title: 'Your Cart: 0, 1, 2',
    level: 1,
    rating: 750,
    lang: 'typescript',
    domain: 'shopping-cart',
    companies: ['amazon', 'canva', 'stripe'],
    tags: ['for-in', 'for-of', 'arrays', 'loops'],
    summary: 'The cart summary lists numbers instead of product names, though the total is right.',
    context: 'QA screenshot of the mini-cart: "Your cart: 0, 1, 2 — $8.08". The total is correct; the item list is not.',
    files: [
      {
        path: 'src/cart.ts',
        content: `export interface LineItem {
  name: string;
  priceCents: number;
  qty: number;
}

export function itemNames(items: LineItem[]): string[] {
  const names: string[] = [];
  for (const name in items) {
    names.push(name);
  }
  return names;
}

export function totalCents(items: LineItem[]): number {
  let total = 0;
  for (const item of items) {
    total += item.priceCents * item.qty;
  }
  return total;
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { itemNames, totalCents } from './cart';

const cart = [
  { name: 'Apple', priceCents: 120, qty: 3 },
  { name: 'Bread', priceCents: 250, qty: 1 },
  { name: 'Milk', priceCents: 99, qty: 2 },
];

console.log(itemNames(cart).join(', '));
console.log(totalCents(cart));
console.log('$' + (totalCents(cart) / 100).toFixed(2));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the cart summary',
        prompt: 'What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: '0, 1, 2\n808\n$8.08',
        options: [
          'Apple, Bread, Milk\n808\n$8.08',
          '0, 1, 2\n808\n$8.08',
          '0, 1, 2\n469\n$4.69',
          '[object Object], [object Object], [object Object]\n808\n$8.08',
        ],
        hints: [
          '`for...in` loops over the **keys** of an object. For an array, the keys are the indexes.',
          'Array keys from `for...in` are strings: `"0"`, `"1"`, `"2"`.',
        ],
        explanation:
          '`for (const name in items)` gives the index keys `"0"`, `"1"`, `"2"`, not the items, so the names list is `["0", "1", "2"]`. `totalCents` uses `for...of`, which gives the values: 120×3 + 250×1 + 99×2 = 360 + 250 + 198 = 808 cents, shown as `$8.08`.',
        timeLimitSec: 150,
        focusFile: 'src/cart.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line responsible for the numbers in the cart summary, then pick the cause.',
        file: 'src/cart.ts',
        lines: [9],
        options: [
          '`names` should be declared with `let` instead of `const`',
          '`for...in` iterates over array indexes (as strings), not over the items themselves',
          '`push` adds items in reverse order',
          'The `LineItem` interface is missing an `index` field',
        ],
        correct: 1,
        hints: [
          'Compare the loop in `itemNames` with the loop in `totalCents`.',
          'One uses `in`, the other uses `of`.',
        ],
        explanation:
          '`for...in` is for object keys; on an array it yields index strings. `for...of` is for values. Since TypeScript types the `in` variable as `string`, pushing it into a `string[]` compiles without complaint.',
        timeLimitSec: 120,
        focusFile: 'src/cart.ts',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Show product names',
        prompt: 'Fix `itemNames` so it returns the `name` of each item, in cart order.',
        editable: ['src/cart.ts'],
        tests: [
          {
            path: 'tests/cart.test.ts',
            content: `import { itemNames, totalCents } from '../src/cart';

test('returns product names', () => {
  const cart = [
    { name: 'Apple', priceCents: 120, qty: 3 },
    { name: 'Bread', priceCents: 250, qty: 1 },
  ];
  expect(itemNames(cart)).toEqual(['Apple', 'Bread']);
});

test('empty cart', () => {
  expect(itemNames([])).toEqual([]);
});

test('total unchanged', () => {
  expect(totalCents([{ name: 'Milk', priceCents: 99, qty: 2 }])).toBe(198);
});
`,
          },
        ],
        solution: {
          'src/cart.ts': `export interface LineItem {
  name: string;
  priceCents: number;
  qty: number;
}

export function itemNames(items: LineItem[]): string[] {
  const names: string[] = [];
  for (const item of items) {
    names.push(item.name);
  }
  return names;
}

export function totalCents(items: LineItem[]): number {
  let total = 0;
  for (const item of items) {
    total += item.priceCents * item.qty;
  }
  return total;
}
`,
        },
        hints: [
          'Switch the loop to iterate over values instead of keys.',
          'Once you have each item, push `item.name`.',
        ],
        explanation:
          '`for (const item of items) names.push(item.name);` walks the values. Even shorter: `return items.map((item) => item.name);`.',
        timeLimitSec: 200,
        focusFile: 'src/cart.ts',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P6
  {
    id: 'l1-c-ts-roles-indexof',
    title: 'Viewers Are Admins Now',
    level: 1,
    rating: 900,
    lang: 'typescript',
    domain: 'auth',
    companies: ['microsoft', 'google', 'atlassian'],
    tags: ['indexOf', 'truthiness', 'includes', 'boolean-logic'],
    summary: 'The only real admin is locked out while every viewer gets admin rights.',
    context: 'Security escalation: a read-only user deleted a project. Meanwhile, the account owner (an admin) cannot open the settings page.',
    files: [
      {
        path: 'src/access.ts',
        content: `export interface User {
  name: string;
  roles: string[];
}

export function isAdmin(user: User): boolean {
  if (user.roles.indexOf('admin')) {
    return true;
  }
  return false;
}

export function canEdit(user: User): boolean {
  return isAdmin(user) || user.roles.includes('editor');
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { isAdmin, canEdit } from './access';

const users = [
  { name: 'ana', roles: ['admin'] },
  { name: 'ben', roles: ['viewer'] },
  { name: 'cy', roles: ['editor', 'admin'] },
  { name: 'dee', roles: [] as string[] },
];

for (const u of users) {
  console.log(\`\${u.name}: admin=\${isAdmin(u)} edit=\${canEdit(u)}\`);
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Who is an admin?',
        prompt: 'What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: 'ana: admin=false edit=false\nben: admin=true edit=true\ncy: admin=true edit=true\ndee: admin=true edit=true',
        options: [
          'ana: admin=true edit=true\nben: admin=false edit=false\ncy: admin=true edit=true\ndee: admin=false edit=false',
          'ana: admin=false edit=false\nben: admin=true edit=true\ncy: admin=false edit=true\ndee: admin=true edit=true',
          'ana: admin=false edit=false\nben: admin=true edit=true\ncy: admin=true edit=true\ndee: admin=true edit=true',
          'ana: admin=false edit=false\nben: admin=true edit=true\ncy: admin=true edit=true\ndee: admin=false edit=false',
        ],
        hints: [
          '`indexOf` returns a position (0, 1, 2, ...) or `-1` if the value is missing. It does not return a boolean.',
          'In an `if`, `0` is falsy and `-1` is truthy.',
        ],
        explanation:
          "For ana, `'admin'` is at index 0, which is falsy, so she is *not* an admin. For ben and dee, `indexOf` returns -1, which is truthy, so they *are*. For cy, `'admin'` is at index 1 (truthy), which happens to be right. `canEdit` just follows `isAdmin` except that it also checks for `'editor'`.",
        timeLimitSec: 180,
        focusFile: 'src/access.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line that grants the wrong permissions, then pick the root cause.',
        file: 'src/access.ts',
        lines: [7],
        options: [
          '`roles` might be `undefined`, so `indexOf` throws',
          '`indexOf` returns a position, so "found at index 0" is falsy and "not found" (-1) is truthy',
          '`indexOf` is case-sensitive, so `"Admin"` is missed',
          '`canEdit` should use `&&` instead of `||`',
        ],
        correct: 1,
        hints: [
          'Every user in `main.ts` has a `roles` array, so it is not about `undefined`.',
          'Which two numbers does `indexOf` return in these examples, and how does `if` treat each?',
        ],
        explanation:
          'Using `indexOf` directly as a condition is a classic bug: it inverts the result for the two most common cases. Compare against `-1`, or use `includes`, which returns a real boolean.',
        timeLimitSec: 120,
        focusFile: 'src/access.ts',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Pick every correct fix',
        prompt: 'Which replacements for the condition on line 7 make `isAdmin` correct? Select all that apply.',
        options: [
          "`user.roles.includes('admin')`",
          "`user.roles.indexOf('admin') !== -1`",
          "`user.roles.indexOf('admin') > 0`",
          "`user.roles.indexOf('admin') >= 0`",
          "`!user.roles.indexOf('admin')`",
        ],
        correct: [0, 1, 3],
        hints: [
          'Test each option against ana (index 0) and ben (index -1).',
          '`!` turns 0 into `true` but also turns 1 into `false`.',
        ],
        explanation:
          '`includes`, `!== -1` and `>= 0` all return `true` exactly when the role is present. `> 0` misses an admin role at index 0. `!indexOf(...)` is only true when the index is 0, so cy (index 1) would lose admin.',
        timeLimitSec: 150,
        focusFile: 'src/access.ts',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P7
  {
    id: 'l1-c-java-version-split-regex',
    title: 'Every Version Is 0.0.0',
    level: 1,
    rating: 1100,
    lang: 'java',
    domain: 'release-tooling',
    companies: ['google', 'amazon', 'jpmorgan'],
    tags: ['string-split', 'regex', 'arrays', 'array-defaults'],
    summary: 'The update checker says version 1.10.0 is the same as 1.9.0.',
    context: 'The desktop app never offers updates. The update checker compares the installed version with the latest one and keeps answering "same version".',
    files: [
      {
        path: 'Main.java',
        content: `public class Main {
    static int[] parse(String version) {
        String[] parts = version.split(".");
        int[] nums = new int[3];
        for (int i = 0; i < parts.length && i < 3; i++) {
            nums[i] = Integer.parseInt(parts[i]);
        }
        return nums;
    }

    static int compare(String a, String b) {
        int[] x = parse(a);
        int[] y = parse(b);
        for (int i = 0; i < 3; i++) {
            if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
        }
        return 0;
    }

    public static void main(String[] args) {
        System.out.println("1.2.3".split(".").length);
        System.out.println("1-2-3".split("-").length);
        System.out.println(compare("1.10.0", "1.9.0"));
        System.out.println(compare("2.0.0", "1.0.0"));
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the output',
        prompt: 'What does `Main.java` print?',
        answer: '0\n3\n0\n0',
        options: [
          '3\n3\n1\n1',
          '3\n3\n-1\n1',
          '0\n3\n0\n0',
          '5\n3\n1\n1',
        ],
        hints: [
          "Java's `String.split` takes a **regular expression**, not plain text.",
          'In a regex, `.` means "any character". What is left between the separators if every character is a separator?',
        ],
        explanation:
          '`split(".")` treats every character as a separator, so the pieces are all empty strings. `split` then removes trailing empty strings, leaving an array of length 0. `"-"` has no special regex meaning, so `"1-2-3"` splits into 3 parts. Because `parts` is empty, the loop never runs and `parse` returns the default `{0, 0, 0}` for every version, so `compare` always returns 0.',
        timeLimitSec: 200,
        focusFile: 'Main.java',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line that makes every version parse as 0.0.0, then pick the cause.',
        file: 'Main.java',
        lines: [3],
        options: [
          '`new int[3]` should be `new int[parts.length]`',
          '`Integer.parseInt` cannot handle numbers bigger than 9',
          '`split` takes a regex, and `.` matches any character, so every piece is empty and gets dropped',
          'The loop condition `i < 3` stops it too early',
        ],
        correct: 2,
        hints: [
          'Line 21 shows that `"1.2.3".split(".")` has length 0.',
          'If `parts` is empty, which lines in `parse` actually run?',
        ],
        explanation:
          'The loop body never runs because `parts.length` is 0, and Java fills a new `int[]` with zeros. The real fault is the regex on line 3: the dot must be escaped to mean a literal dot.',
        timeLimitSec: 120,
        focusFile: 'Main.java',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Split on a real dot',
        prompt: 'Which of these, used on line 3, split `"1.10.0"` into `["1", "10", "0"]`? Select all that apply.',
        options: [
          'version.split("\\\\.")',
          'version.split("[.]")',
          'version.split(java.util.regex.Pattern.quote("."))',
          'version.split("\\.")',
        ],
        correct: [0, 1, 2],
        hints: [
          'In Java source, a single backslash inside a string must itself be written as `\\\\`.',
          'Inside a character class `[...]`, a dot is just a dot.',
        ],
        explanation:
          '`"\\\\."` in source is the two-character regex `\\.` (an escaped dot). `"[.]"` is a character class containing a literal dot. `Pattern.quote(".")` escapes it for you. `"\\."` does not compile: `\\.` is not a valid escape sequence in a Java string literal.',
        timeLimitSec: 150,
        focusFile: 'Main.java',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── P8
  {
    id: 'l1-c-cpp-assign-in-if',
    title: 'The Stock Check That Empties the Shelf',
    level: 1,
    rating: 750,
    lang: 'cpp',
    domain: 'inventory',
    companies: ['amazon', 'microsoft', 'generic'],
    tags: ['assignment-vs-equality', 'if', 'references', 'implicit-bool'],
    summary: 'Running a stock check sets every item to zero and never reports "out of stock".',
    context: 'After the nightly stock report runs, the warehouse system shows **0 pens** even though nobody sold any.',
    files: [
      {
        path: 'main.cpp',
        content: `#include <iostream>
#include <string>

struct Item {
    std::string name;
    int qty;
};

void check(Item& item) {
    if (item.qty = 0) {
        std::cout << item.name << ": out of stock\\n";
    } else {
        std::cout << item.name << ": " << item.qty << " left\\n";
    }
}

int main() {
    Item pens{"pens", 12};
    Item ink{"ink", 0};
    check(pens);
    check(ink);
    std::cout << "pens now " << pens.qty << "\\n";
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the report',
        prompt: 'What does `main.cpp` print? (It compiles, with a warning.)',
        answer: 'pens: 0 left\nink: 0 left\npens now 0',
        options: [
          'pens: 12 left\nink: out of stock\npens now 12',
          'pens: 0 left\nink: 0 left\npens now 0',
          'pens: out of stock\nink: out of stock\npens now 0',
          'pens: 0 left\nink: out of stock\npens now 12',
        ],
        hints: [
          'Look carefully: is that `=` or `==` inside the `if`?',
          'An assignment expression has a value: the value that was assigned. And `0` converts to `false`.',
        ],
        explanation:
          '`item.qty = 0` stores 0 into `qty` and the whole expression evaluates to 0, which is `false`. So the `else` branch always runs and prints the (now zero) quantity. Because `item` is a reference, the real `pens` object is changed too, so `pens now 0`.',
        timeLimitSec: 150,
        focusFile: 'main.cpp',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the line',
        prompt: 'Click the line that wipes the stock, then pick the cause.',
        file: 'main.cpp',
        lines: [10],
        options: [
          '`Item&` should be `Item` so the caller is never modified',
          '`=` assigns 0 to `qty` instead of comparing; it should be `==`',
          '`int qty` should be `unsigned int qty`',
          '`std::cout` needs `std::endl` to print the right value',
        ],
        correct: 1,
        hints: [
          'Only one line in `check` changes `qty`.',
          'In C++, `if (x = 0)` is legal but almost never what you want.',
        ],
        explanation:
          'A single `=` is assignment. With `==` the check would compare without changing anything, and `ink` would correctly be reported out of stock. Passing by value would hide the damage to `pens`, but the stock report would still be wrong. Compilers warn about this (`-Wparentheses`), so read your warnings.',
        timeLimitSec: 120,
        focusFile: 'main.cpp',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'After the fix',
        prompt: 'If line 10 is changed to `if (item.qty == 0) {`, what does the program print?',
        options: [
          'pens: 12 left\nink: out of stock\npens now 12',
          'pens: 12 left\nink: 0 left\npens now 12',
          'pens: out of stock\nink: out of stock\npens now 12',
          'pens: 12 left\nink: out of stock\npens now 0',
        ],
        correct: [0],
        hints: [
          'With `==`, nothing in `check` modifies `item` any more.',
          'Which item has a quantity of exactly 0?',
        ],
        explanation:
          '`12 == 0` is false, so pens prints "12 left". `0 == 0` is true, so ink is "out of stock". Since nothing is assigned, `pens.qty` stays 12.',
        timeLimitSec: 90,
        focusFile: 'main.cpp',
      },
    ],
  },
];

export default problems;
