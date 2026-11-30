const { MastodonPublisher } = require("../src/publishers/mastodon");

new MastodonPublisher().verifyAccount().then((account) => {
  console.log(JSON.stringify(account, null, 2));
  console.log(`Set MASTODON_ACCOUNT_ID=${account.id} in your local .env file.`);
  console.log("Account verified. This command did not publish anything.");
}).catch((error) => {
  console.error("Account verification failed:", error.code || "VERIFICATION_FAILED");
  process.exitCode = 1;
});
