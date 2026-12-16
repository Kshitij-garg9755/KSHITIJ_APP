# KSHITIJ ko chalane ka tarika (Windows)

Is guide mein pehli baar setup karne aur baad mein app start karne ke steps hain. KSHITIJ ke do parts hain: React frontend aur FastAPI backend. Dono ko alag PowerShell windows mein chalana hota hai.

## Zaroori cheezein

- Node.js 22 LTS aur npm
- Python 3.12; PowerShell mein `py -3.12` command chalni chahiye
- Project folder: `C:\Users\admin\Desktop\Kshitij`

## Pehli baar setup

PowerShell mein frontend dependencies install karein:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij
npm ci
```

Backend dependencies install karein:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Agar `backend\.env` file maujood nahi hai, sample config copy karein:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij\backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`.env` mein `JWT_SECRET` aur `AUTH_HASH_SECRET` ke liye alag, random secret values rakhein. Har value kam-se-kam 32 characters ki honi chahiye. Random value banane ke liye ye command do baar chalayein aur dono alag results `.env` mein paste karein:

```powershell
py -3.12 -c "import secrets; print(secrets.token_urlsafe(32))"
```

Secrets ko share ya chat mein paste na karein. `.env` sirf backend ke liye hai; frontend files mein secrets na daalein.

## Har baar app start karna

### 1. Backend start karein

Pehli PowerShell window mein:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij\backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Window khuli rehni chahiye. Backend check karne ke liye browser mein kholein:

`http://127.0.0.1:8000/api/health`

### 2. Frontend start karein

Doosri PowerShell window mein:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij
npm run dev -- --host 127.0.0.1
```

Terminal mein diya gaya local URL, aam taur par `http://127.0.0.1:5173`, browser mein kholein. Frontend `/api` requests ko backend port `8000` par bhejta hai, isliye dono windows chalti rehni chahiye.

App band karne ke liye har window mein `Ctrl+C` dabayein.

## Account banana aur login

App ke welcome page par **Create account** chunein. Naam, Gmail address aur kam-se-kam 12 characters ka password dein. Registration ke baad app username dikhata hai; agle login mein username aur password use karein. Current version email OTP nahi bhejta.

Login session short-lived hota hai. Agar chat ya kisi page par `Authentication required` / `401` dikhe, dobara login karein.

## Tests chalana (optional)

Backend tests:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij\backend
.\.venv\Scripts\python.exe -m unittest
```

Frontend build aur lint:

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij
npm run build
npm run lint
```

## Aam problems

- **`py -3.12` nahi mil raha:** Python 3.12 install karein, phir naya PowerShell kholein.
- **`npm` nahi mil raha:** Node.js install karein, phir naya PowerShell kholein.
- **Port 8000 pehle se use ho raha hai:** doosri backend window dhoondhkar usmein `Ctrl+C` dabayein; ek hi backend chalayein.
- **API connect nahi hoti:** backend wali window mein error dekhein aur `http://127.0.0.1:8000/api/health` check karein.

Database aur uploaded media `backend\data` ke andar save hote hain. Is folder ko delete na karein agar app ka data rakhna ho.
