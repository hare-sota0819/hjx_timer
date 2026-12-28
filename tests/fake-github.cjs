// A stand-in for GitHub's releases API and downloads, for the update tests.
const http = require('node:http');
const crypto = require('node:crypto');

/**
 * Serves one release. `release` may be changed between requests: { version, zip, digest }
 * (digest defaults to the zip's real SHA-256; null leaves it out).
 */
async function fakeGitHub(release) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    server.requests.push(url.pathname);
    if (url.pathname === '/repos/hare-sota0819/hjx_timer/releases/latest') {
      if (!release.version) {
        res.writeHead(404).end('{}');
        return;
      }
      const sha = crypto.createHash('sha256').update(release.zip).digest('hex');
      const name = `archive-v${release.version}-windows-${release.arch || process.arch}.zip`;
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          tag_name: `v${release.version}`,
          html_url: `https://github.com/hare-sota0819/hjx_timer/releases/tag/v${release.version}`,
          assets: [
            {
              name,
              size: release.zip.length,
              digest: release.digest === null ? null : release.digest || `sha256:${sha}`,
              browser_download_url: `http://127.0.0.1:${server.address().port}/download/${name}`,
            },
          ],
        }),
      );
      return;
    }
    if (url.pathname.startsWith('/download/')) {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': release.zip.length,
      });
      res.end(release.zip);
      return;
    }
    res.writeHead(404).end();
  });
  server.requests = [];
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.base = `http://127.0.0.1:${server.address().port}`;
  return server;
}

module.exports = { fakeGitHub };
