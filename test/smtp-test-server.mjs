import net from 'node:net';

function decodeQuotedPrintable(input) {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function decodeRfc2047(value) {
  // Collapse whitespace between adjacent encoded-words per RFC 2047 §6.2.
  const collapsed = String(value || '').replace(/\?=\s+=\?/g, '?==?');
  return collapsed.replace(/=\?([^?]+)\?([QBqb])\?([^?]*)\?=/g, (_, _charset, enc, payload) => {
    if (enc.toUpperCase() === 'B') {
      return Buffer.from(payload, 'base64').toString('utf8');
    }
    const bytes = [];
    const normalized = payload.replace(/_/g, ' ');
    for (let i = 0; i < normalized.length; i += 1) {
      if (normalized[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(normalized.slice(i + 1, i + 3))) {
        bytes.push(parseInt(normalized.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(normalized.charCodeAt(i));
      }
    }
    return Buffer.from(bytes).toString('utf8');
  });
}

function parseMimeParts(raw) {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerBlock = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyBlock = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';

  const unfoldedHeaders = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfoldedHeaders.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }

  let text = '';
  let html = '';
  const ct = headers['content-type'] || '';
  const boundaryMatch = /boundary="?([^";]+)"?/i.exec(ct);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = bodyBlock.split(`--${boundary}`);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '--') continue;
      const pSplit = part.search(/\r?\n\r?\n/);
      if (pSplit < 0) continue;
      const pHead = part.slice(0, pSplit).toLowerCase();
      let pBody = part.slice(pSplit).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      if (/content-transfer-encoding:\s*quoted-printable/i.test(pHead)) {
        pBody = decodeQuotedPrintable(pBody);
      } else if (/content-transfer-encoding:\s*base64/i.test(pHead)) {
        pBody = Buffer.from(pBody.replace(/\s+/g, ''), 'base64').toString('utf8');
      }
      if (/text\/plain/i.test(pHead)) text += pBody;
      if (/text\/html/i.test(pHead)) html += pBody;
    }
  } else {
    let decoded = bodyBlock;
    if (/quoted-printable/i.test(headers['content-transfer-encoding'] || '')) {
      decoded = decodeQuotedPrintable(decoded);
    } else if (/base64/i.test(headers['content-transfer-encoding'] || '')) {
      decoded = Buffer.from(decoded.replace(/\s+/g, ''), 'base64').toString('utf8');
    }
    if (/text\/html/i.test(ct)) html = decoded;
    else text = decoded;
  }

  return {
    headers,
    subject: decodeRfc2047(headers.subject || ''),
    from: headers.from || '',
    to: headers.to || '',
    text,
    html,
    raw,
  };
}

/**
 * Lightweight RFC-5321 SMTP server for automated tests.
 * Receives real SMTP connections from Nodemailer without mocking sendMail().
 */
export async function startSmtpTestServer() {
  const messages = [];
  let failMode = null; // null | '421' | '535' | 'flaky_once'
  let failedOnce = false;

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    let buffer = '';
    let inData = false;
    let dataLines = [];
    let mailFrom = '';
    let rcptTo = [];
    let authStage = null;

    const write = (line) => {
      if (!socket.destroyed) socket.write(`${line}\r\n`);
    };

    if (failMode === '421') {
      write('421 4.3.2 Service not available');
      socket.end();
      return;
    }

    write('220 parity-test-smtp ESMTP ready');

    const handleLine = (line) => {
      if (inData) {
        if (line === '.') {
          inData = false;
          const raw = dataLines.map((l) => (l.startsWith('..') ? l.slice(1) : l)).join('\r\n');
          dataLines = [];
          if (failMode === 'flaky_once' && !failedOnce) {
            failedOnce = true;
            write('421 4.4.2 Temporary SMTP failure, try again');
            return;
          }
          const parsed = parseMimeParts(raw);
          messages.push({ ...parsed, envelopeFrom: mailFrom, envelopeTo: [...rcptTo], receivedAt: new Date().toISOString() });
          write('250 2.0.0 OK queued');
        } else {
          dataLines.push(line);
        }
        return;
      }

      if (authStage === 'user') {
        authStage = 'pass';
        write('334 UGFzc3dvcmQ6');
        return;
      }
      if (authStage === 'pass') {
        authStage = null;
        if (failMode === '535') write('535 5.7.8 Authentication credentials invalid');
        else write('235 2.7.0 Authentication successful');
        return;
      }

      const upper = line.toUpperCase();
      if (upper.startsWith('EHLO ') || upper.startsWith('HELO ')) {
        write('250-parity-test-smtp');
        write('250-AUTH PLAIN LOGIN');
        write('250 OK');
      } else if (upper.startsWith('AUTH PLAIN')) {
        if (failMode === '535') write('535 5.7.8 Authentication credentials invalid');
        else write('235 2.7.0 Authentication successful');
      } else if (upper.startsWith('AUTH LOGIN')) {
        authStage = 'user';
        write('334 VXNlcm5hbWU6');
      } else if (upper.startsWith('MAIL FROM:')) {
        mailFrom = line.slice(10).trim();
        rcptTo = [];
        write('250 2.1.0 OK');
      } else if (upper.startsWith('RCPT TO:')) {
        rcptTo.push(line.slice(8).trim());
        write('250 2.1.5 OK');
      } else if (upper === 'DATA') {
        inData = true;
        dataLines = [];
        write('354 Start mail input; end with <CRLF>.<CRLF>');
      } else if (upper === 'NOOP') {
        write('250 OK');
      } else if (upper === 'RSET') {
        mailFrom = '';
        rcptTo = [];
        write('250 OK');
      } else if (upper === 'QUIT') {
        write('221 2.0.0 Bye');
        socket.end();
      } else {
        write('250 OK');
      }
    };

    socket.on('data', (chunk) => {
      buffer += chunk;
      while (true) {
        const idx = buffer.indexOf('\n');
        if (idx < 0) break;
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        handleLine(line);
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return {
    host: '127.0.0.1',
    port,
    messages,
    clear() {
      messages.length = 0;
    },
    setFailMode(mode) {
      failMode = mode;
      failedOnce = false;
    },
    latestFor(email) {
      const target = email.toLowerCase();
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i].to.toLowerCase().includes(target) || messages[i].envelopeTo.some((r) => r.toLowerCase().includes(target))) {
          return messages[i];
        }
      }
      return null;
    },
    extractToken(email, kind = 'verify-email') {
      const msg = this.latestFor(email);
      if (!msg) return null;
      const body = msg.text || msg.html;
      const match = new RegExp(`https?://[^\\s"']+/${kind}\\?token=([A-Za-z0-9_-]+)`).exec(body);
      return match ? decodeURIComponent(match[1]) : null;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
