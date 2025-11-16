const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const fetch = require('node-fetch');
const multer = require('multer');
const mysql = require('mysql2/promise');
let bcrypt;
try {
    bcrypt = require('bcrypt');
} catch (e) {
    console.warn('bcrypt native failed to load, falling back to bcryptjs if available:', e && e.message);
    try {
        bcrypt = require('bcryptjs');
    } catch (e2) {
        console.error('bcryptjs not available. Please run `npm install bcryptjs` in the backend folder.');
        throw e2;
    }
}
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
require('dotenv').config();

// --- MySQL Database Connection Pool ---
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '2006',
    database: process.env.DB_NAME || 'fake_detection_db',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_change_this_jwt_secret';

// --- Middleware ---
app.use(helmet());
app.use(cors());
app.use(express.json());

// Serve frontend static files so the app can be opened from http://localhost:3000
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Basic rate limiting for API endpoints
app.use(rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 120 // limit each IP to 120 requests per windowMs
}));

// Set up multer for file uploads
const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

// --- Helper Functions ---
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (token == null) {
        return res.status(401).json({ message: 'No token provided.' }); // Unauthorized
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ message: 'Token is invalid.' }); // Forbidden
        }
        req.user = user;
        next();
    });
}

// Helper: Try to extract and parse JSON from Gemini response (handles markdown wrappers, etc)
function tryParseGeminiResponse(text) {
    if (!text || typeof text !== 'string') return null;
    
    // Try direct JSON parse first
    try { return JSON.parse(text); } catch (e) {}
    
    // Try extracting JSON from markdown code blocks (```json ... ```)
    const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
        try { return JSON.parse(jsonMatch[1].trim()); } catch (e) {}
    }
    
    // Try extracting JSON object/array from text (look for { or [)
    const braceIdx = text.indexOf('{');
    const bracketIdx = text.indexOf('[');
    let startIdx = -1;
    if (braceIdx !== -1 && bracketIdx !== -1) startIdx = Math.min(braceIdx, bracketIdx);
    else if (braceIdx !== -1) startIdx = braceIdx;
    else if (bracketIdx !== -1) startIdx = bracketIdx;
    
    if (startIdx !== -1) {
        try { return JSON.parse(text.substring(startIdx)); } catch (e) {}
    }
    
    return null;
}

// --- Routes ---

// 1. Register
app.post('/api/register', async (req, res) => {
    try {
        const { username, email, password } = req.body;
        if (!username || !email || !password) return res.status(400).json({ message: 'username, email and password required' });

        const conn = await pool.getConnection();
        const [rows] = await conn.execute('SELECT id FROM users WHERE email = ? OR username = ?', [email, username]);
        if (rows.length) {
            conn.release();
            return res.status(400).json({ message: 'Username or email already exists' });
        }

        const password_hash = await bcrypt.hash(password, 10);
        await conn.execute('INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, NOW())', [username, email, password_hash]);
        conn.release();
        res.status(201).json({ message: 'User registered successfully' });
    } catch (err) {
        console.error('Registration error:', err);
        res.status(500).json({ message: 'Error registering user' });
    }
});

// 2. Login
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ message: 'email and password required' });
        console.log('Login attempt for:', email);
        const conn = await pool.getConnection();
        const [rows] = await conn.execute('SELECT * FROM users WHERE email = ?', [email]);
        conn.release();

        if (!rows || rows.length === 0) {
            console.warn('Login failed - no user for email:', email);
            return res.status(401).json({ message: 'Email or password incorrect' });
        }

        const user = rows[0];
        if (!user.password_hash) {
            console.error('User record missing password_hash for id:', user.id);
            return res.status(500).json({ message: 'Server error: user record invalid' });
        }

        let match = false;
        try {
            match = await bcrypt.compare(password, user.password_hash);
        } catch (e) {
            console.error('bcrypt compare error:', e);
            return res.status(500).json({ message: 'Server error during authentication' });
        }

        if (!match) {
            console.warn('Login failed - bad password for:', email);
            return res.status(401).json({ message: 'Email or password incorrect' });
        }

        const token = jwt.sign({ id: user.id, username: user.username, email: user.email }, JWT_SECRET, { expiresIn: '1h' });
        res.status(200).json({ message: 'Login successful', token, username: user.username });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ message: 'Error logging in' });
    }
});

