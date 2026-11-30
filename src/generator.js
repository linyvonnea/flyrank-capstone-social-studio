const { PROFILES, characterCount } = require("./profiles");

function truncate(text, limit) {
  if (characterCount(text) <= limit) return text;
  return Array.from(text).slice(0, limit - 1).join("").trimEnd() + "…";
}

// A small text extractor for templates, not a full Markdown renderer.
function plainText(markdown) {
  return markdown
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/gu, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/<[^>]*>/gu, " ")
    .replace(/^\s{0,3}#{1,6}\s+.*$/gmu, " ")
    .replace(/^\s*(?:>\s*|[-*+]\s+|\d+\.\s+)/gmu, "")
    .replace(/[*_`~]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function generateText(profile, storedPost) {
  const rules = PROFILES[profile];
  const title = truncate(storedPost.title, profile === "linkedin" ? 160 : 90);
  const heading = `${rules.requiredPrefix} ${title}`;
  const bodyPrefix = profile === "linkedin" ? "Why it matters: " : "";
  const tags = profile === "linkedin" ? "#Learning #Software" : profile === "x" ? "#Blog" : "#FromTheBlog";
  const budget = rules.maxCharacters - characterCount(`${heading}\n\n${bodyPrefix}\n\n${tags}`);
  const excerpt = truncate(plainText(storedPost.markdown) || storedPost.title, budget);
  return `${heading}\n\n${bodyPrefix}${excerpt}\n\n${tags}`;
}

module.exports = { generateText };
