
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static("public"));

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is missing");
}

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is missing");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// إنشاء جداول قاعدة البيانات
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(30) UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role VARCHAR(20) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      price NUMERIC(10,2),
      status VARCHAR(30) DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

// الصفحة الرئيسية
app.get("/", (req, res) => {
  res.send("WASSALNI server is running");
});

// فحص الخادم وقاعدة البيانات
app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      app: "WASSALNI",
      server: "running",
      database: "connected"
    });
  } catch (error) {
    res.status(500).json({
      app: "WASSALNI",
      server: "running",
      database: "error"
    });
  }
});

// تسجيل حساب
app.post("/api/register", async (req, res) => {
  try {
    const { name, phone, password, role } = req.body;

    if (!name || !phone || !password ||
        !["customer", "driver"].includes(role)) {
      return res.status(400).json({ message: "بيانات غير صحيحة" });
    }

    const hash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (name, phone, password, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, phone, role`,
      [name, phone, hash, role]
    );

    res.status(201).json({
      message: "تم إنشاء الحساب",
      user: result.rows[0]
    });
  } catch (error) {
    res.status(400).json({ message: "رقم الهاتف مستعمل أو البيانات غير صحيحة" });
  }
});

// تسجيل الدخول
app.post("/api/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    const result = await pool.query(
      "SELECT * FROM users WHERE phone = $1",
      [phone]
    );

    if (!result.rows.length) {
      return res.status(401).json({ message: "بيانات الدخول غير صحيحة" });
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password);

    if (!valid) {
      return res.status(401).json({ message: "بيانات الدخول غير صحيحة" });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      message: "تم تسجيل الدخول",
      token,
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (error) {
    res.status(500).json({ message: "خطأ في الخادم" });
  }
});

// التحقق من الحساب
function auth(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];

  if (!token) {
    return res.status(401).json({ message: "سجل الدخول أولا" });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ message: "انتهت صلاحية الدخول" });
  }
}

// إنشاء طلب رحلة
app.post("/api/trips", auth, async (req, res) => {
  try {
    if (req.user.role !== "customer") {
      return res.status(403).json({ message: "هذا الخيار للزبون فقط" });
    }

    const { pickup, destination, price } = req.body;

    if (!pickup || !destination) {
      return res.status(400).json({ message: "حدد نقطة الانطلاق والوجهة" });
    }

    const result = await pool.query(
      `INSERT INTO trips (customer_id, pickup, destination, price)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, pickup, destination, price || null]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: "تعذر إنشاء الرحلة" });
  }
});

// عرض الرحلات المتاحة للسائق
app.get("/api/trips", auth, async (req, res) => {
  try {
    const result = await pool.query(
      req.user.role === "driver"
        ? "SELECT * FROM trips WHERE status = 'pending' ORDER BY id DESC"
        : "SELECT * FROM trips WHERE customer_id = $1 ORDER BY id DESC",
      req.user.role === "driver" ? [] : [req.user.id]
    );

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: "تعذر عرض الرحلات" });
  }
});

// قبول رحلة
app.post("/api/trips/:id/accept", auth, async (req, res) => {
  try {
    if (req.user.role !== "driver") {
      return res.status(403).json({ message: "للسائق فقط" });
    }

    const result = await pool.query(
      `UPDATE trips
       SET driver_id = $1, status = 'accepted'
       WHERE id = $2 AND status = 'pending'
       RETURNING *`,
      [req.user.id, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ message: "الرحلة غير متاحة" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: "حدث خطأ" });
  }
});

// تشغيل التطبيق
async function start() {
  await initDB();
  app.listen(PORT, "0.0.0.0", () => {
    console.log("WASSALNI running on port " + PORT);
  });
}

start().catch(error => {
  console.error("Startup error:", error);
  process.exit(1);
});
