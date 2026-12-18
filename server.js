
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

// ================= DATABASE =================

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

  console.log("WASSILNI database ready");
}

// ================= HOME PAGE =================

app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WASSILNI - وصّلني</title>

<link rel="stylesheet"
href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">

<style>
body {
  margin: 0;
  font-family: Arial, sans-serif;
  background: #f1f8f3;
  text-align: center;
  color: #222;
}

header {
  background: #087c45;
  color: white;
  padding: 20px;
}

.card {
  background: white;
  padding: 20px;
  margin: 15px auto;
  max-width: 450px;
  border-radius: 15px;
  box-shadow: 0 2px 8px #ddd;
}

input, button {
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
  border: none;
  cursor: pointer;
}

button:disabled {
  opacity: .6;
}

.secondary {
  background: #555;
}

#map {
  height: 380px;
  width: 100%;
  border-radius: 12px;
  margin: 10px auto;
}

.hidden {
  display: none;
}

.info {
  color: #087c45;
  font-weight: bold;
  padding: 10px;
}

.trip {
  border: 1px solid #ddd;
  border-radius: 10px;
  padding: 12px;
  margin: 10px 0;
  text-align: right;
}

</style>
</head>

<body>

<header>
<h1>WASSILNI 🚕 وصّلني</h1>
<p>نوصلك وين تحب</p>
</header>

<!-- REGISTER AND LOGIN -->

<section id="auth">

<div class="card">
<h2>إنشاء حساب جديد</h2>

<input id="name" placeholder="الاسم الكامل">
<input id="phone" placeholder="رقم الهاتف">
<input id="password" type="password"
placeholder="كلمة المرور (8 أحرف على الأقل)">

<select id="role" style="width:90%;padding:12px">
<option value="customer">زبون</option>
<option value="driver">سائق</option>
</select>

<button onclick="register()">إنشاء الحساب</button>
<p id="registerMessage"></p>
</div>

<div class="card">
<h2>تسجيل الدخول</h2>

<input id="loginPhone" placeholder="رقم الهاتف">
<input id="loginPassword" type="password"
placeholder="كلمة المرور">

<button onclick="login()">دخول</button>
<p id="loginMessage"></p>
</div>

</section>

<!-- CUSTOMER INTERFACE -->

<section id="customerPage" class="hidden">

<div class="card">
<h2>مرحبا بك في وصّلني 👋</h2>
<p>حدد مكان الانطلاق والوجهة على الخريطة</p>

<div id="map"></div>

<button onclick="myLocation()">
📍 تحديد موقعي الحالي
</button>

<p id="mapMessage" class="info">
اضغط على الخريطة لاختيار مكان الانطلاق
</p>

<p id="pickupText">مكان الانطلاق: لم يتم التحديد</p>
<p id="destinationText">الوجهة: لم يتم التحديد</p>

<button onclick="selectMode('pickup')">
تحديد مكان الانطلاق
</button>

<button onclick="selectMode('destination')">
تحديد الوجهة
</button>

<button onclick="requestTrip()">
🚕 اطلب سيارة
</button>

<p id="tripMessage"></p>

<button class="secondary" onclick="logout()">
تسجيل الخروج
</button>

</div>
</section>

<!-- DRIVER INTERFACE -->

<section id="driverPage" class="hidden">

<div class="card">
<h2>واجهة السائق 🚕</h2>
<p>طلبات الرحلات المتاحة</p>

<button onclick="loadTrips()">
تحديث الطلبات
</button>

<div id="tripsList"></div>

<button class="secondary" onclick="logout()">
تسجيل الخروج
</button>
</div>

</section>

<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>

<script>

let currentUser = null;
let map = null;
let pickupMarker = null;
let destinationMarker = null;

let pickup = null;
let destination = null;
let selectionMode = "pickup";

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, function(c) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c];
  });
}

// ================= REGISTER =================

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

    document.getElementById("registerMessage").innerText =
      result.message;

  } catch (error) {
    alert("تعذر الاتصال بالخادم");
  }
}

