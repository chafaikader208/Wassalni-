
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const SECRET = process.env.JWT_SECRET;

if (!DATABASE_URL) throw new Error("DATABASE_URL is missing");
if (!SECRET) throw new Error("JWT_SECRET is missing");

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('customer','driver')),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      price NUMERIC NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ message: "يجب تسجيل الدخول" });
  }

  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch (e) {
    return res.status(401).json({ message: "جلسة غير صالحة" });
  }
}

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      app: "WASSALNI",
      server: "running",
      database: "connected"
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/register", async (req, res) => {
  try {
    const { name, phone, password, role } = req.body;

    if (!name || !phone || !password ||
        !["customer", "driver"].includes(role)) {
      return res.status(400).json({
        message: "المعلومات غير مكتملة"
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: "كلمة المرور يجب أن تكون 6 أحرف على الأقل"
      });
    }

    const hashed = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (name, phone, password, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, phone, role`,
      [name, phone, hashed, role]
    );

    res.status(201).json({
      message: "تم إنشاء الحساب",
      user: result.rows[0]
    });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({
        message: "رقم الهاتف مسجل من قبل"
      });
    }
    res.status(500).json({ message: e.message });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    const result = await pool.query(
      "SELECT * FROM users WHERE phone = $1",
      [phone]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        message: "رقم الهاتف أو كلمة المرور غير صحيحة"
      });
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password);

    if (!valid) {
      return res.status(401).json({
        message: "رقم الهاتف أو كلمة المرور غير صحيحة"
      });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role },
      SECRET,
      { expiresIn: "7d" }
    );

    res.json({ token });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get("/api/me", auth, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name, phone, role FROM users WHERE id = $1",
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ message: "المستخدم غير موجود" });
    }

    res.json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.post("/api/trips", auth, async (req, res) => {
  try {
    if (req.user.role !== "customer") {
      return res.status(403).json({
        message: "هذه الخدمة للزبائن فقط"
      });
    }

    const { pickup, destination, price } = req.body;

    if (!pickup || !destination ||
        !Number.isFinite(Number(price)) || Number(price) <= 0) {
      return res.status(400).json({
        message: "معلومات الرحلة غير صحيحة"
      });
    }

    const result = await pool.query(
      `INSERT INTO trips
       (customer_id, pickup, destination, price)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [req.user.id, pickup, destination, Number(price)]
    );

    res.status(201).json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get("/api/trips", auth, async (req, res) => {
  try {
    let result;

    if (req.user.role === "driver") {
      result = await pool.query(
        `SELECT * FROM trips
         WHERE status = 'pending'
         ORDER BY created_at DESC`
      );
    } else {
      result = await pool.query(
        `SELECT * FROM trips
         WHERE customer_id = $1
         ORDER BY created_at DESC`,
        [req.user.id]
      );
    }

    res.json(result.rows);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.post("/api/trips/:id/accept", auth, async (req, res) => {
  try {
    if (req.user.role !== "driver") {
      return res.status(403).json({
        message: "هذه الخدمة للسائقين فقط"
      });
    }

    const result = await pool.query(
      `UPDATE trips
       SET status = 'accepted', driver_id = $1
       WHERE id = $2 AND status = 'pending'
       RETURNING *`,
      [req.user.id, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        message: "الرحلة غير متاحة أو تم قبولها"
      });
    }

    res.json({
      message: "تم قبول الرحلة",
      trip: result.rows[0]
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

async function start() {
  try {
    await initDB();
    app.listen(PORT, "0.0.0.0", () => {
      console.log("WASSALNI server running on port " + PORT);
    });
  } catch (e) {
    console.error("STARTUP ERROR:", e);
    process.exit(1);
  }
}

start();
