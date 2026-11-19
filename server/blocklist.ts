import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ANYWHERE = [
  'nigger',
  'nigga',
  'niglet',
  'faggot',
  'wetback',
  'porchmonkey',
  'junglebunny',
  'killyourself',
  'killurself',
  'hangyourself',
]

const WHOLE_WORD = [
  'nig',
  'chink',
  'gook',
  'spic',
  'spick',
  'beaner',
  'coon',
  'jigaboo',
  'kike',
  'raghead',
  'towelhead',
  'zipperhead',
  'paki',
  'golliwog',
  'wog',
  'jap',
  'redskin',
  'injun',
  'fag',
  'dyke',
  'tranny',
  'troon',
  'retard',
  'kys',
]

const LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
}

const letters = (word: string, gap: string) => [...word].map((char) => `${char}+`).join(gap)

const ANYWHERE_PATTERN = new RegExp(ANYWHERE.map((word) => letters(word, '[^a-z]*')).join('|'))
const WHOLE_WORD_PATTERN = new RegExp(
  `(?<![a-z])(?:${WHOLE_WORD.map((word) => letters(word, '')).join('|')})(?:s|es|ed|z)?(?![a-z])`,
)

const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ­​-‍⁠﻿]/g, '')
    .toLowerCase()
    .replace(/[0-9!|@$+]/g, (char) => LOOKALIKES[char] ?? char)

const joinSpacedLetters = (text: string) => text.replace(/(?<![a-z])([a-z])[^a-z]{1,2}(?=[a-z](?![a-z]))/g, '$1')

const ALLOW = new Set(
  [
    'sex', 'sexy', 'sexed', 'sexes', 'sexual', 'sexuals', 'sexo', 'sexier', 'sexist',
    'abuse', 'abused', 'abuser', 'abusers', 'abuses', 'abusing', 'abusive',
    'damn', 'damned', 'damns', 'damnit', 'dammit',
    'hell', 'hells', 'crap', 'crappy', 'craps',
    'suck', 'sucks', 'sucked', 'sucker', 'suckers', 'sucking',
    'screw', 'screwed', 'screwing', 'screws',
    'butt', 'butts', 'lust', 'lusts', 'lusting', 'lusty',
    'balls', 'boob', 'boobs', 'booby', 'booty', 'horny',
    'naked', 'nude', 'nudes', 'nudity', 'erotic', 'erotica', 'kinky',
    'poo', 'poop', 'fart', 'farts', 'jerk', 'jerks', 'bum', 'bums',
    'bloody', 'bugger', 'piss', 'pissed',
    'gay', 'gae', 'lez', 'homo', 'queer',
    'tit', 'tits', 'nad', 'nads', 'gob', 'ho', 'hoe',
    'aeolus', 'moron', 'morons', 'dang', 'darn',
  ].map((word) => normalize(word)),
)

const PROFANITY = new Set(
  readFileSync(resolve(import.meta.dirname, 'profanity-en.txt'), 'utf8')
    .split('\n')
    .map((line) => normalize(line.trim()))
    .filter((word) => word.length >= 4 && !ALLOW.has(word)),
)

const hasProfanityWord = (clean: string) => (clean.match(/[a-z']+/g) ?? []).some((word) => PROFANITY.has(word))

export function hasBlockedWord(text: string) {
  const clean = normalize(text)
  return (
    ANYWHERE_PATTERN.test(clean) ||
    WHOLE_WORD_PATTERN.test(clean) ||
    WHOLE_WORD_PATTERN.test(joinSpacedLetters(clean)) ||
    hasProfanityWord(clean)
  )
}
