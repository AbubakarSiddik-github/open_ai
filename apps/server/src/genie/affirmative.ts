const NEGATION_PATTERN =
  /\b(no|nope|nah|nahi|nai|mat|don'?t|do\s+not|stop|cancel|wait|hold\s+on|not\s+yet|change|swap|remove|add|make\s+it|instead|but|however|maybe|later)\b/i;

const AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /^(yes|yeah|yep|yup|ya|sure|ok|okay|k|confirm|confirmed|approve|approved|proceed)(\s+(please|pls|plz|boss|buddy|genie|thanks|thank\s+you|now|go\s+ahead|place\s+it|place\s+(the\s+)?order|do\s+it|confirm|i\s+confirm))?[.!]*$/i,
  /^(please\s+)?(place\s+(it|my\s+order|the\s+order|order)|go\s+ahead|confirm\s+(it|my\s+order|the\s+order|order)|do\s+it|book\s+it|order\s+now|yes\s+place\s+it|yes\s+confirm|yes\s+go\s+ahead)(\s+(please|pls|now))?[.!]*$/i,
  /^(haan|ha|han|haa|ji|haan\s*ji|hanji|bilkul|theek\s+hai|thik\s+hai)(\s+(kar\s*do|kardo|order\s+kar\s*do|place\s+kar\s*do|please|pls|bhai|yaar|go\s+ahead|confirm))?[.!]*$/i,
  /^(kar\s*do|kardo|order\s+kar\s*do|place\s+kar\s*do|bhej\s*do|done\s+kar\s*do)(\s+(please|pls|bhai|yaar))?[.!]*$/i,
  /^i\s+(confirm|approve)(\s+(this|the|my)\s+(order|high[- ]value\s+order))?[.!]*$/i,
  /^yes,?\s*i\s+(confirm|approve|understand)(\s+the\s+high[- ]value\s+order|\s+total|\s+it)?[.!]*$/i,
];

/**
 * Deterministic check for whether the latest user message is a clear, unambiguous
 * affirmative confirmation (English + Hinglish). Rejects questions, negations,
 * or messages that try to modify the order at the same time.
 */
export function isAffirmativeConfirmation(rawMessage: string): boolean {
  const cleaned = rawMessage.trim().replace(/\s+/g, ' ');
  if (!cleaned) return false;
  if (cleaned.includes('?')) return false;
  if (cleaned.length > 80) return false;
  if (NEGATION_PATTERN.test(cleaned)) return false;
  return AFFIRMATIVE_PATTERNS.some((rx) => rx.test(cleaned));
}
