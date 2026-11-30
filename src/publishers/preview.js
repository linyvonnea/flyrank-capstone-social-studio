function escapeHtml(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/gu, (character) => entities[character]);
}

function renderMockPreview(post) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock post preview</title>
    <style>body{font:16px/1.6 system-ui,sans-serif;background:#edf4f7;color:#183046;margin:0;padding:40px 20px}
    main{max-width:700px;margin:auto;background:white;padding:32px;border-radius:16px}h1{margin-top:0}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.label{color:#087f8c;font-weight:600}small{color:#526779}</style>
    </head><body><main><p class="label">Social Media Studio / local preview</p>
    <h1>${escapeHtml(post.publisher === "mock_x" ? "Mock X" : "Mock LinkedIn")}</h1>
    <p>This is a local mock record. Nothing was sent to X or LinkedIn.</p>
    <pre>${escapeHtml(post.text)}</pre><small>Recorded ${escapeHtml(post.created_at)}<br>Post ${escapeHtml(post.id)}</small>
    </main></body></html>`;
}

module.exports = { renderMockPreview, escapeHtml };
