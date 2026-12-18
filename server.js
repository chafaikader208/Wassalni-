
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false
});

// إنشاء الجداول
async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(30) UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role VARCHAR(20) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS drivers (
      id SERIAL PRIMARY KEY,
      user_id INTEGER UNIQUE REFERENCES users(id),
      car_model VARCHAR(100),
      car_number VARCHAR(50),
      is_available BOOLEAN DEFAULT TRUE
    );

    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      status VARCHAR(30) DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

// الصفحة الرئيسية
app.get("/", (req, res) => {
  res.send(`
  <!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>WASSILNI</title>
    <style>
      body {
        font-family: Arial;
        background: #f1f8f3;
        text-align: center;
        padding: 20px;
      }
      h1 { color: #087c45; }
      .card {
        background: white;
        padding: 22px;
        margin: 18px auto;
        max-width: 380px;
        border-radius: 15px;
      }
      input, select, button {
        width: 90%;
        padding: 13px;
        margin: 8px;
        border-radius: 8px;
        border: 1px solid #ddd;
        font-size: 16px;
        box-sizing: border-box;
      }
      button {
        background: #087c45;
        color: white;
        border: 0;
      }
    </style>
  </head>
  <body>
    <h1>WASSILNI - وصّلني 🚕</h1>
    <p>نوصلك وين تحب</p>

    <div class="card">
      <h2>إنشاء حساب جديد</h2>
      <input id="name" placeholder="الاسم الكامل">
      <input id="phone" placeholder="رقم الهاتف">
      <input id="password" type="password" placeholder="كلمة المرور">
      <select id="role">
        <option value="customer">زبون</option>
        <option value="driver">سائق</option>
      </select>
      <button onclick="register()">إنشاء الحساب</button>
      <p id="registerMessage"></p>
    </div>

    <div class="card">
      <h2>تسجيل الدخول</h2>
      <input id="loginPhone" placeholder="رقم الهاتف">
      <input id="loginPassword" type="password" placeholder="كلمة المرور">
      <button onclick="login()">دخول</button>
      <p id="loginMessage"></p>
    </div>

    <script>
      async function register() {
        try {
          const response = await fetch("/api/register", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
              name: document.getElementById("name").value,
              phone: document.getElementById("phone").value,
              password: document.getElementById("password").value,
              role: document.getElementById("role").value
            })
          });
          const result = await response.json();
          document.getElementById("registerMessage").innerText = result.message;
        } catch (e) {
          document.getElementById("registerMessage").innerText = "خطأ في الاتصال";
        }
      }

      async function login() {
        try {
          const response = await fetch("/api/login", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
              phone: document.getElementById("loginPhone").value,
              password: document.getElementById("loginPassword").value
            })
          });
          const result = await response.json();
          document.getElementById("loginMessage").innerText = result.message;
        } catch (e) {
          document.getElementById("loginMessage").innerText = "خطأ في الاتصال";
        }
      }
    </script>
  </body>
  </html>
  `);
});

