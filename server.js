const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const db = require('./database');

// بارگذاری متغیرهای محیطی
require('dotenv').config();

const PORT = process.env.PORT || 3000;
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const BACKUPS_DIR = path.join(__dirname, 'backups');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ساخت پوشه‌ها
[UPLOADS_DIR, BACKUPS_DIR, PUBLIC_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

// توابع کمکی
function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

function parseBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString();
            try { resolve(body ? JSON.parse(body) : {}); }
            catch (e) { reject(e); }
        });
        req.on('error', reject);
    });
}

function sendJSON(res, status, data) {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end(JSON.stringify(data));
}

function sendError(res, status, message) {
    sendJSON(res, status, { error: message });
}

async function getUser(req) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return null;
    return await db.getSession(auth.substring(7));
}

// ذخیره عکس base64 در فایل
function saveBase64Image(base64Str, prefix = 'img') {
    const match = base64Str.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
    if (!match) return null;
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const data = match[2];
    const filename = `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}.${ext}`;
    const filepath = path.join(UPLOADS_DIR, filename);
    fs.writeFileSync(filepath, Buffer.from(data, 'base64'));
    return filename;
}

// حذف عکس از پوشه uploads
function deleteImage(filename) {
    if (!filename || filename.startsWith('data:')) return;
    const filepath = path.join(UPLOADS_DIR, filename);
    if (fs.existsSync(filepath)) {
        try {
            fs.unlinkSync(filepath);
            console.log('✓ عکس حذف شد:', filename);
        } catch (e) {
            console.error('خطا در حذف عکس:', e);
        }
    }
}

// ساخت بک‌آپ
async function createBackup() {
    const database = await db.getDB();

    const [accounts] = await database.execute('SELECT * FROM accounts');
    const [items] = await database.execute('SELECT * FROM items');
    const [settings] = await database.execute('SELECT * FROM settings');

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `backup-${timestamp}.json`;
    const filepath = path.join(BACKUPS_DIR, filename);

    fs.writeFileSync(filepath, JSON.stringify({
        accounts, items, settings,
        timestamp: new Date().toISOString()
    }, null, 2));

    return filename;
}

// Handler اصلی
async function handleRequest(req, res) {
    if (req.method === 'OPTIONS') {
        res.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization'
        });
        return res.end();
    }

    const parsedUrl = url.parse(req.url, true);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    try {
        if (pathname.startsWith('/api/')) {
            await handleAPI(req, res, pathname);
            return;
        }

        if (pathname.startsWith('/uploads/')) {
            const filename = path.basename(pathname.substring(9));
            const filepath = path.join(UPLOADS_DIR, filename);
            if (!filepath.startsWith(UPLOADS_DIR) || !fs.existsSync(filepath)) {
                return sendError(res, 404, 'عکس یافت نشد');
            }
            const ext = path.extname(filepath);
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
            fs.createReadStream(filepath).pipe(res);
            return;
        }

        let filePath = pathname === '/' ? '/index.html' : pathname;
        filePath = path.join(PUBLIC_DIR, filePath);
        const realPublic = fs.realpathSync(PUBLIC_DIR);
        const realFile = fs.existsSync(filePath) ? fs.realpathSync(filePath) : null;

        if (realFile && realFile.startsWith(realPublic) && fs.statSync(realFile).isFile()) {
            const ext = path.extname(realFile);
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
            fs.createReadStream(realFile).pipe(res);
        } else {
            sendError(res, 404, 'صفحه یافت نشد ♡');
        }
    } catch (e) {
        console.error('Error:', e);
        sendError(res, 500, 'خطای سرور');
    }
}

