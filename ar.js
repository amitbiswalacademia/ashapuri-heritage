const feed = document.getElementById('ar-feed');
const canvas = document.getElementById('ar-overlay');
const stage = document.getElementById('ar-stage');
const startButton = document.getElementById('ar-start');
const stopButton = document.getElementById('ar-stop');
const status = document.getElementById('ar-status');
const display = canvas.getContext('2d');
const scan = document.createElement('canvas');
const scanContext = scan.getContext('2d', { willReadFrequently: true });

const exhibits = {
  gateway: {
    title: 'Gateway', markerId: 42, imageFolder: 'assets/ar/views',
    pixelsPerUnit: 266, captureHeight: 1.08, unitsToMarker: .82,
  },
  temple: {
    title: 'Temple', markerId: 89, imageFolder: 'assets/ar/temple/views',
    pixelsPerUnit: 57, captureHeight: 3.20, unitsToMarker: .20,
  },
};
const exhibit = exhibits[stage.dataset.exhibit ?? 'gateway'];
const exhibitName = exhibit.title.toLowerCase();
const searchMessage = 'Point the camera at the large black square on the ' + exhibitName + ' field card.';
const elevations = [12, 31, 50, 69, 87];
const orbitCount = 30;
const radians = Math.PI / 180;
const frameStore = new Map();
const findMarker = new window.AR.Detector({
  dictionaryName: 'ARUCO_MIP_36h12',
  maxHammingDistance: 2,
});

let stream, animation, requestVersion = 0;
let lastScan = 0, lastSeen = -Infinity, corners, frameKey;
let viewportWidth = 0, viewportHeight = 0, scaleX, scaleY;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const wrap = (value, period) => (value % period + period) % period;
const dot = (a, b) => a.reduce((sum, num, index) => sum + num * b[index], 0);
const length = value => Math.hypot(...value);
const scaled = (values, amount) => values.map(value => value * amount);
const add = (a, b) => a.map((value, index) => value + b[index]);
const unit = value => scaled(value, 1 / length(value));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function loadingState(state, text) {
  stage.dataset.state = state;
  if (status.textContent !== text) status.textContent = text;
}

function releaseCamera(message = 'Camera stopped. Start it again to scan the field card.') {
  ++requestVersion;
  cancelAnimationFrame(animation);
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  feed.srcObject = null;
  startButton.hidden = false;
  stopButton.hidden = true;
  corners = null;
  lastScan = 0;
  lastSeen = -Infinity;
  display.clearRect(0, 0, canvas.width, canvas.height);
  stage.style.removeProperty('--feed-ratio');
  viewportWidth = viewportHeight = 0;
  loadingState('idle', message);
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    loadingState('idle', 'This browser cannot open the camera here. Open the AR viewer over HTTPS in your phone browser.');
    return;
  }
  const version = ++requestVersion;
  startButton.hidden = true;
  stopButton.hidden = false;
  status.textContent = 'Waiting for camera access…';
  try {
    const next = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
    });
    if (version !== requestVersion) {
      next.getTracks().forEach(track => track.stop());
      return;
    }
    stream = next;
    feed.srcObject = next;
    next.getVideoTracks()[0].addEventListener('ended', () => {
      if (stream === next) releaseCamera('Camera disconnected. Start it again to continue.');
    });
    await feed.play();
    if (version !== requestVersion) return;
    getFrame(1, 0);
    loadingState('searching', searchMessage);
    animation = requestAnimationFrame(runCamera);
  } catch (error) {
    if (version !== requestVersion) return;
    const message = error.name === 'NotAllowedError'
      ? 'Camera access is off. Allow it in your browser settings and try again.'
      : 'Could not start a camera. You can still explore the ' + exhibitName + ' in the regular viewer.';
    releaseCamera(message);
  }
}

function configureViewport() {
  const { videoWidth: width, videoHeight: height } = feed;
  if (!width || !height) return false;
  if (width === viewportWidth && height === viewportHeight) return true;
  viewportWidth = width;
  viewportHeight = height;
  const shrink = Math.min(1, 680 / Math.max(width, height));
  scan.width = Math.round(width * shrink);
  scan.height = Math.round(height * shrink);
  canvas.width = width;
  canvas.height = height;
  scaleX = width / scan.width;
  scaleY = height / scan.height;
  corners = null;
  stage.style.setProperty('--feed-ratio', width / height);
  return true;
}

function runCamera(now) {
  if (!stream) return;
  animation = requestAnimationFrame(runCamera);
  if (feed.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !configureViewport()) return;
  if (now - lastScan < 48) return;
  lastScan = now;

  scanContext.drawImage(feed, 0, 0, scan.width, scan.height);
  const markers = findMarker.detect(scanContext.getImageData(0, 0, scan.width, scan.height));
  const marker = markers.find(candidate => candidate.id === exhibit.markerId);
  if (marker) {
    const next = marker.corners.map(({ x, y }) => ({ x: x * scaleX, y: y * scaleY }));
    if (now - lastSeen > 260) corners = null;
    corners = next.map(({ x, y }, i) => corners ? {
      x: corners[i].x + (x - corners[i].x) * .66,
      y: corners[i].y + (y - corners[i].y) * .66,
    } : { x, y });
    lastSeen = now;
  }
  if (!corners || now - lastSeen > 320) {
    display.clearRect(0, 0, canvas.width, canvas.height);
    const otherCard = Object.values(exhibits).some(item => item !== exhibit
      && markers.some(candidate => candidate.id === item.markerId));
    loadingState('searching', otherCard ? 'Use the ' + exhibitName + ' field card for this viewer.' : searchMessage);
    return;
  }
  const pose = locateMarker(corners, canvas.width, canvas.height);
  if (pose) {
    const visible = drawExhibit(pose);
    loadingState('tracking', visible
      ? exhibit.title + ' anchored. Move around the card to see another side.'
      : 'Square found. Loading the ' + exhibitName + '…');
  } else {
    display.clearRect(0, 0, canvas.width, canvas.height);
    loadingState('searching', 'Move closer and keep all four corners of the black square visible.');
  }
}

