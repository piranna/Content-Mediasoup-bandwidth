import http from 'http';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFile } from 'fs/promises';
import mediasoup from 'mediasoup';

const __dirname = dirname(fileURLToPath(import.meta.url));

let worker;
let router;
const transports = new Map();
const producers = new Map();
const consumers = new Map();

async function createWorker() {
  worker = await mediasoup.createWorker({
    logLevel: 'warn',
    rtcMinPort: 10000,
    rtcMaxPort: 10100,
  });

  console.log(`Worker PID: ${worker.pid}`);

  worker.on('died', () => {
    console.error('mediasoup Worker died, exiting...');
    process.exit(1);
  });

  const mediaCodecs = [
    {
      kind: 'video',
      mimeType: 'video/VP8',
      clockRate: 90000,
      parameters: {},
    },
    {
      kind: 'video',
      mimeType: 'video/VP9',
      clockRate: 90000,
      parameters: {},
    },
    {
      kind: 'video',
      mimeType: 'video/H264',
      clockRate: 90000,
      parameters: {
        'packetization-mode': 1,
        'profile-level-id': '42e01f',
        'level-asymmetry-allowed': 1,
      },
    },
    {
      kind: 'video',
      mimeType: 'video/AV1',
      clockRate: 90000,
      parameters: {},
    },
  ];

  router = await worker.createRouter({ mediaCodecs });
}

const server = http.createServer(async (req, res) => {
  // Servir archivos estáticos
  if (req.method === 'GET' && req.url.startsWith('/public/')) {
    try {
      const filePath = join(__dirname, req.url);
      const content = await readFile(filePath);

      const ext = req.url.split('.').pop();
      const contentType = {
        'html': 'text/html',
        'js': 'application/javascript',
        'css': 'text/css',
      }[ext] || 'text/plain';

      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    } catch (err) {
      res.writeHead(404);
      res.end('Not Found');
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/') {
    try {
      const content = await readFile(join(__dirname, 'public', 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(content);
    } catch (err) {
      res.writeHead(500);
      res.end('Error loading page');
    }
    return;
  }

  // API de señalización
  if (req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body || 'null');
        let response;

        switch (req.url) {
          case '/api/rtpCapabilities':
            response = router.rtpCapabilities;
            break;

          case '/api/createTransport':
            const transport = await router.createWebRtcTransport({
              listenIps: [{ ip: '127.0.0.1', announcedIp: null }],
              enableUdp: true,
              enableTcp: true,
              preferUdp: true,
            });

            transports.set(transport.id, transport);

            response = {
              id: transport.id,
              iceParameters: transport.iceParameters,
              iceCandidates: transport.iceCandidates,
              dtlsParameters: transport.dtlsParameters,
            };
            break;

          case '/api/connectTransport':
            const connectTransport = transports.get(data.transportId);
            await connectTransport.connect({ dtlsParameters: data.dtlsParameters });
            response = { connected: true };
            break;

          case '/api/produce':
            const produceTransport = transports.get(data.transportId);
            const producer = await produceTransport.produce({
              kind: data.kind,
              rtpParameters: data.rtpParameters,
            });

            producers.set(producer.id, producer);

            // Crear consumer automáticamente para el eco
            const consumerTransport = transports.get(data.consumerTransportId);
            const consumer = await consumerTransport.consume({
              producerId: producer.id,
              rtpCapabilities: data.rtpCapabilities,
              paused: false,
            });

            consumers.set(consumer.id, consumer);

            response = {
              producerId: producer.id,
              consumerId: consumer.id,
              consumerKind: consumer.kind,
              consumerRtpParameters: consumer.rtpParameters,
            };
            break;

          default:
            res.writeHead(404);
            res.end(JSON.stringify({ error: 'Endpoint not found' }));
            return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response));
      } catch (err) {
        console.error('Error:', err);
        res.writeHead(500);
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

await createWorker();

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
