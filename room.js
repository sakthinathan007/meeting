// ─── Config ───────────────────────────────────────────────────────────────────

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

// ─── State ────────────────────────────────────────────────────────────────────

const params     = new URLSearchParams(window.location.search);
const meetingId  = params.get('id');
const password   = sessionStorage.getItem('meetingPassword');
const userName   = sessionStorage.getItem('userName') || 'Guest';

let localStream     = null;
let screenStream    = null;
let isMuted         = false;
let isVideoOff      = false;
let isSharingScreen = false;
let callStart       = Date.now();

const peers = {};          // peerId → RTCPeerConnection
const peerNames = {};      // peerId → userName

// ─── Redirect guard ───────────────────────────────────────────────────────────

if (!meetingId || !password) {
  window.location.href = '/';
}

// ─── Socket ───────────────────────────────────────────────────────────────────

const socket = io();

// ─── Init: get camera/mic then join ───────────────────────────────────────────

async function init() {
  document.getElementById('meetingIdLabel').textContent = `ID: ${meetingId}`;

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    document.getElementById('localVideo').srcObject = localStream;
  } catch (e) {
    showToast('Camera/mic access denied. You will join without media.', 4000);
    localStream = new MediaStream();
  }

  socket.emit('join-room', { meetingId, password, userName });
  startTimer();
}

// ─── Socket events ────────────────────────────────────────────────────────────

socket.on('error', ({ message }) => {
  alert(`Error: ${message}`);
  window.location.href = '/';
});

socket.on('room-joined', ({ others }) => {
  showToast(`Joined meeting ${meetingId}`);
  // Call everyone already in the room
  others.forEach(peerId => createPeerConnection(peerId, true));
});

socket.on('user-joined', ({ userId, userName: name }) => {
  peerNames[userId] = name;
  showToast(`${name} joined`);
  createPeerConnection(userId, false);
});

socket.on('offer', async ({ from, offer, userName: name }) => {
  peerNames[from] = name;
  const pc = createPeerConnection(from, false);
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('answer', { to: from, answer });
});

socket.on('answer', async ({ from, answer }) => {
  const pc = peers[from];
  if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
});

socket.on('ice-candidate', ({ from, candidate }) => {
  const pc = peers[from];
  if (pc && candidate) pc.addIceCandidate(new RTCIceCandidate(candidate));
});

socket.on('user-left', ({ userId, userName: name }) => {
  showToast(`${name || 'Someone'} left`);
  removePeer(userId);
});

socket.on('chat-message', ({ from, message, time }) => {
  appendChat(from, message, time);
});

// ─── WebRTC ───────────────────────────────────────────────────────────────────

function createPeerConnection(peerId, isInitiator) {
  if (peers[peerId]) return peers[peerId];

  const pc = new RTCPeerConnection(ICE_SERVERS);
  peers[peerId] = pc;

  // Add local tracks
  if (localStream) {
    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
  }

  // ICE candidates
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) socket.emit('ice-candidate', { to: peerId, candidate });
  };

  // Remote stream
  pc.ontrack = ({ streams: [stream] }) => {
    addRemoteVideo(peerId, stream);
  };

  // Connection state
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
      removePeer(peerId);
    }
  };

  // If initiator, create and send offer
  if (isInitiator) {
    pc.createOffer()
      .then(offer => pc.setLocalDescription(offer))
      .then(() => socket.emit('offer', { to: peerId, offer: pc.localDescription }));
  }

  updateParticipantCount();
  return pc;
}

function removePeer(peerId) {
  if (peers[peerId]) {
    peers[peerId].close();
    delete peers[peerId];
  }
  const tile = document.getElementById(`tile-${peerId}`);
  if (tile) tile.remove();
  updateParticipantCount();
}

// ─── Video tile management ────────────────────────────────────────────────────

function addRemoteVideo(peerId, stream) {
  let tile = document.getElementById(`tile-${peerId}`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'video-tile';
    tile.id = `tile-${peerId}`;

    const video = document.createElement('video');
    video.autoplay = true;
    video.playsinline = true;

    const label = document.createElement('div');
    label.className = 'video-label';
    label.textContent = peerNames[peerId] || 'Guest';

    tile.appendChild(video);
    tile.appendChild(label);
    document.getElementById('videoGrid').appendChild(tile);
  }
  tile.querySelector('video').srcObject = stream;
  updateGrid();
}

