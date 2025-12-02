import * as mediasoupClient from 'https://esm.sh/mediasoup-client@^3.18.1';

const remoteVideo = document.querySelector('video#remoteVideo');
const localVideo = document.querySelector('video#localVideo');
const callButton = document.querySelector('button#callButton');
const hangupButton = document.querySelector('button#hangupButton');
const bandwidthSelector = document.querySelector('select#bandwidth');
const width = document.querySelector('input#width');
const height = document.querySelector('input#height');
const frameRate = document.querySelector('input#frameRate');
const synthetic = document.querySelector('input#synthetic');
const codecSelector = document.querySelector('select#codec');

hangupButton.disabled = true;
callButton.onclick = call;
hangupButton.onclick = hangup;

let device;
let sendTransport;
let recvTransport;
let producer;
let consumer;
let localStream;
let bitrateGraph;
let bitrateSeries;
let headerrateSeries;
let packetGraph;
let packetSeries;
let lastResult;

// CSV metrics accumulators
let csvMetrics = {
  codec: '',
  width: 0,
  height: 0,
  framerate: 0,
  maxBitrate: 0,
  totalBitrate: 0,
  bitrateCount: 0,
  maxPackets: 0,
  totalPackets: 0,
  packetsCount: 0
};

function resetMetrics() {
  csvMetrics = {
    codec: '',
    width: 0,
    height: 0,
    framerate: 0,
    maxBitrate: 0,
    totalBitrate: 0,
    bitrateCount: 0,
    maxPackets: 0,
    totalPackets: 0,
    packetsCount: 0
  };
}

function updateCsvRow() {
  const avgBitrate = csvMetrics.bitrateCount > 0
    ? Math.ceil(csvMetrics.totalBitrate / csvMetrics.bitrateCount)
    : 0;
  const avgPackets = csvMetrics.packetsCount > 0
    ? Math.ceil(csvMetrics.totalPackets / csvMetrics.packetsCount)
    : 0;

  const csvLine = `${csvMetrics.codec},${csvMetrics.width},${csvMetrics.height},${csvMetrics.framerate},${csvMetrics.maxBitrate},${avgBitrate},${csvMetrics.maxPackets},${avgPackets}`;

  const csvElement = document.getElementById('csvLine');
  if (csvElement) {
    csvElement.textContent = csvLine;
  }
}

function settingsDisabled(disabled) {
  const fieldset = document.getElementById('settingsFieldset');
  if (fieldset) {
    fieldset.disabled = disabled;
  }
}

async function call() {
  settingsDisabled(true);
  callButton.disabled = true;
  hangupButton.disabled = false;
  bandwidthSelector.disabled = false;

  console.log('Starting call');

  // Obtener RTP capabilities
  const res = await fetch('/api/rtpCapabilities', { method: 'POST' });
  const routerRtpCapabilities = await res.json();

  // Crear device
  device = new mediasoupClient.Device();
  await device.load({ routerRtpCapabilities });

  // Poblar selector de códecs disponibles
  populateCodecSelectorFromDevice(device);

  // Crear transportes
  await createTransports();

  // Obtener stream de video
  const video = {
    frameRate: frameRate.value, width: width.value, height: height.value
  };

  if (synthetic.checked) {
    console.log('Requesting synthetic local stream');
    localStream = syntheticVideoStream(video);
  } else {
    console.log('Requesting live local stream');
    localStream = await navigator.mediaDevices.getUserMedia({ video });
  }

  localVideo.srcObject = localStream;

  // Producir video con codec explícito (sin fallback)
  const videoTrack = localStream.getVideoTracks()[0];
  const selectedCodecMime = codecSelector?.value;

  if (!selectedCodecMime) {
    throw new Error('No codec selected. Please select a codec from the list.');
  }

  // Buscar códec compatible en device.rtpCapabilities por mimeType
  const codec = device.rtpCapabilities.codecs.find(c => c.mimeType === selectedCodecMime && c.kind === 'video');
  if (!codec) {
    throw new Error(`Codec ${selectedCodecMime} not supported by server/browser. No fallback allowed.`);
  }

  producer = await sendTransport.produce({
    track: videoTrack,
    encodings: [{ maxBitrate: 2000000 }],
    codec: codec,
  });

  // Verificar códec negociado
  verifyNegotiatedCodec(selectedCodecMime);

  console.log('Producer created:', producer.id);

  // Inicializar métricas CSV
  resetMetrics();
  csvMetrics.codec = selectedCodecMime.replace('video/', '');
  csvMetrics.width = parseInt(width.value);
  csvMetrics.height = parseInt(height.value);
  csvMetrics.framerate = parseInt(frameRate.value);

  // Iniciar gráficas
  bitrateSeries = new TimelineDataSeries();
  bitrateGraph = new TimelineGraphView('bitrateGraph', 'bitrateCanvas');
  bitrateGraph.updateEndDate();

  headerrateSeries = new TimelineDataSeries();
  headerrateSeries.setColor('green');

  packetSeries = new TimelineDataSeries();
  packetGraph = new TimelineGraphView('packetGraph', 'packetCanvas');
  packetGraph.updateEndDate();
}

