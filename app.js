const $ = id => document.getElementById(id);
const el = (tag, text, parent) => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
const post = (url, body) => fetch(url, {method: "POST", headers: {"Content-Type": "application/json",
  "X-CSRF": document.querySelector("meta[name=csrf]").content}, body: JSON.stringify(body)})
  .then(r => { if (!r.ok) throw Error(); return r.json(); });
const json = async (url, opt) => { const r = await fetch(url, opt); if (!r.ok) throw Error(); return r.json(); };

const map = L.map("map").setView([10.79, 78.70], 12);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {attribution: "© OpenStreetMap contributors", maxZoom: 19}).addTo(map);
let me, gps = false, meMarker, dest, line, routePts = [], lastReroute = 0;
const found = L.layerGroup().addTo(map);

let manual = false, ring;
function setMe(lat, lon) {
  me = [lat, lon];
  if (meMarker) return meMarker.setLatLng(me);
  meMarker = L.marker(me, {draggable: true, title: "You (drag to correct)"}).addTo(map);
  meMarker.on("dragend", () => { const p = meMarker.getLatLng(); pickStart(p.lat, p.lng); });
  map.setView(me, 15);
}
function pickStart(lat, lon) {
  manual = true; ring?.remove(); setMe(lat, lon);
  $("acc").textContent = "Start point set by you. Press Use GPS to go back.";
  if (dest) route();
}
function onPos(p) {
  if (manual) return;
  const {latitude, longitude, accuracy} = p.coords;
  gps = true; setMe(latitude, longitude); ring?.remove(); ring = L.circle(me, {radius: accuracy}).addTo(map);
  $("acc").textContent = `GPS accuracy ${Math.round(accuracy)} m` + (accuracy > 200 ? ". Rough: drag the pin to your exact spot." : "");
  if (routePts.length && Date.now() - lastReroute > 30000 && Math.min(...routePts.map(x => map.distance(me, x))) > 150) route();
}
const noGps = () => $("acc").textContent = window.isSecureContext ? "GPS unavailable. Allow location, or tap the map." : "Phone GPS needs https. Set HTTPS=1, or tap the map.";
const opts = {enableHighAccuracy: true, maximumAge: 0, timeout: 20000};
navigator.geolocation ? navigator.geolocation.watchPosition(onPos, noGps, opts) : noGps();
map.on("click", e => pickStart(e.latlng.lat, e.latlng.lng));
$("usegps").onclick = () => { manual = false; navigator.geolocation?.getCurrentPosition(p => { onPos(p); map.setView(me, 16); }, noGps, opts); };
async function find(q, box, pick) {
  box.textContent = "Searching…";
  try {
    const hits = await json("/api/search?q=" + encodeURIComponent(q) + (me ? `&lat=${me[0]}&lon=${me[1]}` : ""));
    box.textContent = hits.length ? "Choose the right one:" : "No place found. Add the district name.";
    hits.forEach(h => el("button", h.display_name, box).onclick = () => { box.textContent = h.display_name; pick(+h.lat, +h.lon, h.display_name); });
  } catch { box.textContent = "Search failed. Try again."; }
}
$("search").onsubmit = e => { e.preventDefault(); find($("q").value, $("places"), (lat, lon, name) => { dest = {lat, lon, name}; route(); }); };
$("fromform").onsubmit = e => { e.preventDefault(); if ($("from").value.trim()) find($("from").value, $("starts"), (lat, lon) => { pickStart(lat, lon); map.setView(me, 14); }); };

