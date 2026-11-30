const { HttpError } = require("./errors");

const DEFAULTS = Object.freeze({ mastodon: "mock_x", x: "mock_x", linkedin: "mock_linkedin" });

// Phase 3 freezes local destination bindings; adapter implementations arrive in Phase 4.
function publisherBinding(profile, environment = process.env) {
  const publisher = environment[`PUBLISHER_${profile.toUpperCase()}`] || DEFAULTS[profile];
  if (!["mock_x", "mock_linkedin"].includes(publisher)) {
    throw new HttpError(503, "Phase 3 requires a mock_x or mock_linkedin publisher binding");
  }
  return { publisher, target: "local" };
}

module.exports = { publisherBinding };
