
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: true }));

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error("Missing JWT_SECRET environment variable");
  process.exit(1);
}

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
      is_available BOOLEAN DEFAULT TRUE,
      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,
      location_updated_at TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      pickup_lat DOUBLE PRECISION,
      pickup_lng DOUBLE PRECISION,
      destination_lat DOUBLE PRECISION,
      destination_lng DOUBLE PRECISION,
      distance_km DOUBLE PRECISION,
      status VARCHAR(30) DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    ALTER TABLE drivers
      ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMP;

    ALTER TABLE trips
      ADD COLUMN IF NOT EXISTS pickup_lat DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS pickup_lng DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS destination_lat DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS destination_lng DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS distance_km DOUBLE PRECISION;

    CREATE INDEX IF NOT EXISTS trips_status_idx
      ON trips(status);

    CREATE INDEX IF NOT EXISTS drivers_user_idx
      ON drivers(user_id);
  `);

  console.log("WASSILNI database ready");
}

// ================= HELPERS =================

function validCoordinates(lat, lng) {
  return Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 &&
    lng >= -180 && lng <= 180;
}

function calculateDistance(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = value => value * Math.PI / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
    Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) ** 2;

  return 2 * R * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );
}

// ================= AUTHENTICATION =================

function authenticate(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({
      message: "يرجى تسجيل الدخول"
    });
  }

  try {
    const token = header.split(" ")[1];
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    return res.status(401).json({
      message: "انتهت صلاحية الجلسة، سجل الدخول مجدداً"
    });
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.user.role !== role) {
      return res.status(403).json({
        message: "ليس لديك صلاحية لهذا الإجراء"
      });
    }
    next();
  };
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
* { box-sizing: border-box; }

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
  padding: 18px;
}

.card {
  background: white;
  padding: 20px;
  margin: 15px auto;
  max-width: 500px;
  border-radius: 15px;
  box-shadow: 0 2px 8px #ddd;
}

input, select, button {
  width: 95%;
  padding: 13px;
  margin: 8px;
  border-radius: 8px;
  border: 1px solid #ddd;
  font-size: 16px;
}

button {
  background: #087c45;
  color: white;
  border: none;
  cursor: pointer;
}

button:disabled { opacity: .6; }

.secondary { background: #555; }

.hidden { display: none; }

#map {
  height: 380px;
  width: 100%;
  border-radius: 12px;
  margin: 10px auto;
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

<section id="auth">

<div class="card">
<h2>إنشاء حساب جديد</h2>

<input id="name" placeholder="الاسم الكامل">
<input id="phone" placeholder="رقم الهاتف">
<input id="password" type="password"
placeholder="كلمة المرور (8 أحرف على الأقل)">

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
<input id="loginPassword" type="password"
placeholder="كلمة المرور">

<button onclick="login()">دخول</button>
<p id="loginMessage"></p>
</div>

</section>

<section id="customerPage" class="hidden">
<div class="card">

<h2>مرحبا بك في وصّلني 👋</h2>

<div id="map"></div>

<button onclick="myLocation()">
📍 تحديد موقعي الحالي
</button>

<p id="mapMessage" class="info">
اختر مكان الانطلاق على الخريطة
</p>

<p id="pickupText">مكان الانطلاق: غير محدد</p>
<p id="destinationText">الوجهة: غير محددة</p>

<button onclick="selectMode('pickup')">
تحديد الانطلاق
</button>

<button onclick="selectMode('destination')">
تحديد الوجهة
</button>

<button onclick="requestTrip()">🚕 اطلب سيارة</button>

<p id="tripMessage"></p>

<div id="customerTrips"></div>

<button class="secondary" onclick="logout()">
تسجيل الخروج
</button>

</div>
</section>

<section id="driverPage" class="hidden">
<div class="card">

<h2>واجهة السائق 🚕</h2>

<p id="driverMessage">
مرحبا بك
</p>

<button onclick="updateDriverLocation()">
📍 تحديث موقعي الحالي
</button>

<button onclick="loadTrips()">
تحديث الطلبات
</button>

<div id="tripsList"></div>

<div id="acceptedTrips"></div>

<button class="secondary" onclick="logout()">
تسجيل الخروج
</button>

</div>
</section>

<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>

<script>

let currentUser = null;
let token = null;
let map = null;

let pickupMarker = null;
let destinationMarker = null;

let pickup = null;
let destination = null;
let selectionMode = "pickup";

async function api(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: "Bearer " + token } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(url, {
    ...options,
    headers
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.message || "حدث خطأ");
  }

  return result;
}

// ================= REGISTER =================

async function register() {
  try {
    const result = await api("/api/register", {
      method: "POST",
      body: JSON.stringify({
        name: document.getElementById("name").value,
        phone: document.getElementById("phone").value,
        password: document.getElementById("password").value,
        role: document.getElementById("role").value
      })
    });

    document.getElementById("registerMessage").innerText =
      result.message;

  } catch (error) {
    document.getElementById("registerMessage").innerText =
      error.message;
  }
}

// ================= LOGIN =================

async function login() {
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        phone: document.getElementById("loginPhone").value,
        password: document.getElementById("loginPassword").value
      })
    });

    token = result.token;
    currentUser = result.user;

    document.getElementById("auth").classList.add("hidden");

    if (currentUser.role === "customer") {
      document.getElementById("customerPage").classList.remove("hidden");
      setTimeout(initMap, 300);
      loadCustomerTrips();
    } else {
      document.getElementById("driverPage").classList.remove("hidden");
      loadTrips();
      loadAcceptedTrips();
    }

  } catch (error) {
    document.getElementById("loginMessage").innerText =
      error.message;
  }
}

// ================= MAP =================

function initMap() {
  if (map) {
    map.invalidateSize();
    return;
  }

  map = L.map("map").setView([36.75, 3.05], 6);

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
      "الانطلاق: " + lat.toFixed(5) + ", " + lng.toFixed(5);

    selectionMode = "destination";

    document.getElementById("mapMessage").innerText =
      "الآن اختر الوجهة";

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

// ================= GPS CUSTOMER =================

function myLocation() {
  if (!navigator.geolocation) {
    alert("هاتفك لا يدعم تحديد الموقع");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    position => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;

      map.setView([lat, lng], 16);
      selectionMode = "pickup";
      setLocation(lat, lng);
    },
    () => alert("اسمح للمتصفح باستخدام الموقع GPS"),
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

// ================= CREATE TRIP =================

async function requestTrip() {
  if (!pickup || !destination) {
    alert("حدد الانطلاق والوجهة أولا");
    return;
  }

  try {
    const result = await api("/api/trips", {
      method: "POST",
      body: JSON.stringify({
        pickup,
        destination
      })
    });

    document.getElementById("tripMessage").innerText =
      result.message +
      " - المسافة التقريبية: " +
      result.trip.distance_km + " كم";

    pickup = null;
    destination = null;

    if (pickupMarker) map.removeLayer(pickupMarker);
    if (destinationMarker) map.removeLayer(destinationMarker);

    pickupMarker = null;
    destinationMarker = null;

    document.getElementById("pickupText").innerText =
      "مكان الانطلاق: غير محدد";

    document.getElementById("destinationText").innerText =
      "الوجهة: غير محددة";

    selectionMode = "pickup";
    loadCustomerTrips();

  } catch (error) {
    document.getElementById("tripMessage").innerText =
      error.message;
  }
}

// ================= CUSTOMER TRIPS =================

async function loadCustomerTrips() {
  try {
    const result = await api("/api/trips/mine");
    const list = document.getElementById("customerTrips");

    list.innerHTML = "<h3>رحلاتي</h3>";

    result.trips.forEach(trip => {
      const div = document.createElement("div");
      div.className = "trip";

      const text = document.createElement("p");
      text.innerText =
        "طلب رقم " + trip.id +
        " | الحالة: " + trip.status +
        " | المسافة: " + trip.distance_km + " كم";

      div.appendChild(text);
      list.appendChild(div);
    });

  } catch (error) {
    console.error(error);
  }
}

// ================= DRIVER LOCATION =================

function updateDriverLocation() {
  if (!navigator.geolocation) {
    alert("GPS غير متوفر");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    async position => {
      try {
        const result = await api("/api/driver/location", {
          method: "POST",
          body: JSON.stringify({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
          })
        });

        document.getElementById("driverMessage").innerText =
          result.message;

      } catch (error) {
        alert(error.message);
      }
    },
    () => alert("اسمح للمتصفح بتحديد موقعك"),
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

// ================= DRIVER TRIPS =================

async function loadTrips() {
  try {
    const result = await api("/api/trips/pending");
    const list = document.getElementById("tripsList");

    list.innerHTML = "<h3>طلبات الرحلات المتاحة</h3>";

    if (!result.trips.length) {
      list.innerText = "لا توجد طلبات حالياً";
      return;
    }

    result.trips.forEach(trip => {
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

      const distance = document.createElement("p");
      distance.innerText =
        "المسافة التقريبية: " + trip.distance_km + " كم";

      const button = document.createElement("button");
      button.innerText = "قبول الرحلة";
      button.onclick = () => acceptTrip(trip.id);

      div.append(title, customer, from, to, distance, button);
      list.appendChild(div);
    });

  } catch (error) {
    document.getElementById("tripsList").innerText =
      error.message;
  }
}

// ================= ACCEPT TRIP =================

async function acceptTrip(id) {
  try {
    const result = await api("/api/trips/" + id + "/accept", {
      method: "POST"
    });

    alert(result.message);
    loadTrips();
    loadAcceptedTrips();

  } catch (error) {
    alert(error.message);
  }
}

// ================= ACCEPTED TRIPS =================

async function loadAcceptedTrips() {
  try {
    const result = await api("/api/trips/driver");
    const list = document.getElementById("acceptedTrips");

    list.innerHTML = "<h3>رحلاتي المقبولة</h3>";

    result.trips.forEach(trip => {
      const div = document.createElement("div");
      div.className = "trip";

      const title = document.createElement("p");
      title.innerText = "رحلة رقم " + trip.id;

      const status = document.createElement("p");
      status.innerText = "الحالة: " + trip.status;

      const button = document.createElement("button");
      button.innerText = "إنهاء الرحلة";
      button.onclick = () => completeTrip(trip.id);

      div.append(title, status, button);
      list.appendChild(div);
    });

  } catch (error) {
    console.error(error);
  }
}

async function completeTrip(id) {
  try {
    const result = await api("/api/trips/" + id + "/complete", {
      method: "POST"
    });

    alert(result.message);
    loadAcceptedTrips();

  } catch (error) {
    alert(error.message);
  }
}

// ================= LOGOUT =================

function logout() {
  token = null;
  currentUser = null;
  pickup = null;
  destination = null;

  document.getElementById("auth").classList.remove("hidden");
  document.getElementById("customerPage").classList.add("hidden");
  document.getElementById("driverPage").classList.add("hidden");

  if (map) {
    map.remove();
    map = null;
  }

  pickupMarker = null;
  destinationMarker = null;
}

</script>
</body>
</html>
  `);
});

