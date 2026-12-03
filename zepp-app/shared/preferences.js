export const replyKeys = [1, 2, 3].map(index => 'whatszepp.quick.' + index)
export const defaultReplies = {
  it: ['Ti rispondo tra poco.', 'Grazie!', 'Va bene.'],
  en: ['I’ll reply shortly.', 'Thank you!', 'Sounds good.'],
  es: ['Te respondo en un momento.', '¡Gracias!', 'De acuerdo.'],
  fr: ['Je te réponds bientôt.', 'Merci !', 'D’accord.'],
}

export function locale(value) {
  const language = typeof value === 'number' ? { 2: 'en', 3: 'es', 6: 'fr', 10: 'it' }[value]
    : String(value || '').toLowerCase().split(/[-_]/)[0]
  return defaultReplies[language] ? language : 'en'
}
