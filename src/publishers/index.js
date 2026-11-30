const { MockXPublisher, MockLinkedInPublisher } = require("./mock");
const { MastodonPublisher } = require("./mastodon");
const { PublishError } = require("./social-publisher");

const ADAPTER_NAMES = Object.freeze(["mock_x", "mock_linkedin", "mastodon"]);
const factories = {
  mock_x: (database) => new MockXPublisher(database),
  mock_linkedin: (database) => new MockLinkedInPublisher(database),
  mastodon: (database, options) => new MastodonPublisher(options),
};

function createPublisher(database, name, options = {}) {
  if (!ADAPTER_NAMES.includes(name)) throw new PublishError("UNKNOWN_PUBLISHER", "retryable");
  return factories[name](database, options);
}

module.exports = { ADAPTER_NAMES, createPublisher };