// ================= LOGIN =================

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

    document.getElementById("loginMessage").innerText =
      result.message;

    if (!response.ok) return;

    currentUser = result.user;

    document.getElementById("auth").classList.add("hidden");

    if (currentUser.role === "customer") {
      document.getElementById("customerPage").classList.remove("hidden");
      setTimeout(initMap, 300);
    } else {
      document.getElementById("driverPage").classList.remove("hidden");
      loadTrips();
    }

  } catch (error) {
    alert("خطأ في الاتصال");
  }
}

// ================= MAP =================

function initMap() {
  if (map) {
    map.invalidateSize();
    return;
  }

  map = L.map("map").setView([28.0, 2.5], 5);

  L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19
    }
  ).addTo(map);

  map.on("click", function(e) {
    setLocation(e.latlng.lat, e.latlng.lng);
  });
}

function selectMode(mode) {
  selectionMode = mode;

  document.getElementById("mapMessage").innerText =
    mode === "pickup"
    ? "اضغط على الخريطة لتحديد الانطلاق"
    : "اضغط على الخريطة لتحديد الوجهة";
}

function setLocation(lat, lng) {
  const point = {lat, lng};

  if (selectionMode === "pickup") {
    pickup = point;

    if (pickupMarker) map.removeLayer(pickupMarker);

    pickupMarker = L.marker([lat, lng])
      .addTo(map)
      .bindPopup("مكان الانطلاق")
      .openPopup();

    document.getElementById("pickupText").innerText =
      "مكان الانطلاق: " + lat.toFixed(5) + ", " + lng.toFixed(5);

    selectionMode = "destination";

    document.getElementById("mapMessage").innerText =
      "الآن اختر الوجهة على الخريطة";

  } else {
    destination = point;

    if (destinationMarker) map.removeLayer(destinationMarker);

    destinationMarker = L.marker([lat, lng])
      .addTo(map)
      .bindPopup("الوجهة")
      .openPopup();

    document.getElementById("destinationText").innerText =
      "الوجهة: " + lat.toFixed(5) + ", " + lng.toFixed(5);

    document.getElementById("mapMessage").innerText =
      "تم تحديد الموقعين";
  }
}

// ================= GPS =================

function myLocation() {
  if (!navigator.geolocation) {
    alert("هاتفك لا يدعم تحديد الموقع");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function(position) {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;

      map.setView([lat, lng], 16);
      selectionMode = "pickup";
      setLocation(lat, lng);
    },
    function() {
      alert("لم نستطع تحديد موقعك. اسمح للمتصفح باستخدام GPS");
    },
    {enableHighAccuracy: true, timeout: 15000}
  );
}

// ================= REQUEST TRIP =================

async function requestTrip() {
  if (!pickup || !destination) {
    alert("حدد مكان الانطلاق والوجهة أولاً");
    return;
  }

  try {
    const response = await fetch("/api/trips", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        customerId: currentUser.id,
        pickup: pickup.lat + "," + pickup.lng,
        destination: destination.lat + "," + destination.lng
      })
    });

    const result = await response.json();

    document.getElementById("tripMessage").innerText =
      result.message;

  } catch (error) {
    alert("تعذر إرسال الطلب");
  }
}

// ================= DRIVER TRIPS =================

async function loadTrips() {
  try {
    const response = await fetch("/api/trips/pending");
    const trips = await response.json();

    const list = document.getElementById("tripsList");

    list.innerHTML = "";

    if (!trips.length) {
      list.innerText = "لا توجد طلبات حالياً";
      return;
    }

    trips.forEach(trip => {
      const div = document.createElement("div");
      div.className = "trip";

      const title = document.createElement("strong");
      title.innerText = "طلب رقم " + trip.id;

      const customer = document.createElement("p");
      customer.innerText = "الزبون: " + trip.customer_name;

      const from = document.createElement("p");
      from.innerText = "الانطلاق: " + trip.pickup;

      const to = document.createElement("p");
      to.innerText = "الوجهة: " + trip.destination;

      const button = document.createElement("button");
      button.innerText = "قبول الرحلة";

      button.onclick = function() {
        acceptTrip(trip.id);
      };

      div.append(title, customer, from, to, button);
      list.appendChild(div);
    });

  } catch (error) {
    document.getElementById("tripsList").innerText =
      "حدث خطأ في تحميل الطلبات";
  }
}