async function createTransports() {
  // Crear transport para envío
  const sendRes = await fetch('/api/createTransport', { method: 'POST' });
  const sendParams = await sendRes.json();

  sendTransport = device.createSendTransport(sendParams);

  sendTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
    try {
      await fetch('/api/connectTransport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transportId: sendTransport.id, dtlsParameters }),
      });
      callback();
    } catch (error) {
      errback(error);
    }
  });

  sendTransport.on('produce', async ({ kind, rtpParameters }, callback, errback) => {
  settingsDisabled(false);
    try {
      const response = await fetch('/api/produce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transportId: sendTransport.id,
          consumerTransportId: recvTransport.id,
          kind,
          rtpParameters,
          rtpCapabilities: device.rtpCapabilities,
        }),
      });

      const { producerId, consumerId, consumerKind, consumerRtpParameters } = await response.json();

      // Crear consumer
      consumer = await recvTransport.consume({
        id: consumerId,
        producerId,
        kind: consumerKind,
        rtpParameters: consumerRtpParameters,
      });

      const stream = new MediaStream([consumer.track]);
      remoteVideo.srcObject = stream;

      callback({ id: producerId });
    } catch (error) {
      errback(error);
    }
  });

  // Crear transport para recepción
  const recvRes = await fetch('/api/createTransport', { method: 'POST' });
  const recvParams = await recvRes.json();

  recvTransport = device.createRecvTransport(recvParams);

  recvTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
    try {
      await fetch('/api/connectTransport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transportId: recvTransport.id, dtlsParameters }),
      });
      callback();
    } catch (error) {
      errback(error);
    }
  });
}

function hangup() {
  console.log('Ending call');

  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
  }

  if (producer) producer.close();
  if (consumer) consumer.close();
  if (sendTransport) sendTransport.close();
  if (recvTransport) recvTransport.close();

  localVideo.srcObject = null;
  remoteVideo.srcObject = null;

  hangupButton.disabled = true;
  callButton.disabled = false;
  bandwidthSelector.disabled = true;

  settingsDisabled(false);
  resetMetrics();
}

  function verifyNegotiatedCodec(expectedMime) {
    try {
      const codecs = producer?.rtpParameters?.codecs || [];
      if (codecs.length === 0) {
        console.warn('No hay información de códec en rtpParameters');
        return;
      }

      // Filtrar solo los códecs de video reales (excluir RTX, RED, ULPFEC)
      const skip = new Set(['video/rtx', 'video/red', 'video/ulpfec']);
      const videoCodecs = codecs.filter(c => !skip.has(c.mimeType.toLowerCase()));

      if (videoCodecs.length === 0) {
        console.warn('No hay códecs de video reales en rtpParameters');
        return;
      }

      const negotiated = videoCodecs[0]?.mimeType?.toLowerCase();
      const expected = expectedMime.toLowerCase();

      if (negotiated !== expected) {
        const msg = `ERROR: Codec mismatch! Expected ${expectedMime} but got ${videoCodecs[0]?.mimeType}`;
        console.error(msg);
        alert(msg);
        hangup();
        throw new Error(msg);
      }

      if (videoCodecs.length > 1) {
        const msg = `ERROR: Multiple video codecs negotiated (${videoCodecs.length}). Expected only ${expectedMime}.`;
        console.error(msg);
        alert(msg);
        hangup();
        throw new Error(msg);
      }

      console.log(`✓ Codec ${videoCodecs[0]?.mimeType} successfully negotiated (only video codec, RTX/RED/ULPFEC allowed)`);
    } catch (e) {
      console.warn('verifyNegotiatedCodec error:', e);
    }
  }
// Cambiar bandwidth
bandwidthSelector.onchange = async () => {
  if (!producer) return;

  bandwidthSelector.disabled = true;
  const bandwidth = bandwidthSelector.options[bandwidthSelector.selectedIndex].value;

  try {
    const params = producer.rtpSender.getParameters();

    if (!params.encodings) {
      params.encodings = [{}];
    }

    if (bandwidth === 'unlimited') {
      delete params.encodings[0].maxBitrate;
    } else {
      params.encodings[0].maxBitrate = bandwidth * 1000;
    }

    await producer.rtpSender.setParameters(params);
    console.log('Bandwidth set to:', bandwidth);
  } catch (error) {
    console.error('Error setting bandwidth:', error);
  }

  bandwidthSelector.disabled = false;
};

