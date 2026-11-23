const SLURS = [
  'nigger',
  'nigga',
  'niglet',
  'faggot',
  'faggy',
  'retard',
  'chink',
  'gook',
  'spic',
  'kike',
  'wetback',
  'tranny',
  'coon',
  'beaner',
  'dyke',
  'paki',
  'raghead',
  'sandnigger',
]

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]/g, '')

export function hasSlur(text: string): boolean {
  const flat = normalize(text)
  if (!flat) return false
  return SLURS.some((slur) => flat.includes(slur))
}
