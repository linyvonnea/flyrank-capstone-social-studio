const { HttpError } = require("./errors");
const { ADAPTER_NAMES } = require("./publishers");
const { mastodonTarget } = require("./publishers/mastodon");

const DEFAULTS = Object.freeze({ mastodon: "mock_x", x: "mock_x", linkedin: "mock_linkedin" });

// Business logic receives only the adapter name and frozen destination.
function publisherBinding(profile, environment = process.env) {
  const publisher = environment[`PUBLISHER_${profile.toUpperCase()}`] || DEFAULTS[profile];
  if (!ADAPTER_NAMES.includes(publisher)) {
    throw new HttpError(503, "Publisher binding is not available");
  }
  if (publisher === "mastodon") {
    try { return { publisher, target: mastodonTarget(environment) }; }
    catch { throw new HttpError(503, "Mastodon needs a valid HTTPS base URL and verified account ID"); }
  }
  return { publisher, target: "local" };
}

module.exports = { publisherBinding };
