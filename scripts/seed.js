const sample = require("../examples/sample-post.json");
const { openDatabase } = require("../src/db");
const { createPost, generateStoredVariants } = require("../src/store");

const database = openDatabase();
try {
  if (!database.prepare("SELECT id FROM posts WHERE id = ?").get("sample-post")) {
    createPost(database, sample, "sample-post");
  }
  const result = generateStoredVariants(database, "sample-post");
  console.log(JSON.stringify({ postId: result.postId, variants: result.variants.length, newVariants: result.createdCount }, null, 2));
} finally {
  database.close();
}