async function acceptTrip(tripId) {
  try {
    const response = await fetch(
      "/api/trips/" + tripId + "/accept",
      {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
          driverId: currentUser.id
        })
      }
    );

    const result = await response.json();

    alert(result.message);
    loadTrips();

  } catch (error) {
    alert("تعذر قبول الرحلة");
  }
}

// ================= LOGOUT =================

function logout() {
  currentUser = null;

  document.getElementById("auth").classList.remove("hidden");
  document.getElementById("customerPage").classList.add("hidden");
  document.getElementById("driverPage").classList.add("hidden");

  if (map) {
    map.remove();
    map = null;
    pickupMarker = null;
    destinationMarker = null;
  }

  pickup = null;
  destination = null;
}

</script>
</body>
</html>
  `);
});

// ================= API REGISTER =================

app.post("/api/register", async (req, res) => {
  const client = await pool.connect();

  try {
    const {name, phone, password, role} = req.body;

    if (!name || !phone || !password ||
        !["customer", "driver"].includes(role)) {
      return res.status(400).json({
        message: "يرجى ملء جميع المعلومات"
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: "كلمة المرور يجب أن تكون 8 أحرف على الأقل"
      });
    }

    const hashed = await bcrypt.hash(password, 12);

    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO users(name, phone, password, role)
       VALUES($1,$2,$3,$4)
       RETURNING id,name,phone,role`,
      [name.trim(), phone.trim(), hashed, role]
    );

    const user = result.rows[0];

    if (role === "driver") {
      await client.query(
        "INSERT INTO drivers(user_id) VALUES($1)",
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
      return res.status(409).json({
        message: "رقم الهاتف مسجل من قبل"
      });
    }

    console.error(error);
    res.status(500).json({
      message: "خطأ في التسجيل"
    });

  } finally {
    client.release();
  }
});

// ================= API LOGIN =================

app.post("/api/login", async (req, res) => {
  try {
    const {phone, password} = req.body;

    if (!phone || !password) {
      return res.status(400).json({
        message: "أدخل معلومات الدخول"
      });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE phone=$1",
      [phone.trim()]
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
      message: "خطأ في تسجيل الدخول"
    });
  }
});

// ================= CREATE TRIP =================

app.post("/api/trips", async (req, res) => {
  try {
    const {customerId, pickup, destination} = req.body;

    if (!customerId || !pickup || !destination) {
      return res.status(400).json({
        message: "حدد الانطلاق والوجهة"
      });
    }

    const customer = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND role='customer'",
      [customerId]
    );

    if (!customer.rows.length) {
      return res.status(403).json({
        message: "حساب الزبون غير موجود"
      });
    }

    const result = await pool.query(
      `INSERT INTO trips(customer_id,pickup,destination)
       VALUES($1,$2,$3)
       RETURNING *`,
      [customerId, pickup, destination]
    );

    res.status(201).json({
      message: "تم إرسال طلب الرحلة بنجاح",
      trip: result.rows[0]
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "تعذر إرسال الطلب"
    });
  }
});

// ================= PENDING TRIPS =================

app.get("/api/trips/pending", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT trips.*, users.name AS customer_name
      FROM trips
      JOIN users ON users.id=trips.customer_id
      WHERE trips.status='pending'
      ORDER BY trips.created_at DESC
    `);

    res.json(result.rows);

  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "خطأ في تحميل الرحلات"
    });
  }
});

// ================= ACCEPT TRIP =================

app.post("/api/trips/:id/accept", async (req, res) => {
  try {
    const {driverId} = req.body;

    const driver = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND role='driver'",
      [driverId]
    );

    if (!driver.rows.length) {
      return res.status(403).json({
        message: "حساب السائق غير موجود"
      });
    }

    const result = await pool.query(
      `UPDATE trips
       SET driver_id=$1, status='accepted'
       WHERE id=$2 AND status='pending'
       RETURNING *`,
      [driverId, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(409).json({
        message: "الرحلة غير متاحة"
      });
    }

    res.json({
      message: "تم قبول الرحلة بنجاح",
      trip: result.rows[0]
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "حدث خطأ"
    });
  }
});

// ================= STATUS =================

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

// ================= START SERVER =================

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