// API Handler
async function handleAPI(req, res, pathname) {
    const database = await db.getDB();
    const user = await getUser(req);

    // Login
    if (pathname === '/api/login' && req.method === 'POST') {
        const body = await parseBody(req);
        const [rows] = await database.execute(
            'SELECT * FROM accounts WHERE username = ? AND password = ?',
            [body.username, body.password]
        );

        if (rows.length === 0) {
            return sendError(res, 401, 'نام کاربری یا رمز اشتباه است ♡');
        }

        const acc = rows[0];
        const token = generateToken();
        await db.createSession(token, acc.username);

        return sendJSON(res, 200, {
            token,
            user: {
                username: acc.username,
                role: acc.role,
                avatar: acc.avatar
            }
        });
    }

    // Logout
    if (pathname === '/api/logout' && req.method === 'POST') {
        const auth = req.headers.authorization;
        if (auth && auth.startsWith('Bearer ')) {
            await db.deleteSession(auth.substring(7));
        }
        return sendJSON(res, 200, { ok: true });
    }

    if (!user) return sendError(res, 401, 'لطفاً وارد شوید');
    const account = await db.getAccount(user);
    if (!account) return sendError(res, 401, 'حساب یافت نشد');

    // Me
    if (pathname === '/api/me' && req.method === 'GET') {
        return sendJSON(res, 200, {
            username: account.username,
            role: account.role,
            avatar: account.avatar
        });
    }

    // Get all data
    if (pathname === '/api/data' && req.method === 'GET') {
        const [items] = await database.execute('SELECT * FROM items ORDER BY created_at DESC');
        const theme = await db.getSetting('theme') || 'default';
        const quote = await db.getSetting('quote') || '';

        const data = {
            memories: items.filter(i => i.type === 'memories'),
            projects: items.filter(i => i.type === 'projects'),
            writings: items.filter(i => i.type === 'writings'),
            photos: items.filter(i => i.type === 'photos')
        };

        return sendJSON(res, 200, { data, theme, quote });
    }

    // Add item
    const addMatch = pathname.match(/^\/api\/data\/(memories|projects|writings|photos)$/);
    if (addMatch && req.method === 'POST') {
        const type = addMatch[1];

        if (account.role === 'viewer' && type !== 'memories') {
            return sendError(res, 403, 'شکیلا جان، فقط صاحب این دنیا می‌تواند این کار را بکند ♡');
        }

        const body = await parseBody(req);
        const item = {
            id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
            type,
            title: body.title || 'بدون عنوان',
            content: body.content || '',
            description: body.desc || '',
            image: '',
            date: new Date().toLocaleDateString('fa-AF')
        };

        if (type === 'photos' || type === 'projects') {
            if (body.image && body.image.startsWith('data:image')) {
                const filename = saveBase64Image(body.image, type === 'projects' ? 'project' : 'photo');
                if (!filename) return sendError(res, 400, 'عکس نامعتبر');
                item.image = filename;
            } else if (type === 'photos') {
                return sendError(res, 400, 'عکس الزامی است');
            }
        }

        await database.execute(
            'INSERT INTO items (id, type, title, content, description, image, date) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [item.id, item.type, item.title, item.content, item.description, item.image, item.date]
        );

        return sendJSON(res, 200, item);
    }

    // Edit item
    const editMatch = pathname.match(/^\/api\/data\/(memories|projects|writings|photos)\/(.+)$/);
    if (editMatch && req.method === 'PUT') {
        const type = editMatch[1];
        const id = editMatch[2];

        if (account.role === 'viewer') {
            return sendError(res, 403, 'شکیلا جان، فقط صاحب این دنیا می‌تواند ویرایش کند ♡');
        }

        const body = await parseBody(req);
        const [rows] = await database.execute('SELECT * FROM items WHERE id = ? AND type = ?', [id, type]);

        if (rows.length === 0) return sendError(res, 404, 'آیتم یافت نشد');

        const oldItem = rows[0];
        const updates = {};

        if (type === 'photos' || type === 'projects') {
            if (body.title !== undefined) updates.title = body.title;
            if (body.desc !== undefined) updates.description = body.desc;

            if (body.image && body.image.startsWith('data:image')) {
                const filename = saveBase64Image(body.image, type === 'projects' ? 'project' : 'photo');
                if (filename) {
                    if (oldItem.image) deleteImage(oldItem.image);
                    updates.image = filename;
                }
            }
        } else {
            if (body.title !== undefined) updates.title = body.title;
            if (body.content !== undefined) updates.content = body.content;
        }

        const fields = Object.keys(updates).map(k => `${k} = ?`).join(', ');
        const values = Object.values(updates);
        values.push(id);

        await database.execute(`UPDATE items SET ${fields} WHERE id = ?`, values);

        const [updated] = await database.execute('SELECT * FROM items WHERE id = ?', [id]);
        return sendJSON(res, 200, updated[0]);
    }

    // Delete item
    const delMatch = pathname.match(/^\/api\/data\/(memories|projects|writings|photos)\/(.+)$/);
    if (delMatch && req.method === 'DELETE') {
        const type = delMatch[1];
        const id = delMatch[2];

        if (account.role === 'viewer') {
            return sendError(res, 403, 'شکیلا جان، فقط صاحب این دنیا می‌تواند چیزی را حذف کند ♡');
        }

        const [rows] = await database.execute('SELECT * FROM items WHERE id = ? AND type = ?', [id, type]);
        if (rows.length === 0) return sendError(res, 404, 'آیتم یافت نشد');

        const item = rows[0];
        if ((type === 'photos' || type === 'projects') && item.image) {
            deleteImage(item.image);
        }

        await database.execute('DELETE FROM items WHERE id = ?', [id]);
        return sendJSON(res, 200, { ok: true });
    }

    // Theme
    if (pathname === '/api/theme' && req.method === 'PUT') {
        const body = await parseBody(req);
        await db.setSetting('theme', body.theme || 'default');
        return sendJSON(res, 200, { ok: true });
    }

    // Quote
    if (pathname === '/api/quote' && req.method === 'PUT') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const body = await parseBody(req);
        await db.setSetting('quote', body.quote || '');
        return sendJSON(res, 200, { ok: true });
    }

    // Profile
    if (pathname === '/api/profile' && req.method === 'PUT') {
        const body = await parseBody(req);
        const updates = {};

        const newUsername = body.username && body.username.trim() ? body.username.trim() : account.username;

        if (newUsername !== account.username) {
            const [existing] = await database.execute('SELECT id FROM accounts WHERE username = ?', [newUsername]);
            if (existing.length > 0) {
                return sendError(res, 400, 'این نام کاربری قبلاً استفاده شده');
            }
            updates.username = newUsername;
        }

        if (body.password) updates.password = body.password;

        if (body.avatar && body.avatar.startsWith('data:image')) {
            if (account.avatar && !account.avatar.startsWith('data:')) {
                deleteImage(account.avatar);
            }
            const filename = saveBase64Image(body.avatar, 'avatar');
            if (filename) updates.avatar = filename;
        } else if (body.avatar === '') {
            if (account.avatar && !account.avatar.startsWith('data:')) {
                deleteImage(account.avatar);
            }
            updates.avatar = '';
        }

        if (Object.keys(updates).length > 0) {
            await db.updateAccount(account.username, updates);
        }

        const updated = await db.getAccount(newUsername);
        return sendJSON(res, 200, {
            username: updated.username,
            role: updated.role,
            avatar: updated.avatar
        });
    }

    // Accounts
    if (pathname === '/api/accounts' && req.method === 'GET') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const [accounts] = await database.execute('SELECT username, role FROM accounts');
        return sendJSON(res, 200, accounts);
    }

    if (pathname === '/api/accounts' && req.method === 'POST') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const body = await parseBody(req);

        const [existing] = await database.execute('SELECT id FROM accounts WHERE username = ?', [body.username]);
        if (existing.length > 0) {
            return sendError(res, 400, 'این نام کاربری قبلاً استفاده شده');
        }

        await database.execute(
            'INSERT INTO accounts (username, password, role) VALUES (?, ?, ?)',
            [body.username, body.password, body.role || 'viewer']
        );
        return sendJSON(res, 200, { ok: true });
    }

    const accDelMatch = pathname.match(/^\/api\/accounts\/(.+)$/);
    if (accDelMatch && req.method === 'DELETE') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const username = accDelMatch[1];

        if (username === account.username) return sendError(res, 400, 'نمی‌توانی حساب خودت را حذف کنی');

        const [rows] = await database.execute('SELECT * FROM accounts WHERE username = ?', [username]);
        if (rows.length === 0) return sendError(res, 404, 'حساب یافت نشد');

        const acc = rows[0];
        if (acc.avatar && !acc.avatar.startsWith('data:')) {
            deleteImage(acc.avatar);
        }

        await database.execute('DELETE FROM accounts WHERE username = ?', [username]);
        return sendJSON(res, 200, { ok: true });
    }

    // Backups
    if (pathname === '/api/backup' && req.method === 'POST') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const filename = await createBackup();
        return sendJSON(res, 200, { filename });
    }

    if (pathname === '/api/backups' && req.method === 'GET') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const files = fs.readdirSync(BACKUPS_DIR)
            .filter(f => f.endsWith('.json'))
            .map(f => {
                const stat = fs.statSync(path.join(BACKUPS_DIR, f));
                return { filename: f, size: stat.size, date: stat.mtime };
            })
            .sort((a, b) => new Date(b.date) - new Date(a.date));
        return sendJSON(res, 200, files);
    }

    const backupGetMatch = pathname.match(/^\/api\/backups\/(.+)$/);
    if (backupGetMatch && req.method === 'GET') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const filename = path.basename(backupGetMatch[1]);
        const filepath = path.join(BACKUPS_DIR, filename);
        if (!filepath.startsWith(BACKUPS_DIR) || !fs.existsSync(filepath)) {
            return sendError(res, 404, 'بک‌آپ یافت نشد');
        }
        res.writeHead(200, {
            'Content-Type': 'application/json',
            'Content-Disposition': `attachment; filename="${filename}"`
        });
        fs.createReadStream(filepath).pipe(res);
        return;
    }

    if (backupGetMatch && req.method === 'DELETE') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const filename = path.basename(backupGetMatch[1]);
        const filepath = path.join(BACKUPS_DIR, filename);
        if (!filepath.startsWith(BACKUPS_DIR) || !fs.existsSync(filepath)) {
            return sendError(res, 404, 'بک‌آپ یافت نشد');
        }
        fs.unlinkSync(filepath);
        return sendJSON(res, 200, { ok: true });
    }

    if (pathname === '/api/restore' && req.method === 'POST') {
        if (account.role !== 'admin') return sendError(res, 403, 'فقط ادمین');
        const body = await parseBody(req);
        const filename = path.basename(body.filename);
        const filepath = path.join(BACKUPS_DIR, filename);
        if (!filepath.startsWith(BACKUPS_DIR) || !fs.existsSync(filepath)) {
            return sendError(res, 404, 'بک‌آپ یافت نشد');
        }

        const backup = JSON.parse(fs.readFileSync(filepath, 'utf8'));

        // پاک کردن داده‌های فعلی
        await database.execute('DELETE FROM accounts');
        await database.execute('DELETE FROM items');
        await database.execute('DELETE FROM settings');

        // بازیابی داده‌ها
        for (const acc of backup.accounts) {
            await database.execute(
                'INSERT INTO accounts (username, password, role, avatar) VALUES (?, ?, ?, ?)',
                [acc.username, acc.password, acc.role, acc.avatar || '']
            );
        }

        for (const item of backup.items) {
            await database.execute(
                'INSERT INTO items (id, type, title, content, description, image, date) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [item.id, item.type, item.title, item.content || '', item.description || '', item.image || '', item.date]
            );
        }

        for (const setting of backup.settings) {
            await db.setSetting(setting.key_name, setting.value);
        }

        return sendJSON(res, 200, { ok: true });
    }

    sendError(res, 404, 'API یافت نشد');
}

// شروع سرور
async function start() {
    try {
        await db.initDB();

        const server = http.createServer(handleRequest);
        server.listen(PORT, () => {
            console.log('');
            console.log('♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡');
            console.log(`♡ سرور شکیلا با MySQL اجرا شد`);
            console.log(`♡ آدرس: http://localhost:${PORT}`);
            console.log('♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡ ♡');
            console.log('');
        });
    } catch (e) {
        console.error('خطا در شروع سرور:', e);
        process.exit(1);
    }
}

start();