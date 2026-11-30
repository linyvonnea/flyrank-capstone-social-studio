const { randomUUID } = require("node:crypto");
const { inTransaction } = require("../db");
const { SocialPublisher, PublishError } = require("./social-publisher");

class MockPublisher extends SocialPublisher {
  constructor(database, name) {
    super(name, Infinity);
    this.database = database;
  }

  async publish({ text, idempotencyKey, target }) {
    return inTransaction(this.database, () => {
      let post = this.database.prepare("SELECT * FROM mock_posts WHERE idempotency_key = ?").get(idempotencyKey);
      if (post && (post.text !== text || post.target !== target || post.publisher !== this.name)) {
        throw new PublishError("IDEMPOTENCY_PAYLOAD_MISMATCH", "permanent");
      }
      if (!post) {
        const id = randomUUID();
        this.database.prepare(`
          INSERT INTO mock_posts (id, idempotency_key, publisher, target, text, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(id, idempotencyKey, this.name, target, text, new Date().toISOString());
        post = this.database.prepare("SELECT * FROM mock_posts WHERE id = ?").get(id);
      }
      return { externalId: post.id, url: `/mock-posts/${post.id}` };
    });
  }
}

class MockXPublisher extends MockPublisher {
  constructor(database) { super(database, "mock_x"); }
}

class MockLinkedInPublisher extends MockPublisher {
  constructor(database) { super(database, "mock_linkedin"); }
}

module.exports = { MockXPublisher, MockLinkedInPublisher };
