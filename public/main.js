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
const currentCodecEl = document.querySelector('#currentCodec');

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

async function call() {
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

  // Producir video
  const videoTrack = localStream.getVideoTracks()[0];
  const selectedCodecMime = codecSelector?.value || 'auto';

  let codecParam = undefined;
  if (selectedCodecMime && selectedCodecMime !== 'auto') {
    // Buscar códec compatible en device.rtpCapabilities por mimeType
    const codec = device.rtpCapabilities.codecs.find(c => c.mimeType === selectedCodecMime && c.kind === 'video');
    if (!codec) {
      console.warn(`Codec ${selectedCodecMime} no soportado por el servidor/navegador. Usando auto-negociación.`);
    } else {
      codecParam = codec;
    }
  }

  producer = await sendTransport.produce({
    track: videoTrack,
    encodings: [{ maxBitrate: 2000000 }],
    codec: codecParam,
  });

  console.log('Producer created:', producer.id);
  // Mostrar códec negociado
  try {
    const usedCodec = producer.rtpParameters?.codecs?.[0];
    const mime = usedCodec?.mimeType || '(desconocido)';
    if (currentCodecEl) currentCodecEl.textContent = mime;
  } catch (e) {
    console.warn('No se pudo determinar el códec negociado:', e);
  }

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
    if (report.type !== 'outbound-rtp') {
      return;
    }

    const previousReport = lastResult?.get(report.id);
    if (!previousReport) {
      return;
    }

    const now = report.timestamp;
    const bytes = report.bytesSent;
    const headerBytes = report.headerBytesSent || 0;
    const packets = report.packetsSent;

    // calculate bitrate
    const bitrate = 8 * (bytes - previousReport.bytesSent) /
      (now - previousReport.timestamp) * 1000;
    const headerrate = 8 * (headerBytes - previousReport.headerBytesSent) /
      (now - previousReport.timestamp) * 1000;

    // append to chart
    bitrateSeries.addPoint(now, bitrate);
    headerrateSeries.addPoint(now, headerrate);
    bitrateGraph.setDataSeries([bitrateSeries, headerrateSeries]);
    bitrateGraph.updateEndDate();

    // calculate number of packets and append to chart
    const packetsPerSecond = packets - previousReport.packetsSent;

    packetSeries.addPoint(now, packetsPerSecond);
    packetGraph.setDataSeries([packetSeries]);
    packetGraph.updateEndDate();

    // update text values
    document.getElementById('bitrateValue').innerText = Math.ceil(bitrate);
    document.getElementById('packetValue').innerText = packetsPerSecond;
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
