const { escapeHtml: escape } = require("./publishers/preview");

function messageLink(url) {
  if (!url) return "—";
  let safe = /^\/mock-posts\/[a-f\d-]+$/iu.test(url);
  try { const parsed = new URL(url); safe ||= parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch {}
  return safe ? `<a href="${escape(url)}" rel="noreferrer">Message / preview</a>` : escape(url);
}

function renderHistory({ slots, attempts, reconciliations }) {
  const latest = new Map();
  for (const attempt of attempts) latest.set(attempt.slot_id, attempt);
  const rows = slots.map((slot) => `<tr><td><a href="/slots/${encodeURIComponent(slot.id)}">${escape(slot.id)}</a></td>
    <td>${escape(slot.due_at)}</td><td>${escape(slot.profile)} / ${escape(slot.publisher)}</td>
    <td>${escape(slot.state)}</td><td>${escape(slot.next_attempt_at || "—")}</td>
    <td>${messageLink(latest.get(slot.id)?.url)}</td></tr>`).join("");
  const history = [...attempts].reverse().map((attempt) => `<tr><td>${escape(attempt.slot_id)}</td>
    <td>${escape(attempt.attempt_number)}</td><td>${escape(attempt.started_at)}</td><td>${escape(attempt.outcome)}</td>
    <td>${escape(attempt.error_code || "—")}</td><td>${messageLink(attempt.url)}</td></tr>`).join("");
  const notes = reconciliations.map((item) => `<li>${escape(item.slot_id)} — ${escape(item.note)} (${escape(item.created_at)})</li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="5">
    <title>Social Media Studio — publish history</title><style>
    body{font:15px/1.5 system-ui,sans-serif;color:#183046;background:#f4f8fa;margin:32px}
    main{max-width:1400px;margin:auto}table{width:100%;border-collapse:collapse;background:white;font-size:13px}
    th,td{text-align:left;padding:12px;border-bottom:1px solid #dbe5eb;overflow-wrap:anywhere}
    th{background:#dfedf2}.table{overflow:auto}a{color:#006779}p{max-width:850px}h2{margin-top:32px}
    </style></head><body><main><h1>Social Media Studio</h1>
    <p>Scheduled slots and every publish attempt. Times use UTC. This page refreshes every five seconds.
    A held unresolved slot requires an operator to inspect the remote account before confirming an existing message.</p>
    <p><a href="/slots">Calendar JSON</a> · <a href="/publish-history">History JSON</a></p>
    <h2>Calendar</h2><div class="table"><table><thead><tr><th>Slot</th><th>Due (UTC)</th><th>Profile / adapter</th><th>State</th><th>Next retry</th><th>Result</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">No slots yet.</td></tr>'}</tbody></table></div>
    <h2>Publish history</h2><div class="table"><table><thead><tr><th>Slot</th><th>Attempt</th><th>Started (UTC)</th><th>Result</th><th>Code</th><th>Message</th></tr></thead>
    <tbody>${history || '<tr><td colspan="6">No publish attempts yet.</td></tr>'}</tbody></table></div>
    <h2>Operator confirmations</h2><ul>${notes || '<li>No manual confirmations.</li>'}</ul>
    </main></body></html>`;
}

module.exports = { renderHistory };
