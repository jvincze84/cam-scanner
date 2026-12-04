// TCP forwarder: makes containers reachable as localhost (a secure context for the browser).
import net from 'node:net';

export function forward(port, host, targetPort) {
  const sockets = new Set();
  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, host);
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () =>
      resolve({
        close: () => {
          sockets.forEach((s) => s.destroy());
          return new Promise((done) => server.close(done));
        },
      }),
    );
  });
}

if (process.argv[1]?.endsWith('forward.mjs')) {
  for (const spec of process.env.FORWARD.split(',')) {
    const [port, host, targetPort] = spec.split(':');
    await forward(Number(port), host, Number(targetPort));
  }
}
