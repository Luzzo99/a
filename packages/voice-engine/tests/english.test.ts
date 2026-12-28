import { expect, it } from 'vitest';
import { inWords } from '../src/words/index.ts';

it.each([
  [
    'The train leaves at 9:30, not at 9:05 pm.',
    'The train leaves at nine thirty, not at nine oh five P M.',
  ],
  ['The meeting is 9:00-10:15, or at 3pm.', 'The meeting is nine to ten fifteen, or at three P M.'],
  [
    'On 12 January 2027 the licence expires.',
    'On twelfth January twenty twenty-seven the licence expires.',
  ],
  [
    'Since 2027-02-15, and in 1998.',
    'Since February fifteenth, twenty twenty-seven, and in nineteen ninety-eight.',
  ],
  [
    'It costs $12.50, or £1, or 0.99 €.',
    'It costs twelve dollars fifty, or one pound, or ninety-nine cents.',
  ],
  [
    'They raised $3.5M at $20/month.',
    'They raised three point five million dollars at twenty dollars per month.',
  ],
  [
    'The high will be 25 °C, then -3 °C.',
    'The high will be twenty-five degrees, then minus three degrees.',
  ],
  [
    'It weighs 750 g and runs at 130 km/h.',
    'It weighs seven hundred and fifty grams and runs at one hundred and thirty kilometres per hour.',
  ],
  [
    '48% of 1,234,567 users agree.',
    'forty-eight percent of one million two hundred and thirty-four thousand five hundred and sixty-seven users agree.',
  ],
  [
    'The 2nd and the 21st, 3/4 full, 1.05 times.',
    'The second and the twenty-first, three quarters full, one point oh five times.',
  ],
  [
    'Version 4.2.1 takes 10-15 minutes.',
    'Version four point two point one takes ten to fifteen minutes.',
  ],
  [
    'Dr. Smith wrote to ann@example.com, e.g. about report.pdf.',
    'Doctor Smith wrote to ann at example dot com, for example about report dot P D F.',
  ],
  [
    'The PC and the TV use the API, and/or NASA.',
    'The P C and the T V use the A P I, and or NASA.',
  ],
  ['Good morning, sir. How can I help?', 'Good morning, sir. How can I help?'],
])('says %s', (text, words) => {
  expect(inWords(text, 'en')).toBe(words);
});
