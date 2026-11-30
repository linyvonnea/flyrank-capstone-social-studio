const { HttpError } = require("./errors");

const PROFILES = Object.freeze({
  mastodon: Object.freeze({ maxCharacters: 280, maxHashtags: 2, requiredPrefix: "From the blog:" }),
  x: Object.freeze({ maxCharacters: 280, maxHashtags: 2, requiredPrefix: "Quick take:" }),
  linkedin: Object.freeze({ maxCharacters: 900, maxHashtags: 3, requiredPrefix: "Key takeaway:", requiredSection: "Why it matters:" }),
});

const characterCount = (text) => Array.from(text).length;

function validateVariant(profile, text) {
  const errors = [];
  const add = (rule, message) => errors.push({ profile, rule, message: `${profile}: ${message}` });
  if (typeof profile !== "string" || !Object.hasOwn(PROFILES, profile)) {
    add("unknown_profile", "unknown constraint profile");
    return errors;
  }
  if (typeof text !== "string") {
    add("text_type", "text must be a string");
    return errors;
  }
  const rules = PROFILES[profile];
  if (!text.trim()) add("non_empty", "text must not be blank");
  const length = characterCount(text);
  if (length > rules.maxCharacters) {
    add("max_length", `max_length allows ${rules.maxCharacters} characters; received ${length}`);
  }
  const hashtags = text.match(/#[\p{L}\p{N}_]+/gu) || [];
  if (hashtags.length > rules.maxHashtags) {
    add("max_hashtags", `max_hashtags allows ${rules.maxHashtags}; received ${hashtags.length}`);
  }
  if (!text.startsWith(rules.requiredPrefix) || (rules.requiredSection && !text.includes(rules.requiredSection))) {
    add("tone_structure", `tone_structure requires prefix "${rules.requiredPrefix}"${rules.requiredSection ? ` and section "${rules.requiredSection}"` : ""}`);
  }
  if (/!{3,}/u.test(text)) add("tone_punctuation", "tone_punctuation forbids three consecutive exclamation marks");
  if (/\b(?:guaranteed\s+results|get\s+rich|buy\s+now)\b/iu.test(text)) {
    add("tone_phrase", "tone_phrase forbids guaranteed results, get rich, and buy now");
  }
  return errors;
}

function assertValidVariant(profile, text) {
  const errors = validateVariant(profile, text);
  if (errors.length) throw new HttpError(422, "Variant violates its constraint profile", errors);
}

module.exports = { PROFILES, characterCount, validateVariant, assertValidVariant };
