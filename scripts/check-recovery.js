const { runRecoveryProof } = require("./recovery-proof");

console.log("Recovery checkpoint uses a temporary database and mock publishers only. No real account is contacted.");
runRecoveryProof({ onLog: console.log }).catch((error) => {
  console.error("Recovery checkpoint failed:", error.message);
  process.exitCode = 1;
});