async function route() {
  if (!me || !dest) return $("result").textContent = "Set your start location first.";
  lastReroute = Date.now();
  try {
    const d = await json(`https://router.project-osrm.org/route/v1/driving/${me[1]},${me[0]};${dest.lon},${dest.lat}?overview=full&geometries=geojson&alternatives=true&steps=true`);
    $("result").textContent = "";
    d.routes.forEach((r, i) => {
      const km = +(r.distance / 1000).toFixed(1), minutes = Math.round(r.duration / 60);
      el("button", `Route ${"ABC"[i]}: ${km} km, ${minutes} min (no live traffic)`, $("result")).onclick = () => {
        show(r); post("/api/journey", {destination: dest.name, km, minutes}).catch(() => {});
      };
    });
    el("h2", "Directions", $("result")); el("ol", "", $("result")).id = "steps";
    show(d.routes[0]);
  } catch { $("result").textContent = "Route service is unavailable. Try again."; }
}
function show(r) {
  line?.remove(); routePts = r.geometry.coordinates.map(c => [c[1], c[0]]);
  line = L.polyline(routePts, {color: "#0b5d3b", weight: 6}).addTo(map); map.fitBounds(line.getBounds());
  const list = $("steps"); list.textContent = ""; let gone = 0;
  r.legs[0].steps.forEach(x => {
    const {type, modifier = ""} = x.maneuver, road = [x.name, x.ref].filter(Boolean).join(", ") || "unnamed road";
    const act = type === "depart" ? "Start on" : type === "arrive" ? "Arrive at destination, on"
      : /roundabout|rotary/.test(type) ? `At the roundabout take exit ${x.maneuver.exit || ""} to`
      : modifier === "uturn" ? "Make a U-turn on" : modifier === "straight" || !modifier ? "Continue on" : `Turn ${modifier} to`;
    el("li", `${(gone / 1000).toFixed(1)} km: ${act} ${road}`, list); gone += x.distance;
  });
  weather();
}
async function weather() {
  const box = $("weather"), pts = routePts; box.textContent = "";
  for (const [label, p] of [["Start", pts[0]], ["Midway", pts[pts.length >> 1]], ["Destination", pts.at(-1)]]) {
    const row = el("p", label + ": loading…", box);
    try {
      const c = (await json(`https://api.open-meteo.com/v1/forecast?latitude=${p[0]}&longitude=${p[1]}&current=temperature_2m,weather_code,precipitation,wind_speed_10m&timezone=auto`)).current;
      const k = c.weather_code, sky = k === 0 ? "clear" : k <= 3 ? "cloudy" : k <= 48 ? "fog" : k >= 95 ? "thunderstorm" : "rain or drizzle";
      row.textContent = `${label}: ${Math.round(c.temperature_2m)}°C, ${sky}, rain ${c.precipitation} mm, wind ${c.wind_speed_10m} km/h (at ${c.time.slice(11)})`;
    } catch { row.textContent = label + ": weather unavailable"; }
  }
}
function page() {
  const t = location.hash.slice(1) || "routes";
  document.querySelectorAll(".page").forEach(p => p.hidden = p.id !== t);
  setTimeout(() => map.invalidateSize(), 60);
}
addEventListener("hashchange", page); page();

const CATS = {Hospitals: '["amenity"~"hospital|clinic"]', Pharmacies: '["amenity"="pharmacy"]', Restrooms: '["amenity"="toilets"]',
  "Petrol bunks": '["amenity"="fuel"]', "EV charging": '["amenity"="charging_station"]', Restaurants: '["amenity"~"restaurant|cafe|fast_food"]',
  Hotels: '["tourism"~"hotel|guest_house"]', "Bus stops": '["highway"="bus_stop"]', "Railway stations": '["railway"="station"]',
  "Auto / taxi stands": '["amenity"="taxi"]', "Water and grocery shops": '["shop"~"convenience|supermarket|water|beverages"]',
  Mechanics: '["shop"~"car_repair|motorcycle_repair|tyres"]'};
Object.keys(CATS).forEach(k => el("option", k, $("cat")));

async function nearby(points) {
  const list = $("list"); found.clearLayers();
  if (!points.length || !points[0]) return list.textContent = "Set a location or route first.";
  list.textContent = "Searching…";
  const step = Math.ceil(points.length / 60);
  const pts = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const q = `[out:json][timeout:25];nwr${CATS[$("cat").value]}(around:${$("radius").value},${pts.flat().join(",")});out center 40;`;
  try {
    const d = await json("https://overpass-api.de/api/interpreter", {method: "POST", body: new URLSearchParams({data: q})});
    list.textContent = d.elements.length ? "" : "Nothing mapped here in OpenStreetMap.";
    d.elements.map(x => ({t: x.tags || {}, p: [x.lat ?? x.center.lat, x.lon ?? x.center.lon]}))
      .map(x => ({...x, m: map.distance(me || points[0], x.p)})).sort((a, b) => a.m - b.m).forEach(x => {
        const box = document.createElement("div");
        el("b", x.t.name || $("cat").value, box);
        el("div", `${(x.m / 1000).toFixed(1)} km straight line${x.t.opening_hours ? ", " + x.t.opening_hours : ""}`, box);
        const a = el("a", "Directions", box); a.target = "_blank";
        a.href = `https://www.google.com/maps/dir/?api=1&destination=${x.p}`;
        const marker = L.marker(x.p).bindPopup(box).addTo(found);
        el("li", `${x.t.name || "Unnamed"} (${(x.m / 1000).toFixed(1)} km)`, list).onclick = () => { map.setView(x.p, 16); marker.openPopup(); };
      });
  } catch { list.textContent = "Nearby search is busy. Try again in a minute."; }
}
$("near").onclick = () => nearby(me ? [me] : []);
$("along").onclick = () => nearby(routePts);

