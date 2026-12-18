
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

// إنشاء جدول المستخدمين
async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(30) UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role VARCHAR(20) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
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
        const data = {
          name: document.getElementById("name").value,
          phone: document.getElementById("phone").value,
          password: document.getElementById("password").value,
          role: document.getElementById("role").value
        };

        const response = await fetch("/api/register", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify(data)
        });

        const result = await response.json();
        document.getElementById("registerMessage").innerText =
          result.message;
      }

      async function login() {
        const response = await fetch("/api/login", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({
            phone: document.getElementById("loginPhone").value,
            password: document.getElementById("loginPassword").value
          })
        });

        const result = await response.json();
        document.getElementById("loginMessage").innerText =
          result.message;
      }
    </script>
  </body>
  </html>
  `);
});

// إنشاء حساب
app.post("/api/register", async (req, res) => {
  try {
    const { name, phone, password, role } = req.body;

    if (!name || !phone || !password ||
        !["customer", "driver"].includes(role)) {
      return res.status(400).json({
        message: "يرجى ملء جميع المعلومات بشكل صحيح"
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: "كلمة المرور يجب أن تكون 8 أحرف على الأقل"
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    await pool.query(
      `INSERT INTO users (name, phone, password, role)
       VALUES ($1, $2, $3, $4)`,
      [name.trim(), phone.trim(), hashedPassword, role]
    );

    res.status(201).json({
      message: "تم إنشاء الحساب بنجاح"
    });

  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        message: "رقم الهاتف مسجل من قبل"
      });
    }

    console.error(error);
    res.status(500).json({
      message: "حدث خطأ أثناء إنشاء الحساب"
    });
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

    if (result.rows.length === 0) {
      return res.status(401).json({
        message: "رقم الهاتف أو كلمة المرور غير صحيحة"
      });
    }

    const user = result.rows[0];

    const validPassword = await bcrypt.compare(
      password,
      user.password
    );

    if (!validPassword) {
      return res.status(401).json({
        message: "رقم الهاتف أو كلمة المرور غير صحيحة"
      });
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
    res.status(500).json({
      message: "حدث خطأ أثناء تسجيل الدخول"
    });
  }
});

// فحص الخادم
app.get("/api/status", (req, res) => {
  res.json({
    app: "WASSILNI",
    status: "running"
  });
});

// تشغيل الخادم
async function startServer() {
  try {
    await initializeDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log("WASSILNI is running on port " + PORT);
    });
  } catch (error) {
    console.error("Database error:", error);
    process.exit(1);
  }
}

startServer();