// Estadísticas
window.setInterval(async () => {
  if (!producer) return;

  const stats = await producer.getStats();

  stats.forEach(report => {
    if (report.type === 'outbound-rtp') {
      const now = report.timestamp;
      const bytes = report.bytesSent;
      const headerBytes = report.headerBytesSent || 0;
      const packets = report.packetsSent;

      if (lastResult && lastResult.has(report.id)) {
        const bitrate = 8 * (bytes - lastResult.get(report.id).bytesSent) /
          (now - lastResult.get(report.id).timestamp) * 1000;
        const headerrate = 8 * (headerBytes - lastResult.get(report.id).headerBytesSent) /
          (now - lastResult.get(report.id).timestamp) * 1000;

        bitrateSeries.addPoint(now, bitrate);
        headerrateSeries.addPoint(now, headerrate);
        bitrateGraph.setDataSeries([bitrateSeries, headerrateSeries]);
        bitrateGraph.updateEndDate();

        const packetsPerSecond = packets - lastResult.get(report.id).packetsSent;

        packetSeries.addPoint(now, packetsPerSecond);
        packetGraph.setDataSeries([packetSeries]);
        packetGraph.updateEndDate();

        // update text values
        document.getElementById('bitrateValue').innerText = Math.ceil(bitrate);
        document.getElementById('packetValue').innerText = packetsPerSecond;

        // Accumulate CSV metrics
        if (csvMetrics.codec) {
          csvMetrics.maxBitrate = Math.max(csvMetrics.maxBitrate, Math.ceil(bitrate));
          csvMetrics.totalBitrate += bitrate;
          csvMetrics.bitrateCount++;

          csvMetrics.maxPackets = Math.max(csvMetrics.maxPackets, packetsPerSecond);
          csvMetrics.totalPackets += packetsPerSecond;
          csvMetrics.packetsCount++;

          updateCsvRow();
        }
      }
    }
  });

  lastResult = stats;
}, 1000);

// Generar video sintético
function triangle(number, maxValue) {
  const modulus = (maxValue + 1) * 2;
  return Math.abs(number % modulus - maxValue);
}

function syntheticVideoStream({ frameRate, width = 640, height = 480 } = {}) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(frameRate);

  let count = 0;
  setInterval(() => {
    const r = triangle(count * 2, 255);
    const g = triangle(count * 3, 255);
    const b = triangle(count * 5, 255);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    count += 1;
    const boxSize = 80;
    ctx.fillRect(0, 0, width, height);

    const rContrast = (r + 128) % 256;
    const gContrast = (g + 128) % 256;
    const bContrast = (b + 128) % 256;
    ctx.fillStyle = `rgb(${rContrast}, ${gContrast}, ${bContrast})`;
    const xpos = triangle(count * 5, width - boxSize);
    const ypos = triangle(count * 7, height - boxSize);
    ctx.fillRect(xpos, ypos, boxSize, boxSize);
    const xpos2 = triangle(count * 11, width - boxSize);
    const ypos2 = triangle(count * 13, height - boxSize);
    ctx.fillRect(xpos2, ypos2, boxSize, boxSize);
  }, 100);

  return stream;
}

// Devuelve los códecs de vídeo disponibles del device, filtrando rtx/red/ulpfec
function getAvailableCodecs(device) {
  if (!device || !device.rtpCapabilities) return [];
  const skip = new Set(['video/rtx', 'video/red', 'video/ulpfec']);
  const codecs = device.rtpCapabilities.codecs || [];
  return codecs
    .filter(c => c.kind === 'video' && !skip.has(c.mimeType.toLowerCase()))
    .map(c => c.mimeType);
}

// Pobla el selector de códecs con solo los soportados (sin 'auto')
function populateCodecSelectorFromDevice(device) {
  const list = getAvailableCodecs(device);
  codecSelector.innerHTML = '';
  if (list.length === 0) {
    const noOpt = document.createElement('option');
    noOpt.value = '';
    noOpt.textContent = 'No codecs available';
    codecSelector.appendChild(noOpt);
    return;
  }
  for (const mime of list) {
    const opt = document.createElement('option');
    opt.value = mime;
    opt.textContent = mime;
    codecSelector.appendChild(opt);
  }
  // Seleccionar el primer codec por defecto
  codecSelector.selectedIndex = 0;
}

// Inicializar selector de códecs al cargar la página
(async function initCodecSelector() {
  try {
    const res = await fetch('/api/rtpCapabilities', { method: 'POST' });
    const routerRtpCapabilities = await res.json();
    const tempDevice = new mediasoupClient.Device();
    await tempDevice.load({ routerRtpCapabilities });
    populateCodecSelectorFromDevice(tempDevice);
    console.log('Codec selector initialized');
  } catch (error) {
    console.error('Failed to initialize codec selector:', error);
    codecSelector.innerHTML = '<option value="">Error loading codecs</option>';
  }
})();