// 3. Analyze image (upload)
app.post('/api/analyze', authenticateToken, upload.single('labelImage'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No image uploaded' });
        const userId = req.user.id;
        const base64ImageData = req.file.buffer.toString('base64');

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) return res.status(500).json({ message: 'Gemini API key not configured' });

        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;
        const systemPrompt = `You are a world-class nutrition expert and data extractor. A user will upload an image of a food nutrition label. Your job is to analyze the image and return a JSON object matching the schema (productName, companyName, ocrText, expiryDate, healthScore, macros, warnings, tags). Respond with JSON only.`;

        const payload = {
            contents: [{ role: 'user', parts: [ { text: 'Analyze this nutrition label' }, { inlineData: { mimeType: req.file.mimetype, data: base64ImageData } } ] }],
            systemInstruction: { parts: [{ text: systemPrompt }] }
        };

        const apiResponse = await fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (!apiResponse.ok) {
            const txt = await apiResponse.text();
            console.error('Gemini analyze error:', txt);
            return res.status(500).json({ message: 'AI analyze failed' });
        }

        const result = await apiResponse.json();
        const text = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        
        let analysis = tryParseGeminiResponse(text);
        if (!analysis) {
            console.error('Failed to parse AI analysis. Raw text:', text.substring(0, 500));
            return res.status(500).json({ message: 'Invalid AI response format' });
        }

        // Save to DB (best-effort)
        let scanId = null;
        try {
            const conn = await pool.getConnection();
            const [r] = await conn.execute('INSERT INTO scans (user_id, product_name, company_name, ocr_text, health_score, created_at) VALUES (?, ?, ?, ?, ?, NOW())', [userId, analysis.productName || null, analysis.companyName || null, analysis.ocrText || null, analysis.healthScore || 0]);
            scanId = r.insertId;
            const macros = analysis.macros || {};
            await conn.execute('INSERT INTO nutrition_facts (scan_id, calories, carbs, protein, fats, sugar, sodium) VALUES (?, ?, ?, ?, ?, ?, ?)', [scanId, macros.calories || 0, macros.carbs || 0, macros.protein || 0, macros.fats || 0, macros.sugar || 0, macros.sodium || 0]);
            conn.release();
        } catch (e) {
            console.warn('Failed to persist analysis:', e.message);
        }

        res.status(200).json({ message: 'Analysis successful', analysis, scanId });
    } catch (err) {
        console.error('Analyze error:', err);
        res.status(500).json({ message: 'Error analyzing image' });
    }
});

// 4. Search scans
app.get('/api/search', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const q = (req.query.q || '').trim();
        const all = req.query.all === '1';
        let limit = parseInt(req.query.limit, 10);
        if (isNaN(limit) || limit <= 0) limit = 50; // ensure limit is always a valid positive integer

        const conn = await pool.getConnection();
        let rows;
        if (all) {
            // Fetch all scans for history
            [rows] = await conn.execute(`SELECT s.id AS scan_id, s.product_name, s.company_name, s.ocr_text, s.health_score, s.created_at, nf.calories, nf.carbs, nf.protein, nf.fats, nf.sugar, nf.sodium FROM scans s LEFT JOIN nutrition_facts nf ON s.id = nf.scan_id WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT ?`, [userId, limit]);
        } else {
            if (!q) return res.status(400).json({ message: 'Query parameter `q` is required.' });
            const likeQ = `%${q}%`;
            [rows] = await conn.execute(`SELECT s.id AS scan_id, s.product_name, s.company_name, s.ocr_text, s.health_score, s.created_at, nf.calories, nf.carbs, nf.protein, nf.fats, nf.sugar, nf.sodium FROM scans s LEFT JOIN nutrition_facts nf ON s.id = nf.scan_id WHERE s.user_id = ? AND (s.product_name LIKE ? OR s.company_name LIKE ? OR s.ocr_text LIKE ?) ORDER BY s.created_at DESC LIMIT ?`, [userId, likeQ, likeQ, likeQ, limit]);
        }
        conn.release();

        const results = rows.map(r => ({ scanId: r.scan_id, productName: r.product_name, companyName: r.company_name, ocrText: r.ocr_text, healthScore: r.health_score, createdAt: r.created_at, macros: { calories: r.calories, carbs: r.carbs, protein: r.protein, fats: r.fats, sugar: r.sugar, sodium: r.sodium } }));
        res.status(200).json({ results });
    } catch (err) {
        console.error('Search error:', err);
        res.status(500).json({ message: 'Error searching scans' });
    }
});

// 5. Get single scan
app.get('/api/scan/:id', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const scanId = parseInt(req.params.id, 10);
        if (!scanId) return res.status(400).json({ message: 'Invalid scan id' });

        const conn = await pool.getConnection();
        const [rows] = await conn.execute(`SELECT s.id AS scan_id, s.product_name, s.company_name, s.ocr_text, s.health_score, s.created_at, nf.calories, nf.carbs, nf.protein, nf.fats, nf.sugar, nf.sodium FROM scans s LEFT JOIN nutrition_facts nf ON s.id = nf.scan_id WHERE s.id = ? AND s.user_id = ?`, [scanId, userId]);
        if (!rows || rows.length === 0) { conn.release(); return res.status(404).json({ message: 'Scan not found' }); }
        const r = rows[0];

        // fetch chat messages if available
        let chatMessages = [];
        try {
            const [msgs] = await conn.execute('SELECT id, role, message, created_at FROM chat_messages WHERE scan_id = ? ORDER BY created_at ASC', [scanId]);
            chatMessages = msgs || [];
        } catch (e) {
            // ignore
        }

        conn.release();

        res.status(200).json({ scan: { scanId: r.scan_id, productName: r.product_name, companyName: r.company_name, ocrText: r.ocr_text, healthScore: r.health_score, createdAt: r.created_at, macros: { calories: r.calories, carbs: r.carbs, protein: r.protein, fats: r.fats, sugar: r.sugar, sodium: r.sodium }, chatMessages } });
    } catch (err) {
        console.error('Get scan error:', err);
        res.status(500).json({ message: 'Error fetching scan' });
    }
});