// ================= REGISTER API =================

app.post("/api/register", async (req, res) => {
  const { name, phone, password, role } = req.body;

  if (
    typeof name !== "string" ||
    typeof phone !== "string" ||
    typeof password !== "string" ||
    !name.trim() ||
    !phone.trim() ||
    !["customer", "driver"].includes(role)
  ) {
    return res.status(400).json({
      message: "يرجى ملء جميع المعلومات"
    });
  }

  if (password.length < 8 || password.length > 100) {
    return res.status(400).json({
      message: "كلمة المرور يجب أن تكون بين 8 و100 حرف"
    });
  }

  const client = await pool.connect();

  try {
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

// ================= LOGIN API =================

app.post("/api/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (
      typeof phone !== "string" ||
      typeof password !== "string"
    ) {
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
        message: "معلومات الدخول غير صحيحة"
      });
    }

    const user = result.rows[0];

    const valid = await bcrypt.compare(
      password,
      user.password
    );

    if (!valid) {
      return res.status(401).json({
        message: "معلومات الدخول غير صحيحة"
      });
    }

    const safeUser = {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role
    };

    const token = jwt.sign(
      safeUser,
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      message: "تم تسجيل الدخول بنجاح",
      token,
      user: safeUser
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "خطأ في تسجيل الدخول"
    });
  }
});