function updateGrid() {
  const grid = document.getElementById('videoGrid');
  const count = grid.querySelectorAll('.video-tile').length;
  grid.className = 'video-grid';
  if (count === 1) grid.classList.add('grid-1');
  else if (count === 2) grid.classList.add('grid-2');
  else if (count <= 4) grid.classList.add('grid-4');
  else grid.classList.add('grid-many');
}

// ─── Controls ─────────────────────────────────────────────────────────────────

function toggleMute() {
  if (!localStream) return;
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach(t => t.enabled = !isMuted);
  const btn = document.getElementById('muteBtn');
  btn.querySelector('span').textContent = isMuted ? '🔇' : '🎤';
  btn.querySelector('label').textContent = isMuted ? 'Unmute' : 'Mute';
  btn.classList.toggle('active', isMuted);
  document.getElementById('localMicOff').style.display = isMuted ? 'flex' : 'none';
}

function toggleVideo() {
  if (!localStream) return;
  isVideoOff = !isVideoOff;
  localStream.getVideoTracks().forEach(t => t.enabled = !isVideoOff);
  const btn = document.getElementById('videoBtn');
  btn.querySelector('span').textContent = isVideoOff ? '🚫' : '📷';
  btn.querySelector('label').textContent = isVideoOff ? 'Start cam' : 'Camera';
  btn.classList.toggle('active', isVideoOff);
}

async function shareScreen() {
  if (isSharingScreen) {
    stopScreenShare();
    return;
  }
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const screenTrack = screenStream.getVideoTracks()[0];

    // Replace video track for all peers
    Object.values(peers).forEach(pc => {
      const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) sender.replaceTrack(screenTrack);
    });

    document.getElementById('localVideo').srcObject = screenStream;
    isSharingScreen = true;
    document.getElementById('shareBtn').querySelector('label').textContent = 'Stop share';
    document.getElementById('shareBtn').classList.add('active');

    screenTrack.onended = stopScreenShare;
  } catch (e) {
    showToast('Screen share cancelled or not supported');
  }
}

function stopScreenShare() {
  if (!screenStream) return;
  screenStream.getTracks().forEach(t => t.stop());
  const videoTrack = localStream.getVideoTracks()[0];
  Object.values(peers).forEach(pc => {
    const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
    if (sender && videoTrack) sender.replaceTrack(videoTrack);
  });
  document.getElementById('localVideo').srcObject = localStream;
  isSharingScreen = false;
  document.getElementById('shareBtn').querySelector('label').textContent = 'Share';
  document.getElementById('shareBtn').classList.remove('active');
}

function leaveMeeting() {
  if (localStream) localStream.getTracks().forEach(t => t.stop());
  Object.keys(peers).forEach(removePeer);
  socket.disconnect();
  window.location.href = '/';
}

// ─── Chat ─────────────────────────────────────────────────────────────────────

function toggleChat() {
  document.getElementById('chatPanel').classList.toggle('hidden');
}

function sendChat() {
  const input = document.getElementById('chatInput');
  const message = input.value.trim();
  if (!message) return;
  socket.emit('chat-message', { message });
  input.value = '';
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('chatInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') sendChat();
  });
});

function appendChat(from, message, time) {
  const box = document.getElementById('chatMessages');
  const el = document.createElement('div');
  el.className = 'chat-msg';
  el.innerHTML = `<strong>${from}</strong><span class="chat-time">${time}</span><p>${escapeHtml(message)}</p>`;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

function escapeHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function updateParticipantCount() {
  const count = Object.keys(peers).length + 1;
  document.getElementById('participantCount').textContent =
    `${count} participant${count !== 1 ? 's' : ''}`;
}

function startTimer() {
  setInterval(() => {
    const elapsed = Math.floor((Date.now() - callStart) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    document.getElementById('callTimer').textContent = `${m}:${s}`;
  }, 1000);
}

let toastTimeout;
function showToast(msg, duration = 3000) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.add('hidden'), duration);
}

// ─── Start ────────────────────────────────────────────────────────────────────

init();
