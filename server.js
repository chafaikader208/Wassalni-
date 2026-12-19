
const express = require("express");
const {Pool} = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static("public"));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {rejectUnauthorized:false}
});

const SECRET = process.env.JWT_SECRET;

app.get("/", (req,res) => {
  res.sendFile(path.join(__dirname,"public","index.html"));
});

app.get("/api/health", async (req,res) => {
  try {
    await pool.query("SELECT 1");
    res.json({app:"WASSALNI",server:"running",database:"connected"});
  } catch(e) {
    res.status(500).json({error:e.message});
  }
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      price NUMERIC,
      status TEXT DEFAULT 'pending'
    );
  `);
}

function auth(req,res,next) {
  try {
    const token = req.headers.authorization.split(" ")[1];
    req.user = jwt.verify(token,SECRET);
    next();
  } catch {
    res.status(401).json({message:"سجل الدخول"});
  }
}

app.post("/api/register",async(req,res)=>{
  try {
    const {name,phone,password,role}=req.body;
    if(!name || !phone || !password ||
       !["customer","driver"].includes(role))
      return res.status(400).json({message:"بيانات ناقصة"});

    const hash=await bcrypt.hash(password,10);
    const r=await pool.query(
      "INSERT INTO users(name,phone,password,role) VALUES($1,$2,$3,$4) RETURNING id,name,phone,role",
      [name,phone,hash,role]
    );
    res.json(r.rows[0]);
  } catch(e) {
    res.status(400).json({message:"رقم الهاتف مستعمل أو البيانات غير صحيحة"});
  }
});

app.post("/api/login",async(req,res)=>{
  try {
    const r=await pool.query(
      "SELECT * FROM users WHERE phone=$1",[req.body.phone]
    );
    if(!r.rows.length)
      return res.status(401).json({message:"بيانات الدخول خاطئة"});

    const u=r.rows[0];
    if(!await bcrypt.compare(req.body.password,u.password))
      return res.status(401).json({message:"بيانات الدخول خاطئة"});

    const token=jwt.sign({id:u.id,role:u.role},SECRET,{expiresIn:"7d"});
    res.json({token,user:{id:u.id,name:u.name,phone:u.phone,role:u.role}});
  } catch(e) {
    res.status(500).json({message:"خطأ في الخادم"});
  }
});

app.get("/api/me",auth,async(req,res)=>{
  const r=await pool.query(
    "SELECT id,name,phone,role FROM users WHERE id=$1",[req.user.id]
  );
  if(!r.rows.length) return res.status(404).json({message:"الحساب غير موجود"});
  res.json(r.rows[0]);
});

app.post("/api/trips",auth,async(req,res)=>{
  try {
    if(req.user.role!=="customer")
      return res.status(403).json({message:"للزبون فقط"});

    const {pickup,destination,price}=req.body;
    if(!pickup || !destination)
      return res.status(400).json({message:"حدد الانطلاق والوجهة"});

    const r=await pool.query(
      "INSERT INTO trips(customer_id,pickup,destination,price) VALUES($1,$2,$3,$4) RETURNING *",
      [req.user.id,pickup,destination,price || null]
    );
    res.json(r.rows[0]);
  } catch(e) {
    res.status(500).json({message:"تعذر إنشاء الرحلة"});
  }
});

app.get("/api/trips",auth,async(req,res)=>{
  try {
    let r;
    if(req.user.role==="driver") {
      r=await pool.query(
        "SELECT trips.*,users.name AS customer_name FROM trips JOIN users ON users.id=trips.customer_id WHERE status='pending' ORDER BY trips.id DESC"
      );
    } else {
      r=await pool.query(
        "SELECT * FROM trips WHERE customer_id=$1 ORDER BY id DESC",
        [req.user.id]
      );
    }
    res.json(r.rows);
  } catch(e) {
    res.status(500).json({message:"خطأ في عرض الرحلات"});
  }
});

app.post("/api/trips/:id/accept",auth,async(req,res)=>{
  if(req.user.role!=="driver")
    return res.status(403).json({message:"للسائق فقط"});

  const r=await pool.query(
    "UPDATE trips SET driver_id=$1,status='accepted' WHERE id=$2 AND status='pending' RETURNING *",
    [req.user.id,req.params.id]
  );
  if(!r.rows.length)
    return res.status(404).json({message:"الرحلة غير متاحة"});
  res.json(r.rows[0]);
});

async function start(){
  await initDB();
  app.listen(process.env.PORT || 3000,"0.0.0.0",()=>{
    console.log("WASSALNI running");
  });
}

start().catch(e=>{
  console.error("STARTUP ERROR:",e.message);
  process.exit(1);
});