// ================= CREATE TRIP =================

app.post(
  "/api/trips",
  authenticate,
  requireRole("customer"),
  async (req, res) => {
    try {
      const { pickup, destination } = req.body;

      if (
        !pickup ||
        !destination ||
        !validCoordinates(pickup.lat, pickup.lng) ||
        !validCoordinates(destination.lat, destination.lng)
      ) {
        return res.status(400).json({
          message: "إحداثيات المواقع غير صحيحة"
        });
      }

      const distance = calculateDistance(
        pickup.lat,
        pickup.lng,
        destination.lat,
        destination.lng
      );

      const result = await pool.query(
        `INSERT INTO trips(
          customer_id,
          pickup,
          destination,
          pickup_lat,
          pickup_lng,
          destination_lat,
          destination_lng,
          distance_km
        )
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING *`,
        [
          req.user.id,
          pickup.lat + "," + pickup.lng,
          destination.lat + "," + destination.lng,
          pickup.lat,
          pickup.lng,
          destination.lat,
          destination.lng,
          Number(distance.toFixed(2))
        ]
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
  }
);

// ================= CUSTOMER TRIPS =================

app.get(
  "/api/trips/mine",
  authenticate,
  requireRole("customer"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id,pickup,destination,distance_km,status,created_at
         FROM trips
         WHERE customer_id=$1
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.user.id]
      );

      res.json({ trips: result.rows });

    } catch (error) {
      console.error(error);
      res.status(500).json({ message: "خطأ في تحميل الرحلات" });
    }
  }
);

