
const express = require("express");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// الصفحة الرئيسية
app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>WASSILNI - وصّلني</title>

<style>
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: Arial, sans-serif;
  background: #f4f8f5;
  color: #183b29;
  text-align: center;
}

header {
  background: #087c45;
  color: white;
  padding: 35px 15px;
}

.logo {
  font-size: 36px;
  font-weight: bold;
  letter-spacing: 2px;
}

header p {
  font-size: 18px;
}

main {
  padding: 35px 18px;
}

h2 {
  margin-bottom: 25px;
}

.card {
  background: white;
  padding: 25px 15px;
  margin: 18px auto;
  max-width: 400px;
  border-radius: 18px;
  box-shadow: 0 4px 15px #00000012;
}

.card h3 {
  font-size: 23px;
}

.card p {
  color: #666;
}

button {
  background: #087c45;
  color: white;
  border: none;
  padding: 15px 35px;
  border-radius: 12px;
  font-size: 18px;
  cursor: pointer;
  width: 100%;
}

button:hover {
  background: #056337;
}

footer {
  padding: 20px;
  color: #777;
}
</style>
</head>

<body>

<header>
  <div class="logo">WASSILNI</div>
  <h1>وصّلني</h1>
  <p>نوصلك وين تحب</p>
</header>

<main>
  <h2>مرحبا بك في وصّلني</h2>

  <div class="card">
    <h3>🚕 أنا زبون</h3>
    <p>اطلب رحلتك بكل سهولة وأمان</p>
    <button onclick="alert('قريباً: خدمة طلب الرحلات')">
      اطلب رحلة
    </button>
  </div>

  <div class="card">
    <h3>🚘 أنا سائق</h3>
    <p>انضم إلينا وابدأ العمل معنا</p>
    <button onclick="alert('قريباً: تسجيل السائقين')">
      تسجيل كسائق
    </button>
  </div>
</main>

<footer>
  WASSILNI © 2026
  <p>خدمة النقل في الجزائر</p>
</footer>

</body>
</html>
  `);
});

// فحص حالة الخادم
app.get("/api/status", (req, res) => {
  res.json({
    app: "WASSILNI",
    status: "running",
    message: "وصّلني يعمل بنجاح"
  });
});

// تشغيل الخادم
app.listen(PORT, "0.0.0.0", () => {
  console.log("WASSILNI server running on port " + PORT);
});