// إنشاء حساب
app.post("/api/register", async (req, res) => {
  const client = await pool.connect();

  try {
    const { name, phone, password, role } = req.body;

    if (!name || !phone || !password ||
        !["customer", "driver"].includes(role)) {
      return res.status(400).json({ message: "يرجى ملء جميع المعلومات" });
    }

    if (password.length < 8) {
      return res.status(400).json({ message: "كلمة المرور 8 أحرف على الأقل" });
    }

    const hashed = await bcrypt.hash(password, 12);

    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO users (name, phone, password, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, phone, role`,
      [name.trim(), phone.trim(), hashed, role]
    );

    const user = result.rows[0];

    if (role === "driver") {
      await client.query(
        "INSERT INTO drivers (user_id) VALUES ($1)",
        [user.id]
      );
    }

    await client.query("COMMIT");

    res.status(201).json({
      message: "تم إنشاء الحساب بنجاح",
      user
    });

  } catch (error) {
    await client.query("ROLLBACK");

    if (error.code === "23505") {
      return res.status(409).json({ message: "رقم الهاتف مسجل من قبل" });
    }

    console.error(error);
    res.status(500).json({ message: "حدث خطأ أثناء التسجيل" });
  } finally {
    client.release();
  }
});

// تسجيل الدخول
app.post("/api/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({ message: "أدخل معلومات الدخول" });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE phone = $1",
      [phone.trim()]
    );

    if (!result.rows.length) {
      return res.status(401).json({ message: "معلومات الدخول غير صحيحة" });
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password);

    if (!valid) {
      return res.status(401).json({ message: "معلومات الدخول غير صحيحة" });
    }

    res.json({
      message: "تم تسجيل الدخول بنجاح",
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "خطأ في تسجيل الدخول" });
  }
});

// طلب رحلة من الزبون
app.post("/api/trips", async (req, res) => {
  try {
    const { customerId, pickup, destination } = req.body;

    if (!customerId || !pickup || !destination) {
      return res.status(400).json({ message: "حدد الانطلاق والوجهة" });
    }

    const customer = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND role='customer'",
      [customerId]
    );

    if (!customer.rows.length) {
      return res.status(403).json({ message: "حساب الزبون غير موجود" });
    }

    const result = await pool.query(
      `INSERT INTO trips (customer_id, pickup, destination)
       VALUES ($1, $2, $3) RETURNING *`,
      [customerId, pickup.trim(), destination.trim()]
    );

    res.status(201).json({
      message: "تم إرسال طلب الرحلة",
      trip: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "تعذر إرسال الطلب" });
  }
});

// عرض الرحلات المتاحة
app.get("/api/trips/pending", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT trips.*, users.name AS customer_name
      FROM trips
      JOIN users ON users.id = trips.customer_id
      WHERE trips.status = 'pending'
      ORDER BY trips.created_at DESC
    `);

    res.json(result.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "خطأ في عرض الرحلات" });
  }
});

// السائق يقبل رحلة
app.post("/api/trips/:id/accept", async (req, res) => {
  try {
    const { driverId } = req.body;
    const tripId = req.params.id;

    if (!driverId) {
      return res.status(400).json({ message: "معرف السائق مطلوب" });
    }

    const driver = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND role='driver'",
      [driverId]
    );

    if (!driver.rows.length) {
      return res.status(403).json({ message: "حساب السائق غير موجود" });
    }

    const result = await pool.query(
      `UPDATE trips
       SET driver_id=$1, status='accepted'
       WHERE id=$2 AND status='pending'
       RETURNING *`,
      [driverId, tripId]
    );

    if (!result.rows.length) {
      return res.status(409).json({
        message: "الرحلة غير متاحة أو تم قبولها من سائق آخر"
      });
    }

    res.json({
      message: "تم قبول الرحلة بنجاح",
      trip: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "تعذر قبول الرحلة" });
  }
});

// تحديث حالة الرحلة
app.post("/api/trips/:id/status", async (req, res) => {
  try {
    const { driverId, status } = req.body;
    const allowed = ["started", "completed", "cancelled"];

    if (!allowed.includes(status)) {
      return res.status(400).json({ message: "حالة غير صحيحة" });
    }

    const result = await pool.query(
      `UPDATE trips
       SET status=$1
       WHERE id=$2 AND driver_id=$3 AND status IN ('accepted','started')
       RETURNING *`,
      [status, req.params.id, driverId]
    );

    if (!result.rows.length) {
      return res.status(404).json({ message: "لم يتم العثور على الرحلة" });
    }

    res.json({
      message: "تم تحديث حالة الرحلة",
      trip: result.rows[0]
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "حدث خطأ" });
  }
});

// حالة الخادم وقاعدة البيانات
app.get("/api/status", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      app: "WASSILNI",
      server: "running",
      database: "connected"
    });
  } catch (error) {
    res.status(500).json({
      app: "WASSILNI",
      database: "disconnected"
    });
  }
});

// تشغيل الخادم
async function startServer() {
  try {
    await initializeDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log("WASSILNI running on port " + PORT);
    });
  } catch (error) {
    console.error("Database error:", error);
    process.exit(1);
  }
}

startServer();
