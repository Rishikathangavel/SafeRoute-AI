# SafeRoute AI (core version)

## Run
1. `pip install -r requirements.txt`
2. Copy `.env.example` to `.env` and fill it.
3. For MySQL: start XAMPP, create database `saferoute`. Tables are created automatically.
4. `python app.py`, open http://localhost:5000

Phone testing: set HTTPS=1, same Wi-Fi, open https://<laptop-ip>:5000 and accept the warning.

## SOS
With Twilio keys, SMS goes automatically. Trial accounts send only to verified numbers, and SMS to India may be restricted.
Without keys, tap WhatsApp or SMS beside each contact, then press send.

## Modules
Login, GPS tracking, rerouting, OSRM routes and directions, Open-Meteo weather, OpenStreetMap nearby places (around or along route), emergency contacts, SOS, journey history.

## Not included yet
Accident and traffic ML, pothole detection, combined risk score, ratings/reviews, admin and emergency roles, password reset, notifications, PWA, rate limiting.

Public OSRM, Overpass and Nominatim servers are for light demo use. OSRM demo routes are for cars.

## Version 2
- Set ADMIN_EMAIL and ADMIN_PASSWORD in `.env`; logging in with them opens the admin portal.
- New database file saferoute2.db: register again. For MySQL, use a new empty database.
- SOS: email and Twilio SMS are automatic when configured; Call, SMS and WhatsApp buttons open your phone's apps.
- Place photos and details appear only when OpenStreetMap has them.
- Chatbot is keyword based, not an AI model.