let siren;
function beep(on) {
  clearInterval(siren);
  if (!on) return;
  const a = new AudioContext(); let hi = false;
  siren = setInterval(() => { const o = a.createOscillator(); o.frequency.value = (hi = !hi) ? 960 : 700; o.connect(a.destination); o.start(); o.stop(a.currentTime + .3); }, 350);
}
async function sendSos() {
  const box = $("sosbox"); box.textContent = "Sending…";
  try {
    const d = await post("/api/sos", {lat: me?.[0], lon: me?.[1]});
    box.textContent = d.results.length ? "" : "No contacts saved. Add one in Contacts.";
    d.results.forEach(c => {
      const p = el("p", `${c.name}: ${c.status}. `, box);
      [["Call", c.call], ["SMS", c.sms], ["WhatsApp", c.whatsapp]].forEach(([t, h]) => { const a = el("a", t, p); a.href = h; a.className = "act"; });
    });
  } catch { box.textContent = "SOS failed."; }
  el("a", "Call 112", box).href = "tel:112";
  el("button", "Stop siren and close", box).onclick = () => { beep(false); box.hidden = true; };
}
let sosWait;
$("sos").onclick = () => {
  const box = $("sosbox"); let n = 5;
  clearInterval(sosWait); box.hidden = false; box.textContent = "";
  const msg = el("b", "SOS in 5 seconds ", box);
  el("button", "Cancel", box).onclick = () => { clearInterval(sosWait); box.hidden = true; };
  sosWait = setInterval(() => { if (--n) msg.textContent = `SOS in ${n} seconds `; else { clearInterval(sosWait); beep(true); sendSos(); } }, 1000);
};
$("share").onclick = () => {
  if (!me) return alert("No location yet. Tap the map.");
  const text = `I am here: https://maps.google.com/?q=${me}`;
  navigator.share ? navigator.share({text}).catch(() => {}) : open("https://wa.me/?text=" + encodeURIComponent(text));
};
let check;
$("timer").onclick = () => {
  const end = Date.now() + $("mins").value * 60000; clearInterval(check); $("safe").hidden = false;
  check = setInterval(() => {
    const left = Math.ceil((end - Date.now()) / 1000);
    $("count").textContent = `SOS starts in ${Math.floor(left / 60)}m ${left % 60}s unless you press I am safe. Keep this page open.`;
    if (left <= 0) { $("safe").onclick(); $("sos").click(); }
  }, 1000);
};
$("safe").onclick = () => { clearInterval(check); $("safe").hidden = true; $("count").textContent = ""; };
$("score").onclick = async () => {
  const out = $("safety");
  if (!me) return out.textContent = "Set your location first.";
  out.textContent = "Checking…";
  const q = `[out:json][timeout:25];nwr["amenity"~"^(hospital|police|fuel)$"](around:3000,${me});out tags 200;`;
  try {
    const d = await json("https://overpass-api.de/api/interpreter", {method: "POST", body: new URLSearchParams({data: q})});
    const n = k => d.elements.filter(x => x.tags.amenity === k).length;
    out.textContent = `Within 3 km (mapped): ${n("hospital")} hospitals, ${n("police")} police stations, ${n("fuel")} petrol bunks.`;
  } catch { out.textContent = "Server busy. Try again."; }
};
const WORDS = [["Hospitals", /hospital|மருத்துவ/i], ["Restrooms", /toilet|restroom|கழிவறை/i], ["Petrol bunks", /petrol|diesel|பெட்ரோல்/i],
  ["Restaurants", /food|restaurant|சாப்பாடு/i], ["Hotels", /hotel|lodge/i], ["Bus stops", /bus|பஸ்/i], ["Mechanics", /mechanic|puncture/i]];
$("chatform").onsubmit = e => {
  e.preventDefault();
  const q = $("msg").value.trim(), log = $("log"); $("msg").value = "";
  if (!q) return;
  el("p", q, log).className = "mine";
  const say = t => { el("p", t, log); log.scrollTop = log.scrollHeight; };
  const to = q.match(/(?:route to|go to)\s+(.+)/i), cat = WORDS.find(w => w[1].test(q));
  if (/sos|help|emergency|உதவி|காப்பாத்து/i.test(q)) { say("Starting SOS. Call 112 if in danger."); $("sos").click(); }
  else if (to) { $("q").value = to[1]; location.hash = "routes"; $("search").requestSubmit(); say("Choose the place in Routes."); }
  else if (cat) { $("cat").value = cat[0]; location.hash = "nearby"; nearby(me ? [me] : []); say("Showing " + cat[0]); }
  else say("Try: hospital, petrol, restroom, bus, route to Karur, SOS.");
};
$("mic").onclick = () => {
  const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) return alert("Voice needs Chrome.");
  const r = new R(); r.lang = "ta-IN";
  r.onresult = e => { $("msg").value = e.results[0][0].transcript; $("chatform").requestSubmit(); };
  r.start();
};
