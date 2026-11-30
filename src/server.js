const { openDatabase } = require("./db");
const { createApp } = require("./app");

const port = Number(process.env.PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535");

const database = openDatabase();
const server = createApp({ database }).listen(port, "127.0.0.1", () => {
  console.log(`Social Media Studio running at http://localhost:${port}`);
});
server.on("error", (error) => {
  console.error("Server could not start:", error.code);
  database.close();
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => {
    database.close();
    process.exit(0);
  }));
}
