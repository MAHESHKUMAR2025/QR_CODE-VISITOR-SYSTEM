// server/server.js
const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const cors = require('cors');
const { randomUUID } = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true }
});

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static assets
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOAD_DIR));

// Multer storage for voice/image
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '');
    cb(null, `${Date.now()}-${Math.round(Math.random()*1e9)}${ext || ''}`);
  }
});
const upload = multer({ storage });

// In-memory data (replace with Mongo later)
const visitors = new Map(); // key: requestId, value: visitor object
// shape: { id, houseId, name, purpose, message, faceUrl, voiceUrl, status, createdAt }

io.on('connection', (socket) => {
  // Owners attach with a houseId
  socket.on('owner:register', ({ houseId }) => {
    if (!houseId) return;
    socket.join(`owner:${houseId}`);
  });

  // Visitor joins their personal room to receive updates
  socket.on('visitor:join', ({ requestId }) => {
    if (!requestId) return;
    socket.join(`visitor:${requestId}`);
  });

  // Visitor page lets server know which request it belongs to (after submit)
  socket.on('visitor:register', ({ requestId }) => {
    if (!requestId) return;
    socket.data.requestId = requestId;
  });

  // Owner takes action
  socket.on('owner:action', ({ requestId, action, message }) => {
    const v = visitors.get(requestId);
    if (!v) return;

    if (action === 'accept') {
      v.status = 'accepted';

      // Notify owner dashboard
      io.to(`owner:${v.houseId}`).emit('owner:action:echo', {
        requestId,
        action,
        message: message || 'Accepted'
      });

      // Tell visitor request accepted
      io.to(`visitor:${requestId}`).emit('request:accepted', {
        requestId,
        message: message || 'Owner accepted. Chat enabled.'
      });

      // Start chat for both
      io.to(`visitor:${requestId}`).emit('chat:start', { requestId });
      io.to(`owner:${v.houseId}`).emit('chat:start', { requestId });
    }
    else if (action === 'reject') {
      v.status = 'rejected';
      io.to(`owner:${v.houseId}`).emit('owner:action:echo', {
        requestId,
        action,
        message: message || 'Rejected'
      });
      io.to(`visitor:${requestId}`).emit('request:rejected', {
        requestId,
        message: message || 'Sorry, access denied.'
      });
    }
    else if (action === 'message') {
      // send a one-off system message to visitor (outside of chat room)
      io.to(`visitor:${requestId}`).emit('owner:message', { requestId, text: message || '' });
      io.to(`owner:${v.houseId}`).emit('owner:action:echo', { requestId, action, message });
    }
  });

  // Owner commands unlock (simulate)
  socket.on('owner:unlock', ({ requestId }) => {
    const v = visitors.get(requestId);
    if (!v) return;
    io.to(`visitor:${requestId}`).emit('gate:unlocked', { requestId, at: Date.now() });
    io.to(`owner:${v.houseId}`).emit('gate:unlocked:echo', { requestId });
    console.log(`[SIM] Gate unlock for ${requestId}`);
  });

  // Enter chat room
  socket.on('chat:join', ({ requestId, role }) => {
    if (!requestId) return;
    socket.join(`chat:${requestId}`);
    if (role === 'visitor') socket.join(`visitor:${requestId}`);
  });

  // Chat message
  socket.on('chat:message', ({ requestId, from, text }) => {
    if (!requestId || !text) return;
    const msg = { requestId, from, text, time: Date.now() };
    io.to(`chat:${requestId}`).emit('chat:message', msg);
  });

  socket.on('disconnect', () => {});
});

// === REST API ===

// Submit visitor form
app.post('/api/submit', upload.fields([{ name: 'voiceNote' }, { name: 'faceImage' }]), (req, res) => {
  try {
    const { name, purpose, message, houseId } = req.body;
    if (!houseId) return res.status(400).json({ error: 'houseId required' });

    const id = randomUUID();
    const voiceFile = req.files.voiceNote?.[0];
    const faceFile = req.files.faceImage?.[0];

    const voiceUrl = voiceFile ? `/uploads/${path.basename(voiceFile.path)}` : null;
    const faceUrl  = faceFile  ? `/uploads/${path.basename(faceFile.path)}`  : null;

    const visitor = {
      id,
      houseId,
      name: name || 'Unknown',
      purpose: purpose || 'Guest',
      message: message || '',
      voiceUrl,
      faceUrl,
      status: 'new',
      createdAt: Date.now()
    };

    visitors.set(id, visitor);

    // Notify owners subscribed to this house
    io.to(`owner:${houseId}`).emit('visitor:new', visitor);

    // Respond with created requestId
    return res.json({ ok: true, requestId: id });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Submit failed' });
  }
});

// List visitors for a house
app.get('/api/visitors', (req, res) => {
  const { houseId } = req.query;
  if (!houseId) return res.json([]);
  const list = [...visitors.values()]
    .filter(v => v.houseId === houseId)
    .sort((a,b) => b.createdAt - a.createdAt);
  res.json(list);
});

// Health route
app.get('/health', (_req, res) => res.json({ ok: true }));

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
  console.log(`Owner dashboard: /owner.html`);
  console.log(`Visitor page: /visit.html`);
});