// ================= DRIVER LOCATION =================

app.post(
  "/api/driver/location",
  authenticate,
  requireRole("driver"),
  async (req, res) => {
    try {
      const { latitude, longitude } = req.body;

      if (!validCoordinates(latitude, longitude)) {
        return res.status(400).json({
          message: "الموقع غير صحيح"
        });
      }

      await pool.query(
        `UPDATE drivers
         SET latitude=$1,
             longitude=$2,
             location_updated_at=CURRENT_TIMESTAMP
         WHERE user_id=$3`,
        [latitude, longitude, req.user.id]
      );

      res.json({
        message: "تم تحديث موقعك بنجاح"
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        message: "تعذر تحديث الموقع"
      });
    }
  }
);

// ================= PENDING TRIPS =================

app.get(
  "/api/trips/pending",
  authenticate,
  requireRole("driver"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT trips.*,
                users.name AS customer_name
         FROM trips
         JOIN users ON users.id=trips.customer_id
         WHERE trips.status='pending'
         ORDER BY trips.created_at DESC
         LIMIT 100`
      );

      res.json({ trips: result.rows });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        message: "خطأ في تحميل الطلبات"
      });
    }
  }
);

// ================= ACCEPT TRIP =================

app.post(
  "/api/trips/:id/accept",
  authenticate,
  requireRole("driver"),
  async (req, res) => {
    try {
      const driverCheck = await pool.query(
        "SELECT id FROM drivers WHERE user_id=$1",
        [req.user.id]
      );

      if (!driverCheck.rows.length) {
        return res.status(403).json({
          message: "حساب السائق غير موجود"
        });
      }

      const result = await pool.query(
        `UPDATE trips
         SET driver_id=$1,
             status='accepted'
         WHERE id=$2
           AND status='pending'
         RETURNING *`,
        [req.user.id, req.params.id]
      );

      if (!result.rows.length) {
        return res.status(409).json({
          message: "الرحلة غير متاحة أو تم قبولها"
        });
      }

      res.json({
        message: "تم قبول الرحلة بنجاح",
        trip: result.rows[0]
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        message: "حدث خطأ أثناء قبول الرحلة"
      });
    }
  }
);

// ================= DRIVER ACCEPTED TRIPS =================

app.get(
  "/api/trips/driver",
  authenticate,
  requireRole("driver"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT *
         FROM trips
         WHERE driver_id=$1
           AND status='accepted'
         ORDER BY created_at DESC`,
        [req.user.id]
      );

      res.json({ trips: result.rows });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        message: "خطأ في تحميل الرحلات"
      });
    }
  }
);

// ================= COMPLETE TRIP =================

app.post(
  "/api/trips/:id/complete",
  authenticate,
  requireRole("driver"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `UPDATE trips
         SET status='completed'
         WHERE id=$1
           AND driver_id=$2
           AND status='accepted'
         RETURNING *`,
        [req.params.id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          message: "الرحلة غير موجودة"
        });
      }

      res.json({
        message: "تم إنهاء الرحلة بنجاح",
        trip: result.rows[0]
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        message: "تعذر إنهاء الرحلة"
      });
    }
  }
);

// ================= STATUS =================

app.get("/api/status", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      app: "WASSILNI",
      version: "3.0.0",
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
      console.log("WASSILNI 3.0 running on port " + PORT);
    });

  } catch (error) {
    console.error("Database error:", error);
    process.exit(1);
  }
}

startServer();
