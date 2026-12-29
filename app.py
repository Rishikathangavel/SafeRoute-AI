import os, secrets, requests, smtplib
from email.message import EmailMessage
from functools import wraps
from datetime import datetime
from urllib.parse import quote
from flask import Flask, render_template, request, redirect, session, jsonify, flash, abort
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv

load_dotenv()
app = Flask(__name__)
app.config.update(SECRET_KEY=os.getenv("SECRET_KEY") or secrets.token_hex(32),
    SQLALCHEMY_DATABASE_URI=os.getenv("DATABASE_URL") or "sqlite:///saferoute2.db",
    SESSION_COOKIE_SAMESITE="Lax")
db = SQLAlchemy(app)

class User(db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False)
    password = db.Column(db.String(255), nullable=False)

class Contact(db.Model):
    __tablename__ = "emergency_contacts"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), index=True)
    name = db.Column(db.String(80), nullable=False)
    phone = db.Column(db.String(20), nullable=False)
    email = db.Column(db.String(120))

class Profile(db.Model):
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), primary_key=True)
    phone = db.Column(db.String(20))
    address = db.Column(db.String(255))
    vehicle = db.Column(db.String(30))

class SosEvent(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"))
    location = db.Column(db.String(255))
    created = db.Column(db.DateTime, default=datetime.now)

class Journey(db.Model):
    __tablename__ = "journeys"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), index=True)
    destination = db.Column(db.String(255))
    km = db.Column(db.Float)
    minutes = db.Column(db.Integer)
    created = db.Column(db.DateTime, default=datetime.now)

@app.before_request
def csrf():
    session.setdefault("csrf", secrets.token_hex(16))
    if request.method == "POST":
        sent = request.headers.get("X-CSRF") or request.form.get("csrf")
        if sent != session["csrf"]:
            abort(400, "Session expired. Reload the page.")

def login_required(f):
    @wraps(f)
    def wrapper(*a, **k):
        if "uid" not in session:
            return redirect("/login")
        return f(*a, **k)
    return wrapper

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        f = request.form
        email, pw = f["email"].strip().lower(), f["password"]
        user = User.query.filter_by(email=email).first()
        if f["action"] == "register":
            if user or len(pw) < 8 or not f["name"].strip():
                flash("Enter a name, a new email and 8+ character password.")
                return redirect("/login")
            user = User(name=f["name"].strip(), email=email, password=generate_password_hash(pw))
            db.session.add(user); db.session.commit()
        elif not user or not check_password_hash(user.password, pw):
            flash("Wrong email or password.")
            return redirect("/login")
        session["uid"] = user.id
        return redirect("/admin" if email == os.getenv("ADMIN_EMAIL", "").lower() else "/")
    return render_template("login.html")

@app.post("/logout")
def logout():
    session.clear()
    return redirect("/login")

@app.get("/")
@login_required
def home():
    uid = session["uid"]
    return render_template("index.html", user=db.session.get(User, uid), profile=db.session.get(Profile, uid),
        contacts=Contact.query.filter_by(user_id=uid).all(),
        journeys=Journey.query.filter_by(user_id=uid).order_by(Journey.id.desc()).limit(5).all())

@app.post("/contacts")
@login_required
def add_contact():
    phone = request.form["phone"].replace(" ", "")
    if phone.startswith("+") and phone[1:].isdigit() and 10 <= len(phone) <= 16:
        db.session.add(Contact(user_id=session["uid"], name=request.form["name"][:80], phone=phone, email=request.form.get("email", "")[:120]))
        db.session.commit()
    else:
        flash("Use the number with country code, like +919876543210.")
    return redirect("/")

@app.post("/contacts/<int:cid>/delete")
@login_required
def delete_contact(cid):
    Contact.query.filter_by(id=cid, user_id=session["uid"]).delete()
    db.session.commit()
    return redirect("/")

@app.post("/profile")
@login_required
def save_profile():
    f = request.form
    db.session.merge(Profile(user_id=session["uid"], phone=f["phone"][:20], address=f["address"][:255], vehicle=f["vehicle"][:30]))
    db.session.commit()
    flash("Profile saved.")
    return redirect("/#profile")

@app.get("/admin")
@login_required
def admin():
    user = db.session.get(User, session["uid"])
    if user.email != os.getenv("ADMIN_EMAIL", "").lower():
        abort(403)
    return render_template("admin.html", users=User.query.all(), journeys=Journey.query.count(),
        profiles={p.user_id: p for p in Profile.query}, names={u.id: u.name for u in User.query},
        events=SosEvent.query.order_by(SosEvent.id.desc()).limit(50).all())

def send_mail(to, text):
    sender, pw = os.getenv("MAIL_USER"), os.getenv("MAIL_PASSWORD")
    if not (sender and pw and to):
        return "email not set up"
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = sender, to, "SafeRoute SOS"
    m.set_content(text)
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as s:
            s.login(sender, pw)
            s.send_message(m)
        return "email sent"
    except (OSError, smtplib.SMTPException):
        return "email failed"

@app.get("/api/search")
@login_required
def search():
    try:
        p = {"q": request.args.get("q", ""), "format": "json", "limit": 8,
             "countrycodes": "in", "addressdetails": 1, "accept-language": "en"}
        lat, lon = request.args.get("lat", type=float), request.args.get("lon", type=float)
        if lat is not None and lon is not None:
            p["viewbox"] = f"{lon-1},{lat+1},{lon+1},{lat-1}"  # prefer nearby matches
        r = requests.get("https://nominatim.openstreetmap.org/search", params=p,
            headers={"User-Agent": "SafeRouteAI-student-project"}, timeout=15)
        r.raise_for_status()
        return jsonify(r.json())
    except requests.RequestException:
        return jsonify(error="Place search is unavailable. Try again."), 502

@app.post("/api/journey")
@login_required
def journey():
    d = request.get_json()
    db.session.add(Journey(user_id=session["uid"], destination=d["destination"][:255], km=d["km"], minutes=d["minutes"]))
    db.session.commit()
    return jsonify(ok=True)

@app.post("/api/sos")
@login_required
def sos():
    d = request.get_json()
    user = db.session.get(User, session["uid"])
    lat, lon = d.get("lat"), d.get("lon")
    link = f"https://maps.google.com/?q={float(lat)},{float(lon)}" if lat is not None else "unknown"
    text = f"EMERGENCY: {user.name} needs help. Location: {link}"
    db.session.add(SosEvent(user_id=user.id, location=link)); db.session.commit()
    sid, token, sender = (os.getenv(k) for k in ("TWILIO_SID", "TWILIO_TOKEN", "TWILIO_FROM"))
    results = []
    for c in Contact.query.filter_by(user_id=user.id):
        status = "not sent automatically"
        if sid and token and sender:
            try:
                r = requests.post(f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                    auth=(sid, token), data={"From": sender, "To": c.phone, "Body": text}, timeout=15)
                status = "SMS accepted by Twilio" if r.ok else "SMS failed"
            except requests.RequestException:
                status = "SMS failed"
        results.append(dict(name=c.name, status=f"{status}, {send_mail(c.email, text)}", call=f"tel:{c.phone}",
            whatsapp=f"https://wa.me/{c.phone[1:]}?text={quote(text)}",
            sms=f"sms:{c.phone}?body={quote(text)}"))
    return jsonify(results=results)

with app.app_context():
    db.create_all()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, ssl_context="adhoc" if os.getenv("HTTPS") == "1" else None)
