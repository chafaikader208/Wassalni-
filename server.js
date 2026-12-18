const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

const PORT = process.env.PORT || 3000;
const COMMISSION = 0.12;
const MAX_RADIUS_KM = 5;
const OFFER_TIMEOUT_MS = 15000;

const drivers = new Map();
const rides = new Map();

function distance(a, b) {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLon = (b.lng - a.lng) * Math.PI / 180;

  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) *
    Math.cos(b.lat * Math.PI / 180) *
    Math.sin(dLon / 2) ** 2;

  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function estimate(km, type = "economique") {
  const base = type === "confort" ? 220 : 150;
  const rate = type === "confort" ? 65 : 40;
  return Math.round((base + km * rate) / 10) * 10;
}

app.get("/", (req, res) => {
  res.send("WASSALNI server is running");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", app: "WASSALNI" });
});

app.get("/estimate", (req, res) => {
  const km = Number(req.query.km);
  const type = req.query.type || "economique";

  if (!Number.isFinite(km) || km < 0) {
    return res.status(400).json({ error: "Invalid distance" });
  }

  res.json({ price: estimate(km, type) });
});

io.on("connection", (socket) => {
  console.log("Connected:", socket.id);

  socket.on("driver:online", (data) => {
    drivers.set(socket.id, {
      socketId: socket.id,
      lat: data.lat,
      lng: data.lng,
      available: true
    });
    socket.emit("driver:status", { online: true });
  });

  socket.on("driver:location", (data) => {
    const driver = drivers.get(socket.id);
    if (!driver) return;

    driver.lat = data.lat;
    driver.lng = data.lng;
    drivers.set(socket.id, driver);

    for (const ride of rides.values()) {
      if (ride.driverId === socket.id) {
        io.to(ride.riderId).emit("ride:location", data);
      }
    }
  });

  socket.on("rider:request", (data) => {
    const { lat, lng, destination, km, type } = data;

    const available = [...drivers.values()]
      .filter(d => d.available && distance(
        { lat, lng },
        { lat: d.lat, lng: d.lng }
      ) <= MAX_RADIUS_KM)
      .sort((a, b) =>
        distance({ lat, lng }, a) -
        distance({ lat, lng }, b)
      );

    if (!available.length) {
      socket.emit("ride:no_driver");
      return;
    }

    const driver = available[0];
    const rideId = "ride_" + Date.now();

    const ride = {
      rideId,
      riderId: socket.id,
      driverId: driver.socketId,
      status: "offered",
      price: estimate(Number(km) || 0, type)
    };

    rides.set(rideId, ride);
    driver.available = false;

    io.to(driver.socketId).emit("ride:offer", {
      rideId,
      pickup: { lat, lng },
      destination,
      price: ride.price,
      type
    });

    socket.emit("ride:searching", { rideId });

    ride.timer = setTimeout(() => {
      if (ride.status === "offered") {
        rides.delete(rideId);
        driver.available = true;
        socket.emit("ride:timeout");
      }
    }, OFFER_TIMEOUT_MS);
  });

  socket.on("driver:accept", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.driverId !== socket.id ||
        ride.status !== "offered") return;

    clearTimeout(ride.timer);
    ride.status = "accepted";
    io.to(ride.riderId).emit("ride:accepted", { rideId });
  });

  socket.on("driver:decline", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.driverId !== socket.id) return;

    clearTimeout(ride.timer);
    rides.delete(rideId);
    drivers.get(socket.id).available = true;
    io.to(ride.riderId).emit("ride:declined", { rideId });
  });

  socket.on("driver:arrived", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.driverId !== socket.id) return;

    ride.status = "arrived";
    io.to(ride.riderId).emit("ride:arrived", { rideId });
  });

  socket.on("driver:start", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.driverId !== socket.id) return;

    ride.status = "started";
    io.to(ride.riderId).emit("ride:started", { rideId });
  });

  socket.on("driver:complete", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.driverId !== socket.id) return;

    ride.status = "completed";
    const commission = ride.price * COMMISSION;

    io.to(ride.riderId).emit("ride:completed", {
      rideId,
      price: ride.price
    });

    socket.emit("driver:earnings", {
      total: ride.price - commission,
      commission
    });

    drivers.get(socket.id).available = true;
    rides.delete(rideId);
  });

  socket.on("rider:cancel", ({ rideId }) => {
    const ride = rides.get(rideId);
    if (!ride || ride.riderId !== socket.id) return;

    clearTimeout(ride.timer);
    if (drivers.has(ride.driverId)) {
      drivers.get(ride.driverId).available = true;
    }

    io.to(ride.driverId).emit("ride:cancelled", { rideId });
    rides.delete(rideId);
  });

  socket.on("disconnect", () => {
    drivers.delete(socket.id);
    console.log("Disconnected:", socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`WASSALNI running on port ${PORT}`);
});