function locateMarker([a, b, c, d], width, height) {
  const x1 = b.x - c.x, y1 = b.y - c.y;
  const x2 = d.x - c.x, y2 = d.y - c.y;
  const x3 = a.x - b.x + c.x - d.x;
  const y3 = a.y - b.y + c.y - d.y;
  const determinant = x1 * y2 - x2 * y1;
  if (Math.abs(determinant) < 380) return null;

  // The four marker corners define a homography from the printed square
  // to camera pixels. Estimate the page axes from its normalized columns.
  const g = (x3 * y2 - x2 * y3) / determinant;
  const h = (x1 * y3 - x3 * y1) / determinant;
  const f = .68 * Math.hypot(width, height);
  const cx = width / 2, cy = height / 2;
  const camera = (x, y, z) => [(x - cx * z) / f, (y - cy * z) / f, z];
  const columnX = camera(b.x - a.x + g * b.x, b.y - a.y + g * b.y, g);
  const columnY = camera(d.x - a.x + h * d.x, d.y - a.y + h * d.y, h);
  const normalizer = 2 / (length(columnX) + length(columnY));
  const right = unit(columnX);
  const bottom = unit(add(columnY, scaled(right, -dot(columnY, right))));
  const up = scaled(cross(right, bottom), -1);
  const center = scaled(add(camera(a.x, a.y, 1), scaled(add(columnX, columnY), .5)), normalizer);
  if (!Number.isFinite(center[2]) || center[2] < .48) return null;

  const aim = unit(scaled(center, -1));
  const heading = Math.atan2(dot(aim, right), dot(aim, bottom));
  const elevation = Math.asin(clamp(dot(aim, up), 0, 1));
  const project = ([x, y, z]) => [cx + x * f / z, cy + y * f / z];
  const [x, y] = project(center);
  const side = add(scaled(right, Math.cos(heading)), scaled(bottom, -Math.sin(heading)));
  const [sideX, sideY] = project(add(center, scaled(side, .25)));

  return {
    x, y, heading, elevation,
    rotation: Math.atan2(sideY - y, sideX - x),
    pixelsPerMarker: f / center[2],
  };
}

function getFrame(row, column) {
  const key = row + '-' + String(column).padStart(2, '0');
  const existing = frameStore.get(key);
  if (existing) return existing;
  const image = new Image();
  const frame = { image, row, column };
  frameStore.set(key, frame);
  image.decoding = 'async';
  image.src = exhibit.imageFolder + '/' + key + '.webp';
  if (frameStore.size > 25) frameStore.delete(frameStore.keys().next().value);
  return frame;
}

function drawExhibit(pose) {
  const { width, height } = canvas;
  display.clearRect(0, 0, width, height);
  const targetColumn = wrap(Math.round(pose.heading * orbitCount / (2 * Math.PI)), orbitCount);
  const targetRow = elevations.reduce((nearest, angle, index) =>
    Math.abs(angle * radians - pose.elevation) < Math.abs(elevations[nearest] * radians - pose.elevation)
      ? index : nearest, 0);

  const target = targetRow * orbitCount + targetColumn;
  const expected = getFrame(targetRow, targetColumn);
  if (target !== frameKey) {
    frameKey = target;
    for (const offset of [-1, 1]) {
      getFrame(targetRow, wrap(targetColumn + offset, orbitCount));
      getFrame(clamp(targetRow + offset, 0, elevations.length - 1), targetColumn);
    }
  }
  let frame = expected.image.naturalWidth ? expected : null;
  if (!frame) {
    let nearest = Infinity;
    for (const candidate of frameStore.values()) {
      if (!candidate.image.naturalWidth) continue;
      const distance = Math.abs(candidate.column - targetColumn);
      const cost = Math.min(distance, orbitCount - distance) + 1.6 * Math.abs(candidate.row - targetRow);
      if (cost < nearest) {
        frame = candidate;
        nearest = cost;
      }
    }
  }
  if (!frame) return false;

  const { image, row } = frame;
  const scale = pose.pixelsPerMarker * exhibit.unitsToMarker / exhibit.pixelsPerUnit;
  const originY = image.naturalHeight / 2 + exhibit.pixelsPerUnit * exhibit.captureHeight * Math.cos(elevations[row] * radians);
  display.save();
  display.translate(pose.x, pose.y);
  display.rotate(pose.rotation);
  const radius = pose.pixelsPerMarker * .61;
  const depth = radius * Math.max(.18, Math.sin(pose.elevation));
  display.save();
  display.scale(radius, depth);
  const shadow = display.createRadialGradient(0, 0, .14, 0, 0, 1);
  shadow.addColorStop(0, '#21140865');
  shadow.addColorStop(1, '#21140800');
  display.fillStyle = shadow;
  display.fillRect(-1, -1, 2, 2);
  display.restore();
  display.scale(scale, scale);
  display.drawImage(image, -image.naturalWidth / 2, -originY);
  display.restore();
  return true;
}

startButton.addEventListener('click', openCamera);
stopButton.addEventListener('click', () => releaseCamera());
window.addEventListener('pagehide', () => releaseCamera());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !stopButton.hidden) releaseCamera();
});