// 6. Food info (AI lookup)
app.get('/api/foodinfo', authenticateToken, async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        if (!q) return res.status(400).json({ message: 'Query `q` is required' });
        const apiKey = process.env.GEMINI_API_KEY; if (!apiKey) return res.status(500).json({ message: 'Gemini API key not configured' });
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

        const systemPrompt = `You are a nutrition database assistant. Given a product name, provide a JSON object only with the following schema:\n{ \"productName\": \"string\", \"companyName\": null, \"ocrText\": \"\", \"expiryDate\": null, \"healthScore\": 0, \"macros\": { \"calories\": 0, \"carbs\": 0, \"protein\": 0, \"fats\": 0, \"sugar\": 0, \"sodium\": 0 }, \"warnings\": { \"sugar\": \"Low\", \"sodium\": \"Low\" }, \"tags\": [] }`;

        const payload = { contents: [{ role: 'user', parts: [{ text: `Provide nutrition facts for: ${q}` }] }], systemInstruction: { parts: [{ text: systemPrompt }] } };
        // Set a 7-second timeout for Gemini API requests
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        let apiResponse;
        try {
            apiResponse = await fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal });
        } finally {
            clearTimeout(timeout);
        }
        if (!apiResponse.ok) { const txt = await apiResponse.text(); console.error('Gemini foodinfo error:', txt); return res.status(500).json({ message: 'AI lookup failed' }); }
        const result = await apiResponse.json();
        const text = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        let parsed = tryParseGeminiResponse(text);
        if (!parsed) {
            console.error('Failed to parse foodinfo JSON. Raw text:', text.substring(0, 500));
            return res.status(500).json({ message: 'Invalid AI response format' });
        }
        res.status(200).json({ food: parsed });
    } catch (err) {
        console.error('foodinfo error:', err);
        res.status(500).json({ message: 'Error fetching food info' });
    }
});

// 7. Chat endpoint
app.post('/api/chat', authenticateToken, express.json(), async (req, res) => {
    let connection;
    try {
        const userId = req.user.id;
        const { scanId, message, query } = req.body;
        if (!message && !query) return res.status(400).json({ message: 'message or query required' });

        // persist user message (best-effort)
        try { connection = await pool.getConnection(); await connection.execute('INSERT INTO chat_messages (scan_id, user_id, role, message, created_at) VALUES (?, ?, ?, ?, NOW())', [scanId || null, userId, 'user', message || query]); } catch (e) { console.warn('Could not persist chat message:', e.message); }

        // fetch scan context if available
        let scanContext = null;
        if (scanId) {
            try { const [rows] = await pool.execute('SELECT s.id AS scan_id, s.product_name, s.company_name, s.ocr_text, s.health_score, nf.calories, nf.carbs, nf.protein, nf.fats, nf.sugar, nf.sodium FROM scans s LEFT JOIN nutrition_facts nf ON s.id = nf.scan_id WHERE s.id = ? LIMIT 1', [scanId]); if (rows && rows[0]) scanContext = rows[0]; } catch (e) { console.warn('Failed to load scan context:', e.message); }
        }

        const apiKey = process.env.GEMINI_API_KEY; if (!apiKey) return res.status(500).json({ message: 'Gemini API key not configured' });
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

        let systemPrompt = 'You are a helpful nutrition assistant. Answer concisely and cite macros where appropriate.';
        if (scanContext) systemPrompt += `\nContext: ${JSON.stringify(scanContext)}`;
        else if (query) systemPrompt += `\nQuery: ${query}`;

        const payload = { contents: [{ role: 'user', parts: [{ text: message || query }] }], systemInstruction: { parts: [{ text: systemPrompt }] } };
        const apiResponse = await fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (!apiResponse.ok) { const t = await apiResponse.text(); console.error('Gemini chat error:', t); if (connection) connection.release(); return res.status(500).json({ message: 'AI chat failed' }); }

        const result = await apiResponse.json();
        const aiText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';

        // persist assistant reply (best-effort)
        try { if (!connection) connection = await pool.getConnection(); await connection.execute('INSERT INTO chat_messages (scan_id, user_id, role, message, created_at) VALUES (?, ?, ?, ?, NOW())', [scanId || null, userId, 'assistant', aiText]); } catch (e) { console.warn('Could not persist assistant message:', e.message); }
        if (connection) connection.release();

        res.status(200).json({ reply: aiText });
    } catch (err) {
        if (connection) connection.release();
        console.error('Chat error:', err);
        res.status(500).json({ message: 'Error in chat' });
    }
});

// Start server
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));